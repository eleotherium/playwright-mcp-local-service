#!/usr/bin/env node
/**
 * setup-profiles.mjs (playwright-servico)
 *
 * Para cada perfil do Chrome:
 *   1. descobre nome de exibição e conta (Local State + Preferences);
 *   2. garante um token de pareamento da Playwright Extension gravado direto no
 *      localStorage da extensão (LevelDB do perfil), sem abrir o perfil;
 *   3. põe o perfil (pasta + token) no config.local.json do serviço, que fica na pasta acima desta;
 *   4. escreve o mapa perfil -> conta -> nome no serviço em ../profiles-map.md (e .json).
 *
 * Serve tanto pra instalar do zero quanto pra migrar da stack antiga (um MCP `playwright-<nome>`
 * por perfil): reaproveita o nome e o token de cada MCP antigo. Não registra nem remove MCP nenhum.
 *
 * Padrão = simulação (não grava nada). Use --apply para gravar.
 *
 * Opções:
 *   --apply                 grava tokens e o config.local.json (sem isso só mostra o plano)
 *   --profiles "A,B"        limita aos diretórios de perfil listados (ex. "Default,Profile 3")
 *   --skip-no-account       ignora perfis sem conta Google no Chrome
 *   --rotate                gera token novo mesmo se o perfil já tiver um (invalida clientes antigos)
 *   --kill-chrome           encerra todos os chrome.exe antes de gravar (LevelDB exige Chrome fechado)
 *   --user-data-dir <dir>   pasta "User Data" do Chrome (padrão: a do sistema)
 *   --map-only              só regenera o mapa, sem token nem config
 *
 * Depois de --apply com o serviço no ar: `node cli.mjs parar` e `node cli.mjs iniciar` (o serviço
 * só lê o config.local.json ao subir).
 *
 * Requer: Node 18+, `npm install` nesta pasta (classic-level).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const EXT_ID = 'mmlmfjhmonkocbjadbfplnigmagldckm';
const LS_KEY = Buffer.concat([
  Buffer.from(`_chrome-extension://${EXT_ID}`, 'latin1'),
  Buffer.from([0x00, 0x01]),
  Buffer.from('auth-token', 'latin1'),
]);
const PORTA_PADRAO = 49390;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(HERE, '..'); // pasta do serviço (e da skill)
const ARQUIVO_CONFIG = path.join(RAIZ, 'config.local.json');

// ---------- args ----------
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const APPLY = flag('--apply');
const MAP_ONLY = flag('--map-only');
const ROTATE = flag('--rotate');
const SKIP_NO_ACCOUNT = flag('--skip-no-account');
const KILL_CHROME = flag('--kill-chrome');
const ONLY = opt('--profiles')?.split(',').map((s) => s.trim()).filter(Boolean);

function defaultUserDataDir() {
  const h = os.homedir();
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local'), 'Google', 'Chrome', 'User Data');
  if (process.platform === 'darwin') return path.join(h, 'Library', 'Application Support', 'Google', 'Chrome');
  return path.join(h, '.config', 'google-chrome');
}
const USER_DATA = opt('--user-data-dir') || defaultUserDataDir();

// ---------- deps ----------
let ClassicLevel;
try {
  ({ ClassicLevel } = await import('classic-level'));
} catch {
  console.error(`Dependência ausente. Rode primeiro:\n  cd "${HERE}" && npm install`);
  process.exit(1);
}

// ---------- helpers ----------
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const genToken = () => crypto.randomBytes(32).toString('base64url'); // igual ao generateAuthToken() da extensão

function decodeLsValue(buf) {
  if (!buf || !buf.length) return null;
  if (buf[0] === 0x01) return buf.subarray(1).toString('latin1');
  if (buf[0] === 0x00) return buf.subarray(1).toString('utf16le');
  return null;
}
const encodeLsValue = (s) => Buffer.concat([Buffer.from([0x01]), Buffer.from(s, 'latin1')]);

function chromeRunning() {
  try {
    if (process.platform === 'win32') {
      return execSync('tasklist /FI "IMAGENAME eq chrome.exe" /NH', { encoding: 'utf8' }).toLowerCase().includes('chrome.exe');
    }
    execSync(process.platform === 'darwin' ? 'pgrep -x "Google Chrome"' : 'pgrep -x chrome', { stdio: 'ignore' });
    return true;
  } catch { return false; }
}

function killChrome() {
  try {
    if (process.platform === 'win32') execSync('taskkill /F /IM chrome.exe /T', { stdio: 'ignore' });
    else execSync(process.platform === 'darwin' ? 'pkill -x "Google Chrome"' : 'pkill -x chrome', { stdio: 'ignore' });
  } catch { /* nada rodando */ }
  // dá tempo de o SO soltar os LOCKs
  const until = Date.now() + 3000; while (Date.now() < until) { /* espera */ }
}

