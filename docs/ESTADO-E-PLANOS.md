# Estado do LASTRO e planos de evolução

Documento de passagem: o que o kit é hoje, como cada parte funciona, o que os testes reais mostraram, como usar no dia a dia e o que vem a seguir. Vale como ponto de partida para quem continua o trabalho.

## 1. O que o LASTRO é

Um kit, sem dependências de execução, que mede **quanta evidência** existe de que uma aplicação segue um ciclo de desenvolvimento seguro (SSDLC) e o ASVS 5.0, levando em conta o contexto da aplicação. Ele não certifica nada. Os princípios que valem em tudo:

- **Desconhecido não é aprovado.** Sem prova, o controle fica "sem prova" e conta zero.
- **Falha fechado.** Erro dentro de uma verificação nunca vira "passou".
- **Só leitura por padrão.** O kit lê o repositório e só grava em `.lastro/` quando recebe `--write`.
- **Dinâmico só com aviso e fora de produção.** Sondas HTTP com ritmo e teto; sondas ativas exigem `--confirm-non-production`.
- **Decisão é de uma pessoa.** Atestação, risco aceito e decisão de ameaça nunca são feitas pelo agente sozinho.

## 2. Como funciona, parte por parte

| Parte | Comando | O que faz | Documento |
|---|---|---|---|
| Catálogo | `lastro catalog validate` | 177 controles em 9 pacotes, 63 lições de origem, 46 verificações automáticas, mapa dos 345 requisitos do ASVS 5.0 | [ARCHITECTURE.md](../ARCHITECTURE.md), [GLOSSARIO.md](GLOSSARIO.md) |
| Perfil | `lastro init` | Flags que dizem o que a aplicação tem (web, login, upload, dados de menores...), derivadas do código como rascunho, com o motivo de cada uma e as perguntas do que o código não mostra. Decidem o escopo e o contexto | [PROFILE.md](PROFILE.md) |
| Verificação | `lastro check` | Roda as verificações automáticas, lê as atestações e dá o portão de CI (bloqueia achado novo alto ou crítico) | [README](../README.md) |
| Sondas HTTP | `lastro check --url` | Cabeçalhos, CSP, HSTS, cookies, erros, arquivos sensíveis; `--active` para TRACE e CORS | [README](../README.md) |
| Maturidade | dentro do relatório | Nota de 0 a 10 (postura e cobertura, com prova parcial), provado por máquina e autodeclarado, por pacote e por fase do SSDLC, mais a taxa dos controles automáticos | [SCORE.md](SCORE.md) |
| Risco | dentro do relatório | Separa risco de segurança, boa prática e qualidade; probabilidade x impacto, pilares, CWE, LGPD; dependências vulneráveis com `--audit-file` | [RISCO.md](RISCO.md) |
| Modelo de ameaças | `lastro threat-model` | Rascunho STRIDE por superfície a partir do código, com pistas (rotas sem autenticação vista, dado sensível), decisões gravadas e o desenho da arquitetura | [THREAT-MODEL-ASSISTIDO.md](THREAT-MODEL-ASSISTIDO.md) |
| Aplicação com vários repositórios | `lastro app` | Identifica o papel de cada repositório, verifica cada um e junta tudo num relatório com a arquitetura | [APLICACAO.md](APLICACAO.md) |
| Playbook | `lastro playbook` | Roteiro passo a passo de cada controle manual, com o trecho pronto da atestação | [PLAYBOOK.md](PLAYBOOK.md) |
| Backlog | `lastro backlog` | Lacunas viram tickets P0 a P3 | [README](../README.md) |
| Escopo | `lastro scope auth` | Só os controles de um assunto | [KIRO.md](KIRO.md) |
| Kiro | `lastro adapter kiro` | Steering (regras e escopos), hook que pede confirmação antes de mexer em decisões humanas, condução da revisão de ameaças | [KIRO.md](KIRO.md) |
| Relatório | `lastro report --out x.html` | HTML autocontido, sem script, com tema e redação, links só para fontes oficiais e legenda | [README](../README.md) |

### Como uma execução acontece por dentro

1. **Carga:** o catálogo é lido e validado nos dois sentidos (controle e lição, verificação e controle, referência ASVS e mapa); o perfil é validado; atestações, riscos aceitos, baseline e modelo de ameaças são lidos se existirem.
2. **Verificação:** cada controle aplicável ao perfil roda. Automático: a verificação do registro (repositório ou HTTP) devolve verificado, falhando, sem prova ou não se aplica, com achados. Manual: vale a atestação vigente, se houver.
3. **Achados:** cada achado ganha uma impressão digital estável; o baseline e os riscos aceitos dizem se ele bloqueia. Só achado novo, alto ou crítico, fora do baseline e sem risco aceito bloqueia o portão.
4. **Camadas de leitura:** a pontuação (maturidade e taxa dos automáticos), o contexto (risco inerente e meta), o modelo de ameaças (descoberta do código, STRIDE por superfície, decisões gravadas, desenho da arquitetura), a análise de risco (natureza, probabilidade x impacto, pilares, CWE, LGPD, dependências) e a legenda.
5. **Saída:** texto no terminal, JSON (`--out`), Markdown ou HTML (`lastro report`), playbook, backlog, modelo de ameaças.

