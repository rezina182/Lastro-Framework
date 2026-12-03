---
name: lastro-atestar
description: Prepara a atestação de um controle manual do LASTRO e a validação por outra pessoa (AppSec ou par) com o comando lastro atestar, sem nunca gravar por conta própria. Use quando o pedido for atestar, registrar um teste manual, validar a atestação de alguém ou subir o comprovado da Nota SSDLC.
---

# Atestação e validação por outra pessoa

Atestação é a palavra de quem testou. Na Nota SSDLC, ela vale **metade** se só quem fez atestou, e **inteira** quando outra pessoa (AppSec ou par) confere a evidência e valida. Quem grava é sempre uma pessoa; você prepara.

## Antes de propor

1. Confira se o controle pode virar teste automatizado (skill `lastro-testes`). Teste no CI vale mais que atestação.
2. Confirme com o usuário **o que foi testado, onde e quando**, e onde está a evidência (PR, ticket, print, log). Sem evidência, não há o que validar.
3. Para controle alto ou crítico, diga que quem escreveu o código não deve ser o único a atestar, e pergunte quem vai validar.

## Como propor

1. Mostre o comando sem `--write` para o usuário conferir o trecho:
   - nova: `lastro atestar ID --by "NOME DE QUEM TESTOU" --ref "LINK DA EVIDÊNCIA"`
   - não se aplica: `lastro atestar ID --by "NOME" --na --note "motivo com pelo menos 20 caracteres"`
   - validação de outra pessoa: `lastro atestar ID --validated-by "NOME DE QUEM VALIDOU" --validation-ref "LINK DO PR APROVADO"`
2. Explique, em palavras simples, **o que muda** (o controle passa a contar como comprovado, com prazo; validado, vale inteiro) e **o que não muda** (o código; uma sonda que acha a falha continua vencendo a atestação).
3. Peça que a pessoa rode o comando com `--write` numa branch e abra o PR com a evidência. O hook `lastro-protect` pede confirmação se você tentar gravar.

## Nunca

- Gravar `.lastro/status.json` à mão ou com `--write` sem a pessoa pedir e confirmar.
- Preencher `--validated-by` com o nome de quem atestou, ou com um nome que o usuário não confirmou. O kit recusa a mesma pessoa, mas não sabe se o nome é real.
- Atestar algo que ninguém testou, ou usar data diferente da do teste.
