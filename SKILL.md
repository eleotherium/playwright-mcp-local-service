---
name: playwright-servico
description: Claude Code controlando o Chrome real (todos os perfis, com as sessões já logadas) por um serviço único do Playwright no PC (MCP `playwright`, ferramentas mcp__playwright__* com o parâmetro `perfil`). Use SEMPRE que precisar abrir, ver, testar ou validar uma página/interface (screenshot, conferir layout, erros de console, requisições de rede, testar um fluxo ou formulário, checar um deploy, abrir localhost), fazer algo num site em nome da pessoa, ou antes da primeira chamada mcp__playwright__* da sessão (pra ligar o serviço e escolher o perfil pelo mapa de contas). Também cobre instalar do zero, MIGRAR da stack antiga playwright-chrome-stack (um MCP mcp__playwright-<perfil>__* por perfil), adicionar perfil novo, fechar perfis/desligar o serviço e chamada de navegador que trava sem erro.
---

# Playwright: serviço único

Dá ao Claude Code acesso real ao Chrome da pessoa (DOM, console, aba Network, screenshot, upload)
em **qualquer perfil**, com os cookies e sessões que já existem, sem tocar no mouse/teclado.

`<skill>` = a pasta onde está este SKILL.md (ex.: `~/.claude/skills/playwright-servico`). O código
do serviço fica nela mesma.
`<config>` = pasta de configuração do Claude Code: `$CLAUDE_CONFIG_DIR` se estiver definida, senão
`~/.claude` (o arquivo de MCPs é `<config>/.claude.json`, ou `~/.claude.json` no padrão).

## Instalar esta skill

Fonte: https://github.com/eleotherium/playwright-mcp-local-service (o repositório **é** a pasta da
skill: `SKILL.md` na raiz, o código do serviço ao lado).

1. Confira `CLAUDE_CONFIG_DIR` (`echo $env:CLAUDE_CONFIG_DIR`): se estiver definida, `<config>` é
   ela, **não** `~/.claude`.
2. Clone com o nome da skill (o nome da pasta tem que ser `playwright-servico`):
   `git clone https://github.com/eleotherium/playwright-mcp-local-service "<config>\skills\playwright-servico"`.
   Sem git: baixe o zip do GitHub ("Code" → "Download ZIP"), extraia e renomeie a pasta
   `playwright-mcp-local-service-main` para `<config>/skills/playwright-servico`.
   Tem que ficar `<config>/skills/playwright-servico/SKILL.md`.
3. Nesta sessão, siga lendo este arquivo direto da pasta (a skill só passa a ser listada em sessões
   novas) e vá para "Primeiro: em que estado está esta máquina?".

Atualizar depois: `git -C "<skill>" pull`, `npm install` em `<skill>`, `node cli.mjs parar` e
`iniciar` (veja antes em `perfis` se ninguém está usando). `config.local.json`, `logs/` e os mapas
ficam fora do git e não são tocados.

## O que mudou em relação à stack antiga

A versão anterior (`playwright-chrome-stack`) registrava **um MCP por perfil** (`playwright-<nome>`,
stdio via `npx`). O Claude Code sobe **todo** MCP stdio no início de **cada** sessão: com 16 perfis e
5 sessões abertas eram 160 processos `node` e ~4,3 GB de memória, quase nada em uso.

Agora é **um processo só no PC**, que todas as sessões usam:

```
sessão 1 ─┐
sessão 2 ─┼─ HTTP (MCP) ─► serviço em 127.0.0.1:49390 ─┬─ Playwright do perfil "Profile 3" (sobe na 1ª chamada)
sessão 3 ─┘   token no cabeçalho                      └─ perfil que ninguém chamou não vira processo
                                                           │ (relay local, WebSocket)
                                                           ▼
                                   Playwright Extension dentro do perfil do Chrome ──CDP──▶ abas
```

- Um MCP só, `playwright`. As ferramentas são as do Playwright MCP (`browser_navigate`,
  `browser_snapshot`, `browser_click`...) com um parâmetro a mais, **`perfil`**, e três próprias:
  `perfis`, `perfil_fechar`, `servico_desligar`.
