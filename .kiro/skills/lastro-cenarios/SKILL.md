---
name: lastro-cenarios
description: Transforma o playbook de um controle manual do LASTRO num cenário executável (.lastro/scenarios/*.json) que o kit roda no staging com as contas de teste, e que vira prova depois da revisão do PR. Use quando o pedido for executar um playbook, testar acesso entre contas, CSRF, logout ou recusa de anônimo com as rotas da aplicação.
---

# Cenário executável

O cenário é o passo a passo do playbook escrito para a máquina: quem faz a requisição, qual, e o que o servidor deve responder. Você escreve; o kit executa (docs/CENARIOS.md). O host é sempre o de `--url`, e o cenário só roda com `--auth` ou `--active` e `--confirm-non-production`.

## Formato

```json
{
  "schemaVersion": 1,
  "title": "Pedido da conta A fora do alcance da conta B",
  "controls": ["AUTH-027"],
  "vars": { "pedidoA": "1" },
  "steps": [
    { "as": "a", "method": "GET", "path": "/api/pedidos/{pedidoA}", "expect": { "granted": true } },
    { "as": "b", "method": "GET", "path": "/api/pedidos/{pedidoA}", "expect": { "denied": true } },
    { "as": "anon", "method": "GET", "path": "/api/pedidos/{pedidoA}", "expect": { "status": [401, 403, 404] } }
  ]
}
```

- `as`: `a` e `b` são as contas de teste do perfil (`authProbes`); `anon` é sem sessão.
- `expect`: exatamente um entre `granted` (acesso concedido), `denied` (não 2xx, ou 2xx com negação) e `status` (lista de códigos). `bodyExcludes` acrescenta textos que não podem voltar (por exemplo `senha_hash`).
- `origin: "foreign"` manda a requisição como se viesse de outro site, sem o token anti-CSRF (WEB-013).
- `body` e `format` (`json` ou `form`) para escrita; `DELETE` exige `"allowDelete": true` e só em objeto criado para o teste.
- Até 10 passos por cenário e 30 cenários por repositório.

## Passos

1. Leia o playbook do controle (`lastro playbook --only <ID>`) e as rotas reais no código. Os IDs dos objetos de teste vêm de `vars`, nunca de dado real.
2. Comece com um passo de preparação (a conta dona consegue) e siga com os passos negativos (a outra conta, o anônimo, a origem estranha são recusados). **Sem passo negativo, o cenário não prova nada.**
3. Grave em `.lastro/scenarios/<tema>-<controle>.json`, um arquivo por cenário.
4. Avise o usuário e, com a confirmação dele, rode no staging: `lastro check --url <staging> --auth --confirm-non-production --github`.
5. Leia o controle: **falhou** é falha real (skill `lastro-corrigir`, sem mudar o cenário); **prova parcial** diz o que falta; **inconclusivo** pede ajuste no cenário ou no perfil.
6. O cenário vale inteiro quando a versão atual do arquivo foi aprovada num PR por outra pessoa. Inclua os cenários no PR do tema.

## Cuidados

- Nunca aponte para produção, nem por variável: o kit recusa a URL de produção do perfil.
- Nada de segredo, token ou senha no cenário: as contas vêm das variáveis de ambiente do perfil.
- Mudar o cenário depois da revisão volta o controle para prova parcial até um novo PR aprovado.
