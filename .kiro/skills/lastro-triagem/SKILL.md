---
name: lastro-triagem
description: Lê o resultado do lastro check e monta um plano em ordem de prioridade (o que bloqueia, o que é dívida, o que só falta provar). Use quando o pedido for verificar, auditar, avaliar a segurança ou "o que falta" num projeto existente.
---

# Triagem do resultado do check

## Passos

1. Rode `lastro check --json --out` para um arquivo fora do repositório e leia o resultado (ou `lastro check` se o usuário preferir o texto).
2. Separe em quatro grupos e mostre nesta ordem:
   - **Bloqueia o portão:** achado novo, alto ou crítico (`blocking: true`). Mostre a causa e a correção do catálogo.
   - **Tem correção previsível:** CORE-006, CORE-010 e CORE-011 falhando. Ofereça a skill `lastro-corrigir`.
   - **Falha que exige código:** outros controles `failed`. Indique o arquivo e a linha do achado.
   - **Sem prova:** controles manuais. Rode `lastro gaps` e use o caminho de prova de cada um: "sonda" e "duas contas" viram `lastro check --url ... --auth` em local ou staging; "código" você confere lendo o código e prepara a atestação para a pessoa confirmar; "pessoa" e "plataforma" vão para `lastro playbook`. Ofereça a skill `lastro-testes` para os que viram teste automatizado.
   - **Prova guardada das sondas:** se o topo do resultado diz que controles usam a prova guardada (`.lastro/probes.json`), diga de quando ela é e quando vence (30 dias). Perto de vencer, proponha uma rodada nova com `--url` em staging, sempre com o aviso antes. Nunca edite esse arquivo à mão: ele só vale porque a máquina o gravou.
   - **Provavelmente não se aplica:** os que o `lastro gaps` aponta pela tecnologia. Confira no código e proponha o trecho `not_applicable` com a justificativa; **quem registra é a pessoa** (o hook pede confirmação antes de escrever em `.lastro/status.json`).
3. Se o projeto já tem dívida e o usuário quer que o portão bloqueie só o novo, explique o `lastro baseline --write` e **peça confirmação** antes (é decisão de uma pessoa; um hook pede a confirmação).
4. Ofereça `lastro backlog --write` para virar tickets P0 a P3.

## Cuidados

- Achado em arquivo de teste tem gravidade limitada a baixa: não trate como urgente.
- Um achado heurístico (SQL por interpolação de fragmento, por exemplo) pode ser falso positivo. Leia o código antes de corrigir; se for legítimo, proponha `lastro-ignore` com justificativa, não uma "correção".
- Não diga que o projeto é seguro porque o check passou: o kit mede evidência.
