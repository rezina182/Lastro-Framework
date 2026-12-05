# LASTRO

**Segurança com prova para quem desenvolve com IA.**

O LASTRO é um kit que acompanha a aplicação do primeiro requisito até a produção e responde, com evidência, a uma pergunta simples: **o que já está provado que é seguro, o que falha e o que ninguém conferiu?**

Ele não pede que você confie no código gerado pela IA, nem no próprio LASTRO. Tudo que ele afirma vem de uma prova: uma verificação da máquina que roda a cada execução, ou o teste de uma pessoa, registrado com nome e prazo de validade. O que não tem prova aparece como "sem prova", nunca como aprovado.

> Status: v0.1.0, pré-lançamento. Documentação em português do Brasil. A página de apresentação está em [docs/index.html](docs/index.html).

## Por que existe

Com IA, o código sai mais rápido do que a revisão consegue acompanhar. O agente escreve a rota, o login e a consulta ao banco, e os erros de sempre voltam: TLS desligado, SQL montado com texto, senha fixa no código, cookie sem proteção, ação do CI que qualquer um pode trocar. Instrução em texto ("não faça isso") ajuda, mas não garante nada.

O LASTRO parte de uma regra: **o que obriga fica fora do modelo**. A IA é orientada por regras e skills, e quem garante é verificação determinística: hooks no editor, o portão no CI e a prova registrada.

## O que ele faz, fase por fase

O LASTRO trabalha em fases. Cada fase responde uma pergunta. Numa aplicação nova, o ciclo começa no desenho e na construção; numa existente, no desenho e no diagnóstico. Depois do dashboard, o ciclo recomeça a cada versão.

| Fase | Pergunta que responde | Comando principal |
|---|---|---|
| 0. Apresentação | O que é o LASTRO e como usar | esta página e a [apresentação](docs/index.html) |
| 1. Desenho | Como a aplicação é: arquitetura, mapa para produto e negócio, modelo de ameaças | `lastro init`, `lastro threat-model` |
| 2. Construção | Como fazer certo desde o início, ou refazer, em cada escopo | `lastro scope auth` |
| 3. Diagnóstico | O que a aplicação faz bem, o que não faz e o que falta provar | `lastro check`, `lastro gaps` |
| 4. Priorização | O que fazer primeiro, e por quê | `lastro backlog`, `lastro report` |
| 5. Correção automática | O que a máquina corrige numa branch própria, para o responsável aceitar no PR | `lastro fix` |
| 6. Validação humana | O que uma pessoa precisa conferir, com o roteiro e a atestação pronta | `lastro playbook` |
| 7. Limites do LASTRO | O que o kit ainda não cobre nesta aplicação, e o que resolveria | `lastro gaps`, `lastro bench` |
| 8. Dashboard | A Nota SSDLC (o ciclo seguro, no que foi comprovado), o que fazer por risco e a evolução | `lastro site`, `lastro history` |

`lastro fases` mostra as fases no terminal e `lastro fases N` o detalhe de uma, com o que ainda falta construir nela. A descrição completa está em [docs/FASES.md](docs/FASES.md).

## Em números

| | |
|---|---|
| Controles no catálogo | 177, em 9 escopos (base, web, autenticação, dados pessoais, tempo real, upload, ativos de mídia, agente de código, aplicação com LLM) |
| Verificações automáticas | 46 |
| Lições de origem | 66, de quatro aplicações reais e de pesquisa: cada controle diz de onde veio |
| Requisitos do ASVS 5.0 | os 345 estão mapeados; os 253 até o nível 2 têm controle no catálogo |
| Falhas plantadas detectadas no banco de testes | 43 de 47, sem nenhum falso positivo nas aplicações limpas |
| Dependências para instalar | 0 (só Node 22 ou mais novo) |
| Peças para a IA | 2 agentes, 8 skills, 9 arquivos de steering e 3 hooks |

## Começar em cinco minutos

Requer Node 22 ou mais novo. Nada para instalar.

```bash
# dentro do projeto que você quer verificar
node /caminho/para/lastro/verifier/bin/lastro.js init     # perfil derivado do código; revise e responda às perguntas
node /caminho/para/lastro/verifier/bin/lastro.js check    # o veredito e a nota de 0 a 10
node /caminho/para/lastro/verifier/bin/lastro.js gaps     # por que a nota está assim e como provar cada controle
node /caminho/para/lastro/verifier/bin/lastro.js site --out ../portal   # o portal, para abrir no navegador
```

Códigos de saída do `check`: `0` aprovado, `1` falha, `2` incompleto, `3` erro de uso ou configuração. No CI, o portão bloqueia só achado **novo** de gravidade alta ou crítica; a dívida antiga vira ticket.

