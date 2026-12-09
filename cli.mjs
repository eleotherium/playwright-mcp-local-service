// node cli.mjs iniciar   liga o serviço em segundo plano (se já estiver no ar, só mostra o estado)
// node cli.mjs status    mostra se está no ar, quais perfis estão abertos e em que sessão
// node cli.mjs parar     desliga o serviço (fecha todos os perfis de todas as sessões)
// node cli.mjs importar  cria/atualiza config.local.json a partir dos MCPs playwright-* do ~/.claude.json
// node cli.mjs registrar mostra o comando `claude mcp add` do serviço (com o token)
// node cli.mjs registrar --aplicar  registra o MCP `playwright` direto, sem mostrar o token

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { RAIZ, ARQUIVO_CONFIG, PORTA_PADRAO, lerConfig } from './config.mjs';

const LOG = path.join(RAIZ, 'logs', 'servico.log');
const modo = process.argv[2];

async function chamar(caminho, metodo = 'GET') {
  const c = lerConfig();
  try {
    const r = await fetch(`http://127.0.0.1:${c.porta}${caminho}`, {
      method: metodo,
      headers: { authorization: `Bearer ${c.token}` },
      signal: AbortSignal.timeout(3000),
    });
    return r.ok ? await r.json() : { erroHttp: r.status };
  } catch {
    return null;
  }
}

function mostrar(e) {
  console.log(`no ar: pid ${e.pid}, porta ${e.porta}, @playwright/mcp ${e.playwright}, ${e.memoriaMB} MB, ${e.sessoes} sessão(ões)`);
  if (!e.abertos.length) console.log('nenhum perfil aberto');
  for (const a of e.abertos) console.log(`  aberto: ${a.perfil}  sessão ${a.sessao}  último uso ${new Date(a.ultimoUso).toLocaleTimeString('pt-BR')}`);
}

async function iniciar() {
  const ja = await chamar('/saude');
  if (ja && !ja.erroHttp) return mostrar(ja);
  if (ja?.erroHttp) throw new Error(`a porta responde mas recusou o token (HTTP ${ja.erroHttp}): outro processo nela?`);

  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const fd = fs.openSync(LOG, 'a');
  const filho = spawn(process.execPath, [path.join(RAIZ, 'servico.mjs')], {
    cwd: RAIZ,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', fd, fd],
  });
  filho.unref();

  // Confirma que subiu de verdade (sondagem, não log).
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const e = await chamar('/saude');
    if (e && !e.erroHttp) return mostrar(e);
  }
  throw new Error(`não subiu em 10 s; ver ${LOG}`);
}

async function parar() {
  const r = await chamar('/desligar', 'POST');
  console.log(r?.ok ? 'desligado' : 'não estava no ar');
}

async function status() {
  const e = await chamar('/saude');
  if (!e) return console.log('fora do ar');
  if (e.erroHttp) return console.log(`porta ocupada, token recusado (HTTP ${e.erroHttp})`);
  mostrar(e);
}

function importar() {
  const atual = fs.existsSync(ARQUIVO_CONFIG) ? JSON.parse(fs.readFileSync(ARQUIVO_CONFIG, 'utf8')) : {};
  const claudeJson = JSON.parse(fs.readFileSync(arquivoClaudeJson(), 'utf8'));
  const segredos = (() => {
    try {
      return JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude', 'sync', 'secrets.local.json'), 'utf8')).env ?? {};
    } catch {
      return {};
    }
  })();

  const perfis = { ...(atual.perfis ?? {}) };
  for (const [nomeMcp, cfg] of Object.entries(claudeJson.mcpServers ?? {})) {
    if (!nomeMcp.startsWith('playwright-') || !Array.isArray(cfg.args)) continue;
    const i = cfg.args.indexOf('--profile-dir-name');
    if (i < 0) continue;
    const nome = nomeMcp.slice('playwright-'.length);
    const token = cfg.env?.PLAYWRIGHT_MCP_EXTENSION_TOKEN ?? segredos[nomeMcp]?.PLAYWRIGHT_MCP_EXTENSION_TOKEN;
    perfis[nome] = { dir: cfg.args[i + 1], ...(token ? { token } : {}) };
  }

  const novo = {
    porta: atual.porta ?? PORTA_PADRAO,
    token: atual.token ?? randomBytes(32).toString('base64url'),
    perfis: Object.fromEntries(Object.entries(perfis).sort(([a], [b]) => a.localeCompare(b))),
  };
  fs.writeFileSync(ARQUIVO_CONFIG, JSON.stringify(novo, null, 2) + '\n');
  console.log(`${ARQUIVO_CONFIG}: ${Object.keys(novo.perfis).length} perfis`);
  for (const [n, p] of Object.entries(novo.perfis)) console.log(`  ${n.padEnd(26)} ${p.dir.padEnd(16)} ${p.token ? 'com token' : 'SEM token'}`);
}

// Mesmo lugar que o Claude Code usa: $CLAUDE_CONFIG_DIR/.claude.json, ou ~/.claude.json por padrão.
function arquivoClaudeJson() {
  return process.env.CLAUDE_CONFIG_DIR
    ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json')
    : path.join(os.homedir(), '.claude.json');
}

// Sem argumento: imprime o comando (tem o token: não colar em lugar nenhum).
// Com --aplicar: registra o MCP `playwright` (escopo user) direto, sem mostrar o token.
function registrar() {
  const c = lerConfig();
  const cfg = {
    type: 'http',
    url: `http://127.0.0.1:${c.porta}/mcp`,
    headers: { Authorization: `Bearer ${c.token}` },
  };
  if (!process.argv.includes('--aplicar')) {
    console.log(
      `claude mcp add --transport http -s user playwright ${cfg.url} --header "Authorization: Bearer ${c.token}"`,
    );
    return;
  }
  const rodar = (args) => {
    if (process.platform !== 'win32') return spawnSync('claude', args, { encoding: 'utf8' });
    // claude pode ser .exe ou .cmd; via shell cobre os dois. Aspas no padrão MSVC (\" dentro de "...").
    const q = (s) => (/[\s"{}]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);
    return spawnSync(['claude', ...args.map(q)].join(' '), { shell: true, encoding: 'utf8' });
  };
  rodar(['mcp', 'remove', 'playwright', '-s', 'user']); // ok falhar se não existir
  const r = rodar(['mcp', 'add-json', '-s', 'user', 'playwright', JSON.stringify(cfg)]);
  if (r.status !== 0) throw new Error(`claude mcp add-json falhou: ${(r.stderr || r.stdout || '').trim()}`);
  console.log(`MCP "playwright" registrado (escopo user) em ${cfg.url}. Aparece numa sessão nova do Claude Code.`);
}

const comandos = { iniciar, parar, status, importar, registrar };
if (!comandos[modo]) {
  console.log('uso: node cli.mjs iniciar | status | parar | importar | registrar');
  process.exit(1);
}
try {
  await comandos[modo]();
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
