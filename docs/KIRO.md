# Uso com o Kiro

O LASTRO é independente de ferramenta. O adaptador do Kiro leva o kit para onde o agente trabalha: um **agente** dedicado, **skills** por tarefa, **steering** com as regras e **hooks** que garantem o que não pode depender do modelo obedecer.

```bash
lastro adapter kiro            # mostra o que seria criado
lastro adapter kiro --write    # cria em .kiro/ do projeto (nunca sobrescreve um arquivo existente)
```

Depois, escolha o agente **lastro** no seletor de agentes do chat (canto inferior da caixa de mensagem).

## O agente `lastro`

`.kiro/agents/lastro.md`. Começa perguntando se a aplicação é nova ou existente e conduz o ciclo:

| Aplicação nova | Aplicação existente |
|---|---|
| Para cada funcionalidade (login, upload, API...), a skill `lastro-requisitos` entrega requisitos, decisões de arquitetura, ameaças e os testes que provam cada requisito, **antes** do código | `lastro check` e triagem, correção previsível numa branch, testes automatizados a partir do playbook, revisão do modelo de ameaças e preparo do PR |

Ele carrega o steering e as skills do projeto (`resources`) e para nos pontos de decisão humana: gravar atestação, risco aceito, decisão de ameaça e baseline; rodar sondas HTTP; rodar testes de repositório de terceiros; e publicar. Para publicar, o agente **pergunta se pode subir o PR**; com o seu sim, faz o commit, o push da branch de trabalho e abre o PR (`lastro pr-open`), e o hook pede a confirmação de novo. As permissões do agente **negam** merge, aprovação de PR, release, publicação de pacote e force push: quem aceita o PR é você, no GitHub. A branch principal precisa de proteção com aprovação obrigatória (o `lastro check --github` confere, AG-009).

O segundo agente, `lastro-qa-si`, é o QA de SI (Segurança da Informação), não um QA funcional. Para um tema, ele escolhe a prova de cada controle manual sem prova (cenário executável, teste marcado, leitura do código ou, por último, pessoa), escreve tudo numa branch, roda no staging com o seu aviso, manda o que falha para correção e prepara um PR por tema. Ele segue a mesma regra de publicação: pergunta, sobe o PR do tema com o seu sim, e o merge é seu.

## Skills

Ficam em `.kiro/skills/<nome>/SKILL.md`. O Kiro carrega cada uma quando o pedido combina com a descrição, ou quando você digita `/nome`.

| Skill | Quando |
|---|---|
| `lastro-requisitos` | Antes de escrever uma funcionalidade nova: requisitos do escopo (`lastro scope`), decisões de arquitetura, ameaças e testes |
| `lastro-triagem` | Ler o `lastro check` e montar o plano: o que bloqueia, o que tem correção previsível, o que exige código, o que falta provar |
| `lastro-corrigir` | `lastro fix` numa branch nova, com confirmação de rede e de testes |
| `lastro-testes` | Transformar controles manuais em testes marcados `[LASTRO <ID>]`, com caso negativo, que o `check` aceita como prova ([TESTE-COMO-PROVA.md](TESTE-COMO-PROVA.md)) |
| `lastro-cenarios` | Escrever o playbook de um controle como cenário em `.lastro/scenarios/`, que o kit executa no staging com as contas de teste ([CENARIOS.md](CENARIOS.md)) |
| `lastro-processo` | Confirmar com o usuário se o processo é AI-DLC (com spec), assistido por IA ou sem IA, comparar com `lastro processo` e preparar o bloco `process` do perfil |
| `lastro-atestar` | Preparar a atestação de um controle manual e a validação por outra pessoa com `lastro atestar`, mostrando o que muda e o que não muda; quem grava é a pessoa |
| `lastro-pr` | Preparar a descrição do PR para o tech lead, perguntar se pode subir e, com o sim, fazer o commit, o push da branch de trabalho e abrir o PR (`lastro pr-open`). O merge é do usuário |

## Steering