- **Sob demanda**: o serviço não sobe no logon. O agente liga quando precisa. Um perfil só vira
  processo na primeira chamada com ele (~1 s); as seguintes levam ~10 ms.
- Custo medido: serviço ~60–70 MB; cada perfil aberto soma um `node` de ~30–80 MB até ser fechado.
  Sessão do Claude Code não soma processo nenhum.
- **Uma sessão, um grupo de abas**: duas sessões no mesmo perfil ficam cada uma no seu grupo de
  abas, sem se atrapalhar.
- O que **não** mudou: a extensão, a policy que a instala, o token de pareamento por perfil (o mesmo
  token de antes serve) e as regras de uso (nunca `browser_resize`, fechar as abas que abriu).

## Primeiro: em que estado está esta máquina?

Procure as ferramentas com ToolSearch (`+playwright browser_navigate`):

- **Aparece `mcp__playwright__browser_navigate`** (com parâmetro `perfil`) → instalado. Vá para
  "Uso no dia a dia".
- **Aparecem `mcp__playwright-<perfil>__*`** (um conjunto por perfil) → é a stack antiga. Siga
  "Migrar da stack antiga".
- **Nada** → siga "Instalar do zero".
- Se o MCP `playwright` aparece como falho ou "connecting": o serviço só está desligado. Veja
  "Abrir", passo 2.

## Uso no dia a dia

### Abrir (sob demanda)

1. `node "<skill>/cli.mjs" iniciar`. Se já estiver no ar, só mostra o estado; se não, liga em
   segundo plano e confirma por sondagem (não por log).
2. Se a sessão começou com o serviço desligado, as ferramentas não estão carregadas. Carregue com
   ToolSearch: ter o nome do servidor na busca já reconecta. Ex.:
   `select:mcp__playwright__browser_navigate,mcp__playwright__browser_snapshot,mcp__playwright__browser_tabs,mcp__playwright__browser_take_screenshot,mcp__playwright__perfis,mcp__playwright__perfil_fechar`.
3. Escolha o perfil pela conta em `<skill>/profiles-map.md` (e `profiles-notes.md`, se existir) e
   chame com `perfil`.

### Fechar (o agente decide, sem tempo fixo)

- Terminou num perfil e não vai voltar nele nesta sessão → `perfil_fechar(perfil)`. Só a conexão
  sai: as abas ficam no Chrome (por isso feche antes as abas que abriu, ver "Abas").
- Encerrar a sessão do Claude Code fecha sozinho os perfis dela.
- Desligar o serviço inteiro (`servico_desligar` ou `node "<skill>/cli.mjs" parar`): antes, veja
  `perfis`. Se **outra** sessão tem perfil aberto com uso recente, não desligue. Se só sobrou coisa
  velha de sessão que já acabou, pode desligar.
- Perfil aberto há muito tempo sem uso, em sessão que não existe mais →
  `perfil_fechar(perfil, todas_sessoes: true)`.

## Validar uma interface

1. **Perfil**: para `localhost`/staging sem login, use um perfil **sem conta** do mapa, para não
   misturar sessão. Para algo que exige login, use o perfil cuja conta o mapa indica. Na dúvida,
   pergunte.
2. **Uma aba sua, reaproveitada**: abra com `browser_tabs` action `new` só na primeira página e, nas
   seguintes, use `browser_navigate` nessa mesma aba. Nunca navegue numa aba que a pessoa está
   usando.
3. **Tamanho real**: `browser_evaluate(() => innerWidth + 'x' + innerHeight)`. **Nunca
   `browser_resize`**: é a janela real da pessoa. Se precisar de outro tamanho, diga qual e peça
   para ela ajustar, ou resolva com CSS fluido.
4. **Estrutura**: `browser_snapshot` (árvore de acessibilidade) para achar elementos e clicar/digitar
   com `browser_click` / `browser_type` / `browser_fill_form` (nesta versão o alvo vai em `target`).
5. **Visual**: `browser_take_screenshot` e **olhe a imagem**. Julgue pelo que aparece, não pelo
   CSS/DOM. Para medida em pixel, meça no screenshot. Com `filename`, o arquivo só pode ser gravado
   dentro da pasta do serviço.