## Com IA: agente, skills, steering e hooks

O LASTRO funciona com qualquer ferramenta. Para o [Kiro](https://kiro.dev), o adaptador instala tudo de uma vez:

```bash
node /caminho/para/lastro/verifier/bin/lastro.js adapter kiro            # mostra o que seria criado
node /caminho/para/lastro/verifier/bin/lastro.js adapter kiro --write    # cria em .kiro/ (nunca sobrescreve)
```

Depois, escolha o agente **lastro** no seletor de agentes do chat.

| Peça | Quantas | Para que serve |
|---|---|---|
| Agente `lastro` | 1 | Pergunta se a aplicação é nova ou existente. Na nova, entrega requisitos, ameaças e testes **antes** do código. Na existente, mede, corrige, prova e sobe o PR quando você deixa. Nunca faz merge nem push na branch principal |
| Agente `lastro-qa-si` | 1 | QA de SI (Segurança da Informação): pega os controles manuais sem prova de um tema, transforma cada playbook em teste marcado ou cenário executável, roda no staging com aviso, manda o que falha para correção e prepara um PR por tema |
| Skills | 8 | `lastro-requisitos` (antes de uma funcionalidade nova), `lastro-processo` (confirmar se o processo é AI-DLC, assistido ou sem IA), `lastro-triagem` (ler o resultado e montar o plano), `lastro-corrigir` (correção numa branch), `lastro-testes` (controle manual vira teste marcado, aceito como prova), `lastro-cenarios` (playbook vira cenário que o kit executa no staging), `lastro-atestar` (atestação e validação por outra pessoa), `lastro-pr` (descrição do PR para o revisor) |
| Steering | 9 | As regras que valem sempre (rodar o `check` antes de terminar, nunca atestar nem aceitar risco sozinho, não desligar TLS) e as de cada assunto, carregadas quando o arquivo aberto é de autenticação, dados, web, upload, tempo real, LLM ou teste (teste como prova), mais a condução da revisão de ameaças |
| Hooks | 3 | `lastro-protect` pede confirmação antes de mexer nas decisões em `.lastro/`; `lastro-publish` pede a sua confirmação antes do push da branch de trabalho e do PR, e **bloqueia** push na branch principal, force push, merge e publicação; `lastro-stop` roda o `check` quando o agente termina e pede para tratar achado novo grave |

O agente prepara e sobe o PR quando você deixa; quem aceita o PR é você. Detalhes em [docs/KIRO.md](docs/KIRO.md).

## O portal

`lastro site --out ../portal` gera o portal em HTML, sem script e sem servidor, com uma aba por fase:

- **Apresentação:** o portal abre na página de apresentação do LASTRO. O botão do topo, "Abrir a interface de" e o nome da aplicação, leva à interface da aplicação, que começa pelo Dashboard.
- **Dashboard:** a Nota SSDLC com o comprovado, por fase e por escopo, o que fazer do maior risco para o menor, um cartão por fase, a evolução e o que exportar.
- **1 Desenho:** o mapa da aplicação para produto e negócio (quem usa, as áreas, os dados e o que uma mudança afeta) e o modelo de ameaças.
- **2 Construção:** os requisitos de cada escopo, com o que fazer e como a prova vai ser feita.
- **3 Diagnóstico:** sumário executivo, nota por escopo e por fase, e cada controle com a situação.
- **4 Priorização:** o que fazer primeiro, por que importa e o que cabe ao dev e à segurança.
- **5 Correção:** o que o kit corrige numa branch para alguém aceitar no PR, e o que pede código.
- **6 Validação:** os testes manuais ligados ao playbook e as decisões registradas.
- **7 Limites:** o que o kit não mediu, o que você resolve hoje e o que o kit precisa evoluir, com o peso que cada evolução destravaria (também em `lastro limites`).
- **8 Painel:** indicadores, as notas por dimensão (segurança, qualidade, boas práticas, maturidade do SSDLC e conformidade), evolução, histórico e exportação em CSV.
- **Referências:** as fases, o glossário (sonda, CODEOWNERS, playbook...) e as fontes oficiais.

O relatório técnico e o playbook completos ficam à direita, na faixa do topo.

Para compartilhar fora do time, `--redact "Empresa,Produto"` troca os nomes por `[omitido]`. Veja [docs/PORTAL.md](docs/PORTAL.md).

## Como ele aprende

Cada aplicação que passa pelo LASTRO deixa lições. O que a aplicação errou, o que o kit errou e o que o ambiente impediu de testar viram lições no catálogo, ligadas aos controles que elas justificam, e, quando dá, viram verificação automática com teste. Foi assim que nasceram, por exemplo, a verificação de senha fixa nas contas criadas e a calibragem do CSRF pelo `SameSite` do cookie. O ciclo está em [CONTRIBUTING.md](CONTRIBUTING.md).

## Regras que não mudam

- **Sem prova não é aprovado.** Controle sem evidência fica "sem prova" e conta zero na nota.
- **Erro vira "sem prova", nunca "passou".**
- **Teste manual exige atestação** com responsável e validade de até 366 dias. Vencida, volta a ser "sem prova".
- **Risco aceito exige dono, aprovador, justificativa e validade.**
- **Decisão é de uma pessoa.** O agente propõe a atestação, o risco aceito ou a decisão de ameaça; uma pessoa confirma.
- **Sondas na aplicação só em local ou staging.** As ativas e as autenticadas pedem confirmação explícita (`--confirm-non-production`), e as duas são recusadas contra a URL de produção do perfil.

## Tudo que o kit faz

| Fase | Assunto | Comando | Documento |
|---|---|---|---|
| 1 | Modelo de ameaças assistido (STRIDE e fluxo de dados) | `lastro threat-model` | [THREAT-MODEL-ASSISTIDO.md](docs/THREAT-MODEL-ASSISTIDO.md) |
| 1 | Aplicação com vários repositórios | `lastro app` | [APLICACAO.md](docs/APLICACAO.md) |
| 2 | Controles de um assunto | `lastro scope auth` | [KIRO.md](docs/KIRO.md) |
| 3 | Nota de 0 a 10 e por que ela está assim | `lastro check`, `lastro gaps` | [SCORE.md](docs/SCORE.md) |
| 3 | Sondas HTTP passivas, ativas e autenticadas (duas contas de teste) | `lastro check --url ... [--active] [--auth]` | [SONDAS-AUTENTICADAS.md](docs/SONDAS-AUTENTICADAS.md) |
| 3 | Cobertura do ASVS 5.0 | `lastro asvs` | [ARCHITECTURE.md](ARCHITECTURE.md) |
| 4 | Análise de risco (probabilidade x impacto, pilares, CWE, LGPD) | `lastro report` | [RISCO.md](docs/RISCO.md) |
| 4 | Tickets P0 a P3 e dívida conhecida | `lastro backlog`, `lastro baseline` | [ADOPTION.md](docs/ADOPTION.md) |
| 5 | Correção previsível numa branch | `lastro fix` | [CORRIGIR.md](docs/CORRIGIR.md) |
| 6 | Roteiro dos testes manuais | `lastro playbook` | [PLAYBOOK.md](docs/PLAYBOOK.md) |
| 7 | Medir o próprio kit | `lastro bench` | [BENCH.md](docs/BENCH.md) |
| 8 | Portal e histórico | `lastro site`, `lastro history` | [PORTAL.md](docs/PORTAL.md) |

O estado atual, o que os testes em aplicações reais mostraram e os próximos passos estão em [docs/ESTADO-E-PLANOS.md](docs/ESTADO-E-PLANOS.md). Siglas e estados estão no [glossário](docs/GLOSSARIO.md).

## Limites

- As verificações de código são varreduras por padrão de texto. Elas acham o comum e não substituem revisão nem análise estática completa.
- A v0.1 lê workflows do GitHub Actions. Outros CIs ficam "sem prova" até alguém atestar.
- A maior parte do catálogo ainda é teste manual: o kit entrega o roteiro, a prova parcial da máquina quando consegue e o registro com validade.
- Alinhado ao ASVS, ao NIST SSDF e aos guias da OpenSSF não é o mesmo que em conformidade com eles. O LASTRO não certifica nada. A nota mede evidência, não segurança.

## O que está no repositório

| Pasta | Conteúdo |
|---|---|
| `catalog/` | Escopos, lições, controles e os mapas de risco e do ASVS, em JSON |
| `verifier/` | O verificador, a linha de comando e os testes |
| `adapters/kiro/` | Agente, skills, steering e hooks que o `lastro adapter kiro` instala |
| `fixtures/planted/` | Falhas plantadas do `lastro bench` (código vulnerável de propósito; nunca use como modelo) |
| `docs/` | Documentação e a página de apresentação (`docs/index.html`) |
| `.lastro/` | O LASTRO aplicado a ele mesmo |

## Testes

```bash
npm test
npm run catalog:validate
npm run check
```

## Licença

- Código: [Apache-2.0](LICENSE).
- Documentação: CC BY 4.0, conforme o arquivo [NOTICE](NOTICE).

Copyright 2026 Renato do Nascimento Junior.
