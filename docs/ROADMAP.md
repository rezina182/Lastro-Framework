# Roadmap

> A visão consolidada (estado atual, o que os testes reais mostraram, uso no dia a dia e a ordem dos próximos passos) está em [ESTADO-E-PLANOS.md](ESTADO-E-PLANOS.md). Este arquivo guarda o histórico item a item.

## Prioridades depois dos testes reais

Visão: o LASTRO como base do ciclo de desenvolvimento com IA, para aplicação nova (requisitos e desenho antes do código) e existente (medir, corrigir, governar). Detalhes em [ESTADO-E-PLANOS.md](ESTADO-E-PLANOS.md), seção 5.

1. Banco de falhas plantadas para medir o recall do kit a cada versão. Feito: `lastro bench` (35 falhas, 23 limpas; veja [BENCH.md](BENCH.md)). Falta: mais variações e falhas de upload, redirecionamento e SSRF.
2. Sondas autenticadas com contas de teste (cookies de sessão, logout, expiração, acesso por objeto entre duas contas, CSRF), só em local ou staging. Feito: `--auth` com cookie, acesso por objeto, CSRF e logout ([SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md)). Falta: AUTH-028 (acesso por campo), AUTH-024 (expiração), login federado e descoberta das rotas a partir do código.
3. Modo "corrigir": correções determinísticas numa branch própria, com teste verde e permissão antes do PR. Feito: `lastro fix` para CORE-006, CORE-010 e CORE-011, com descrição de PR ([CORRIGIR.md](CORRIGIR.md)). Falta: CODEOWNERS, dependência vulnerável, rascunho do modelo de ameaças, imagem Docker por digest, perfil automático para repositório sem `.lastro/` e abrir o PR pela CLI do GitHub depois de confirmação (fluxo AppSec para tech lead).
4. Fase de desenho: requisitos, decisões de arquitetura e testes por funcionalidade, antes do código (aplicação nova). Feito em parte: skill `lastro-requisitos`. Falta: ADR registrado em `.lastro/`, arquitetura-alvo por tipo de aplicação e integração com a spec do Kiro.
5. Agente do Kiro que conduz o ciclo nos fluxos "nova" e "existente" (verificar, corrigir, escrever os testes do playbook, preparar as decisões humanas) e pede permissão antes do PR. Feito: agente `lastro`, cinco skills e os hooks `lastro-publish` e `lastro-stop` ([KIRO.md](KIRO.md)). Falta: testar dentro do Kiro numa aplicação real e confirmar o campo do comando no evento do terminal.
6. Pipeline como produto: Action reutilizável, SARIF e comentário no PR.
7. Histórico em `.lastro/history/` e portal estático (`lastro site`) com a evolução, a arquitetura e o modelo de ameaças, com visão por papel (dev e segurança). Feito: `lastro history` e `lastro site` ([PORTAL.md](PORTAL.md)), com nota de 0 a 10 ([SCORE.md](SCORE.md)), páginas "Implementado por escopo" e "Decisões" e a história dos resultados (já feito, atenção, fazer agora, decidir) no portal e no relatório. Falta: portal de vários repositórios (`lastro app`) e job de exemplo no CI.
8. Revisão dos frameworks de mercado (AI-DLC, SAMM, OWASP LLM e Agentic, NIST AI RMF, ISO 42001, SLSA, Scorecard, SBOM), cada um com leitura da fonte oficial.

## Ajustes vindos do teste completo no App B (a fazer)

1. **Ameaça por ameaça no portal.** Na aba Desenho, cada ameaça com a pergunta do STRIDE, os controles ligados (com o estado de cada um), o que a deixa exposta ou sem prova e a decisão registrada. Hoje o portal só traz uma linha por ameaça, e o detalhe fica escondido no relatório.
2. **Calibrar o estado "exposta".** Achado de gravidade baixa só em arquivo de teste e achado com supressão justificada não deveriam expor uma ameaça. No App B, as 10 ameaças expostas vinham só de falso positivo (AUTH-044 e CORE-059) e de achados em `tests/`.
3. **Explicar as decisões na tela.** Mostrar junto do modelo o que significa cada decisão: `mitigate` é o compromisso de tratar, não o estado "mitigada"; `accept` exige motivo, dono e validade; `not_applicable` exige motivo.
   - Regra de linguagem para toda a interface (portal): para cada ação pedida ao usuário, dizer em palavras simples o que ela significa, o que muda quando ele confirma e o que **não** muda. Exemplo validado com o dono do App B: "mitigate é o compromisso de tratar; a ameaça só fica mitigada quando os controles tiverem prova". Usar esse padrão nas abas de decisão, priorização e correção.
4. **Markdown do modelo de ameaças.** O arquivo gerado com `--out` diz "rascunho não gravado" mesmo quando o `--write` gravou o `.lastro/threat-model.json` na mesma execução.
5. **AUTH-044 seguir middleware entre arquivos.** Feito: a descoberta lê montagens em várias linhas e o middleware que a montagem injeta na fábrica de rotas (`app.use('/api', criarRotas(pool, { antesUpload: [sessao] }))`, usado na rota como `...antesUpload`). Vale só se todas as montagens da fábrica passam autenticação naquele nome, e só se o nome é parâmetro de uma função do arquivo das rotas.
6. **CORE-012 e `.lastro/` fora do Git.** Quando `.lastro/` está ignorado, o kit não vê o `threat-model.json` e diz "nenhum threat model". A mensagem deveria apontar que o arquivo existe mas não está versionado.
7. **Hook `lastro-stop` fora do repositório do kit.** Sem `LASTRO_CLI`, o hook sai sem fazer nada e sem avisar. O adaptador deveria explicar como configurar a variável ao instalar.
8. **Rodadas seguidas e o limitador do app.** Sondas ativas repetidas acumulam falhas por IP no limitador da aplicação, e a rodada seguinte fica inconclusiva (HTTP 429 no login das contas de teste). Documentar a espera entre rodadas e mostrar no relatório quando a inconclusão veio de 429.
9. **Repetir uma vez quando a rota da sonda autenticada esgota o tempo.** No staging do App B (hospedagem que demora a responder), a rota `protected` não respondeu a tempo em 2 de 4 rodadas, e todas as sondas autenticadas ficaram inconclusivas. Uma nova tentativa, com espera, evitaria perder a rodada inteira; o resultado continua inconclusivo se falhar de novo.
10. **Backlog com prioridade que separa o real do ruído.** O `lastro backlog` marcou como P0 dezenas de controles, inclusive falsos positivos e achados só em `tests/`. A prioridade deveria pesar o tipo de achado (real, teste, falso positivo justificado) e o que as sondas já testaram.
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
- Saída SARIF para integrar a painéis de segurança.

## Pendências de pesquisa

Veja as lacunas de leitura em [RESEARCH-REGISTER.md](RESEARCH-REGISTER.md).