### O que foi construído, em ordem

| Etapa | O que entrou | Por quê |
|---|---|---|
| Base | Catálogo, verificador, portão de CI, baseline, risco aceito com validade, atestação com prazo, backlog | Ter um "não sei" que nunca vira "passou" e um portão que só bloqueia o que é novo |
| ASVS | Mapa dos 345 requisitos e classificação dos 17 capítulos até L2 | Ligar cada controle ao padrão de mercado, com cobertura inteira ou parcial declarada |
| Testes dinâmicos | Sondas passivas, sondas ativas com trava, ritmo e teto de requisições | Ver o comportamento da aplicação sem derrubá-la nem tocar produção |
| Varreduras estáticas | SQL montado por texto, aleatoriedade e hash fracos, segredos literais, HTML cru | Pegar o comum em cada PR, sem tocar a aplicação |
| Maturidade e relatório | Nota de 0 a 10, relatório em Markdown e HTML, tema e redação | Mostrar evidência sem parecer reprovação, e poder compartilhar sem expor nomes |
| Contexto | Risco inerente, meta, escopo, fases do SSDLC, fatos de engenharia, causas agrupadas | Nem toda aplicação precisa do mesmo rigor |
| Risco | Natureza, probabilidade x impacto, pilares, CWE, LGPD, `npm audit` | Saber o que é brecha, o que é processo e o que é qualidade |
| Modelo de ameaças | Rascunho STRIDE a partir do código, decisões gravadas, CORE-012 exigindo revisão, desenho da arquitetura | Tornar a probabilidade específica e achar riscos de desenho |
| Vários repositórios | `system.json`, `lastro app` com papéis identificados pelo código | Uma aplicação costuma ter vários repositórios |
| Kiro | Steering por escopo, hook de confirmação, `lastro scope`, `lastro adapter kiro` | Levar as regras para onde o agente as lê |
| Playbook | Roteiro de cada controle manual, com o trecho pronto da atestação | Tornar o teste manual repetível |
| Calibrações | Comentários e testes nas varreduras, ligação de rota a middleware, "saúde" e SSE, BOM do Windows, dependências | Cada aplicação real revelou falsos positivos; todos viraram teste |

## 3. O que os testes reais mostraram

O kit foi aplicado, sempre em cópia ou clone e só leitura, a duas aplicações reais (App A e App B) e a ele mesmo. O teste do App B foi de ponta a ponta: clone, perfil, auditoria de dependências, verificação estática, app rodando local com banco descartável, a suíte de testes do próprio app, sondas passivas e ativas, modelo de ameaças, relatório e playbook.

### Números do teste de ponta a ponta (App B)

| Momento | Peso provado | Controles automáticos | Riscos potenciais altos |
|---|---|---|---|
| Só estático | 9,8% | 13 ok, 9 falham, 10 não rodaram | 55 |
| Mais sondas passivas | 14,4% | 20 ok, 9 falham, 2 não rodaram | 49 |
| Mais sondas ativas | 14,9% | 21 ok, 9 falham, 1 não rodou | 48 |

Riscos confirmados: 0 crítico, 3 altos (Action por tag, SQL por interpolação para revisar, segredo literal num script de carga), 2 médios, 1 baixo (aviso de dependência só em desenvolvimento). Portão de CI: 6 bloqueantes em 3 causas. A suíte do próprio app passou (205 testes) contra banco real descartável.

### Como repetir o teste de ponta a ponta

1. Clone a aplicação a partir do repositório local numa pasta temporária (`git clone --no-hardlinks`). Nunca rode no repositório original.
2. Crie `.lastro/profile.json` no clone e rode `npm audit --json` lá (com consentimento: envia a lista de pacotes ao registro).
3. `lastro check --root CLONE --audit-file audit.json` e `lastro threat-model --root CLONE --write`.
4. Suba um banco descartável num container próprio (nome, porta e sem volume próprios; nunca o banco do desenvolvedor), crie um `.env` só no clone com segredos de teste gerados na hora, instale com `npm ci --ignore-scripts`, rode a suíte de testes e suba o app numa porta livre.
5. `lastro check --url http://127.0.0.1:PORTA`, depois com `--active --confirm-non-production`.
6. `lastro report` e `lastro playbook`; compare antes e depois. Pare o app, remova o container e confira que o repositório original não mudou.