6. **Saúde**: `browser_console_messages` (erros JS) e `browser_network_requests` (4xx/5xx,
   requisições faltando).
7. **Fluxo**: execute o caminho do usuário de ponta a ponta e tire screenshot do resultado de cada
   etapa que importa.
8. Faça a revisão de abas (abaixo) e feche o perfil **antes** de relatar. Depois relate o que viu,
   com screenshot, incluindo o que falhou.

Subagente que for abrir o navegador recebe no prompt: qual perfil usar, "uma aba só, reaproveitada;
nunca `browser_resize`; antes de responder, feche todas as abas que abriu; não envie/publique/pague
nada sem perguntar".

## Abas: abrir pouco, fechar tudo no fim

Cada sessão tem o seu grupo de abas, mas todas dividem o mesmo Chrome. Aba esquecida continua
gastando memória depois que a sessão acaba. Toda tarefa com navegador segue este ciclo:

1. **Planeje antes.** Liste as páginas que a tarefa precisa. Em geral basta **uma aba**, navegando
   nela de página em página.
2. **Abra o mínimo.** Aba nova só para a primeira página, ou quando precisar de duas abertas lado a
   lado. Teto prático: **2 abas por agente**.
3. **Anote o que abriu** (URL de cada aba que você criou), junto com o plano.
4. **Feche no caminho** (`browser_tabs` action `close`) o que não vai mais usar.
5. **Revisão final, obrigatória, antes de responder**, mesmo se a tarefa falhou:
   `browser_tabs` action `list` em cada perfil que usou; feche toda aba sua que não vai mais ser
   usada (ao fechar, os índices mudam: feche uma, liste de novo); **não feche** aba que não é sua;
   depois `perfil_fechar` nos perfis que não vai mais usar.
6. **No relato**, uma linha: "abas: abri N, fechei N" (ou qual ficou aberta, de propósito).

Quem coordena subagentes faz a revisão final nos perfis que eles usaram, porque subagente
interrompido não fecha nada.

## Regras de uso

1. **Rótulo do perfil não é identidade.** Vários perfis podem ter o mesmo rótulo com contas
   diferentes, e o nome do perfil no serviço também não garante a conta. Na dúvida, pergunte.
2. "Conta do Chrome" no mapa = dono do perfil, não sessão ativa. Para confirmar, abra
   `https://myaccount.google.com/` nesse perfil e leia o e-mail na página. Achou algo diferente do
   mapa? Anote em `profiles-notes.md` (o mapa é sobrescrito a cada execução).
3. **Nunca `browser_resize`.** A ferramenta existe, mas a janela é o Chrome real da pessoa.
4. Ações irreversíveis ou públicas (enviar, publicar, pagar, apagar) com a sessão logada da pessoa:
   confirmar antes.
5. **Nenhuma aba sua fica para trás** (seção acima).
6. Perfil novo criado no Chrome: `node "<skill>/instalacao/setup-profiles.mjs" --apply --profiles "<Profile N>"`,
   depois `node "<skill>/cli.mjs" parar` e `iniciar` (veja antes em `perfis` se ninguém está usando).
   O perfil novo aparece no parâmetro `perfil` numa sessão nova.
7. **Nunca mostrar nem commitar** `config.local.json` nem `<config>/.claude.json`: têm os tokens.

## Instalar do zero (Windows)

Siga na ordem. Passos marcados **[PESSOA]** dependem de alguém na frente do computador: pare,
explique em uma frase o que vai acontecer e espere a resposta. Nunca pule nem simule esses passos.
**Escreva só em `<config>`**: se achar MCPs em outra configuração do Claude Code, pode ler, não
altere.

### 0. Pré-requisitos (o agente verifica sozinho)

```powershell
node --version        # precisa 18+
claude --version      # Claude Code no PATH
Test-Path "$env:LOCALAPPDATA\Google\Chrome\User Data\Local State"   # Chrome instalado e já aberto alguma vez
```
Se algo faltar, diga o que falta e pare.

### 1. Policy que instala a extensão em todos os perfis — [PESSOA]

