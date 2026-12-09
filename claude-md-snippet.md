<!-- playwright-servico -->
## Navegador: Playwright (serviço único)

Sempre que uma tarefa envolver navegador (abrir, ver, testar ou validar uma página/interface,
screenshot, console, rede, testar fluxo/formulário, checar deploy, fazer algo num site em meu nome),
carregar a skill `playwright-servico` e usar o MCP `playwright` (`mcp__playwright__*`, parâmetro
`perfil`) como primeira opção. O serviço sobe sob demanda: se o MCP `playwright` estiver falho ou
sem ferramentas, ligar com `node ~/.claude/skills/playwright-servico/cli.mjs iniciar` e carregar as
ferramentas com ToolSearch. Antes de qualquer chamada, ler o `profiles-map.md` da skill para
escolher o perfil pela conta.
**Nunca chamar `browser_resize`**: é o meu Chrome real. **Abas**: planejar antes quais páginas vai
precisar, usar uma aba só (navegando nela) sempre que der, anotar as que abrir e, antes de responder
(mesmo se a tarefa falhar), listar e fechar todas as abas suas que não vão mais ser usadas, sem fechar
as que não são suas; depois `perfil_fechar` nos perfis que não vai mais usar. Repassar essas regras a
qualquer subagente que abra o navegador. Antes de declarar uma interface pronta, conferir num
screenshot real, não só no código.
<!-- /playwright-servico -->