### Onde ele é efetivo

- **Cadeia de suprimentos, CI e configuração:** acha com precisão Action sem SHA, workflow sem `permissions`, falta de CODEOWNERS, de SECURITY.md e de modelo de ameaças, TLS desligado, segredo literal e mídia sem origem. São achados reais e fáceis de corrigir.
- **Comportamento HTTP:** com o app rodando, prova de fora cabeçalhos, CSP, erros genéricos, arquivos sensíveis, TRACE e CORS. No App B, 21 de 22 controles automáticos aplicáveis passaram depois das sondas.
- **Organização do risco:** separa o que é brecha do que é processo; o "crítico exige evidência" evita alarme falso; dependência só de desenvolvimento não vira risco crítico.
- **Pergunta certa:** todas as 14 lições conhecidas do App B aparecem, seja como achado, seja como controle sem prova no playbook e no modelo de ameaças. Nenhuma ficou fora.

### Onde ele ainda não é efetivo

- **Falhas de lógica e de autorização:** só 1 das 14 lições do App B é pega automaticamente. As outras 13 viram pergunta, e a resposta depende de uma pessoa ou de um teste que ainda não existe.
- **Muito "sem prova":** cerca de 80% do peso fica sem prova até alguém executar o playbook. O nível de maturidade separa pouco duas aplicações nesse estado; a taxa dos controles automáticos separa melhor.
- **Sessão e cookies:** as sondas só fazem GET, e o cookie de sessão só aparece depois do login. O AUTH-003 fica sem prova.
- **Maturidade do próprio kit:** cada aplicação real revelou de 2 a 4 falsos positivos ou erros do kit (comentário tratado como código, "saúde" como dado sensível, BOM do Windows, aviso de dependência contado três vezes). Todos foram corrigidos com teste, mas isso mostra que as heurísticas ainda estão em calibração.
- **Ainda não houve prova contra o desconhecido:** as duas aplicações já tinham passado por trabalho de ASVS. O kit ainda não foi medido contra falhas que a equipe não conhecia.

### Conclusão honesta

Hoje o LASTRO é efetivo como **disciplina e higiene**: mostra a postura, organiza o risco, cobra o que falta e prova o que dá para provar de fora. Ele ainda não é efetivo como **detector de falha de lógica**. As evoluções abaixo atacam exatamente essa diferença.

## 4. Como usar na vida real

```
 desenvolvimento            pull request               periódico                  release
 ───────────────            ────────────               ─────────                  ───────
 agente com o steering      CI roda lastro check       relatório e playbook       relatório HTML com a
 do kit; lastro scope       (portão: só achado novo    semanais; atestações       arquitetura e o modelo
 ao mexer em auth;          alto/crítico bloqueia);    que vencem; revisão do     de ameaças como documento
 hook pede confirmação      relatório como artefato    modelo de ameaças a cada   da versão
 antes de decisões                                     180 dias ou ao mudar a
 humanas                                               superfície
```

1. **Adoção:** `lastro init`, revisar o perfil com outra pessoa, `lastro adapter kiro --write`, `lastro baseline --write` para registrar a dívida atual, e o passo `lastro check` no CI.
2. **No dia a dia:** o agente segue o steering e o escopo do assunto; o CI bloqueia só o que for novo e grave.
3. **Periodicamente:** `lastro report` e `lastro playbook`; uma pessoa executa os roteiros e atesta; `lastro threat-model` quando a superfície muda.
4. **Vários repositórios:** `lastro app` na pasta da organização, com `--write-system` para corrigir os papéis uma vez.

## 5. Planos de evolução

### 5.0 Visão: o LASTRO como base do ciclo de desenvolvimento com IA (AI-DLC)

A intenção é que qualquer pessoa que desenvolva com IA chame o LASTRO e ele conduza o ciclo inteiro, em dois cenários:

- **Aplicação nova:** o kit é o ponto de partida. Ao começar uma funcionalidade (por exemplo, uma tela de login), o dev pede os requisitos daquele assunto antes de escrever código: requisitos de segurança, decisões de arquitetura, ameaças do desenho, critérios de teste e controles que depois serão verificados. A arquitetura e o código nascem já alinhados ao que o kit cobra.
- **Aplicação existente:** o kit mede o que há, registra a dívida (baseline), prioriza (backlog P0 a P3), corrige o que é previsível e acompanha a evolução.

O mesmo catálogo serve aos dois: no desenho ele diz **o que deve ser feito**; depois do código ele **prova que foi feito**. A governança vem do registro: decisões, atestações, riscos aceitos e histórico, com uma visão para o dev (o que fazer agora) e outra para o time de segurança (risco, pendências e exceções que vencem). Quanto mais disso for automação (skills, steering, hooks, agente e pipeline), menos o dev precisa lembrar.

