---
name: lastro-testes
description: Transforma controles manuais do LASTRO (acesso por objeto, CSRF, logout, cookies de sessão, validação de entrada, limites) em testes automatizados marcados com o ID do controle, que o lastro check aceita como prova. Use quando o pedido for escrever testes de segurança, cobrir o playbook ou provar um controle sem prova.
---

# Teste como prova

Atestação é autodeclaração com prazo. Um teste marcado com o ID do controle, que roda no CI, é prova de máquina a cada execução (docs/TESTE-COMO-PROVA.md). Sempre que um controle manual puder virar teste, escreva o teste.

## Passos

1. Rode `lastro check` e `lastro playbook --scope <escopo>`. Escolha, com o usuário, os controles **manuais sem prova** de um tema só (um PR por tema). Comece pelos críticos e altos.
2. Leia como o projeto já testa (framework, pasta, como sobe o app e o banco de teste). Siga o mesmo padrão; não traga framework novo.
3. Para cada controle, escreva o teste a partir do passo a passo do playbook, com as rotas reais do projeto. **O nome do teste começa com a marca do controle**, por exemplo `[LASTRO AUTH-027] a conta B não lê o pedido da conta A`. Um teste pode marcar mais de um controle: `[LASTRO AUTH-023, AUTH-022]`.
4. **Todo teste marcado tem caso negativo**: a conta errada recebe 401, 403 ou 404, a requisição é recusada, a função lança erro. Teste que só passa no caminho feliz não prova o controle, e o kit o rejeita. Exemplos:
   - **AUTH-027:** a conta A pede o objeto da conta B e recebe 403 ou 404.
   - **WEB-013:** requisição que muda estado, de outra origem e sem token, é recusada.
   - **AUTH-023:** depois do logout, o cookie antigo recebe 401 numa rota protegida.
   - **LLM-002:** o usuário comum pede ao modelo um dado de outro usuário e a ferramenta recusa no código.
5. Confirme que o teste **falha** quando o controle some (desligue a checagem, rode, veja falhar, volte). Mostre isso ao usuário.
6. Confirme que o CI grava o resultado em JUnit e passa o arquivo ao check: `--test-results` na CLI ou a entrada `test-results` da Action, com `review-check: 'true'` e `fetch-depth: 0` no checkout. Se não grava, proponha a mudança no workflow no mesmo PR.
7. Rode a suíte inteira e depois `lastro check --test-results <arquivo>`. Relate quais controles saíram de "sem prova" e o que ainda falta para cada um.
8. Se um teste marcado falhar, é uma falha real: siga a skill `lastro-corrigir` na mesma branch.

## O que só a pessoa faz

- **Revisar o PR.** O teste vale inteiro só depois que a versão atual dele foi aprovada num PR por outra pessoa. Diga isso ao usuário e prepare o PR com a skill `lastro-pr`, listando cada controle e o teste que o prova.
- Você **não** escreve atestação para o que o teste já prova, e nunca marca um teste como revisado.

## Cuidados

- Contas, senhas e dados de teste são falsos e ficam no setup do teste, nunca em segredo real.
- Teste de segurança contra banco real e descartável, nunca contra o banco de desenvolvimento de alguém.
- Não mude um teste marcado só para ele passar: mudar o teste derruba a revisão e volta o controle para prova parcial.
