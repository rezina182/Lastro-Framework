# Proposta: Nota SSDLC da aplicação

Estado: **etapa 1 implementada** (cálculo em `verifier/src/ssdlc.js`, Dashboard no portal, Nota SSDLC no topo de todas as páginas, alcance do LASTRO na aba Limites; regra em [SCORE.md](SCORE.md)), com a prova guardada das sondas HTTP e o `validatedBy` no registro de atestação, com o comando `lastro atestar` e a skill `lastro-atestar`, a leitura da plataforma (`--github`, [PLATAFORMA.md](PLATAFORMA.md)), o processo declarado no perfil (`lastro processo` e a skill `lastro-processo`), o controle AG-015 para a fração AI-DLC e o tema da spec como campo do catálogo (`specTopic`). Também implementados: a fase Governança e planejamento (mapeamento aprovado em 2026-12-03, em [SCORE.md](SCORE.md)), a Nota SSDLC no relatório técnico e "o que muda / o que não muda" nas decisões para agora. Simulação com dados reais do App B na seção 9.

## 1. A ideia

A interface mostra dois números juntos, sempre: **Nota SSDLC** (o quanto a aplicação segue o ciclo de desenvolvimento seguro, no que foi comprovado) e **comprovado** (quanto do que se aplica o LASTRO de fato provou). Exemplo: "Nota SSDLC 7,0 de 10, com 85% comprovado".

A nota atual (o quanto o kit conseguiu provar do catálogo) vira **Alcance do LASTRO**: um cartão pequeno no dashboard e o detalhe na aba Limites. Serve para evoluir o kit, não para julgar a aplicação.

Ordem da interface: página de entrada curta, depois o **dashboard** (nota, comprovado, fases, escopos, fila por risco, evolução, alcance do LASTRO), depois as fases do portal.

## 2. Referências

NIST SSDF (práticas por grupo), OWASP SAMM 2 (medida de maturidade: resposta parcial vale fração, nota pela média das partes, meta pelo risco, uma área não compensa outra), Microsoft SDL e AWS AI-DLC (fases e aprovação humana entre elas), OWASP ASVS (requisitos técnicos), OWASP Top 10 e MITRE CWE (classificação das falhas e risco), OpenSSF Scorecard (média ponderada pelo risco, inconclusivo fora da conta). Fontes e o papel de cada uma estão na conversa de origem e entram em docs/SCORE.md na implementação.

## 3. Fases

Governança e planejamento, Requisitos e desenho, Desenvolvimento, Verificação e teste, Entrega, Operação e monitoramento, Resposta a vulnerabilidades. Abaixo da nota geral: a nota de cada fase e de cada escopo.

## 4. Cálculo (decidido)

| Estado do controle | Valor |
|---|---|
| Verificado | 1 |
| Prova parcial | 0,5 |
| Falhando (vulnerabilidade ou prática ausente) | 0 |
| Prática do time sem evidência | 0, e a fase mostra o motivo e o jeito mais fácil de comprovar (opção C) |
| O LASTRO ainda não alcança | fora da conta |

- Peso pelo risco: crítico 10, alto 7,5, médio 5, baixo 2,5.
- Nota da fase: média ponderada. Nota SSDLC: média simples das fases.
- Teto por vulnerabilidade confirmada real: crítica no máximo 4, alta no máximo 6. Falso positivo justificado e achado só em teste não contam.
- Comprovado: peso com prova (parcial vale metade) sobre o peso aplicável.
- Faixas: abaixo de 30% "não avaliável ainda"; 30% a 69% "preliminar"; 70% ou mais "consistente".

## 5. Como a prova chega ao LASTRO (decidido)

1. **Leitura da plataforma** com token só leitura (proteção de branch, aprovações de PR, alertas de dependência, varredura de segredos).
2. **Documento versionado** que o kit valida pela estrutura (SECURITY.md, modelo de ameaças, plano de resposta a incidentes).
3. **Atestação com link** para a evidência onde ela já mora (PR, ticket, wiki, CI), registrada por PR. Comando `lastro atestar`.

## 6. Quem valida (decidido)

| Nível | Peso |
|---|---|
| Máquina (o LASTRO provou) | inteiro |
| Validada por outra pessoa (AppSec ou par, lido no GitHub pela aprovação do PR) | inteiro |
| Autodeclarada (projeto solo) | metade, sempre marcada |

O registro de atestação separa quem atestou de quem validou. A interface mostra a composição: "85% comprovado (60% máquina, 15% validado, 10% autodeclarado)".

## 7. Processo de desenvolvimento (decidido)

Campo "processo" no perfil: AI-DLC completo, assistido por IA, sem IA. O kit detecta sinais (spec com requisitos, desenho e tarefas; arquivos e hooks de agente; marca de coautoria nos commits), propõe o rascunho e uma pessoa confirma por PR. Na dúvida vale o mais exigente, e a contradição aparece no relatório. "Sem IA" exige justificativa e nunca é verificado. O AI-DLC é medido pela **fração das mudanças recentes que passaram pela spec**, e afeta a fase Requisitos e desenho.

## 8. Ordem de trabalho do time