Hoje o kit é forte em verificar o que já existe. Faltam a fase de desenho para a aplicação nova (5.8), o ponto de entrada único do agente (5.4) e a pipeline como produto (5.10). A ordem de execução:

1. Banco de falhas plantadas (5.1): mede o recall, antes de mexer no resto.
2. Sondas autenticadas (5.2).
3. Modo corrigir (5.3).
4. Fase de desenho: requisitos por funcionalidade (5.8).
5. Agente, skills e hooks do Kiro, com os fluxos "nova" e "existente" (5.4).
6. Pipeline: Action reutilizável, SARIF e comentário no PR (5.10).
7. Histórico e portal estático, com visão por papel (5.5 e seção 6).
8. Revisão dos frameworks de mercado (5.9), em paralelo, a cada etapa que tocar o catálogo.

Os itens 5.1 a 5.7 abaixo continuam como estavam; 5.8 a 5.10 são novos.

### 5.1 Medir a efetividade de verdade (banco de falhas plantadas)

**Feito (primeira etapa):** `lastro bench` e `fixtures/planted/`, com 35 falhas plantadas e 23 gêmeas limpas. O banco roda dentro do `npm test`, então uma regressão quebra o CI. Veja [BENCH.md](BENCH.md).

| Primeira medição (2026-11-17) | Resultado |
|---|---|
| Código, configuração e HTTP | 29 de 29 detectadas |
| Lógica (acesso por objeto, atribuição em massa, CSRF, logout) | 0 de 6 detectadas; as 6 viram pergunta (depois das sondas autenticadas: 4 de 4 em execução detectadas; as 4 só no código seguem como pergunta) |
| Falsos positivos nas aplicações limpas | 0 de 23 |

A primeira execução achou uma falha do kit: o CORE-059 não pegava `"... name = '" + nome + "'"`. Foi corrigida, com teste. Depois entraram upload sem limite, redirecionamento aberto e SSRF, com prova assistida no código (36 de 40, 0 falso positivo). Próximos casos: variações das regras atuais e valor que passa entre funções e arquivos. O 0 de 6 na lógica é a meta do 5.2.

### 5.2 Sondas autenticadas (staging ou local)

**Feito:** `lastro check --auth` ([SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md)) prova acesso por objeto entre duas contas e sem login (AUTH-027), CSRF (WEB-013), logout que encerra a sessão (AUTH-023) e passa o cookie do login pela análise de cookies (AUTH-003). No banco de falhas, as 4 falhas de lógica em execução passaram de pergunta a detectadas, com 0 falso positivo. **Feito depois:** expiração por inatividade (AUTH-024), com a validade do cookie e a espera real de até 30 minutos. **Falta:** acesso por campo e atribuição em massa (AUTH-028), prazo absoluto e sessões simultâneas do AUTH-024, login federado e descoberta das rotas a partir do código (hoje o perfil declara as rotas).

Plano original, mantido para referência:

Configuração opcional de **contas de teste** no perfil (nunca reais, só staging ou local, com a mesma trava das sondas ativas). Com elas o kit prova automaticamente:

- cookie de sessão com `Secure`, `HttpOnly`, `SameSite` e prefixo (AUTH-003);
- logout que encerra a sessão e expiração por inatividade (AUTH-023, AUTH-024);
- **acesso por objeto entre duas contas** (AUTH-027, AUTH-028): a conta A tenta ler e alterar o objeto da conta B nas rotas descobertas e precisa receber 403 ou 404;
- CSRF em rota que muda estado (WEB-013).

É o passo que mais aproxima o kit das falhas de lógica, porque transforma roteiros do playbook em prova de máquina.

### 5.3 Correção automática com permissão (modo "corrigir")

**Feito (primeira etapa):** `lastro fix` corrige CORE-006, CORE-010 e CORE-011 numa branch nova, roda os testes do projeto se você pedir (e desfaz tudo se falharem), re-verifica e grava a descrição do PR para o revisor. Nunca faz push nem abre PR. Veja [CORRIGIR.md](CORRIGIR.md).

**Uso planejado pelo AppSec:** rodar o kit num repositório, gerar a branch e a descrição, e abrir o PR para o tech lead aprovar. Assim a correção chega como proposta pronta, e não como lista de problemas. Para isso falta: perfil automático para repositório sem `.lastro/`, mais correções (dependências, modelo de ameaças; o CODEOWNERS do AG-003 já entrou, com o dono vindo de `--codeowner`) e abrir o PR pela CLI do GitHub só depois da confirmação da pessoa.

Plano original, mantido para referência:

Para achados com correção determinística, o kit gera a mudança numa **branch própria**, roda os testes do projeto e só então pede ao desenvolvedor para abrir o PR:

