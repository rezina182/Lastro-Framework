---
inclusion: fileMatch
fileMatchPattern: '**/*{test,spec}*'
---

# LASTRO: teste como prova

Você está mexendo num teste. Um teste de segurança pode provar um controle manual do LASTRO no CI.

- **Marque o teste com o ID do controle** no nome: `[LASTRO AUTH-027] a conta B não lê o pedido da conta A`. Use `lastro playbook` para achar o controle e o passo a passo.
- **Caso negativo sempre**: a conta errada recebe 401, 403 ou 404, a requisição é recusada, a função lança erro. Só o caminho feliz não prova nada.
- **Não altere um teste marcado só para ele passar.** Teste marcado que falha é falha real: corrija o código.
- O teste vale inteiro depois que outra pessoa aprova a versão atual no PR. Você não marca revisão e não escreve atestação para o que o teste prova.

Depois de mudar, rode a suíte e `lastro check --test-results <arquivo JUnit>`.
