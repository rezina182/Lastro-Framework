# As fases do LASTRO

O LASTRO organiza o desenvolvimento seguro em fases. Cada fase responde uma pergunta, tem os seus comandos e uma parte do portal. Vale tanto para aplicação nova (o ciclo começa no desenho e na construção) quanto para aplicação existente (o ciclo começa no desenho e no diagnóstico). Depois do dashboard, o ciclo recomeça a cada versão.

```bash
lastro fases      # as nove fases em resumo
lastro fases 3    # o detalhe de uma fase: o que faz, comandos, páginas do portal e o que ainda falta
```

No portal, cada fase de 1 a 8 é uma aba, com os números da aplicação naquela fase, o que o kit faz, os comandos e o que ainda falta. A fase 0 é a página de apresentação, por onde o portal abre, com o link para a interface da aplicação; a interface começa no Dashboard, que traz um cartão por fase; a aba Referências traz o glossário.

Situação de cada fase: **pronta** quer dizer que funciona de ponta a ponta; **parcial** quer dizer que funciona, com o que falta listado. A lista abaixo e a da CLI vêm da mesma fonte (`verifier/src/phases.js`), e um teste confere que as duas andam juntas.

| Fase | Pergunta | Situação |
|---|---|---|
| 0. Apresentação | O que é o LASTRO, para que serve e como usar | pronta |
| 1. Desenho | Como a aplicação é, e como deveria ser | parcial |
| 2. Construção | Como fazer certo desde o início, ou refazer | parcial |
| 3. Diagnóstico | O que a aplicação faz bem, o que não faz e o que falta provar | parcial |
| 4. Priorização | O que fazer primeiro, e por quê | parcial |
| 5. Correção automática | O que a máquina já corrige, para alguém aceitar no PR | parcial |
| 6. Validação humana | O que uma pessoa precisa conferir, e como | parcial |
| 7. Limites do LASTRO | O que o kit ainda não cobre nesta aplicação | parcial |
| 8. Dashboard | Quão aderente ao ciclo seguro está a aplicação, com quanta prova, e o que fazer primeiro | parcial |

## Fase 0. Apresentação

A [página de apresentação](index.html) e o [README](../README.md): o problema, os passos, os números do kit e como começar.

## Fase 1. Desenho

O kit lê o código, sem executar nada, e mostra como a aplicação é:

- rotas, áreas, dados, defesas, serviços externos e jobs do CI (`lastro init` deriva o perfil daí);
- a arquitetura com as fronteiras de confiança e o fluxo de dados (no relatório);
- o **mapa da aplicação** para produto e negócio: quem usa, as áreas, os dados e o impacto de uma mudança (aba Desenho, `desenho.html`);
- a **jornada do usuário**: as páginas, para onde cada uma leva, quem vê cada uma e que área da API ela chama;
- a aplicação **em camadas**: interface, API, serviços, dados, infraestrutura, CI e serviços externos, com onde cada uma aparece no código;
- o rascunho do **modelo de ameaças** (STRIDE por superfície), que uma pessoa revisa e decide (`lastro threat-model`).

A jornada lê as páginas do Next.js (App e Pages Router), o HTML estático em `public/`, `static/` ou na raiz (seguindo os scripts locais que cada página carrega), e as rotas do React Router e do Vue Router. Ela também reconhece a página que o Express serve em outro endereço (`sendFile`) e os redirecionamentos. Uma página "vê" o login quando confere a sessão (no servidor, num guarda de rota, ou perguntando à API quem está logado). Consulta e âncora dos links nunca entram, para um token na URL não chegar ao relatório.

Aplicação com vários repositórios: `lastro app`. **Falta:** a jornada de outros frameworks de interface (Angular, SvelteKit, Nuxt, páginas renderizadas pelo servidor) e de menus montados por dados; e ligar cada controle e cada ameaça à camada que ele protege.

## Fase 2. Construção

Antes de escrever uma funcionalidade, `lastro scope <assunto>` lista os requisitos do escopo (autenticação, dados, web, upload, tempo real...). No Kiro, a skill `lastro-requisitos` entrega as decisões de arquitetura, as ameaças e os testes que provam cada requisito, e o steering de cada assunto orienta o agente enquanto ele escreve. **Falta:** modelos de boas práticas prontos por escopo, um escopo de infraestrutura e um de aplicação que usa LLM.

## Fase 3. Diagnóstico

`lastro check` verifica o repositório e, em local ou staging, a aplicação rodando: sondas passivas, ativas (`--active`) e com duas contas de teste (`--auth`). `lastro gaps` explica por que a nota está assim e o caminho de prova de cada controle; `lastro asvs --state` mede a cobertura do ASVS 5.0. No portal: análise completa, implementado por escopo e relatório. **Falta:** separar qualidade (testes integrados e demais testes) de segurança no resultado.

## Fase 4. Priorização

A análise de risco (probabilidade x impacto, pilares, CWE e LGPD), a lista de controles que exigem ação em ordem de prioridade e as decisões para agora. `lastro backlog` gera os tickets P0 a P3, e `lastro baseline` registra a dívida conhecida. **Falta:** uma ordem única que junte risco, esforço e bloqueio.

## Fase 5. Correção automática

