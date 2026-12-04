---
inclusion: fileMatch
fileMatchPattern: '**/*{llm,prompt,chat,agent,rag,embedding}*'
---

# LASTRO: escopo de aplicação com LLM

Você está mexendo em código que chama um modelo de linguagem. Rode `lastro scope llm`.

- **Nenhum segredo no prompt de sistema nem nas descrições de ferramentas** (LLM-001). Escreva o contexto como se fosse público.
- **Autorização no código, com a identidade do usuário**, nunca pelo prompt nem pela escolha do modelo (LLM-002).
- **Saída do modelo é entrada não confiável** (LLM-003): valide por esquema, codifique para o destino, nada em eval, shell ou SQL montado, e sem imagem ou link buscado sozinho.
- **Ferramentas mínimas e aprovação humana** para enviar, pagar, apagar ou publicar (LLM-004).
- **Limite de tokens em toda chamada**, cota por usuário e teto de gasto (LLM-005).
- **RAG autoriza dentro da consulta ao índice** (LLM-006); conteúdo externo entra marcado e sem caracteres invisíveis (LLM-007).
- **Prompts e respostas fora do log cru** (LLM-008) e modelos e ferramentas de terceiros fixados e conferidos (LLM-009).

Teste com injeção direta e indireta (documento com instrução escondida) e com pedido de dado de outro usuário (LLM-010).
