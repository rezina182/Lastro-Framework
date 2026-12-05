# Roadmap

> A visão consolidada (estado atual, o que os testes reais mostraram, uso no dia a dia e a ordem dos próximos passos) está em [ESTADO-E-PLANOS.md](ESTADO-E-PLANOS.md). Este arquivo guarda o histórico item a item.

## Prioridades depois dos testes reais

Visão: o LASTRO como base do ciclo de desenvolvimento com IA, para aplicação nova (requisitos e desenho antes do código) e existente (medir, corrigir, governar). Detalhes em [ESTADO-E-PLANOS.md](ESTADO-E-PLANOS.md), seção 5.

1. Banco de falhas plantadas para medir o recall do kit a cada versão. Feito: `lastro bench` (35 falhas, 23 limpas; veja [BENCH.md](BENCH.md)). Feito depois: upload sem limite, redirecionamento aberto e SSRF, com prova assistida no código para UP-002, WEB-015 e CORE-036 (40 falhas, 29 limpas). Falta: mais variações, e seguir o valor entre funções e arquivos.
2. Sondas autenticadas com contas de teste (cookies de sessão, logout, expiração, acesso por objeto entre duas contas, CSRF), só em local ou staging. Feito: `--auth` com cookie, acesso por objeto, CSRF e logout ([SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md)). Feito depois: redirecionamento aberto em execução (WEB-015, `redirectProbes` no perfil) e prazos da sessão (AUTH-024: validade do cookie sempre, e espera real de até 30 minutos com `authProbes.idleTimeout`). Falta: AUTH-028 (acesso por campo), prazo absoluto e sessões simultâneas do AUTH-024, login federado e descoberta das rotas a partir do código.
3. Modo "corrigir": correções determinísticas numa branch própria, com teste verde e permissão antes do PR. Feito: `lastro fix` para CORE-006, CORE-010 e CORE-011, com descrição de PR ([CORRIGIR.md](CORRIGIR.md)). Feito depois: CODEOWNERS (AG-003, com `--codeowner`). Falta: dependência vulnerável, rascunho do modelo de ameaças, imagem Docker por digest, perfil automático para repositório sem `.lastro/` e abrir o PR pela CLI do GitHub depois de confirmação (fluxo AppSec para tech lead).
4. Fase de desenho: requisitos, decisões de arquitetura e testes por funcionalidade, antes do código (aplicação nova). Feito em parte: skill `lastro-requisitos`. Feito depois: decisões de arquitetura em `.lastro/decisions/` (`lastro adr`, [ADR.md](ADR.md)), que contam como prova parcial autodeclarada dos controles manuais de desenho. Falta: arquitetura-alvo por tipo de aplicação e integração com a spec do Kiro.
5. Agente do Kiro que conduz o ciclo nos fluxos "nova" e "existente" (verificar, corrigir, escrever os testes do playbook, preparar as decisões humanas) e pede permissão antes do PR. Feito: agente `lastro`, cinco skills e os hooks `lastro-publish` e `lastro-stop` ([KIRO.md](KIRO.md)). Falta: testar dentro do Kiro numa aplicação real e confirmar o campo do comando no evento do terminal.
6. Pipeline como produto: Action reutilizável, SARIF e comentário no PR. Feito: `lastro check --sarif`, a Action reutilizável `action.yml` e o comentário no PR com o que mudou desde o baseline ([PIPELINE.md](PIPELINE.md)). Falta: outros CIs (GitLab, Azure Pipelines).
7. Histórico em `.lastro/history/` e portal estático (`lastro site`) com a evolução, a arquitetura e o modelo de ameaças, com visão por papel (dev e segurança). Feito: `lastro history` e `lastro site` ([PORTAL.md](PORTAL.md)), com nota de 0 a 10 ([SCORE.md](SCORE.md)), páginas "Implementado por escopo" e "Decisões" e a história dos resultados (já feito, atenção, fazer agora, decidir) no portal e no relatório. Feito depois: o portal no CI, gerado pela Action (`portal: 'true'`) e guardado como artefato ([PIPELINE.md](PIPELINE.md#portal-como-artefato-do-job-portal)). Falta: portal de vários repositórios (`lastro app`) e histórico gravado pelo CI.
8. Revisão dos frameworks de mercado (AI-DLC, SAMM, OWASP LLM e Agentic, NIST AI RMF, ISO 42001, SLSA, Scorecard, SBOM), cada um com leitura da fonte oficial. Feito (primeira rodada): [FRAMEWORKS.md](FRAMEWORKS.md), com o mapeamento por ID, as lacunas de leitura e cinco propostas para o catálogo. Já entraram: CORE-064 (injeção de contexto em workflow), CORE-065 (proveniência do build), CORE-066 (binário gerado versionado) e o pacote `llm` (LLM-001 a LLM-010, flag `llmFeatures`), escrito depois da leitura do texto oficial do LLM Top 10 2026. Falta: o texto oficial do Agentic Top 10 2026 (para ASI07 e ASI08), a superfície própria de LLM no modelo de ameaças, ISO 42001, Lei de IA da UE e MITRE ATLAS.
9. Prova sem pessoa: transformar controle manual em prova de máquina, com a pessoa aprovando o mecanismo uma vez no PR, e não refazendo o playbook a cada prazo. Hoje são 131 manuais de 177 (sonda com contas 37, leitura do código 33, sonda simples 14, plataforma 2, processo 45). Feito: teste como prova (`--test-results`, [TESTE-COMO-PROVA.md](TESTE-COMO-PROVA.md)), com a skill `lastro-testes` e o steering `lastro-prova`. Feito depois: playbook executável (cenários em `.lastro/scenarios/` que o kit roda no staging, [CENARIOS.md](CENARIOS.md)) e o agente `lastro-qa-si` (QA de Segurança da Informação) com a skill `lastro-cenarios`. Feito depois: a prova dos cenários guardada em `.lastro/probes.json` por 30 dias, com o hash de cada cenário, e o portão do agente (AG-009) lido no GitHub com a credencial do agente ([PLATAFORMA.md](PLATAFORMA.md)); o AG-010 não tem leitura na plataforma e fica com uma pessoa. Também: detectores no código para CORE-045, CORE-028, PII-003 e CORE-049. Feito depois: políticas estruturadas em `.lastro/policies/` ([POLITICAS.md](POLITICAS.md)), com modelo e conferência com o código para 8 dos 45 de processo (CORE-023, CORE-040, CORE-043, CORE-050, PII-001, PII-002, UP-004, AUTH-026); aprovada num PR por outra pessoa, vale como prova parcial. Feito depois: detector de antiautomação nas rotas sensíveis alcançáveis sem login (WEB-017, lição L-B21). Próximos: detector de eventos de segurança registrados (CORE-025), sonda em volume do WEB-017 no staging e mais modelos de política (CORE-054, AUTH-015, PII-004, RT-002).

## Ajustes vindos do teste completo no App B (feitos; falta repetir a rodada completa no App B)

1. **Ameaça por ameaça no portal.** Feito: na aba Desenho e no relatório, cada ameaça abre com a pergunta do STRIDE, os controles ligados com o estado e o porquê, o que a deixa exposta ou sem prova e a decisão registrada (dono, validade e motivo). A tabela leva ao detalhe.
2. **Calibrar o estado "exposta".** Feito: só expõe a ameaça o achado médio ou maior, fora de arquivo de teste e sem risco aceito. Achado só em teste conta como passou; achado baixo ou com risco aceito deixa a ameaça sem prova. (A supressão justificada com `lastro-ignore` já tirava o achado.)
3. **Explicar as decisões na tela.** Feito: o modelo de ameaças (portal e relatório) explica cada decisão com o que muda e o que não muda: `mitigate` é o compromisso de tratar, não o estado "mitigada"; `accept` exige motivo, dono e validade; `not_applicable` exige motivo. As decisões para agora da Priorização seguem o mesmo padrão.
   - Regra de linguagem para toda a interface (portal): para cada ação pedida ao usuário, dizer em palavras simples o que ela significa, o que muda quando ele confirma e o que **não** muda. Exemplo validado com o dono do App B: "mitigate é o compromisso de tratar; a ameaça só fica mitigada quando os controles tiverem prova". Usar esse padrão nas abas de decisão, priorização e correção.
4. **Markdown do modelo de ameaças.** Feito: com `--write` e `--out` na mesma execução, o kit grava primeiro e o Markdown descreve o modelo gravado.
5. **AUTH-044 seguir middleware entre arquivos.** Feito: a descoberta lê montagens em várias linhas e o middleware que a montagem injeta na fábrica de rotas (`app.use('/api', criarRotas(pool, { antesUpload: [sessao] }))`, usado na rota como `...antesUpload`). Vale só se todas as montagens da fábrica passam autenticação naquele nome, e só se o nome é parâmetro de uma função do arquivo das rotas.
6. **CORE-012 e `.lastro/` fora do Git.** Feito: o achado diz que o arquivo existe mas está fora do Git, e como versioná-lo.
7. **Hook `lastro-stop` fora do repositório do kit.** Feito: o `lastro adapter kiro` avisa quando `LASTRO_CLI` não está definida e mostra o comando para Windows, macOS e Linux.
8. **Rodadas seguidas e o limitador do app.** Feito: o login recusado com HTTP 429 deixa a rodada inconclusiva com o motivo (limitador do app) e o que fazer: esperar a janela, reiniciar o app de teste e rodar `--active` e `--auth` em rodadas separadas ([SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md)).
9. **Repetir uma vez quando a rota da sonda autenticada esgota o tempo.** Feito: sem resposta na rota `protected`, a sonda espera 5 segundos e tenta de novo; falhando outra vez, continua inconclusiva.
10. **Backlog com prioridade que separa o real do ruído.** Feito: achado só em arquivo de teste vai para P3, com a nota "não afeta a aplicação no ar"; controle que a máquina já testou em parte desce um nível na verificação; falha real não desce. O falso positivo justificado com `lastro-ignore` ou risco aceito já ficava fora.
11. **Guardar a última prova das sondas, com data.** Feito: `.lastro/probes.json` ([SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md#prova-guardada-das-sondas)). A rodada com `--url` grava; a que não mede (sem `--url`, `--active` ou `--auth`) usa a última medida por até 30 dias, com a data na nota do controle. Falha guardada volta como falha; sonda autenticada que passou continua só prova parcial; `--fresh` ignora a prova guardada.

## Próximo (v0.2)

- Adaptador Kiro: steering por tipo de arquivo, hooks que falham fechado (sem rede) e skills de threat model e de adoção.
- Ferramenta de conferência de IDs de referência contra as fontes oficiais (ASVS CSV, SSDF), executada no CI.
- Tradução da documentação para inglês.
- Classificação do ASVS por capítulo (meta: L2). Feito: os 17 capítulos até L2. Próximos: os 92 requisitos exclusivos do L3 e a promoção de controles `partial` a `full`. Cada requisito diz se o controle o cobre por inteiro ou em parte, com a prova.
- Revisão independente da classificação de V6 e V7 (contexto separado de quem escreveu) e, quando possível, trocar controles manuais por testes automatizados de comportamento.
- Escopos por assunto, steering e hook de confirmação do Kiro: feito (`lastro scope`, `lastro adapter kiro`). Falta: bloquear (e não só perguntar) por hook, o que depende do formato de cada versão do Kiro e de teste dentro do Kiro.
- Modelo de ameaças de sistemas com vários repositórios: feito (`.lastro/system.json` e `lastro app`, com papéis identificados pelo código). Falta: clonar os repositórios de uma organização com credencial somente leitura e consentimento (hoje a pessoa clona), ler fluxos de Docker Compose, Terraform e Kubernetes, modelo de ameaças gravado por aplicação (hoje a decisão é por repositório) e ligar rotas a middleware em outros frameworks.
- Arquitetura e modelo vivo. Feito: desenho com módulos de rotas, defesas, tabelas e jobs do CI, fluxos numerados, e assinatura da superfície que avisa quando o código muda depois da revisão. Falta: montagem em várias linhas, mais frameworks (Fastify, NestJS, Flask, FastAPI), lista de rotas públicas por desenho declarada no perfil.
- Threat model estruturado. Feito: rascunho assistido (`lastro threat-model`), decisões em `.lastro/threat-model.json`, CORE-012 exigindo revisão, probabilidade alimentando o risco e prioridade dos tickets. Falta: fluxo de dados e fronteiras de confiança por diagrama, ligação de rota ao middleware aplicado na montagem do roteador (por framework, começando pelo Express) e skill do Kiro que conduz a revisão com a pessoa.
- Autoaplicação completa: atestações e backlog do próprio repositório.

## Verificações automáticas (em andamento)

1. Feito: amostragem de várias respostas nas sondas de cabeçalho.
2. Feito: trava das verificações dinâmicas (aviso, staging confirmado, intervalo e teto de requisições).
3. Feito: varreduras estáticas de SQL por concatenação, aleatoriedade e hash fracos e segredos no código (V1, V11 e V13). Rodam em cada PR e não tocam a aplicação. Fica de fora a detecção de rotas sem checagem de autorização (V8): ela depende do framework e uma heurística de texto genérica daria falsa sensação de segurança. Entra como análise por framework (começando pelo Express), ou não entra.
4. Aplicar o kit em um app real e comparar com o que o ASVS já corrigiu nele.
5. Opcional: sonda de TLS e outras sondas dinâmicas, sempre atrás da mesma trava das ativas e nunca automáticas. Só se houver demanda real.

## Depois

- Exportar regras no formato do Project CodeGuard.
- Análise de outros CIs (GitLab, Azure Pipelines, CircleCI).
- Pacote de SBOM por release e verificação do artefato.
- Verificações de código mais precisas (análise sintática em vez de padrão de texto) para JavaScript.
- Pacote de containers e infraestrutura como código.

## Pendências de pesquisa

Veja as lacunas de leitura em [RESEARCH-REGISTER.md](RESEARCH-REGISTER.md).