`lastro fix` gera as correções previsíveis numa branch própria (`lastro/fix-...`), roda os testes do projeto (`--run-tests`) e desfaz tudo se eles falharem, e prepara a descrição do PR (`--pr-body`). O responsável revisa e aceita o PR; o kit nunca faz push nem abre PR. No Kiro, a skill `lastro-testes` transforma controles do playbook em testes automatizados no projeto. Veja [CORRIGIR.md](CORRIGIR.md). **Falta:** mais correções de qualidade e documentação, e gerar os testes integrados que faltam.

## Fase 6. Validação humana

O que a máquina não prova sozinha vira roteiro: `lastro playbook` traz o passo a passo, o que a máquina já testou e a atestação pronta para registrar. As decisões (atestações com prazo, riscos aceitos, decisões de ameaça) ficam no registro de decisões. Com o tempo, cada item do playbook que dá para automatizar vira sonda ou teste e sai daqui. **Falta:** cada item como tarefa com dono e prazo.

## Fase 7. Limites do LASTRO

O que o kit não mediu nesta aplicação, e por quê: verificação automática que não rodou, sonda sem rota para testar e controle manual que a máquina ainda não testa, agrupado pelo caminho que poderia prová-lo. Nada disso conta como aprovado. Cada linha é candidata à evolução do kit, e as lições de cada aplicação ([CONTRIBUTING.md](../CONTRIBUTING.md)) alimentam o catálogo. `lastro bench` mede a efetividade do kit.

O relatório próprio (`lastro limites`, ou `--out limites.md`, e a aba Limites) separa o que não foi medido em quatro partes:

1. **O que você resolve hoje, sem mudar o kit:** rodar com `--url`, `--active` ou `--auth` (só em local ou staging) e declarar no perfil as rotas que as sondas precisam.
2. **O que o kit precisa evoluir:** os controles manuais que a máquina ainda não testa, agrupados pela evolução que os provaria (sondas novas, sondas com duas contas, leituras do código, configuração da plataforma), com o peso de nota que cada evolução destravaria. É a fila de evolução do LASTRO.
3. **O que fica com uma pessoa:** processo, documento e teste que nenhuma máquina faz, mais os que a máquina já testa em parte e os que provavelmente não se aplicam.
4. **Limites de leitura nesta aplicação:** rotas sem autenticação vista, dados sem área ligada, páginas sem caminho, framework que o kit não lê, infraestrutura e CI fora do repositório.

**Falta:** juntar os limites de várias aplicações numa fila única de evolução do kit, e acompanhar no histórico quanto do peso cada evolução já destravou.

## Fase 8. Dashboard

A **Nota SSDLC** de 0 a 10: o quanto a aplicação segue o ciclo de desenvolvimento seguro, fase por fase e por escopo, no que foi comprovado, sempre junto do **comprovado** (quanto o LASTRO provou) e da meta pelo risco da aplicação. Abaixo, a fila do que fazer, do maior risco para o menor: corrigir o que falha, comprovar o que falta (automação ou playbook) e criar as práticas que faltam no ciclo. No portal, o Dashboard (`dashboard.html`) é a primeira página da interface da aplicação: a apresentação leva a ele. A evolução vem do histórico (`lastro history --write`) e o relatório se exporta com `lastro report`. O alcance do LASTRO (o quanto o kit provou do catálogo) fica na fase 7. Veja [PORTAL.md](PORTAL.md) e [SCORE.md](SCORE.md).

As notas também saem **separadas por dimensão**, para cada público ler a sua:

| Dimensão | Como é calculada |
|---|---|
| Segurança | A mesma conta da nota geral, só com os controles de segurança do catálogo, com o teto dos bloqueantes de segurança. |
| Qualidade (QA) | A mesma conta, só com os controles de qualidade. Os fatos de engenharia (testes, lint, CI) aparecem no relatório e não entram em nota. |
| Boas práticas | A mesma conta, só com os controles de boa prática. |
| Maturidade do SSDLC | A Nota SSDLC: média das fases do ciclo no que foi comprovado, para uma fase fraca não se esconder atrás de uma forte. |
| Conformidade com o catálogo | Controles verificados sobre os aplicáveis, em contagem simples, e os requisitos do ASVS nível 2 verificados. |

Exportação: `lastro report --format csv --out controles.csv` dá um controle por linha (escopo, natureza, gravidade, estado, se bloqueia, como foi provado e o achado), separado por ponto e vírgula e com proteção contra fórmula nas células. O portal grava junto `controles.csv` e `notas.csv`. Para PDF, imprima o relatório ou o Dashboard no navegador ("Salvar como PDF"). **Falta:** PDF gerado pelo próprio kit, a nota de QA contar também os testes do projeto e a evolução de cada dimensão no histórico.

## Valem para todas as fases

- **Glossário e referências:** a aba Referências do portal (`referencias.html`), [GLOSSARIO.md](GLOSSARIO.md) e a legenda de cada relatório.
- **Atualização das normas:** `lastro asvs verify` e `sync` conferem e regeneram o mapa do ASVS a partir do CSV oficial. Falta conferir novas versões do OWASP Top 10, do Top 10 para LLM, do SSDF e afins, e preparar a atualização do catálogo para uma pessoa revisar. O kit nunca muda o catálogo sozinho.
- **Base de conhecimento:** as lições de cada aplicação ligadas aos controles, e o banco de falhas plantadas.
- **Adaptadores:** agente, skills, steering e hooks para o Kiro. Falta para outras ferramentas de IA e um modo sem IA (só CLI e CI).
- **Governança:** atestações com prazo, riscos aceitos com dono e validade, e quem decidiu cada ameaça.
