# Frameworks de mercado e o LASTRO

Revisão do item 8 do roadmap (5.9 em [ESTADO-E-PLANOS.md](ESTADO-E-PLANOS.md)): o que cada framework cobre, onde o catálogo do LASTRO já toca, o que falta e o que vale propor. Os padrões são citados só por ID e link, com texto próprio. "Alinhado a" nunca quer dizer "em conformidade com".

Data da revisão: dezembro de 2026. A profundidade de leitura de cada fonte está em [RESEARCH-REGISTER.md](RESEARCH-REGISTER.md).

## Resumo

| Framework | Fonte lida | O que o LASTRO já toca | Lacuna principal |
|---|---|---|---|
| [OWASP Top 10 for LLM Applications 2026](https://github.com/GenAI-Security-Project/GenAI-LLM-Top10) | Lista oficial de IDs e nomes no repositório ativo; texto dos itens 2026 não lido | Riscos do **agente de código** (pacote `agent`) | Nenhum pacote para **aplicação que usa LLM** |
| [OWASP Top 10 for Agentic Applications 2026](https://genai.owasp.org/resource/owasp-top-10-for-agentic-applications-for-2026/) | Página oficial (só o resumo); IDs e nomes conferidos num mapeamento de terceiro | 9 dos 10 riscos, a maioria em parte, no recorte do agente de código | Comunicação entre agentes (nada) e falhas em cascata (só em parte) |
| [SLSA 1.1, trilha de build](https://slsa.dev/spec/v1.1/levels) | Página dos níveis lida | Integridade do CI (CORE-006, CORE-010) | **Proveniência** do artefato (Build L1) |
| [OpenSSF Scorecard](https://github.com/ossf/scorecard/blob/main/docs/checks.md) | Documentação das verificações lida | 10 verificações têm controle equivalente ou parcial | Release assinado, licença, fuzzing |
| [OWASP SAMM 2](https://owaspsamm.org/model/) | Modelo e função Governança lidos | As cinco funções de negócio aparecem nas fases | O LASTRO mede a aplicação, não a maturidade da organização |
| [NIST AI RMF 1.0](https://airc.nist.gov/airmf-resources/airmf/5-sec-core/) | Seção do núcleo lida (funções e categorias de GOVERN) | Governança transversal, como no LASTRO | É gestão de risco de IA na organização, fora do alcance do kit |
| [AWS AI-DLC](https://github.com/awslabs/aidlc-workflows) | README do repositório lido | AG-015 (spec antes do código), portões de aprovação humana | Nenhuma: é um processo, e o LASTRO mede a evidência dele |

## OWASP Top 10 for LLM Applications 2026

A edição 2026 saiu em agosto de 2026 e mudou a ordem e os itens da de 2025, que agora está arquivada. Na segunda rodada (dezembro de 2026), o texto dos dez itens foi lido no [repositório oficial do projeto](https://github.com/GenAI-Security-Project/GenAI-LLM-Top10) (`2026/final/`). LLM04, LLM05, LLM07 e LLM09 foram lidos na descrição e nos exemplos; os demais, por inteiro.

| ID | Pacote `agent` (o agente que escreve o código) | Pacote `llm` (a aplicação que usa um modelo) |
|---|---|---|
| LLM01:2026 Prompt Injection | AG-002, AG-012 | LLM-002, LLM-003, LLM-004, LLM-007, LLM-010 |
| LLM02:2026 Sensitive Information Disclosure | AG-001 | LLM-001, LLM-006, LLM-008 |
| LLM03:2026 Excessive Agency | AG-007, AG-009, AG-010, AG-012 | LLM-002, LLM-004 |
| LLM04:2026 Supply Chain | AG-008, AG-014, CORE-002, CORE-006 | LLM-009 |
| LLM05:2026 Data and Model Poisoning | Nada | LLM-009 (artefato de modelo); quem treina modelo fica fora do kit |
| LLM06:2026 Unbounded Consumption | Nada | LLM-005 (com leitura do código) |
| LLM07:2026 Misinformation | AG-013 | LLM-010 |
| LLM08:2026 Hidden Context Exposure | Nada | LLM-001, LLM-002 |
| LLM09:2026 Vector and Embedding Weaknesses | Nada | LLM-006 |
| LLM10:2026 Improper Output Handling | CORE-008, CORE-009 (saída genérica) | LLM-003 |

**Conclusão:** o pacote `llm` (flag `llmFeatures`) cobre a aplicação que coloca um modelo na mão do usuário. Os controles seguem a tese do próprio texto oficial: a injeção não tem prevenção confiável, então a defesa é o desenho (credencial e autorização fora do modelo, saída tratada como não confiável, ferramentas mínimas e aprovação humana). Nove dos dez controles são manuais; o LLM-005 tem prova assistida no código (chamada ao modelo sem limite de tokens).

## OWASP Top 10 for Agentic Applications 2026

A página oficial só traz o resumo, e o PDF não abriu pela ferramenta. Os IDs e nomes vieram de um mapeamento publicado por terceiro que cita a fonte. É uma lacuna declarada: falta conferir no PDF oficial.

| ID | Risco (nome resumido) | Onde o LASTRO toca hoje |
|---|---|---|
| ASI01 | Sequestro do objetivo do agente | AG-002, AG-012 |
| ASI02 | Uso indevido de ferramentas | AG-007, AG-010, AG-012; o hook `lastro-publish` |
| ASI03 | Abuso de identidade e privilégio | AG-001, AG-009 |
| ASI04 | Cadeia de suprimentos do agente | AG-006, AG-008, AG-014 |
| ASI05 | Execução de código inesperada | AG-006, AG-010; CORE-008 no código |
| ASI06 | Envenenamento de memória e contexto | AG-002, AG-003 (arquivos de instrução são contexto persistente) |
| ASI07 | Comunicação insegura entre agentes | Nada |
| ASI08 | Falhas em cascata | Só AG-005 (hook que falha fechado), em parte |
| ASI09 | Exploração da confiança humana no agente | AG-013; a regra de que decisão é de pessoa (hook `lastro-protect`) |
| ASI10 | Agente fora de controle | AG-011 (registro fora do alcance do agente) |

**Conclusão:** para o agente de código, que é o foco do pacote `agent`, a cobertura é boa. ASI07 e ASI08 só fazem sentido em sistemas com vários agentes, e entrariam no mesmo pacote `llm` proposto acima.

## SLSA 1.1, trilha de build

A trilha vai de L0 (sem garantia) a L3 (build endurecido). L1 pede proveniência gerada pela plataforma; L2, proveniência assinada por plataforma hospedada; L3, plataforma que impede adulteração durante o build.

| Nível | O LASTRO hoje |
|---|---|
| Build L1 | Nada mede a proveniência. O CORE-017 (SBOM) diz **o que** está no artefato, não **como** foi construído |
| Build L2 | Nada |
| Build L3 | CORE-006 e CORE-010 reduzem o risco do workflow, mas não são o requisito do nível |

**Conclusão:** um controle novo pode verificar, como o CORE-017 faz com o SBOM, se o workflow de release gera atestação de proveniência. Isso já é feito por Actions e ferramentas comuns, e o kit consegue ler no workflow.

## OpenSSF Scorecard

O Scorecard mede repositórios de código aberto por verificações automáticas. Boa parte coincide com o que o LASTRO já verifica, com uma diferença: o Scorecard dá nota ao repositório, e o LASTRO pede prova por controle e respeita o risco aceito.

| Verificação | Controle do LASTRO |
|---|---|
| Branch-Protection | CORE-014 (com `--github`) |
| Code-Review | CORE-018 (com `--github`) |
| Dangerous-Workflow | CORE-010 (detecta `pull_request_target`); injeção de contexto no script não é detectada |
| Dependency-Update-Tool | CORE-005 |
| Pinned-Dependencies | CORE-006 e CORE-002 |
| Token-Permissions | CORE-010 |
| Security-Policy | CORE-011 |
| Vulnerabilities | CORE-004 e CORE-053 (com `--github`) |
| SAST | Varreduras do kit (CORE-007 a CORE-009, CORE-059 a CORE-062), em parte |
| Binary-Artifacts | CORE-063 cobre dependência versionada, não binário gerado |
| CI-Tests | CORE-015, em parte |
| License, Fuzzing, Signed-Releases, Packaging, Maintained, Contributors, CII-Best-Practices | Nada |

**Conclusão:** duas lacunas valem um controle: **injeção de contexto em script de workflow** (o mesmo problema que a Action do kit evita com variável de ambiente) e **binário gerado no repositório**. As demais são do projeto de código aberto, não da aplicação.

## OWASP SAMM 2

O SAMM mede a maturidade do processo de segurança da organização, em cinco funções de negócio (Governança, Desenho, Implementação, Verificação e Operações), com três práticas cada. A função Governança reúne estratégia e métricas, política e conformidade, e educação e orientação.

O LASTRO mede a evidência numa aplicação. As fases e a governança transversal da Nota SSDLC já seguem a mesma divisão. A educação e orientação do time não aparece no catálogo, porque não deixa evidência no repositório.

**Conclusão:** não vale pontuar SAMM pelo kit. Vale mostrar, no relatório, a fase do LASTRO ao lado da função do SAMM, para quem já usa o SAMM ler os dois juntos. Isso é só uma coluna, sem controle novo.

## NIST AI RMF 1.0

O núcleo tem quatro funções: governar, mapear, medir e gerir. A função de governar é transversal e permeia as outras três. Essa é a mesma ideia da governança transversal que o LASTRO adotou.

**Conclusão:** é um framework de gestão de risco de IA na organização, e o kit não dá parecer sobre ele. Só cabe citar GOVERN na governança do ciclo, como referência por ID, junto com o SSDF PO e o SAMM. O ISO/IEC 42001 tem o mesmo papel e não foi lido.

## AWS AI-DLC

O AI-DLC é um fluxo de trabalho para agentes de código: fases, etapas, agentes revisores, portões de aprovação humana e trilha de auditoria. Ele roda no Kiro.

**Conclusão:** o AI-DLC é um processo, e o LASTRO mede a evidência de um processo. O AG-015 já reconhece os documentos do AI-DLC como spec. A próxima ligação natural é ler a trilha de auditoria do AI-DLC como prova do AG-011 e dos portões de aprovação, quando ela estiver no repositório. Isso pede uma rodada com um projeto real que use o AI-DLC.

## O que propor ao catálogo (decisão de uma pessoa)

Nada disto entrou no catálogo ainda. Cada item novo precisa de lição de origem, referência com ID conferido e teste.

1. **Pacote `llm`** (flag `llmFeatures` no perfil): para aplicação que usa LLM. **Feito:** LLM-001 a LLM-010, a partir do texto oficial do LLM Top 10 2026 (lições L-R16 e L-R17). Os itens ASI07 e ASI08 ficaram de fora até a leitura do texto oficial do Agentic Top 10.
2. **Controle de proveniência** (SLSA Build L1). **Feito:** CORE-065 (`repo.ci.provenance`).
3. **Injeção de contexto em workflow** (Scorecard Dangerous-Workflow). **Feito:** CORE-064 (`repo.ci.script-injection`).
4. **Binário gerado no repositório** (Scorecard Binary-Artifacts). **Feito:** CORE-066 (`repo.code.binary-artifacts`).
5. **Coluna SAMM e AI RMF** no relatório da Nota SSDLC, sem controle novo.

## Lacunas desta revisão

- Do LLM Top 10 2026, LLM04, LLM05, LLM07 e LLM09 foram lidos na descrição e nos exemplos, sem o resto do texto.
- A página e o PDF oficiais do Agentic Top 10 2026 continuam sem abrir pela ferramenta. Os IDs ASI02, ASI03, ASI04, ASI06 e ASI08 aparecem citados no texto oficial do LLM Top 10 2026, o que confere esses números; os demais vieram de um mapeamento de terceiro.
- Do SAMM, só o modelo e a função Governança foram lidos.
- Do AI RMF, só a seção do núcleo e as categorias de GOVERN.
- ISO/IEC 42001, Lei de IA da UE e MITRE ATLAS não foram lidos.
