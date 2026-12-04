# Leitura da plataforma (GitHub)

Alguns controles não dependem do código, e sim da configuração do repositório: a branch de produção exige PR e aprovação? Os PRs foram aprovados por outra pessoa? Os alertas de dependência vulnerável estão dentro do prazo? Com `--github`, o `lastro check` lê essa configuração na API do GitHub.

```
LASTRO_GITHUB_TOKEN=... node verifier/bin/lastro.js check --github
```

## O que é lido

| Controle | O que o kit confere | Passa | Falha |
|---|---|---|---|
| CORE-014 | A branch padrão: proteção ativa, regras (rulesets) e, com leitura de administração, a proteção clássica | Exige PR, ao menos uma aprovação e bloqueia force push: **prova parcial** (falta uma pessoa confirmar na prática que um push direto é recusado) | Aceita push direto (alto, bloqueia o portão); protegida sem exigir PR, PR sem aprovação ou force push liberado (médio) |
| CORE-018 | Os últimos 20 PRs mesclados: alguma aprovação de outra pessoa, não da autora | 80% ou mais com aprovação independente: **prova parcial** | Abaixo disso, só uma nota: teste automático no CI também vale como evidência, e o kit não sabe disso pelo GitHub |
| CORE-053 | Os alertas abertos do Dependabot | Nenhum crítico ou alto aberto há mais de 30 dias: **prova parcial** (falta a política de prazos documentada e o SBOM) | Crítico ou alto aberto há mais de 30 dias (alto, bloqueia o portão) |
| AG-009 | Com o token **que o agente usa**: a permissão dessa credencial no repositório, a proteção da branch padrão e, em cada regra (ruleset) de PR, se o GitHub deixa essa credencial ignorá-la (`current_user_can_bypass`). O kit só lê; nunca tenta o push | A credencial não tem escrita, ou tem escrita mas a branch exige PR com aprovação e ela não passa por cima: **prova parcial** (falta confirmar que é a mesma credencial do agente) | Escrita e branch sem PR (alto); PR sem aprovação (alto); administrador sem a trava "Do not allow bypassing" ou credencial que pode ignorar a regra (médio) |

O AG-010 (rede do agente negada por padrão) não aparece em nenhuma API do GitHub: continua sendo provado por uma pessoa, no ambiente onde o agente roda.

Passar nunca verifica o controle sozinho: a pessoa confere o resto e registra com `lastro atestar`.

## O token

- Use um **fine-grained token** só deste repositório, com permissão **somente de leitura** em: Metadata, Administration (para a proteção clássica), Pull requests e Dependabot alerts. Sem token, só repositório público é lido, com o limite de 60 requisições por hora do GitHub.
- O token fica na variável de ambiente `LASTRO_GITHUB_TOKEN`. Ele nunca é gravado, nem aparece em nota, achado, relatório ou mensagem de erro.
- O repositório vem do remoto `origin` do Git (`github.com/dono/nome`). Se não houver, informe com `--github-repo dono/nome`.

## Regras de segurança

- Só `GET`, só em `https://api.github.com`, sem seguir redirecionamento, com tempo limite de 15 segundos por requisição e teto de 40 requisições.
- Erro de rede, token recusado, falta de permissão, limite de requisições ou recurso não encontrado deixam a leitura **inconclusiva**: nenhum achado e nenhuma prova parcial. Desconhecido não é aprovado.
- Protegida pela regra clássica, mas sem permissão para ler o detalhe: o kit não afirma que falta PR; a nota pede para conferir ou dar a leitura de administração ao token.
- O aviso no início da execução diz que a leitura vai acontecer e se há token.

## O que ligar na plataforma (recomendação do processo)

Ligue estas configurações quando o repositório receber mudanças de mais de uma pessoa, ou de agentes de IA com permissão de push. Num projeto de uma pessoa só, em fase inicial, registre a decisão como risco aceito com prazo (`.lastro/risks/`), e o kit volta a cobrar quando ele vencer.

1. **Proteção da branch de produção (CORE-014):** em Settings, Rules, Rulesets, crie uma regra para a branch padrão com *Require a pull request before merging*, *Block force pushes* e *Restrict deletions*. Com outra pessoa no projeto, exija ao menos uma aprovação: é o que também prova a revisão independente (CORE-018).
2. **Alertas do Dependabot (CORE-053):** em Settings, Advanced Security (ou Code security), ligue *Dependabot alerts*. Sem eles, ninguém fica sabendo de dependência vulnerável, e o kit não tem o que ler.
3. **Atualizações do Dependabot (CORE-005):** o arquivo `.github/dependabot.yml`, que o `lastro fix` cria.

## O que ela não prova

- Que a regra é aplicada na prática (alguns planos mostram a regra sem aplicá-la): por isso o CORE-014 continua pedindo o teste de um push recusado.
- Que a revisão foi boa: o kit vê que outra pessoa aprovou, não o que ela conferiu.
- A política de prazos do time: o kit usa 30 dias para crítico e alto como referência.
