# Banco de falhas plantadas (`lastro bench`)

O kit dizia onde era efetivo com base em duas aplicações reais. Isso não mede o que ele **deixa passar**. O banco de falhas plantadas mede: aplicações pequenas com falhas conhecidas, colocadas de propósito, e gêmeas limpas. A cada versão, o `lastro bench` diz quantas o kit pega.

```bash
lastro bench                       # roda o banco inteiro e compara com o esperado
lastro bench --only P-002,D-009    # só alguns casos
lastro bench --json --out b.json   # resultado em JSON
```

Sai com `1` se algum caso **piorou** em relação ao esperado, e com `0` nos demais casos. O `npm test` roda o banco inteiro, então uma regressão quebra o CI.

## O que é medido

| Resultado | Quando | Conta como |
|---|---|---|
| detectada | O controle esperado falhou e o achado aponta o ponto plantado (arquivo ou trecho da mensagem) | Recall |
| pergunta | O controle esperado ficou "sem prova" (controle manual): o kit cobra a verificação, mas não acha a falha | Cobertura, não recall |
| perdida | O controle passou, não se aplicou ou falhou em outro ponto | Lacuna |
| limpa | Na aplicação limpa, o controle ficou verificado | Precisão |
| falso positivo | Na aplicação limpa, o controle falhou | Erro do kit |
| não medida | Na aplicação limpa, o controle não rodou ou não se aplica | Erro do banco (piorou) |

- **Recall** = detectadas / plantadas. **Cobertura** = (detectadas + perguntas) / plantadas.
- Um controle que falhou **em outro ponto** não conta como detecção. Isso evita que um achado qualquer esconda a falha plantada.
- O resultado esperado de cada caso fica no manifesto (`expect`). Se o kit pegar algo que antes só virava pergunta, o bench avisa "melhorou" para você atualizar o esperado. Nunca rebaixe o esperado para fazer o bench passar: corrija o kit.

## O banco hoje

| Categoria | Casos | O que tem |
|---|---|---|
| Código | 14 | SQL por concatenação (com e sem aspas internas), template literal e f-string; `Math.random` para token; MD5 em senha; chave da AWS e senha literais; TLS desligado; `eval`; `innerHTML`; e, em `vuln-input`, upload com multer sem limite (UP-002), redirecionamento aberto (WEB-015) e SSRF (CORE-036) |
| Configuração | 9 | Action por tag; workflow sem `permissions`; sem varredura de segredos; sem auditoria de dependências; sem SECURITY.md; sem modelo de ameaças; dependência com faixa e sem lockfile; título da issue colado no script do workflow; publicação sem proveniência |
| HTTP | 12 | Cookie de sessão sem HttpOnly, SameSite e prefixo; sem CSP e sem diretivas complementares; sem nosniff; X-Powered-By; stack trace no erro; `.env` servido; CORS refletido com credenciais; `/health` com dados internos; redirecionamento aberto |
| Lógica | 8 | Quatro só no código (acesso por objeto, atribuição em massa, CSRF, logout), que o kit só transforma em pergunta; quatro em execução (pedido legível sem login, nota fiscal de outra conta, POST de origem estranha, logout que não encerra a sessão), que as [sondas autenticadas](SONDAS-AUTENTICADAS.md) detectam |
| Limpas | 32 | Uma gêmea para cada controle acima. Em sete delas (`probe: true`), o controle é manual: a sonda ou a prova assistida no código rodou e não achou a falha, e o controle continua "sem prova" |

Os servidores de teste (`vuln-web` e `clean-web`) usam só `node:http`. O bench os sobe em `127.0.0.1`, numa porta livre, com ambiente mínimo (sem herdar as variáveis do seu terminal), roda as sondas passivas, as ativas e as autenticadas contra eles e os encerra no fim. As duas contas de teste são **falsas** e ficam no manifesto (`env`, só nomes `BENCH_*`). Nenhuma requisição sai da máquina.

## Primeira medição (v0.1.0, 2026-11-17)

| | Resultado |
|---|---|
| Recall geral | 29 de 35 (83%) |
| Código, configuração e HTTP | 29 de 29 (100%) |
| Lógica | 0 de 6 detectadas; as 6 viram pergunta; nenhuma perdida |
| Falsos positivos nas limpas | 0 de 23 |

A primeira execução achou uma falha do próprio kit: o CORE-059 não pegava a injeção clássica com aspas simples dentro do texto SQL (`"... name = '" + nome + "'"`). A regra foi corrigida e ganhou teste.

## Eventos de segurança registrados (2026-12-05)

P-028: login que recusa a senha sem registrar o evento (CORE-025), com a gêmea C-037 (login que registra o resultado, o e-mail tentado e a origem, sem a senha). Resultado: **44 de 48 (92%)**, código em 19 de 19, 0 falso positivo em 37 limpas. Nos clones:

- **App A:** uma rota sem registro, o cadastro do segundo fator.
- **App B:** duas rotas sem registro, o início do cadastro do segundo fator e a conferência do link de redefinição (que só conta no limitador). Isso depois de corrigida a primeira leitura, que acusou também duas rotas registradas, por causa da janela fixa de linhas (lição L-B22).
- **App C:** o login e as rotas do segundo fator e da troca de senha sem registro nenhum.

## Antiautomação em rotas sensíveis (2026-12-05)

