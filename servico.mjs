// playwright-servico: um servidor MCP por HTTP em 127.0.0.1 que substitui os N MCPs do Playwright
// (um por perfil do Chrome). Cada sessão do Claude Code conecta aqui; na primeira chamada de uma
// sessão com um perfil, sobe o Playwright MCP daquele perfil (filho stdio) e repassa a chamada.
//
// Um filho por (sessão do Claude Code, perfil): a extensão do Playwright mostra um grupo de abas
// por conexão, então cada sessão fica no seu grupo, como antes.
//
// Rodar: node cli.mjs iniciar   (não rodar este arquivo direto, a não ser pra depurar)

import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  isInitializeRequest,
} from '@modelcontextprotocol/sdk/types.js';
import { lerConfig, CAPS } from './config.mjs';

const require = createRequire(import.meta.url);
// cli.js não está em "exports" do pacote: resolve pelo package.json, que está.
const PLAYWRIGHT_CLI = path.join(path.dirname(require.resolve('@playwright/mcp/package.json')), 'cli.js');
const VERSAO_PLAYWRIGHT = require('@playwright/mcp/package.json').version;

const config = lerConfig();
const NOMES = Object.keys(config.perfis).sort();
const HOSTS_OK = new Set([`127.0.0.1:${config.porta}`, `localhost:${config.porta}`]);
const TIMEOUT_CHAMADA = 30 * 60 * 1000; // igual ao teto do Claude Code pra uma ferramenta

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- filhos (um Playwright MCP por sessão × perfil) ----------

function argsDoPerfil(dir) {
  return [PLAYWRIGHT_CLI, '--extension', ...(dir ? ['--profile-dir-name', dir] : []), `--caps=${CAPS}`];
}

