// Teste de fumaça do serviço no ar (node cli.mjs iniciar antes).
// node testes/fumaca.mjs <perfil> [--navegar]   (de preferência um perfil sem conta logada; ver profiles-map.md)
// --navegar abre example.com numa aba real daquele perfil e fecha no fim.
// Cobre: token recusado, lista de ferramentas com "perfil", chamada real no Chrome,
// duas sessões no mesmo perfil (um filho cada) e fechamento do filho quando a sessão sai.

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { lerConfig } from '../config.mjs';

const perfil = process.argv[2];
if (!perfil || perfil.startsWith('--')) {
  console.error('uso: node testes/fumaca.mjs <perfil> [--navegar]   (nome da coluna "Perfil" do profiles-map.md)');
  process.exit(1);
}
const c = lerConfig();
const url = new URL(`http://127.0.0.1:${c.porta}/mcp`);
let falhas = 0;
const confere = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FALHA'} ${msg}`);
  if (!ok) falhas++;
};

async function sessao(token = c.token) {
  const client = new Client({ name: 'fumaca', version: '1' });
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${token}` } } });
  await client.connect(transport);
  return { client, transport };
}

const estado = async () =>
  (await fetch(`http://127.0.0.1:${c.porta}/saude`, { headers: { authorization: `Bearer ${c.token}` } })).json();

// 1. token errado
try {
  await sessao('errado');
  confere(false, 'token errado deveria ser recusado');
} catch {
  confere(true, 'token errado recusado');
}

// 2. ferramentas
const a = await sessao();
const { tools } = await a.client.listTools();
const nav = tools.find((t) => t.name === 'browser_navigate');
confere(tools.length > 40, `${tools.length} ferramentas`);
confere(nav?.inputSchema.required?.includes('perfil'), 'browser_navigate exige "perfil"');
confere(['perfis', 'perfil_fechar', 'servico_desligar'].every((n) => tools.some((t) => t.name === n)), 'ferramentas próprias presentes');

// 3. perfil inexistente
const r0 = await a.client.callTool({ name: 'browser_tabs', arguments: { perfil: 'nao-existe', action: 'list' } });
confere(r0.isError, 'perfil inexistente vira erro, não trava');

// 4. chamada real
let t = Date.now();
const r1 = await a.client.callTool({ name: 'browser_tabs', arguments: { perfil, action: 'list' } });
console.log(`     1ª chamada em ${perfil}: ${Date.now() - t} ms`);
confere(!r1.isError, `browser_tabs no perfil ${perfil}: ${r1.content?.[0]?.text?.slice(0, 120).replace(/\s+/g, ' ')}`);
t = Date.now();
await a.client.callTool({ name: 'browser_tabs', arguments: { perfil, action: 'list' } });
console.log(`     2ª chamada: ${Date.now() - t} ms`);

// 4b. com --navegar: navegação de verdade, passando pela extensão do Chrome (abre uma aba)
if (process.argv.includes('--navegar')) {
  t = Date.now();
  const rn = await a.client.callTool({ name: 'browser_navigate', arguments: { perfil, url: 'https://example.com' } });
  const txt = rn.content?.map((x) => x.text ?? '').join(' ') ?? '';
  confere(!rn.isError && /Example Domain/.test(txt), `navegou para example.com em ${Date.now() - t} ms`);
  if (rn.isError) console.log(txt.slice(0, 400));
  await a.client.callTool({ name: 'browser_close', arguments: { perfil } });
}

// 5. segunda sessão no mesmo perfil
const b = await sessao();
const r2 = await b.client.callTool({ name: 'browser_tabs', arguments: { perfil, action: 'list' } });
confere(!r2.isError, 'segunda sessão no mesmo perfil funciona');
let e = await estado();
confere(e.abertos.filter((x) => x.perfil === perfil).length === 2, `${perfil} aberto em 2 sessões`);

// 6. fechar perfil numa sessão; encerrar a outra sessão
await b.client.callTool({ name: 'perfil_fechar', arguments: { perfil } });
await a.transport.terminateSession();
await a.client.close();
await b.transport.terminateSession();
await b.client.close();
await new Promise((r) => setTimeout(r, 500));
e = await estado();
confere(e.abertos.length === 0 && e.sessoes === 0, `tudo fechado no fim (sessões ${e.sessoes}, abertos ${e.abertos.length})`);

console.log(falhas ? `\n${falhas} falha(s)` : '\ntudo certo');
process.exit(falhas ? 1 : 0);
