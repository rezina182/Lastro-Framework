# O LASTRO na pipeline

Como levar o resultado do `lastro check` para o CI e para o painel de segurança do repositório.

## Saída SARIF (`lastro check --sarif`)

```
lastro check --allow-incomplete --sarif lastro.sarif
```

Grava os achados em SARIF 2.1.0, o formato que a aba Security do GitHub (code scanning) lê. O código de saída do check não muda: o portão continua sendo o `lastro check`, e o SARIF só mostra os achados no painel.

O que entra:

| No relatório do LASTRO | No SARIF |
|---|---|
| Controle que falhou e tem achado | Uma regra com o ID do controle (ex.: `CORE-006`), o título e a correção |
| Cada achado desse controle | Um resultado. Crítico e alto saem como `error`, médio como `warning` e baixo como `note`, com a severidade de segurança na escala do GitHub |
| Achado com arquivo (`ci.yml:7`) | O alerta aponta para o arquivo e a linha |
| Achado sem arquivo (sonda HTTP, rota da aplicação, arquivo que falta) | O alerta aponta para `.lastro/profile.json`, e a mensagem diz onde o problema está de fato |
| Risco aceito em `.lastro/risks/` | Supressão com o ID do risco (o painel mostra o alerta como fechado) |
| Achado no baseline | Resultado marcado como `unchanged` (dívida conhecida); achado novo sai como `new` |
| Controle sem prova ou verificado | Nada. SARIF descreve problema encontrado, não falta de prova. O veredito "incompleto" segue no código de saída |

A identidade de cada alerta é a impressão digital do achado no kit, a mesma do baseline. Por isso o alerta continua o mesmo quando a linha muda de lugar.

O arquivo não leva o caminho da sua máquina: as localizações são relativas à raiz do repositório.

### Enviar para o GitHub

Um passo depois do check, com a Action oficial de envio de SARIF fixada por SHA e a permissão `security-events: write` só nesse job. O envio de SARIF em repositório privado depende do plano do GitHub (code scanning). Veja a [documentação do GitHub sobre SARIF](https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/sarif-support-for-code-scanning).

A Action do LASTRO, descrita abaixo, já faz esse envio.

## Action reutilizável (`action.yml`)

A Action roda o `lastro check` no repositório de quem a usa, grava o SARIF, envia para o code scanning e por último aplica o portão. O kit vem junto com a Action, sem `npm install` e sem dependência.

```yaml
name: LASTRO

on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: read

jobs:
  lastro:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    permissions:
      contents: read
      security-events: write   # só para enviar o SARIF
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0             # o AG-015 lê o histórico do Git
          persist-credentials: false
      - uses: rezina182/Lastro-Framework@SHA_DO_COMMIT # v0.1.0
        with:
          allow-incomplete: 'true'   # enquanto há controle alto sem prova
```

Troque `SHA_DO_COMMIT` pelo SHA completo (40 caracteres) do commit do LASTRO que você revisou. Tag ou branch podem mudar depois, e o SHA não muda.

| Entrada | Padrão | O que faz |
|---|---|---|
| `root` | `.` | Pasta do projeto, relativa ao workspace |
| `sarif` | `lastro.sarif` | Arquivo SARIF a gravar |
| `upload-sarif` | `true` | `false` só grava o arquivo, sem enviar |
| `allow-incomplete` | `false` | `true` não falha o job no veredito "incompleto". Achado bloqueante falha sempre |
| `category` | `lastro` | Categoria do envio no code scanning |
| `node-version` | `22` | Versão do Node.js |

Saídas: `verdict` (`pass`, `fail`, `incomplete` ou `error`), `exit-code` e `sarif`.

**O que a Action faz e o que não faz**
- O check só lê o repositório. A única escrita é o envio do SARIF, que precisa de `security-events: write` no job. Uma Action composta não declara permissão própria: quem decide é o job que a chama. Por isso deixe a permissão só nesse job.
- O SARIF é enviado antes do portão. Com o portão falhando, o painel recebe os achados do mesmo jeito.
- Nenhum valor de entrada é colado no script. Todos passam por variável de ambiente, o que evita injeção de comando por entrada.
- Entrada booleana fora de `true` ou `false` é erro. Sem código de saída do check, o portão falha (falha fechada).
- Se o check não rodar nesta execução, por erro de uso ou de configuração, nenhum SARIF é enviado. Assim um arquivo antigo não sobe.
- Não roda sondas HTTP. As sondas ficam para execução manual em staging, com aviso, como em [SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md).
- Em PR vindo de fork, o GitHub dá ao token só leitura, e o envio do SARIF falha. Nesses repositórios, use `upload-sarif: 'false'` em `pull_request` e envie só no `push`.