| Achado | Correção gerada |
|---|---|
| Action por tag (CORE-006) | troca pelo SHA do commit da tag, com a versão em comentário |
| Workflow sem `permissions` (CORE-010) | `permissions: contents: read` no topo |
| Sem CODEOWNERS (AG-003) | arquivo com os caminhos de instrução e de CI, para o dono preencher |
| Sem SECURITY.md (CORE-011) | modelo com canal de contato a preencher |
| Dependência com correção publicada | atualização para a versão corrigida, com teste |
| Sem modelo de ameaças (CORE-012) | rascunho em `.lastro/threat-model.json` para revisão |

Regras: nunca na branch principal, nunca push sem autorização, sempre com teste verde, sempre com a mudança explicada no PR.

### 5.4 Agente, skills, steering e hooks para o ciclo automático

**Feito (primeira etapa):** `lastro adapter kiro --write` instala o agente `lastro`, cinco skills (`lastro-requisitos`, `lastro-triagem`, `lastro-corrigir`, `lastro-testes`, `lastro-pr`) e dois hooks novos: `lastro-publish` bloqueia push, PR e publicação vindos do agente, e `lastro-stop` roda o `lastro check` quando o agente termina. Veja [KIRO.md](KIRO.md). **Falta:** testar dentro do Kiro numa aplicação real, e o fluxo AppSec para tech lead com o PR aberto pela pessoa.

Plano original, mantido para referência:

Um **agente do Kiro dedicado ao LASTRO** que conduz o ciclo inteiro e para nos pontos de decisão humana:

1. roda `lastro check` e `lastro threat-model`;
2. aplica as correções determinísticas (5.3) numa branch;
3. escreve os **testes automatizados** que o playbook descreve, a partir das rotas descobertas (por exemplo, o teste de acesso por objeto com duas contas), e roda a suíte;
4. prepara as decisões que só uma pessoa pode tomar (ameaças, atestações, riscos aceitos) e as apresenta;
5. **pede permissão antes do PR** e nunca faz push sozinho.

Peças: skills por tarefa (triagem, correção, testes do playbook, revisão de ameaças), steering por escopo (já existe), hooks que rodam o `lastro check` ao terminar uma tarefa e que pedem confirmação antes de decisões humanas (já existe o segundo).

### 5.5 Histórico e portal estático (a "interface")

**Feito:** `lastro history --write` grava em `.lastro/history/` só números, IDs e estados; `lastro site --out PASTA` gera páginas sem script nem servidor (visão geral com a parte do dev e a do time de segurança, relatório atual, playbook e histórico com o que piorou e melhorou; a 5.5.2 acrescentou escopos e decisões). Veja [PORTAL.md](PORTAL.md). **Falta:** portal de uma aplicação com vários repositórios e um job de exemplo no CI. Ver também a seção 6.

### 5.5.1 Arquitetura de verdade e modelo de ameaças vivo

**Feito:** o desenho mostra o design real lido do código: módulos de rotas com a proteção vista, defesas, tabelas com o tipo de dado e jobs do CI. Os fluxos são numerados, com o detalhe numa tabela. O modelo de ameaças guarda a assinatura da superfície, e o CORE-012 avisa quando o código muda depois da revisão. No App B, o desenho mostra 10 módulos de rotas (mais um grupo "outras"), 11 defesas vistas no código e 18 tabelas, das quais 7 guardam credenciais ou contato. Veja [THREAT-MODEL-ASSISTIDO.md](THREAT-MODEL-ASSISTIDO.md).

### 5.5.2 Nota de 0 a 10, implementado por escopo e a história dos resultados

**Feito:** nota de 0 a 10 (postura, cobertura e geral, com teto de 6 quando há bloqueante e de 4 quando há bloqueante crítico; faixas Inicial, Em evolução, Bom, Forte e Exemplar), também por escopo e por fase, no texto, no Markdown, no HTML, no portal e no histórico (método `v2`, nível 0 a 4 mantido). Portal com seis páginas: entram "Implementado por escopo" (cada controle com a situação, como foi provado e o próximo passo) e "Decisões" (registro de atestações, riscos aceitos, revisão e decisões de ameaças, e as decisões pendentes). Relatório e portal abrem com a história: já foi feito, precisa de atenção, o que fazer agora e o que alguém precisa decidir. Veja [SCORE.md](SCORE.md) e [PORTAL.md](PORTAL.md).

### 5.5.3 Por que tanta coisa sem prova (diagnóstico do App B)

No clone do App B, 120 dos 142 controles aplicáveis estavam sem prova, e 110 desses são controles manuais que ninguém atestou. Os outros 10 são automáticos que precisam de `--url`. Dos 8 controles falhando, só 2 bloqueavam (CODEOWNERS ausente e modelo de ameaças em rascunho). Os demais pediam revisão ou só apareciam em teste. A causa principal da nota baixa é estrutural: o catálogo é majoritariamente manual.