async function subirFilho(nome) {
  const perfil = config.perfis[nome];
  const env = { ...process.env };
  if (perfil?.token) env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = perfil.token;
  else delete env.PLAYWRIGHT_MCP_EXTENSION_TOKEN;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: argsDoPerfil(perfil?.dir),
    env,
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (b) => {
    const t = String(b).trim();
    if (t) log(`[${nome ?? 'catálogo'}]`, t);
  });
  const client = new Client({ name: 'playwright-servico', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

// Lista de ferramentas do Playwright MCP: pega uma vez de um filho sem perfil e guarda.
let catalogo = null;
async function ferramentasDoPlaywright() {
  if (catalogo) return catalogo;
  const c = await subirFilho(null);
  try {
    catalogo = (await c.listTools()).tools;
  } finally {
    await c.close().catch(() => {});
  }
  log(`catálogo: ${catalogo.length} ferramentas do @playwright/mcp ${VERSAO_PLAYWRIGHT}`);
  return catalogo;
}

// Textos que o agente lê. Padrão genérico (skill playwright-servico do pacote do time); cada máquina
// pode trocar em config.local.json → "textos": { "perfil": "...", "instrucoes": "..." }.
const TEXTOS = {
  perfil:
    'Perfil do Chrome onde a ação roda. Qual conta está em qual perfil: profiles-map.md da skill playwright-servico. ' +
    'Na primeira chamada com um perfil nesta sessão, o Playwright daquele perfil sobe (alguns segundos).',
  instrucoes:
    'Navegador real do usuário (o Chrome dele, com as contas já logadas), um perfil por chamada no parâmetro "perfil". ' +
    'Antes da primeira chamada, ler a skill playwright-servico (como ligar e fechar, e qual conta está em qual perfil). ' +
    'Nunca chamar browser_resize: a janela é a real do usuário.',
  ...config.textos,
};

const PARAM_PERFIL = {
  type: 'string',
  enum: NOMES,
  description: TEXTOS.perfil,
};

function comPerfil(tool) {
  const schema = structuredClone(tool.inputSchema ?? { type: 'object', properties: {} });
  schema.properties = { perfil: PARAM_PERFIL, ...(schema.properties ?? {}) };
  schema.required = ['perfil', ...(schema.required ?? []).filter((r) => r !== 'perfil')];
  return { ...tool, inputSchema: schema };
}

const FERRAMENTAS_PROPRIAS = [
  {
    name: 'perfis',
    description:
      'Lista os perfis que o serviço conhece e quais estão abertos agora (nesta sessão e nas outras), ' +
      'com o horário da última chamada. Use pra decidir o que fechar.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'perfil_fechar',
    description:
      'Fecha o Playwright de um perfil nesta sessão (o grupo de abas da sessão se desconecta; as abas ficam). ' +
      'Com todas_sessoes=true, fecha esse perfil em todas as sessões. A próxima chamada com o perfil abre de novo.',
    inputSchema: {
      type: 'object',
      properties: {
        perfil: PARAM_PERFIL,
        todas_sessoes: { type: 'boolean', description: 'Fechar em todas as sessões, não só nesta.' },
      },
      required: ['perfil'],
    },
  },
  {
    name: 'servico_desligar',
    description:
      'Desliga o serviço inteiro: fecha todos os perfis de todas as sessões. Antes, veja em "perfis" se outra ' +
      'sessão está usando algum. Pra usar de novo depois: node cli.mjs iniciar.',
    inputSchema: { type: 'object', properties: {} },
  },
];

// ---------- sessões ----------

/** @type {Map<string, {transport: StreamableHTTPServerTransport, server: Server, perfis: Map<string, {client?: Client, pronto: Promise<Client>, abertoEm: Date, ultimoUso: Date}>, criadaEm: Date}>} */
const sessoes = new Map();

async function clienteDoPerfil(sessao, nome) {
  let p = sessao.perfis.get(nome);
  if (!p) {
    p = { abertoEm: new Date(), ultimoUso: new Date() };
    p.pronto = subirFilho(nome).then((client) => {
      p.client = client;
      client.onclose = () => {
        if (sessao.perfis.get(nome) === p) sessao.perfis.delete(nome);
        log(`perfil ${nome} fechado (sessão ${sessao.id.slice(0, 8)})`);
      };
      log(`perfil ${nome} aberto (sessão ${sessao.id.slice(0, 8)})`);
      return client;
    });
    p.pronto.catch(() => sessao.perfis.delete(nome));
    sessao.perfis.set(nome, p);
  }
  p.ultimoUso = new Date();
  return p.pronto;
}

async function fecharPerfil(sessao, nome) {
  const p = sessao.perfis.get(nome);
  if (!p) return false;
  sessao.perfis.delete(nome);
  const client = await p.pronto.catch(() => null);
  await client?.close().catch(() => {});
  return true;
}

async function fecharSessao(id) {
  const s = sessoes.get(id);
  if (!s) return;
  sessoes.delete(id);
  await Promise.all([...s.perfis.keys()].map((n) => fecharPerfil(s, n)));
  log(`sessão ${id.slice(0, 8)} encerrada`);
}

function estado() {
  const abertos = [];
  for (const s of sessoes.values()) {
    for (const [nome, p] of s.perfis) {
      abertos.push({ perfil: nome, sessao: s.id.slice(0, 8), abertoEm: p.abertoEm, ultimoUso: p.ultimoUso });
    }
  }
  return {
    pid: process.pid,
    porta: config.porta,
    playwright: VERSAO_PLAYWRIGHT,
    sessoes: sessoes.size,
    perfis: NOMES,
    abertos,
    memoriaMB: Math.round(process.memoryUsage().rss / 1e6),
  };
}

const texto = (t, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) });

function criarServidor(sessao) {
  const server = new Server(
    { name: 'playwright', version: '1.0.0' },
    {
      capabilities: { tools: {} },
      instructions: TEXTOS.instrucoes,
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [...(await ferramentasDoPlaywright()).map(comPerfil), ...FERRAMENTAS_PROPRIAS],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name } = req.params;
    const { perfil, ...args } = req.params.arguments ?? {};

    if (name === 'perfis') return texto(JSON.stringify({ estaSessao: sessao.id.slice(0, 8), ...estado() }, null, 2));

    if (name === 'servico_desligar') {
      setTimeout(desligar, 200);
      return texto('Serviço desligando: todos os perfis de todas as sessões fechados.');
    }

    if (!NOMES.includes(perfil)) {
      return texto(`Perfil "${perfil}" não existe. Perfis: ${NOMES.join(', ')}.`, true);
    }

    if (name === 'perfil_fechar') {
      const alvos = args.todas_sessoes ? [...sessoes.values()] : [sessao];
      let n = 0;
      for (const s of alvos) if (await fecharPerfil(s, perfil)) n++;
      return texto(n ? `Perfil ${perfil} fechado em ${n} sessão(ões).` : `Perfil ${perfil} não estava aberto.`);
    }

    let client;
    try {
      client = await clienteDoPerfil(sessao, perfil);
    } catch (e) {
      return texto(`Não consegui abrir o Playwright do perfil ${perfil}: ${e.message}`, true);
    }
    return client.callTool({ name, arguments: args }, undefined, {
      timeout: TIMEOUT_CHAMADA,
      resetTimeoutOnProgress: true,
    });
  });

  return server;
}