| Arquivo | Quando o Kiro o carrega | O que faz |
|---|---|---|
| `lastro-base.md` | sempre | Regras do agente: rodar `lastro check` antes de terminar, nunca atestar nem aceitar risco nem decidir ameaça por conta própria, não desligar TLS, não montar SQL por concatenação, não instalar dependência sem conferir, não commitar sem autorização |
| `lastro-escopo-auth.md` | ao ler arquivo com `auth` no caminho | Autenticação, sessão e autorização |
| `lastro-escopo-dados.md` | ao ler arquivo `.sql` | Consulta parametrizada, dado pessoal e sensível, hash de senha, migração com backup |
| `lastro-escopo-web.md`, `-upload.md`, `-tempo-real.md` | arquivos com `route`, `upload` ou `socket` no caminho | Os pontos de cada superfície |
| `lastro-escopo-llm.md` | arquivos com `llm`, `prompt`, `chat`, `agent`, `rag` ou `embedding` no caminho | Aplicação com modelo de linguagem: segredo fora do prompt, autorização no código, saída não confiável, ferramentas e limites |
| `lastro-prova.md` | arquivos com `test` ou `spec` no caminho | Teste como prova: marca `[LASTRO <ID>]`, caso negativo, não mudar teste marcado só para passar |
| `lastro-revisao-ameacas.md` | quando o pedido combina com a descrição | Conduz a revisão do modelo de ameaças, ameaça por ameaça |

## Hooks

| Hook | Gatilho | O que faz |
|---|---|---|
| `lastro-protect` | antes de escrita e de terminal | Pede confirmação antes de mexer em `.lastro/status.json`, `.lastro/risks/`, `.lastro/decisions/`, `.lastro/threat-model.json`, `.lastro/baseline.json`, `.lastro/system.json`, `.lastro/probes.json`, ou rodar `lastro baseline --write`, `lastro atestar ... --write`, `lastro processo ... --write` ou `lastro adr novo ... --write` |
| `lastro-publish` | antes de comando de terminal | **Pergunta** antes do push de uma branch de trabalho pelo nome (`git push -u origin lastro/<tema>`) e da abertura do PR (`lastro pr-open` ou `gh pr create`). **Bloqueia** (saída 2) push na branch principal ou de entrega, push sem branch explícita, force push, apagar branch, `--all`/`--mirror`/`--tags`, push encadeado com outros comandos, `gh pr merge/review/ready`, `gh release create`, `gh api` de PR, merge ou release, e `npm publish`. `git stash push` e `gh pr view` passam |
| `lastro-stop` | quando o agente termina | Roda `lastro check` (só leitura, sem rede). Com achado novo alto ou crítico, pede ao agente para continuar e tratar o achado, **uma vez por sessão**, para não entrar em ciclo |

Os três usam só Node, sem rede. O `lastro-stop` acha o kit pela variável `LASTRO_CLI` (caminho do `verifier/bin/lastro.js`) ou pelo pacote instalado no projeto. O caminho nunca é gravado no repositório, para não expor a pasta pessoal de ninguém. Sem kit, sem perfil ou com erro, ele não faz nada. Por isso o `lastro adapter kiro` avisa quando a variável não está definida e mostra o comando para defini-la na sua conta, no Windows (`[Environment]::SetEnvironmentVariable('LASTRO_CLI', '...', 'User')`) e no macOS e Linux (`export LASTRO_CLI=...`).

## Limites do formato do Kiro (conferidos na documentação em 2026-11-17)

- **"Perguntar" por hook não é documentado no IDE.** A resposta `permissionDecision: "ask"` do `lastro-protect` está documentada só na CLI do Kiro (3.4 ou mais nova). No IDE, ela pode ser ignorada. Por isso a regra também está no steering e o CI é a trava de verdade. Já o `lastro-publish` usa a saída 2, que **bloqueia** no IDE e na CLI.
- **Agente com `hooks` é ignorado pelo IDE.** Os hooks ficam em `.kiro/hooks/`, fora do arquivo do agente.
- **Se um script de hook falhar, o Kiro segue.** A trava final de publicação é a proteção de branch do repositório.
- O nome do campo do comando no evento do terminal não está escrito na documentação. Os hooks procuram `tool_input.command` e, se não acharem, conferem o evento inteiro como texto.
- Os testes cobrem os scripts e o formato dos arquivos. A execução dentro do Kiro foi conferida só pela documentação.

## Escopo por assunto

```bash
lastro scope auth      # só os controles de autenticação, com estado, como provar ou corrigir, e ASVS
lastro scope core      # controles de base
```

Os escopos são os pacotes do catálogo: `core`, `web`, `auth`, `pii`, `realtime`, `uploads`, `assets`, `agent` e `llm`. Um escopo que o perfil não ativa diz quais flags faltam.

## O que o adaptador não faz

- Não decide por você. O agente propõe o texto de uma atestação, de um risco aceito ou de uma decisão de ameaça; quem confirma é uma pessoa.
- Não publica sem você. Sobe a branch e abre o PR só depois do seu sim; merge, aprovação, push na branch principal e publicação de pacote são seus.
- Não substitui o CI. Steering orienta, hook ajuda, e o portão é o `lastro check` no pipeline.