**Feito:** `lastro gaps` (caminho de prova de cada controle manual, indícios no código, "provavelmente não se aplica" pela tecnologia, automáticos sem `--url`, tipo de cada falha); atestação "não se aplica" com justificativa e prazo; "Por que a nota está assim" no relatório e no portal; visão geral do portal mais curta.

**Feito depois (automação dos manuais):** prova assistida para CORE-015, AUTH-002, AG-001, AG-007, WEB-016, WEB-018, AUTH-011 e AUTH-016; sondas autenticadas para AUTH-022 e WEB-010; CORE-017 virou automático; o playbook reaproveita a prova parcial na atestação. Veja [SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md). Entraram também campos secretos nas respostas (CORE-056) e atribuição em massa (AUTH-028). No teste real do App B, 13 controles manuais ganharam prova parcial da máquina e o CORE-017 foi verificado, sem falso positivo. Redirecionamento aberto (WEB-015), SSRF (CORE-036) e upload sem limite (UP-002) ganharam prova assistida no código. Depois veio a sonda de redirecionamento em execução (só GET, sem seguir, destino `.invalid`). **Falta:** os demais "duas contas" (MFA, troca de senha, prazos de sessão, upload); e rodar tudo isso no App B real.

**Segunda aplicação (App A):** primeiro teste fora do App B, num clone com banco descartável próprio. O kit achou falhas reais e não teve falso positivo. O teste também mostrou quatro lacunas de generalidade, já corrigidas: perfil inicial em branco, conta semeada com senha fixa, rotas de diagnóstico próprias e calibragem do CSRF com `SameSite`. Detalhes em [SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md). **Falta:** uma aplicação de outra linguagem (Python ou outra pilha) para testar a descoberta e as varreduras fora do Node.

**Base de conhecimento a cada aplicação:** a rodada do App A virou seis lições novas (L-A12 a L-A17: senha fixa nas contas criadas, rota de diagnóstico própria, CSRF calibrado por `SameSite`, pilha de erro em JSON malformado, login desligado fora de produção e o limitador de login interferindo entre sondas), ligadas aos controles nos dois sentidos. O ciclo para as próximas aplicações está em [CONTRIBUTING.md](../CONTRIBUTING.md): rodar num clone, separar o que a aplicação errou, o que o kit errou e o que o ambiente impediu, e transformar cada item em lição, controle, sonda ou correção com teste.

**Portal no formato de relatório de maturidade:** a página inicial passou a seguir o formato de um relatório de maturidade em segurança (indicadores, sumário executivo, nota por escopo e por fase, evolução, controles que exigem ação, cartões "por que importam" com risco, impacto e correção, e as visões do dev e do time de segurança lado a lado). A paleta padrão passou a ser a do LASTRO (roxo e âmbar); outra aparência entra por `--theme`. Veja [PORTAL.md](PORTAL.md).

**Terceira aplicação (App C, Next.js com TypeScript e Prisma):** teste estático num clone, sem tocar no original. A primeira rodada mostrou a maior lacuna de generalidade até agora: a descoberta via 0 rotas, porque no Next.js a rota é o caminho do arquivo, e classificava a aplicação como frontend. Corrigido (App Router, `pages/api`, `middleware.ts` com `matcher`, modelos do Prisma), a segunda rodada leu 112 rotas e 24 tabelas, e os dois controles novos acharam falhas reais: 2 rotas administrativas e 17 rotas de escrita sem autenticação visível (AUTH-044), e 4 rotas que gravam o corpo da requisição direto no banco (AUTH-045). Também apareceram um arquivo de ambiente de contêiner versionado com token de API externa (CORE-001), senha fixa em contas criadas (AUTH-043, o mesmo padrão do App A) e um bloqueio de acesso direto por cabeçalho fixo, que não é autenticação. **Rodada dinâmica do App C** (build de produção do Next.js, banco descartável próprio, duas contas de teste, só em 127.0.0.1; o original e os containers do usuário ficaram intactos): as requisições reais confirmaram o que a leitura do código tinha achado. As duas rotas administrativas responderam 200 sem login (e a conta de perfil comum também as executa), uma categoria da conta B foi alterada sem login e o efeito apareceu no banco, enquanto a rota `PUT /api/contas/<id>`, que confere o dono, respondeu 404 à conta A. O bloqueio por cabeçalho do middleware devolve 404 para um Host estranho, mas 200 quando a requisição traz `x-from-cloudflare: true`. As sondas do kit acharam ainda que o logout não encerra a sessão no servidor (AUTH-023, lição L-C06), CSP ausente, `/api/health` com campo extra, falta do `Cache-Control: no-store` na rota autenticada e CSRF sem segunda defesa (médio, por causa do `SameSite=Strict`); o limitador de login passou (AUTH-040) e as 8 credenciais padrão foram recusadas (AUTH-041). Nenhum falso positivo, nenhum segredo no relatório. **Limite visto:** a sonda de acesso por objeto só lê (`GET`), e as rotas por id desse app só têm `PUT` e `DELETE`; por isso o AUTH-027 ficou "nada a testar", e o acesso entre contas foi conferido por um teste próprio. A sonda foi estendida para escritas (`writes` em `authProbes.objects`: `PUT`, `PATCH` e `DELETE` entre contas, com as travas descritas em [SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md)); falta rodá-la contra um app real. **Falta:** uma aplicação fora do ecossistema JavaScript.

