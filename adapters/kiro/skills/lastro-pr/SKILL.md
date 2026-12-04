---
name: lastro-pr
description: Prepara o pull request das correções e testes de segurança do LASTRO para um revisor (tech lead), pergunta ao usuário se pode subir e, com o sim dele, faz o commit, o push da branch de trabalho e abre o PR. Use quando o pedido for abrir PR, mandar para revisão ou publicar as correções.
---

# Subir o PR (o merge é do usuário)

O agente sobe o PR quando o usuário deixa, e para aí. Quem aceita o PR é uma pessoa, no GitHub, depois do CI verde e da revisão. O hook `lastro-publish` pede a confirmação antes do push e da abertura do PR, e bloqueia push na branch principal, force push, merge, aprovação, release e publicação de pacote.

## Passos

1. Confirme que está numa branch de trabalho (`lastro/<tema>`, nunca a principal) e que a suíte de testes está verde.
2. Rode `lastro check` e anote o antes e o depois dos controles tratados.
3. Escreva a descrição do PR no modelo do repositório (`.github/pull_request_template.md`): o que muda, onde olhar, o que não muda e como foi validado. Se houve testes ou cenários novos, liste cada um com o controle que ele prova.
4. Mostre ao usuário o resumo do `git diff` e a descrição, e **pergunte: "Posso subir o PR?"**. Sem um sim claro, pare aqui.
5. Com o sim, rode, um comando por vez (o hook recusa comando encadeado):
   - `git add <arquivos>` e `git commit -m "..."`;
   - `git push -u origin <branch>`;
   - `lastro pr-open --title "..." --body-file <descrição>` (ou `gh pr create`, se instalado). O token fica em `LASTRO_GITHUB_TOKEN`, com Pull requests: write só neste repositório.
6. Entregue o link do PR e lembre o checklist do revisor: ler o diff inteiro, ver o pipeline passar, e quem aprova não ser só quem gerou. O merge é do usuário.

## Cuidados

- Nunca inclua segredo, senha de conta de teste ou caminho pessoal na descrição nem no commit.
- Se a descrição for para um repositório público, confira que não cita nome de cliente ou produto interno.
- Se o hook recusar o push, não tente outro jeito: leia o motivo e corrija (branch errada, comando encadeado, force).
