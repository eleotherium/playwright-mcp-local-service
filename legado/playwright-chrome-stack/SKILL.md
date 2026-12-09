---
name: playwright-chrome-stack
description: SUBSTITUÍDA pela skill playwright-servico. Esta era a stack antiga de navegador (um MCP mcp__playwright-<perfil>__* por perfil do Chrome). Carregue esta só pra saber migrar - se a sessão ainda tiver ferramentas mcp__playwright-<perfil>__*, ou se alguém pedir "playwright-chrome-stack", "testa a stack de navegador" ou instalar a stack de navegador. Pra usar o navegador, instalar ou migrar, vá direto para a skill playwright-servico.
---

# Playwright Chrome Stack → substituída por `playwright-servico`

Esta skill **não é mais usada**. Desde 09/12/2026 a stack de navegador é a skill
**`playwright-servico`** (`<config>/skills/playwright-servico/SKILL.md`). Leia aquela. Se ela ainda
não estiver instalada: https://github.com/eleotherium/playwright-mcp-local-service ("Instalar esta
skill" no `SKILL.md`).

Este arquivo fica em `legado/playwright-chrome-stack/` do repositório: na migração, ele é copiado
por cima do `SKILL.md` da skill antiga, para que agentes que ainda a carregam sejam mandados para a
nova.

## Por que mudou

A versão antiga registrava um MCP stdio por perfil do Chrome (`playwright-<nome>`). O Claude Code
sobe **todo** MCP stdio no início de **cada** sessão, usado ou não: 16 perfis × 5 sessões abertas
deram 160 processos `node` e ~4,3 GB de memória, a ponto de o Claude Code matar processo por falta
de memória.

A nova é **um serviço só no PC** (MCP `playwright` por HTTP em `127.0.0.1`), ligado sob demanda.
Cada perfil só vira processo quando alguém chama, e sessão nova não sobe processo nenhum. As
ferramentas são as mesmas, com um parâmetro `perfil`:

| Antes | Agora |
|---|---|
| `mcp__playwright-trabalho__browser_navigate(url)` | `mcp__playwright__browser_navigate(perfil: "trabalho", url)` |
| um MCP por perfil, todos subindo em toda sessão | um MCP `playwright`; o serviço sobe com `node cli.mjs iniciar` |
| `profiles-map.md` desta pasta | `profiles-map.md` da pasta `playwright-servico` (mesmos nomes, sem `playwright-`) |
| `scripts/setup-profiles.mjs` registrava os MCPs | `instalacao/setup-profiles.mjs` grava o config do serviço |

Extensão, policy e tokens de pareamento continuam os mesmos: a migração reaproveita tudo e não
precisa fechar o Chrome.

## O que fazer

- **A sessão tem `mcp__playwright-<perfil>__*`** (stack antiga instalada) → siga
  "Migrar da stack antiga" na skill `playwright-servico`. Até migrar, os MCPs antigos continuam
  funcionando.
- **Máquina sem nenhuma stack** → "Instalar do zero" na skill `playwright-servico`.
- **Já tem `mcp__playwright__*`** → use a `playwright-servico`; esta pasta pode ser apagada (com o
  "sim" da pessoa).

Se o `CLAUDE.md` global tiver o bloco `<!-- playwright-chrome-stack -->`, troque-o pelo de
`playwright-servico/claude-md-snippet.md` (passo 7 da migração).