**O LASTRO em fases:** o kit passou a ser organizado em fases (apresentação, desenho, construção, diagnóstico, priorização, correção automática, validação humana, limites do LASTRO e painel), com `lastro fases`, um portal com uma aba por fase (no visual da página de apresentação, mais a aba Referências com o glossário) e [FASES.md](FASES.md). Nada se perdeu: cada comando foi para a sua fase, e cada fase diz o que ainda falta. A ordem combinada para evoluir: (1) completar a fase 1 com a jornada do usuário e a visão em camadas (feito: testada nos clones dos três apps; no App C mostrou que as páginas do Next.js não conferem a sessão, só a API confere); (2) notas separadas de QA, segurança, SSDLC e conformidade no painel, e exportação (feito: cinco dimensões e CSV; o PDF continua pela impressão do navegador); (3) relatório próprio dos limites do kit (feito: `lastro limites` e a aba Limites, separando o que se resolve hoje do que o kit precisa evoluir); (4) atualização das normas e adaptadores para outras ferramentas; (5) modelos de construção por escopo e mais correções automáticas, inclusive dos testes integrados.

**Visão geral para decidir:** a primeira página do portal passou a mostrar só os números grandes e as decisões para agora (quem decide, o quê, por quê e o link); o detalhe foi para a "Análise completa". O README foi reescrito e ganhou uma página de apresentação, `docs/index.html`, que conta o que o LASTRO é e como ativar o agente, as skills, o steering e os hooks.

**Próximo, em ordem (lista original):** sondas novas para o que o mapa marca como "sonda" e "duas contas" (força bruta no login, AUTH-016; atribuição em massa, AUTH-028 e CORE-056; renovação do token de sessão no login, AUTH-022; cache de rota autenticada, WEB-010; listagem e documentação expostas, WEB-016; redirecionamento aberto, WEB-015); verificações de código para o que o mapa marca como "código" (CORE-015 banco no CI, CORE-017 SBOM, AUTH-002 algoritmo e custo do hash), que podem virar automáticas de verdade; um agente que percorre o mapa, roda o que dá e prepara a atestação para a pessoa confirmar.

### 5.6 Vários repositórios, segunda etapa

Clonar os repositórios de uma organização com credencial só de leitura e consentimento; ler as ligações a partir de Docker Compose, Terraform e Kubernetes; modelo de ameaças decidido uma vez por aplicação; ligação de rota a middleware em Fastify, NestJS, Flask e FastAPI.

### 5.7 Publicação

Revisar as lições de origem (descrevem aplicações reais), decidir sobre o e-mail nos commits, traduzir a documentação para inglês, atestar os 55 controles manuais do próprio kit pelo playbook e publicar a v0.1.0.

### 5.8 Fase de desenho: requisitos por funcionalidade (aplicação nova)

Hoje o modelo de ameaças nasce da leitura do código, então só ajuda depois que o código existe. Para a aplicação nova, o kit precisa agir **antes**:

- Um comando e uma skill que, dado o assunto ("login", "upload", "pagamento", "tempo real"), devolvem os requisitos de segurança daquele assunto: os controles do catálogo, o requisito do ASVS que cada um cobre, as decisões de arquitetura a tomar, as ameaças prováveis e os testes que provarão cada requisito. É o `lastro scope` levado para a fase de desenho.
- Decisões de arquitetura registradas (ADR curto, com dono e data), ligadas aos controles que elas atendem. **Feito:** `.lastro/decisions/` em Markdown com cabeçalho validado e `lastro adr` ([ADR.md](ADR.md)); a decisão aceita vale prova parcial autodeclarada dos controles manuais de desenho.
- Uma arquitetura-alvo por tipo de aplicação (web com login, API, tempo real, aplicação com agente de IA), como ponto de partida que a pessoa adapta. O kit propõe, a pessoa decide.
- Integração com a especificação do Kiro (requisitos, desenho e tarefas): os requisitos de segurança entram na spec e as tarefas incluem os testes.