Avise antes: *"Vou pedir permissão de administrador (UAC) pra instalar a extensão do Playwright em
todos os perfis do Chrome, e depois preciso fechar o Chrome inteiro (as abas voltam quando ele
reabrir, mas formulário não salvo se perde). Pode ser agora?"* Só depois do "sim":

```powershell
powershell -ExecutionPolicy Bypass -File "<skill>\instalacao\install-policy.ps1" -RestartChrome
```

- A pessoa clica "Sim" no UAC. Grava em `HKLM\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist`
  no próximo slot livre, **sem apagar** outras extensões forçadas. Rodar de novo não duplica.
  Desfazer: `-Remove`.
- `-RestartChrome` mata todos os `chrome.exe` (fechar as janelas não basta: o Chrome continua em
  segundo plano e não relê a política).
- **Não** usar `HKCU\...\Policies`: o Tamper Protection do Defender bloqueia.
- Depois, peça à pessoa para **abrir o Chrome de novo** e trocar uma vez para cada perfil que vai
  querer usar (menu do avatar → perfil). O aviso "Gerenciado pela sua organização" é esperado.

### 2. Dependências

```powershell
cd "<skill>"; npm install
cd "<skill>\instalacao"; npm install
```

### 3. Tokens + config do serviço (todos os perfis de uma vez)

```powershell
cd "<skill>\instalacao"
node setup-profiles.mjs          # simulação: mostra o plano, não grava nada
```

Mostre a tabela à pessoa em resumo (quantos perfis, quais contas). Se houver perfil com "gravar
token no perfil" ou "trocar token no perfil", o Chrome precisa estar fechado para gravar.
**[PESSOA]**: peça para fechar o Chrome ou autorizar você a fechar. Com a autorização:

```powershell
node setup-profiles.mjs --apply --kill-chrome    # ou sem --kill-chrome, se ela mesma fechou
```

Se o plano só tiver "pôr no serviço" e "nada a fazer", rode `--apply` sem fechar o Chrome.

Por perfil, o script lê rótulo e conta (`Local State`, `Preferences` como plano B); lê o token que
já existir no LevelDB do perfil (de uma cópia, então funciona com o Chrome aberto); reaproveita esse
token, ou o de um MCP antigo, ou gera um igual ao da extensão; grava em `User Data\<perfil>\Local Storage\leveldb`
(chave `_chrome-extension://mmlm…ckm\x00\x01auth-token`, valor `\x01<token>`) e relê para conferir;
põe o perfil em `<skill>/config.local.json` (`perfis.<nome> = {dir, token}`, mais a porta e o token
do serviço); escreve `<skill>/profiles-map.md` + `.json`.

Opções: `--profiles "Default,Profile 3"`, `--skip-no-account`, `--rotate` (troca todos os tokens),
`--map-only` (só o mapa). Perfil "sem Local Storage" (nunca aberto) é pulado: abrir uma vez e rodar
de novo. "ERRO: LevelDB travado" = o perfil estava aberto: fechar o Chrome e rodar só com ele.
O script nunca imprime tokens.

### 4. Ligar e testar o serviço

```powershell
cd "<skill>"
node cli.mjs iniciar
node testes\fumaca.mjs <perfil-sem-conta> --navegar
```

O teste de fumaça conecta ao serviço como um cliente MCP, lista as ferramentas, testa duas sessões
no mesmo perfil e (com `--navegar`) abre example.com numa aba real daquele perfil. O nome do perfil
é o da coluna "Perfil" do `profiles-map.md`. Precisa de uma janela daquele perfil aberta no Chrome.
Termina com "tudo certo". A última checagem ("tudo fechado no fim") só vale sem nenhuma sessão do
Claude Code conectada ao serviço: rodado depois do passo 5, com sessões abertas, essa linha falha
sem ser problema.

### 5. Registrar o MCP no Claude Code

```powershell
node cli.mjs registrar --aplicar
```

Registra `playwright` (escopo `user`, HTTP em `127.0.0.1:49390/mcp`, token no cabeçalho) sem mostrar
o token. Sem `--aplicar`, só imprime o comando, **com** o token: não cole essa saída em lugar nenhum.

### 6. Tornar esta stack o navegador padrão de qualquer agente

