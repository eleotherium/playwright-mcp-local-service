// Configuração local da máquina: config.local.json (fora do git, tem tokens).
// {
//   "porta": 49390,
//   "token": "<token do cabeçalho Authorization>",
//   "perfis": { "<nome do perfil no serviço>": { "dir": "Profile 18", "token": "<PLAYWRIGHT_MCP_EXTENSION_TOKEN>" } },
//   "textos": { "perfil": "...", "instrucoes": "..." }   (opcional: troca os textos que o agente lê)
// }
// Gerado por `node instalacao/setup-profiles.mjs --apply` (lê os perfis do Chrome) ou por
// `node cli.mjs importar` (a partir dos MCPs playwright-* antigos registrados no Claude Code).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = path.dirname(fileURLToPath(import.meta.url));
export const ARQUIVO_CONFIG = path.join(RAIZ, 'config.local.json');
export const CAPS = 'vision,pdf,devtools';
export const PORTA_PADRAO = 49390;

export function lerConfig() {
  if (!fs.existsSync(ARQUIVO_CONFIG)) {
    throw new Error(`Falta ${ARQUIVO_CONFIG}. Rode: node cli.mjs importar`);
  }
  const c = JSON.parse(fs.readFileSync(ARQUIVO_CONFIG, 'utf8'));
  if (!c.token || !c.perfis || !Object.keys(c.perfis).length) {
    throw new Error(`${ARQUIVO_CONFIG} incompleto (precisa de token e perfis).`);
  }
  return { porta: PORTA_PADRAO, ...c };
}