Decidido para as ADRs: arquivo Markdown em `.lastro/decisions/`, com o kit gerando só o rascunho e uma pessoa aceitando. Ainda em aberto: como ligar a decisão à spec do Kiro, e quanto do texto o kit gera. Isso se define com um caso real (a tela de login).

### 5.9 Revisão dos frameworks de mercado

Hoje o kit cita ASVS 5.0, NIST SSDF, OpenSSF, CWE e LGPD. Para ser referência em desenvolvimento seguro com IA, vale avaliar acrescentar, uma a uma, com leitura da fonte oficial e mapeamento por ID (sem copiar texto):

| Candidato | Para que serviria | Situação |
|---|---|---|
| AI-DLC (AWS) | Estrutura de fases (ideação, inception, construction, operação) do ciclo com IA; o LASTRO pode mapear seus controles e portões por fase | A avaliar; o servidor MCP dele já roda no Kiro |
| OWASP SAMM | Medir a maturidade do **processo** de segurança da organização, que complementa a maturidade da aplicação | A avaliar |
| OWASP Top 10 for LLM Applications 2026 (a de 2025 foi arquivada) | Risco de aplicações que usam LLM | Mapeado por nome em [FRAMEWORKS.md](FRAMEWORKS.md); falta ler o texto dos itens. Proposta: pacote `llm` |
| OWASP Top 10 for Agentic Applications (2026) e MITRE ATLAS | Ameaças a agentes, para o pacote `agent` e o modelo de ameaças | A avaliar |
| NIST AI RMF e perfil de IA generativa; ISO/IEC 42001 | Governança de IA; o relatório poderia dizer onde a aplicação está | A avaliar |
| NIST SP 800-218A | Práticas de SSDF para IA generativa | Já lido parcialmente (PO.5.3) |
| SLSA e OpenSSF Scorecard | Cadeia de suprimentos e integridade de build | A avaliar; o CORE-006 e o CORE-010 já tocam parte |
| SBOM (CycloneDX ou SPDX) | Inventário de componentes por release | Já no roadmap ("Depois") |
| Lei de IA da UE | Obrigações por categoria de risco | A avaliar com cuidado: é jurídico e o kit não dá parecer |

Regra: cada framework entra com ID e link, registrado em `RESEARCH-REGISTER.md` com o quanto foi lido. "Alinhado a" nunca vira "em conformidade com". **Primeira rodada feita (dezembro de 2026):** [FRAMEWORKS.md](FRAMEWORKS.md) confere nas fontes oficiais o LLM Top 10 2026, o SLSA 1.1, o Scorecard, o SAMM 2, o AI RMF e o AI-DLC, e mapeia cada um por ID aos controles. O Agentic Top 10 2026 foi conferido só por um mapeamento de terceiro. As propostas para o catálogo esperam decisão.

### 5.10 Pipeline como produto

O portão de CI existe (`lastro check`). **Feito:** saída SARIF para o painel de segurança (`lastro check --sarif`) e a Action reutilizável `action.yml`, que roda o check, envia o SARIF e aplica o portão, e o comentário no PR com o que mudou desde o baseline ([PIPELINE.md](PIPELINE.md)). O `lastro bench` (5.1) já roda no CI do próprio kit, dentro do `npm test`. Outros CIs (GitLab, Azure Pipelines) ficam depois.

## 6. Interface gráfica: vale a pena?

Vale a **visão**, em etapas. Não vale, por enquanto, um **painel com servidor**.

- **O que dá a visão completa sem aumentar a superfície de ataque:** gravar o resultado de cada execução em `.lastro/history/` e gerar um **portal estático** (`lastro site`): várias páginas HTML autocontidas, sem script e sem servidor, com a evolução no tempo (maturidade, risco, ameaças), a arquitetura e o modelo de ameaças atualizados, o backlog, as atestações que vencem e o playbook. Pode ser publicado como artefato do CI ou numa página interna. Os desenvolvedores continuam sem precisar fazer nada.
- **O que fica para depois, se houver demanda:** um painel interativo para decidir ameaças e registrar atestações. Ele exige servidor, login, proteção contra CSRF e controle de quem decide, ou seja, vira uma aplicação a ser protegida. Enquanto isso, a parte interativa fica com o agente no Kiro (5.4), que já conversa, propõe e pede confirmação.

## 7. Cuidados para quem continua

- Trabalhe com a pasta do LASTRO aberta como workspace. Se a pasta aberta for de uma aplicação analisada, nada deve ser escrito nela: as análises rodam em cópias ou clones.
- O repositório do kit é neutro: nada de nomes de empresas ou aplicações reais. Use "App A" e "App B".
- Rode `npm test` e `npm run catalog:validate` antes de dizer que terminou, e nunca faça commit nem push sem autorização explícita.