/** Lê o token sem travar o Chrome: copia o LevelDB pra uma pasta temporária e abre a cópia. */
async function readTokenFromCopy(lsDir) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-ls-'));
  try {
    for (const f of fs.readdirSync(lsDir)) {
      if (f === 'LOCK') continue;
      const src = path.join(lsDir, f);
      if (fs.statSync(src).isFile()) fs.copyFileSync(src, path.join(tmp, f));
    }
    const db = new ClassicLevel(tmp, { keyEncoding: 'buffer', valueEncoding: 'buffer', createIfMissing: false });
    await db.open();
    let v;
    try { v = await db.get(LS_KEY); } catch { v = undefined; }
    await db.close();
    return decodeLsValue(v);
  } catch {
    return null;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function writeToken(lsDir, token) {
  const db = new ClassicLevel(lsDir, { keyEncoding: 'buffer', valueEncoding: 'buffer', createIfMissing: false });
  try {
    await db.open();
  } catch (e) {
    throw new Error(`LevelDB travado ou inválido (${e.code || e.message}). O Chrome está aberto com esse perfil?`);
  }
  try {
    // Banco do Local Storage do Chrome sempre tem a chave VERSION. Sem ela, não é o banco certo.
    let version;
    try { version = await db.get(Buffer.from('VERSION')); } catch { version = undefined; }
    if (!version) throw new Error('banco sem chave VERSION (não parece o Local Storage do Chrome)');
    await db.put(LS_KEY, encodeLsValue(token));
    const back = decodeLsValue(await db.get(LS_KEY));
    if (back !== token) throw new Error('releitura não bateu com o token gravado');
  } finally {
    await db.close();
  }
}

function slug(s) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function loadClaudeJson() {
  // Mesmo lugar que o Claude Code usa: $CLAUDE_CONFIG_DIR/.claude.json, ou ~/.claude.json por padrão.
  const p = process.env.CLAUDE_CONFIG_DIR
    ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json')
    : path.join(os.homedir(), '.claude.json');
  try { return readJson(p); } catch { return {}; }
}

/** MCP da stack antiga (playwright-chrome-stack) que aponta pra esse perfil, se houver. */
function oldMcpForProfile(mcpServers, profileDir) {
  for (const [name, cfg] of Object.entries(mcpServers || {})) {
    const a = cfg?.args || [];
    const i = a.indexOf('--profile-dir-name');
    if (a.includes('--extension') && i >= 0 && a[i + 1] === profileDir) return { name, cfg };
  }
  return null;
}

// ---------- main ----------
if (!fs.existsSync(path.join(USER_DATA, 'Local State'))) {
  console.error(`Não achei o Chrome em: ${USER_DATA}\nPasse --user-data-dir "<pasta User Data>".`);
  process.exit(1);
}

const localState = readJson(path.join(USER_DATA, 'Local State'));
const infoCache = localState?.profile?.info_cache || {};
const mcpServers = loadClaudeJson().mcpServers || {};
const config = fs.existsSync(ARQUIVO_CONFIG) ? readJson(ARQUIVO_CONFIG) : {};
const perfisConfig = { ...(config.perfis || {}) };
const nomePorDir = Object.fromEntries(Object.entries(perfisConfig).map(([n, p]) => [p.dir, n]));

const willWrite = APPLY && !MAP_ONLY;
if (willWrite && chromeRunning()) {
  if (KILL_CHROME) {
    console.log('Encerrando todos os processos do Chrome (--kill-chrome)...');
    killChrome();
  } else {
    console.log('Aviso: o Chrome está rodando. Perfis que precisarem de token novo (ou presos em segundo plano) vão falhar na gravação.');
    console.log('Feche o Chrome por completo ou rode de novo com --kill-chrome.\n');
  }
}

const usedNames = new Set(Object.keys(perfisConfig));
const rows = [];
let configMudou = false;

for (const [dir, info] of Object.entries(infoCache)) {
  if (ONLY && !ONLY.includes(dir)) continue;
  const profPath = path.join(USER_DATA, dir);
  if (!fs.existsSync(profPath)) continue;

  let email = info.user_name || '';
  if (!email) {
    try { email = readJson(path.join(profPath, 'Preferences'))?.account_info?.[0]?.email || ''; } catch { /* sem prefs */ }
  }
  if (SKIP_NO_ACCOUNT && !email) continue;

  const row = {
    profileDir: dir,
    displayName: info.name || '',
    chromeAccount: email || null,
    extensionInstalled: fs.existsSync(path.join(profPath, 'Extensions', EXT_ID)),
    perfil: null,
    token: 'n/a',
    action: '',
  };

  // nome no serviço: o que já está no config; senão o do MCP antigo sem "playwright-";
  // senão derivado da conta ou do rótulo
  const old = oldMcpForProfile(mcpServers, dir);
  let name = nomePorDir[dir];
  if (!name && old?.name.startsWith('playwright-')) name = old.name.slice('playwright-'.length);
  if (!name) {
    const base = email
      ? `${slug(email.split('@')[0])}-${slug(email.split('@')[1].split('.')[0])}`
      : [slug(info.name || 'perfil') || 'perfil', slug(dir.replace(/^Profile\s*/i, ''))].filter(Boolean).join('-');
    name = base;
    let n = 2;
    while (usedNames.has(name)) name = `${base}-${n++}`;
  }
  usedNames.add(name);
  row.perfil = name;

  const cfgToken = perfisConfig[name]?.token || null;
  const oldToken = old?.cfg?.env?.PLAYWRIGHT_MCP_EXTENSION_TOKEN || null;

  if (MAP_ONLY) {
    row.token = cfgToken ? 'no config do serviço' : 'fora do config';
    rows.push(row);
    continue;
  }

  const lsDir = path.join(profPath, 'Local Storage', 'leveldb');
  if (!fs.existsSync(path.join(lsDir, 'CURRENT'))) {
    row.token = 'sem Local Storage';
    row.action = 'pular: perfil nunca usado (abra uma vez e rode de novo)';
    rows.push(row);
    continue;
  }

  const lsToken = await readTokenFromCopy(lsDir);

  // Fonte da verdade é o localStorage (é o que a extensão compara). Só gera novo se não houver nenhum.
  let token, needsWrite = false;
  if (ROTATE) { token = genToken(); needsWrite = true; }
  else if (lsToken) { token = lsToken; }
  else if (cfgToken || oldToken) { token = cfgToken || oldToken; needsWrite = true; }
  else { token = genToken(); needsWrite = true; }
  const needsConfig = perfisConfig[name]?.dir !== dir || cfgToken !== token;

  const plan = [];
  if (needsWrite) plan.push(lsToken ? 'trocar token no perfil' : 'gravar token no perfil');
  if (needsConfig) plan.push(perfisConfig[name] ? 'atualizar no serviço' : 'pôr no serviço');
  if (!plan.length) plan.push('nada a fazer');
  row.action = plan.join(' + ');
  row.token = lsToken ? (lsToken === cfgToken ? 'ok (perfil = serviço)' : 'existe no perfil') : 'ausente no perfil';

  if (APPLY) {
    try {
      if (needsWrite) await writeToken(lsDir, token);
      if (needsConfig) { perfisConfig[name] = { dir, token }; configMudou = true; }
      row.token = 'ok (perfil = serviço)';
      row.action = `feito: ${row.action}`;
    } catch (e) {
      row.action = `ERRO: ${e.message}`;
    }
  }
  rows.push(row);
}

if (APPLY && configMudou) {
  const novo = {
    ...config,
    porta: config.porta ?? PORTA_PADRAO,
    token: config.token ?? genToken(),
    perfis: Object.fromEntries(Object.entries(perfisConfig).sort(([a], [b]) => a.localeCompare(b))),
  };
  fs.writeFileSync(ARQUIVO_CONFIG, JSON.stringify(novo, null, 2) + '\n', 'utf8');
}

// ---------- saída ----------
const host = `${os.hostname()}-${os.userInfo().username}`;
console.log(`\n${APPLY ? 'APLICADO' : 'SIMULAÇÃO (nada gravado; use --apply)'} — ${host}\n`);
console.table(rows.map((r) => ({
  pasta: r.profileDir, rotulo: r.displayName, conta: r.chromeAccount || '-', perfil: r.perfil,
  extensao: r.extensionInstalled ? 'sim' : 'não', token: r.token, acao: r.action,
})));

if (APPLY || MAP_ONLY) {
  const md = [
    `# Mapa de perfis do Chrome → parâmetro \`perfil\` do serviço`,
    ``,
    `Gerado por \`instalacao/setup-profiles.mjs\` em ${new Date().toISOString().slice(0, 10)} na máquina \`${host}\`.`,
    `Regerar: \`node instalacao/setup-profiles.mjs --map-only\`.`,
    ``,
    `"Perfil" é o valor do parâmetro \`perfil\` nas ferramentas \`mcp__playwright__*\`.`,
    `"Conta do Chrome" é a conta com que o perfil foi sincronizado/logado no Chrome (Local State). Ela indica`,
    `quem é o dono do perfil, mas **não garante sessão válida agora** nos sites — pra isso, abrir`,
    `\`https://myaccount.google.com/\` nesse perfil e ler o e-mail na página. "Rótulo" é só o nome que a pessoa`,
    `deu ao perfil, não é identidade.`,
    ``,
    `| Perfil | Pasta no Chrome | Rótulo | Conta do Chrome | Extensão instalada | Token |`,
    `|---|---|---|---|---|---|`,
    ...rows.map((r) => `| \`${r.perfil}\` | \`${r.profileDir}\` | ${r.displayName || '-'} | ${r.chromeAccount ? `\`${r.chromeAccount}\`` : 'nenhuma'} | ${r.extensionInstalled ? 'sim' : 'não'} | ${r.token} |`),
    ``,
    `Este arquivo é sobrescrito a cada execução. Confirmações feitas ao vivo (sessão ativa, conta`,
    `diferente da do Chrome, perfil a evitar) vão em \`profiles-notes.md\`, ao lado deste arquivo.`,
    ``,
  ].join('\n');
  fs.writeFileSync(path.join(RAIZ, 'profiles-map.md'), md, 'utf8');
  fs.writeFileSync(path.join(RAIZ, 'profiles-map.json'), JSON.stringify({ host, generatedAt: new Date().toISOString(), profiles: rows }, null, 2), 'utf8');
  console.log(`\nMapa salvo em ${path.join(RAIZ, 'profiles-map.md')}`);
}

if (APPLY && configMudou) {
  console.log(`\n${ARQUIVO_CONFIG} atualizado. Se o serviço estiver no ar: node cli.mjs parar && node cli.mjs iniciar`);
  console.log('Perfil novo no config só aparece no parâmetro "perfil" numa sessão nova do Claude Code.');
}