A skill só carrega quando a descrição bate com a tarefa. Para todo agente preferir esta stack,
acrescente o trecho de `<skill>/claude-md-snippet.md` ao `<config>/CLAUDE.md` global da pessoa,
**só se ainda não estiver lá** (marcador `<!-- playwright-servico -->`). Troque o caminho
`~/.claude/skills/playwright-servico` do trecho pelo caminho real de `<skill>` nesta máquina (é o
que o agente roda pra ligar o serviço). Crie o arquivo se não existir. Conte à pessoa que fez isso.

### 7. Reiniciar o Claude Code — [PESSOA]

MCP novo só aparece numa **sessão nova**. Diga: *"Instalação feita. Feche e abra o Claude Code e me
peça 'testa a stack de navegador' pra eu confirmar."* **Não declare a instalação concluída antes do
passo 8.**

### 8. Teste final (na sessão nova)

1. `node "<skill>/cli.mjs" iniciar` (o serviço pode ter sido desligado).
2. ToolSearch `select:mcp__playwright__browser_tabs,mcp__playwright__browser_take_screenshot,mcp__playwright__perfis,mcp__playwright__perfil_fechar`.
3. Num perfil **sem conta** do mapa: `browser_tabs` (action `new`, url `https://example.com`),
   depois `browser_take_screenshot`. **Olhe o screenshot**: tem que mostrar a página.
4. `perfis` mostra o perfil aberto nesta sessão. Feche a aba (`browser_tabs` action `close`) e o
   perfil (`perfil_fechar`); `perfis` não mostra mais o perfil.
5. Só depois do screenshot real, diga que está funcionando.

## Migrar da stack antiga (playwright-chrome-stack)

Para quem já tem os MCPs `playwright-<perfil>` funcionando. A extensão, a policy e os tokens já
estão no lugar, então **não precisa fechar o Chrome** nem refazer a policy (a menos que a simulação
peça). Os nomes dos perfis continuam os mesmos, sem o prefixo: `mcp__playwright-trabalho__browser_navigate`
vira `mcp__playwright__browser_navigate` com `perfil: "trabalho"`.

1. **Backup** do arquivo de MCPs: `Copy-Item "<config>\.claude.json" "<config>\.claude.json.antes-playwright-servico"`
   (ou `~/.claude.json` no padrão).
2. **Dependências**: passo 2 da instalação.
3. **Tokens + config**: passo 3 da instalação. O script acha cada MCP antigo pelo
   `--profile-dir-name`, usa o mesmo nome (sem `playwright-`) e o mesmo token. O esperado é
   "existe no perfil" + "pôr no serviço" em todos. Se algum pedir "gravar token no perfil", aquele
   perfil não tinha token no Chrome (por isso travava antes): aí sim precisa fechar o Chrome.
4. **Ligar e testar**: passo 4.
5. **Registrar**: passo 5.
6. **Tirar os MCPs antigos**. Liste com `claude mcp list` os `playwright-*`, mostre à pessoa e,
   com o "sim" dela, remova um por um: `claude mcp remove -s user playwright-<nome>`. Pode deixar
   1–2 de reserva por uns dias, se ela quiser, e remover depois. Se ela usa algum sincronizador de
   configuração (manifesto de MCPs versionado), tire as entradas de lá também, senão ele registra
   de novo.
7. **CLAUDE.md global**: troque o bloco entre `<!-- playwright-chrome-stack -->` e
   `<!-- /playwright-chrome-stack -->` pelo trecho de `<skill>/claude-md-snippet.md`. Se não houver
   o bloco antigo, siga o passo 6 da instalação.
8. **Skill antiga** (`<config>/skills/playwright-chrome-stack`), com o "sim" da pessoa: apague a
   pasta, ou, se ela preferir guardar, troque o `SKILL.md` dela por `<skill>/legado/playwright-chrome-stack/SKILL.md`
   (um ponteiro para cá), para que nenhum agente siga as instruções antigas. Antes, copie o
   `profiles-notes.md` antigo, se existir, para `<skill>` (as notas não são regeradas; o mapa é).
9. **Reiniciar e testar**: passos 7 e 8 da instalação. Confira também que os `mcp__playwright-<perfil>__*`
   sumiram (exceto a reserva).