// ---------- HTTP ----------

function lerCorpo(req) {
  return new Promise((ok, falha) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => {
      const t = Buffer.concat(partes).toString('utf8');
      try {
        ok(t ? JSON.parse(t) : undefined);
      } catch (e) {
        falha(e);
      }
    });
    req.on('error', falha);
  });
}

function responder(res, status, corpo) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(corpo));
}

const erroRpc = (res, status, msg) => responder(res, status, { jsonrpc: '2.0', error: { code: -32000, message: msg }, id: null });

const httpServer = http.createServer(async (req, res) => {
  try {
    // Só loopback, Host conhecido (contra DNS rebinding) e token no cabeçalho.
    const ip = req.socket.remoteAddress;
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip) || !HOSTS_OK.has(req.headers.host)) {
      return responder(res, 403, { erro: 'proibido' });
    }
    if (req.headers.authorization !== `Bearer ${config.token}`) {
      return responder(res, 401, { erro: 'token inválido' });
    }

    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === '/saude' && req.method === 'GET') return responder(res, 200, estado());
    if (url.pathname === '/desligar' && req.method === 'POST') {
      responder(res, 200, { ok: true });
      return setTimeout(desligar, 100);
    }
    if (url.pathname !== '/mcp') return responder(res, 404, { erro: 'não encontrado' });

    const id = req.headers['mcp-session-id'];
    const sessao = id && sessoes.get(id);

    if (req.method === 'POST') {
      const corpo = await lerCorpo(req);
      if (sessao) return sessao.transport.handleRequest(req, res, corpo);
      if (id) return erroRpc(res, 404, 'Sessão não encontrada (o serviço reiniciou?). Reconecte.');
      if (!isInitializeRequest(corpo)) return erroRpc(res, 400, 'Sem sessão: a primeira mensagem tem que ser initialize.');

      const nova = { id: '', perfis: new Map(), criadaEm: new Date() };
      nova.transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid) => {
          nova.id = sid;
          sessoes.set(sid, nova);
          log(`sessão ${sid.slice(0, 8)} conectada (${sessoes.size} no total)`);
        },
      });
      nova.transport.onclose = () => nova.id && fecharSessao(nova.id);
      nova.server = criarServidor(nova);
      await nova.server.connect(nova.transport);
      return nova.transport.handleRequest(req, res, corpo);
    }

    if (req.method === 'GET' || req.method === 'DELETE') {
      if (!sessao) return erroRpc(res, 404, 'Sessão não encontrada.');
      await sessao.transport.handleRequest(req, res);
      if (req.method === 'DELETE') await fecharSessao(sessao.id);
      return;
    }

    res.writeHead(405).end();
  } catch (e) {
    log('erro na requisição:', e);
    if (!res.headersSent) erroRpc(res, 500, e.message);
  }
});

let desligando = false;
async function desligar() {
  if (desligando) return;
  desligando = true;
  log('desligando…');
  await Promise.all([...sessoes.keys()].map(fecharSessao));
  httpServer.close();
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGINT', desligar);
process.on('SIGTERM', desligar);

httpServer.on('error', (e) => {
  log(e.code === 'EADDRINUSE' ? `porta ${config.porta} já em uso (o serviço já está no ar?)` : e);
  process.exit(1);
});

httpServer.listen(config.porta, '127.0.0.1', () => {
  log(`playwright-servico no ar em http://127.0.0.1:${config.porta}/mcp (pid ${process.pid}, ${NOMES.length} perfis)`);
  ferramentasDoPlaywright().catch((e) => log('falha ao ler o catálogo de ferramentas:', e));
});