P-027: cadastro sem limitador nem desafio antirrobô (WEB-017), com a gêmea C-036 (cadastro com limitador por origem). Resultado: **43 de 47 (92%)**, código em 18 de 18, 0 falso positivo em 36 limpas. Nos clones:

- **App A:** limitador global, prova parcial.
- **App B:** prova parcial, depois de corrigido o falso positivo da primeira leitura (lição L-B21). O limitador tinha nome próprio, e a rota de administração parecia pública pelo nome.
- **App C:** três rotas sem limite no código (cadastro, esqueci a senha e uma rota de escrita sem autenticação). Se o limite é feito na CDN, a justificativa fica na linha da rota.

## Cifra, log e TLS entre serviços (2026-12-05)

Entraram três detectores no código para controles manuais (prova assistida): P-024 (modo ECB, CORE-045), P-025 (corpo do login no log, CORE-028) e P-026 (`sslmode=disable` no banco, CORE-049), com as gêmeas C-033 a C-035. Resultado: **42 de 46 (91%)**, código em 17 de 17, 0 falso positivo em 35 limpas. Nos clones dos Apps A, B e C, os três detectores rodaram sem achado (prova parcial).

## Cadeia de suprimentos do CI (2026-12-04)

Entraram o P-022 (título da issue colado no script do workflow, CORE-064) e o P-023 (publicação sem proveniência, CORE-065), com as gêmeas C-031 e C-032. Resultado: **39 de 43 (91%)**, configuração em 9 de 9, 0 falso positivo em 32 limpas.

## Redirecionamento em execução (2026-12-04)

Entrou o D-012: o `vuln-web` redireciona `/entrar?next=` para qualquer destino, e o gêmeo no `clean-web` só aceita caminho interno. A sonda do WEB-015 detecta o primeiro e passa no segundo. Resultado: **37 de 41 (90%)**, HTTP em 12 de 12, 0 falso positivo em 30 limpas.

## Upload, redirecionamento e SSRF (2026-12-04)

| | Resultado |
|---|---|
| Recall geral | 36 de 40 (90%) |
| Código, configuração e HTTP | 32 de 32 (100%) |
| Lógica em execução (com `--auth`) | 4 de 4 detectadas |
| Lógica só no código | 0 de 4 detectadas; as 4 viram pergunta |
| Falsos positivos nas limpas | 0 de 29 |

Os três casos novos são de controles **manuais** (UP-002, WEB-015 e CORE-036). Antes, eles só virariam pergunta. Agora a prova assistida lê o código: o dado da requisição levado direto ao redirecionamento ou à busca de URL, e o upload sem `limits.fileSize`, reprovam o controle com prova de máquina. Quando não acha, fica só uma nota: o controle continua sem prova, porque o roteiro pede mais (dimensão de imagem, resolução do endereço, redirecionamento encadeado). A mesma ressalva da primeira medição vale aqui: as falhas foram escritas por quem conhece as regras, e a leitura é por linha, dentro de um arquivo. Um valor que passa por outra função ou outro arquivo não é seguido.

## Depois das sondas autenticadas (2026-11-17)

| | Resultado |
|---|---|
| Recall geral | 33 de 37 (89%) |
| Código, configuração e HTTP | 29 de 29 (100%) |
| Lógica em execução (com `--auth`) | 4 de 4 detectadas |
| Lógica só no código | 0 de 4 detectadas; as 4 viram pergunta |
| Falsos positivos nas limpas | 0 de 26 |

O ganho em lógica vem das sondas autenticadas e só vale para o que elas testam: as rotas declaradas no perfil, com login e servidor em execução. Falha de lógica escondida no código, sem servidor, continua sem detecção. A comparação com a primeira medição não é de maçã com maçã, porque os casos em execução foram acrescentados junto com as sondas. Os 4 casos só de código continuam como estavam.

## Primeira medição (v0.1.0, 2026-11-17)

Leia o número com cuidado. As falhas de código e de configuração foram escritas por quem conhece as regras do kit, então 100% ali mostra que as regras funcionam nos casos óbvios, não que o kit pega variações. O número que importa é o da **lógica**: 0 de 6. Foi ele que as sondas autenticadas (plano 5.2) atacaram, como mostra a seção acima.

## Como acrescentar um caso

1. Plante a falha num arquivo de `fixtures/planted/vuln-*`, com um comentário `FALHA PLANTADA (id)` e a CWE. Valores secretos sempre falsos.
2. Escreva a versão certa na gêmea limpa.
3. Acrescente as duas entradas em `fixtures/planted/manifest.json`: `id`, `app`, `kind`, `category`, `control`, `file` ou `messageIncludes`, `cwe`, `title` e `expect`.
4. Rode `lastro bench`. Se o kit não pegar, o caso entra com `expect: "missed"` ou `"question"` e vira item do roadmap. Não esconda a lacuna.

Falhas que valem plantar a seguir: variações das regras atuais (concatenação em várias linhas, ORM com SQL cru, segredo em YAML), upload sem limite, redirecionamento aberto, SSRF e as que vierem dos testes em aplicações reais.

## Limites

- O banco é pequeno e escrito por quem conhece o kit. Ele mede regressão e o tamanho da lacuna de lógica. Não prova a efetividade contra falhas desconhecidas.
- O resultado depende da versão do catálogo. Compare medições da mesma versão.
- A data de referência fica fixa no manifesto (`referenceDate`), para que prazos (revisão do modelo de ameaças) não mudem o resultado com o passar dos dias.
