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

O próximo passo deste item é uma Action reutilizável do LASTRO que já faz isso, e depois o comentário no PR com o que mudou desde o baseline.
