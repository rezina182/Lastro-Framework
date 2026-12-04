---
name: lastro-processo
description: Confirma com o usuário o processo de desenvolvimento do projeto (AI-DLC com spec, assistido por IA, ou sem IA), compara com o que o repositório mostra pelo lastro processo e prepara o bloco "process" do perfil para a pessoa gravar. Use quando o pedido for avaliar o processo, dizer se o projeto usa IA ou AI-DLC, ou quando o dashboard mostrar o processo como "a confirmar" ou com contradição.
---

# Processo de desenvolvimento: AI-DLC, assistido ou sem IA

A Nota SSDLC mede o ciclo seguro, e o processo muda o que o ciclo exige: com agente de IA, a spec de requisitos e desenho e a revisão do que o agente faz entram na conta. Sempre valide o processo antes de apresentar a nota.

## Passos

1. Rode `lastro processo` e mostre ao usuário, em palavras simples, o que o repositório mostra:
   - spec com requisitos e desenho (`.kiro/specs/`), arquivos de instrução de agente e a fração das mudanças de código dos últimos 90 dias que passaram pela spec.
2. Pergunte qual é o processo de verdade, explicando cada um:
   - **AI-DLC:** cada mudança passa por requisitos e desenho (spec) antes do código.
   - **Assistido por IA:** usa agente de IA para escrever código, sem spec antes.
   - **Sem IA:** ninguém usa IA para escrever código. Diga que o kit não consegue provar isso, porque só vê o repositório.
3. Explique a regra: **na dúvida, vale o mais exigente**. Declarar menos que o repositório mostra não rebaixa a conta; declarar mais (AI-DLC sem spec recente) não sobe a nota até as mudanças passarem pela spec.
4. Mostre o comando para a pessoa conferir: `lastro processo --declare <ai-dlc|assistido|sem-ia> --by "NOME"`. Ela grava com `--write` (o hook `lastro-protect` pede confirmação se você tentar).
5. Se houver contradição, mostre o texto dela e o que fazer: por exemplo, marcar `aiCodingAgents: true` no perfil, ou passar as próximas mudanças pela spec.

## O que muda e o que não muda

- **Muda:** o dashboard mostra o processo como confirmado (por quem e quando) quando ele confere com o repositório.
- **Não muda:** a conta usa o que o repositório mostra. Declarar não sobe a nota.

## Nunca

- Gravar o bloco `process` sem a pessoa confirmar o processo e o nome.
- Escolher "sem IA" porque não há sinal no repositório: falta de sinal não é prova.
