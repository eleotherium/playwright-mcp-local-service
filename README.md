# playwright-mcp-local-service

> **EN:** A single local MCP service (HTTP on `127.0.0.1`) that gives Claude Code your real Chrome,
> in every profile, with your existing logins, through one on-demand process instead of one stdio
> MCP server per profile per session. Ships as a Claude Code skill (`SKILL.md`) that also handles
> installation, migration and day-to-day use. Docs are in Brazilian Portuguese. Windows-tested.

Um serviço MCP local que dá ao **Claude Code** acesso ao seu **Chrome de verdade**: todos os
perfis, com as contas e sessões que já estão logadas. DOM, console, rede, screenshot, cliques e
formulários, sem mexer no seu mouse e teclado. Funciona por cima do
[Playwright MCP](https://github.com/microsoft/playwright-mcp) e da
[Playwright Extension](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm).

O repositório é também uma **skill do Claude Code**: o `SKILL.md` ensina o agente a instalar, migrar
e usar.

## Por que existe

O jeito direto de dar vários perfis do Chrome ao Claude Code é registrar um MCP do Playwright por
perfil (`npx @playwright/mcp --extension --profile-dir-name "Profile N"`). Só que o Claude Code sobe
**todo** MCP stdio no início de **cada** sessão, usado ou não. Medido com 16 perfis e 5 sessões
abertas: **160 processos `node` e ~4,3 GB de memória**, quase nada em uso.

Este serviço troca isso por **um processo só**, que todas as sessões usam:

```
sessão 1 ─┐
sessão 2 ─┼─ HTTP (MCP) ─► serviço em 127.0.0.1:49390 ─┬─ Playwright do perfil "Profile 3" (sobe na 1ª chamada)
sessão 3 ─┘   token no cabeçalho                      └─ perfil que ninguém chamou não vira processo
                                                           │ (relay local, WebSocket)
                                                           ▼
                                   Playwright Extension dentro do perfil do Chrome ──CDP──▶ abas
```

- **Um MCP só** (`playwright`). As ferramentas são as do Playwright MCP (`browser_navigate`,
  `browser_snapshot`, `browser_click`...) com um parâmetro a mais, `perfil`, e três próprias:
  `perfis`, `perfil_fechar`, `servico_desligar`.
- **Sob demanda.** Nada sobe no logon; o agente liga o serviço quando precisa (`node cli.mjs iniciar`).
  Cada perfil só vira processo na primeira chamada (~1 s); as seguintes levam ~10 ms.
- **Custo:** o serviço ocupa ~60–70 MB; cada perfil aberto, mais ~30–80 MB até ser fechado. Abrir uma
  sessão nova do Claude Code não sobe processo nenhum.
- **Um grupo de abas por sessão.** Duas sessões no mesmo perfil não se atrapalham.
- **Sem login manual.** O token de pareamento da extensão é gravado direto no Local Storage de cada
  perfil, então nenhuma conexão fica esperando um clique de "permitir".

## Instalar

Peça ao Claude Code:

> Instala a skill https://github.com/eleotherium/playwright-mcp-local-service

ou faça você mesmo:

```powershell
git clone https://github.com/eleotherium/playwright-mcp-local-service "$HOME\.claude\skills\playwright-servico"
```

(se `CLAUDE_CONFIG_DIR` estiver definida, use `$env:CLAUDE_CONFIG_DIR\skills\playwright-servico`).
A pasta **tem que** se chamar `playwright-servico`. Depois, numa sessão do Claude Code, peça
"instala a stack de navegador": o agente segue o `SKILL.md`. Resumo do que ele faz:

1. Instala a extensão em todos os perfis por policy do Chrome (`instalacao/install-policy.ps1`,
   pede permissão de administrador e reinicia o Chrome, avisando você antes).
2. `npm install` na raiz e em `instalacao/`.
3. `node instalacao/setup-profiles.mjs --apply`: grava o token de pareamento em cada perfil e monta
   o `config.local.json` (porta, token do serviço, perfis) e o `profiles-map.md` (perfil → conta).
4. `node cli.mjs iniciar` e o teste de fumaça (`node testes/fumaca.mjs <perfil> --navegar`).
5. `node cli.mjs registrar --aplicar`: registra o MCP `playwright` (escopo `user`) sem mostrar o token.
6. Acrescenta `claude-md-snippet.md` ao seu `CLAUDE.md` global, reinicia o Claude Code e testa com um
   screenshot real.

**Já usa um MCP do Playwright por perfil?** O `SKILL.md` tem a seção "Migrar da stack antiga": o
script reaproveita o nome e o token de cada MCP `playwright-<perfil>`, então não precisa refazer a
policy nem fechar o Chrome. `legado/playwright-chrome-stack/SKILL.md` é o ponteiro que substitui a
skill antiga.

## Requisitos

- Windows (policy, script e serviço testados nele; macOS/Linux não testados).
- Node.js 18+ e npm.
- Claude Code no PATH.
- Google Chrome já aberto alguma vez, com os perfis que você quer usar.

## Arquivos

| Arquivo | O quê |
|---|---|
| `SKILL.md` | A skill: instalar, migrar, usar, fechar, problemas comuns. |
| `servico.mjs` | Servidor MCP (Streamable HTTP) em `127.0.0.1:49390/mcp`. Um filho `@playwright/mcp` por sessão × perfil, criado na primeira chamada. |
| `cli.mjs` | `iniciar`, `status`, `parar`, `registrar [--aplicar]`, `importar` (monta o config a partir de MCPs `playwright-*` já registrados). |
| `config.mjs` | Leitura do `config.local.json` (fora do git: tem os tokens). |
| `instalacao/` | Policy da extensão e `setup-profiles.mjs` (tokens + config + mapa). |
| `testes/fumaca.mjs` | Teste de ponta a ponta contra o serviço no ar. |
| `claude-md-snippet.md` | Trecho para o `CLAUDE.md` global, para todo agente usar esta stack. |
| `legado/` | Ponteiro para quem vem da versão com um MCP por perfil. |

## Segurança

- Escuta só em `127.0.0.1`, recusa requisição que não venha do loopback, confere o cabeçalho `Host`
  (contra DNS rebinding) e exige `Authorization: Bearer <token>`.
- Os tokens (do serviço e de pareamento de cada perfil) ficam em `config.local.json`, que está no
  `.gitignore`. Nenhum script imprime tokens, exceto `cli.mjs registrar` sem `--aplicar`, que mostra o
  comando completo de propósito.
- O agente controla o seu Chrome com as suas contas logadas. O `SKILL.md` manda confirmar com você
  antes de qualquer ação irreversível ou pública (enviar, publicar, pagar, apagar), nunca
  redimensionar a sua janela e fechar as abas que abriu.

## Limites conhecidos

- O CDP não alcança `chrome://*` nem domínios sensíveis do Google (Chrome Web Store, Developer
  Console).
- O formato do token de pareamento foi validado na Playwright Extension v0.6.0.
- `@playwright/mcp` está fixado (0.0.86). Para atualizar, veja "Manutenção" no `SKILL.md`.

## Licença

[MIT](LICENSE).