Fila única por risco: corrigir as vulnerabilidades confirmadas (crítica a baixa); comprovar o resto (automação quando o kit alcança, playbook quando não); criar as práticas que faltam por fase. Aplicação nova: cada controle vira critério de aceite desde o primeiro dia.

## 9. Simulação com o App B (dados da rodada 5, código igual ao da master)

| Cenário | Nota SSDLC | Comprovado | Faixa |
|---|---|---|---|
| Hoje | 6,0 | 30,8% | preliminar |
| + supressão justificada nos 2 falsos positivos | 6,1 | 32,4% | preliminar |
| + AUTH-027 e CORE-031 atestados e validados | 6,3 | 34,0% | preliminar |

Por fase, hoje: Requisitos e desenho 1,4; Desenvolvimento 6,7; Verificação e teste 3,8; Entrega 7,5; Operação 7,7; Resposta 8,7. Composição dos 150 controles: 37 verificados, 10 com prova parcial, 3 falhas só em teste, 2 falsos positivos sem supressão, 25 práticas do time sem evidência, 65 fora do alcance do kit, 8 que provavelmente não se aplicam.

### O que a simulação mostrou (ajustes antes de implementar)

1. **Classificação "prática do time".** O mapa de prova atual põe como "pessoa" todo controle sem caminho definido, e controles técnicos caíram como prática do time (CORE-027 falha segura, CORE-042 fluxos de negócio, CORE-051 dado sensível fora da URL, AUTH-015). Cada controle precisa de marcação explícita no catálogo.
2. **Requisitos e desenho em 1,4 é injusto com o App B.** A fase só tem zeros de documentação, e o kit não lê a spec do Kiro (`.kiro/specs/*/requirements.md` e `design.md`), que é justamente a evidência dessa fase.
3. **Escopo com pouca prova vira 0,0.** Dados pessoais, tempo real e upload ficaram 0,0 porque só as práticas sem evidência entraram na conta. A regra das faixas precisa valer também por escopo e por fase: com pouca prova, "não avaliável", sem número.
4. **O maior obstáculo é o alcance do kit.** 65 controles estão fora da conta porque o LASTRO ainda não os testa. Subir o comprovado depende de novas sondas e leituras e do comando de atestação, não só do time.

### Simulação calibrada (com os ajustes 1 a 3)

Ajustes aplicados: prática do time é o que o `risk-map` marca como `practice` (ou se prova pela plataforma); a spec do Kiro (`.kiro/specs/*/requirements.md` e `design.md`) vale como prova parcial das práticas de desenho cujo tema ela documenta; a fração AI-DLC entra como item da fase de desenho (no App B, 9 de 17 mudanças de código nos últimos 90 dias passaram pela spec, 52,9%); fase e escopo abaixo de 30% comprovado ficam "não avaliáveis".

| Fase | Nota | Comprovado |
|---|---|---|
| Requisitos e desenho | não avaliável (bruta 5,7) | 16% |
| Desenvolvimento | 7,6 | 31,8% |
| Verificação e teste | não avaliável (bruta 5,4) | 12,5% |
| Entrega | 7,3 | 42,5% |
| Operação | 8,6 | 65,9% |
| Resposta a vulnerabilidades | 8,7 | 72,2% |

Comprovado geral: 33%, preliminar. Nota SSDLC: **7,2**, com todas as fases na média (seção 10).

Escopos: web 9,0; ativos de mídia 10,0; autenticação 7,2; base 7,4; dados pessoais 5,0; agente de IA 4,8; tempo real e upload não avaliáveis.

Práticas do time sem evidência (as lacunas reais do ciclo): AG-009, AG-010, AG-011, AG-013, CORE-014, CORE-018, CORE-052. Documentadas na spec (prova parcial): AUTH-026, CORE-023, CORE-040, CORE-043, CORE-050, PII-001, PII-002, UP-004.

## 10. Fase com pouca prova entra na média? (decidido: sim, marcada como preliminar)

Decisão do dono, com base no SAMM e nos demais métodos: a fase com menos de 30% comprovado **entra na média**, marcada como preliminar. No App B, a Nota SSDLC é **7,2**. As opções avaliadas:

- **Fora da média (8,1):** a nota usa só o que tem prova suficiente. Risco: quanto menos o time prova as fases fracas, mais alta a nota fica. É um incentivo errado.
- **Na média, marcada como preliminar (7,2):** a fase fraca aparece no número geral, como o SAMM pede (uma área não compensa outra). O número usa uma nota de fase com pouca prova.

Recomendação: **na média**. A nota geral só sai de "preliminar" quando todas as fases passam de 30%.

## 11. A criar junto com a implementação

- **Skill `lastro-processo`:** confere, a cada uso, se o desenvolvimento é AI-DLC completo, assistido por IA ou sem IA. Lê os sinais (spec, arquivos e hooks de agente, coautoria nos commits), calcula a fração de mudanças com spec, compara com o perfil, aponta contradições e propõe o texto para a pessoa confirmar por PR. Nunca grava a decisão sozinha.
- Controle novo para a fração AI-DLC (lição de origem, referência e testes bom e ruim), e campo no catálogo com o tema de cada prática que a spec pode documentar.
