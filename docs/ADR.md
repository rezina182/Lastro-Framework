# Decisões de arquitetura (ADR)

Uma decisão de desenho tomada antes do código, registrada no repositório: o que foi decidido, quem decidiu, quando e quais controles do catálogo ela atende. É a prova da fase de desenho, que antes só tinha a spec.

## Onde e como

Um arquivo Markdown por decisão em `.lastro/decisions/`, com o nome começando pelo id: `ADR-0001-sessao-no-servidor.md`.

```markdown
---
id: ADR-0001
titulo: Sessão no servidor com cookie __Host-
status: aceita            # proposta | aceita | substituida | rejeitada
data: 2026-12-04
decidiuPor: Nome da pessoa
controles: AUTH-026, CORE-023
ameacas: TM-S-web          # opcional, do modelo de ameaças
substitui:                 # opcional, ADR-000N
---

## Contexto
## Decisão
## Alternativas consideradas
## O que muda e o que não muda
```

O cabeçalho é validado: campos conhecidos, `id` no formato `ADR-0001` e igual ao começo do nome do arquivo, status da lista, data real e não no futuro, controles que existem no catálogo e ameaças no formato `TM-S-web`. O texto precisa de uma seção `## Decisão`. Uma decisão "aceita" precisa de `decidiuPor` e não pode ter `LASTRO-PREENCHER` no texto.

## O que conta

| Situação | Conta na Nota SSDLC? |
|---|---|
| `aceita`, válida, com quem decidiu | Sim: prova parcial, metade do peso, **autodeclarada**, dos controles **manuais de desenho** que ela lista e que estão sem prova |
| `proposta` ou `rejeitada` | Não |
| `substituida`, ou aceita mas substituída por outra aceita | Não, e a substituída ainda "aceita" vira aviso para atualizar o status |
| Inválida (cabeçalho errado, id repetido) | Não, e vira aviso. O resto da análise segue |

**O que não muda:** a decisão nunca verifica um controle por inteiro, não vale para controle automático nem para controle fora da fase de desenho (vira aviso), não substitui a atestação e não esconde uma falha que o código ou uma sonda mostre. Ela diz que uma pessoa decidiu; falta conferir que o código segue a decisão.

## Comandos

```
lastro adr                                              lista as decisões, o estado e os avisos
lastro adr novo "Título" --controls AUTH-026,CORE-023   mostra o rascunho
lastro adr novo "Título" --controls AUTH-026 --write    grava o rascunho, com o próximo id livre
```

O rascunho sai sempre como `proposta` e sem `decidiuPor`, com `LASTRO-PREENCHER` nos campos de texto. O arquivo nunca é sobrescrito.

## Quem decide

Aceitar é decisão de uma pessoa, como a atestação e o risco aceito. O agente do Kiro só escreve rascunho: o hook `lastro-protect` pede confirmação quando algo é gravado em `.lastro/decisions/`, e a skill `lastro-requisitos` oferece o rascunho para cada decisão de arquitetura que levanta. A mudança de `proposta` para `aceita` vai no PR, para outra pessoa ver quem decidiu.

## Onde aparece

- `lastro check`: a nota do controle diz qual decisão o atende; o relatório JSON traz `decisions`.
- Portal, aba **Desenho**: a tabela de decisões, com a situação de cada uma e os controles em que ela conta.
- Nota SSDLC: o comprovado autodeclarado sobe; a parte da máquina não muda.