Desfazer: `claude mcp remove -s user playwright`, restaurar o backup do passo 1 e reiniciar o Claude Code.

## Problemas comuns

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| MCP `playwright` falho / "connecting" / ferramentas ausentes | Serviço desligado | `node "<skill>/cli.mjs" iniciar` e ToolSearch com o nome do servidor (reconecta) |
| `cli.mjs iniciar` diz que não subiu | Erro ao iniciar | Ler `<skill>/logs/servico.log` |
| "porta já em uso" / "recusou o token" | Outro processo na 49390 | `netstat -ano \| findstr 49390`. Se for outro programa, trocar `porta` no `config.local.json` e rodar `registrar --aplicar` de novo |
| `Perfil "x" não existe` | Nome fora do config, ou perfil novo e serviço sem reiniciar | Conferir `profiles-map.md`; perfil novo: regra 6 de "Regras de uso" |
| Chamada fica pendurada, sem erro nem popup | (a) token do perfil diferente do Chrome; (b) nenhuma janela daquele perfil aberta | `node instalacao/setup-profiles.mjs` mostra o estado de cada perfil; se precisar, `--apply --profiles "<pasta>"` e reiniciar o serviço. Peça para a pessoa abrir uma janela do perfil |
| `Playwright Extension not found in ...\Profile N` | Extensão ainda não instalada ou inicializando | Costuma ser transitório: tente de novo em alguns minutos. Se persistir, peça para abrir o perfil uma vez |
| `browser_take_screenshot` dá `Timeout 5000ms exceeded` | Aba em segundo plano ou janela minimizada | Tente de novo uma vez. Se repetir, peça para trazer a janela do perfil para a frente. Não redimensione |
| `Detached while handling command` | URL `chrome://…` | Bloqueio do próprio Chromium. Peça à pessoa para olhar |
| `{"code":-32000,"message":"Not allowed"}` | Domínio bloqueado pelo Google (Chrome Web Store / Dev Console) | Nenhuma automação via CDP alcança. Manual ou Computer Use (app desktop, avisando antes) |
| `Sessão não encontrada (o serviço reiniciou?)` | Serviço reiniciado com a sessão aberta | ToolSearch com o nome do servidor para reconectar; se não voltar, sessão nova |
| `start chrome --profile-directory=…` não abre janela | Chrome repassa os argumentos ao processo que já roda | Abrir pelo menu de perfis do Chrome |
| Policy não pegou (`chrome://policy` sem a extensão) | `chrome.exe` ainda vivo em segundo plano | `Stop-Process -Name chrome -Force` (com permissão) e abrir de novo |

## Manutenção

- `node cli.mjs status` mostra se está no ar, a memória do processo principal e os perfis abertos.
- `@playwright/mcp` é **fixado** no `package.json` (rodar com `@latest` mudava ferramentas sem
  aviso). Para atualizar: `npm install --save-exact @playwright/mcp@<versão>`, `node cli.mjs parar`,
  `iniciar`, teste de fumaça.
- Textos que o agente lê (descrição do `perfil` e instruções do servidor) podem ser trocados por
  máquina em `config.local.json` → `"textos": { "perfil": "...", "instrucoes": "..." }`.
- Acesso: só `127.0.0.1`, cabeçalho `Host` conferido (contra DNS rebinding) e token no
  `Authorization: Bearer`.

## Limites conhecidos

- `chrome://*` e domínios sensíveis do Google ficam fora do alcance do CDP.
- Policy, script e serviço validados no **Windows**. No macOS/Linux o script detecta as pastas
  padrão, mas a policy é diferente (perfil de configuração no Mac, JSON em
  `/etc/opt/chrome/policies/managed/` no Linux) e não foi testada.
- Formato do token validado na extensão **v0.6.0**. Se a simulação mostrar "ausente no perfil" em
  **todos** os perfis, inclusive nos que funcionam, a chave pode ter mudado: não rode `--apply` antes
  de conferir `lib/ui/authToken.js` da extensão.
- O serviço é por máquina: cada PC tem o seu `config.local.json` (os nomes `Profile N` mudam de uma
  máquina para outra mesmo com a mesma conta).