## Comentário no PR (`--pr-comment`)

```
lastro check --allow-incomplete --pr-comment comentario.md
```

Grava, em Markdown, o que a pessoa que revisa o PR precisa ver:

- o veredito do portão e o porquê, numa frase;
- contra qual baseline a comparação foi feita, ou o aviso de que sem baseline todo achado conta como novo;
- a tabela dos achados **novos desde o baseline**, com o bloqueante primeiro (até 30 linhas; o resto fica no SARIF);
- quantos achados são dívida conhecida, quantos têm risco aceito, quais controles altos ou críticos estão sem prova, e a Nota SSDLC.

O comentário só informa. O portão continua sendo o código de saída do check, e confirmar, aceitar risco ou atestar continua sendo decisão de uma pessoa.

O texto que vem do repositório (mensagem do achado, arquivo) é neutralizado antes de entrar no comentário: `@` não vira menção, `#12` não vira link de issue, HTML e links viram texto e a barra vertical não quebra a tabela. Assim um achado não consegue chamar alguém nem injetar conteúdo no PR.

### Pela Action

Na Action, ligue `pr-comment: 'true'` e dê `pull-requests: write` ao job:

```yaml
    permissions:
      contents: read
      security-events: write
      pull-requests: write     # só para o comentário
    steps:
      # ... checkout ...
      - uses: rezina182/Lastro-Framework@SHA_DO_COMMIT # v0.1.0
        with:
          pr-comment: 'true'
```

| Entrada | Padrão | O que faz |
|---|---|---|
| `pr-comment` | `false` | `true` cria ou atualiza o comentário em `pull_request` |
| `token` | o token do job | Token usado só no passo do comentário |

- O comentário tem um marcador fixo. A cada novo push no PR, a Action **atualiza** o comentário anterior do LASTRO em vez de criar outro. Só atualiza comentário de bot com o marcador, nunca um de pessoa.
- O envio só fala com `https://api.github.com`, sem seguir redirecionamento, com tempo limite. O token não aparece em log nem em erro.
- Se o envio falhar (PR de fork com token só leitura, permissão faltando), o passo só avisa. O portão não muda.
- Fora de `pull_request` (por exemplo, no `push`), o passo não roda.

Pela CLI, o mesmo envio é `lastro pr-comment --file comentario.md --repo dono/nome --pr N`, com o token em `GITHUB_TOKEN`.

## Portal como artefato do job (`portal`)

Com `portal: 'true'`, a Action roda `lastro site` depois do check e guarda o portal estático ([PORTAL.md](PORTAL.md)) como artefato do job, com o nome `lastro-portal`. Para abrir, baixe o artefato na página da execução, descompacte e abra o `index.html`. O portal não tem script e não precisa de servidor.

```yaml
      - uses: rezina182/Lastro-Framework@SHA_DO_COMMIT # v0.1.0
        with:
          portal: 'true'
          portal-redact: 'Empresa X,Produto Y'   # opcional
          portal-retention-days: '30'
```

| Entrada | Padrão | O que faz |
|---|---|---|
| `portal` | `false` | `true` gera o portal e guarda o artefato |
| `portal-redact` | vazio | Termos trocados por `[omitido]` em todas as páginas |
| `portal-retention-days` | `30` | Dias que o artefato fica guardado, de 1 a 90 |

- Guardar artefato não pede permissão extra no job.
- **Quem baixa:** em repositório público, qualquer pessoa com conta no GitHub baixa o artefato; em privado, só quem tem acesso de leitura. O portal mostra achados, arquivos e rotas da aplicação. Em repositório público, use `portal-redact` para nomes que não devem aparecer, ou deixe o portal desligado.
- Valor inválido em `portal` ou `portal-retention-days` falha o job antes do check, como nas outras entradas.
- Se o check não rodou, o portal não é gerado. Se a geração falhar, o passo só avisa: o portão continua sendo o check.
- O histórico (`lastro history --write`) não é gravado pela Action, porque gravaria no repositório. Sem histórico, o portal mostra só a execução atual.
