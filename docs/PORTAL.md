# Histórico e portal (`lastro history` e `lastro site`)

O relatório mostra uma foto. O histórico guarda as fotos ao longo do tempo, e o portal junta tudo em poucas páginas para quem desenvolve e para o time de segurança, sem servidor e sem script.

```bash
lastro history                 # compara agora com o último registro, sem gravar
lastro history --write         # grava o registro em .lastro/history/
lastro site --out ../portal    # gera o portal (uma aba por fase; veja a tabela abaixo)
lastro site --out ../portal --theme meu-tema.css --redact "Empresa X,Produto Y"
```

## O histórico

Cada `lastro history --write` grava um arquivo pequeno em `.lastro/history/` com: data, versões do kit e do catálogo, portão de CI, nota de 0 a 10 (campo `grade`, opcional para registros antigos), percentuais (provado, máquina, atestado, falhando), taxa dos automáticos, contagem de risco confirmado e potencial, ameaças, que sondas rodaram (`http`, `active`, `auth`) e o **estado de cada controle**.

- **Só números, IDs e estados.** Nada de caminho de arquivo, mensagem de achado, URL ou segredo. Por isso o histórico pode ser versionado e publicado como artefato do CI.
- **Nunca sobrescreve.** Dois registros no mesmo segundo ganham sufixo.
- **Registro inválido é ignorado com aviso**, nunca entra no gráfico.
- Onde gravar: a cada release, ou num job agendado do CI. Gravar a cada PR enche o histórico de ruído.
- **No CI:** a Action do LASTRO gera o portal a cada execução e o guarda como artefato `lastro-portal` (entrada `portal: 'true'`, veja [PIPELINE.md](PIPELINE.md#portal-como-artefato-do-job-portal)). Ela não grava o histórico, porque isso escreveria no repositório.

## O portal

Uma aba por fase do ciclo ([FASES.md](FASES.md)), com a Apresentação antes e as Referências depois. O portal abre na **Apresentação** (`index.html`), a página de apresentação do LASTRO ([docs/index.html](index.html)). Nela, o botão "Abrir a interface de" e o nome da aplicação leva à **interface da aplicação**, que começa no Dashboard. A faixa do topo numera as abas pela fase e traz, à direita, os dois documentos completos (relatório técnico e playbook).

| Aba | Para quem | O que mostra |
|---|---|---|
| `index.html` **Apresentação** (fase 0) | todos, para começar | A página de apresentação do LASTRO, com o botão que abre a interface desta aplicação no Dashboard e uma linha com a Nota SSDLC e a data da execução. Sem a página no kit, sai uma versão simples, no visual do portal, com o mesmo link |
| `dashboard.html` **Dashboard** (fase 8) | todos, segurança e liderança | **A nota do ciclo seguro:** a Nota SSDLC (com a faixa: não avaliável, preliminar ou consistente, e a meta pelo risco), o **comprovado** separado em máquina, validado por outra pessoa e autodeclarado, o portão e o processo detectado (AI-DLC, assistido por IA ou sem sinais). **Por fase do ciclo** e **por escopo**, com o comprovado de cada um. **O que fazer agora, do maior risco para o menor:** corrigir o que falha, comprovar o que falta e criar as práticas que faltam, cada item com o que fazer, o que muda e o que não muda. Depois, **o ciclo, fase por fase** (um cartão por fase com o número desta aplicação, que leva à aba), as notas por dimensão, a evolução, os registros do histórico e o que exportar. Regra em [SCORE.md](SCORE.md#nota-ssdlc) |
| `desenho.html` **1 Desenho** | produto, negócio, dev e segurança | As **decisões de arquitetura** ([ADR.md](ADR.md)): cada uma com a situação, quem decidiu e os controles em que conta. **Mapa da aplicação** (veja [o mapa](#o-mapa-da-aplicação)): quem usa, as áreas, o que cada uma faz, que dados toca e o impacto de mudar cada dado. A **jornada do usuário** (veja [a jornada](#a-jornada-e-as-camadas)): as páginas em colunas pela quantidade de cliques a partir de uma entrada, quem vê cada uma, para onde leva e que área da API chama. A aplicação **em camadas**: interface, API, serviços, dados, infraestrutura, CI e serviços externos. Depois, o **modelo de ameaças**: ativos, o que o kit encontrou no código, a arquitetura com as fronteiras de confiança e as ameaças STRIDE por superfície |
| `construcao.html` **2 Construção** | quem desenvolve | **Os requisitos de cada escopo aplicável**, antes de escrever o código: cada controle com o resumo, como fazer certo, como é provado (pela máquina a cada execução ou por uma pessoa) e a situação de hoje, mais o comando `lastro scope` e a skill de requisitos no Kiro |
| `diagnostico.html` **3 Diagnóstico** | dev, segurança e liderança | **Sumário executivo** (os números que importam e por que a nota está assim), **nota por escopo** e **maturidade por fase do ciclo** (barras de 0 a 10, verde a partir de 8, azul a partir de 6, âmbar a partir de 4, vermelho abaixo) e, para cada escopo, quatro indicadores e cada controle com a situação, **como foi provado** (leitura do repositório, sonda HTTP, ou atestação com quem, quando e até quando) e o próximo passo |
| `priorizacao.html` **4 Priorização** | dev, segurança e liderança | As **decisões para agora**; até 15 **controles que exigem ação**, em ordem (bloqueantes, falhando, altos e críticos sem prova); até seis cartões **por que importam** (risco para o negócio, o que o kit encontrou, pilares afetados e como corrigir); **Em resumo** ([a história](#a-história-dos-resultados)); e, lado a lado, **para quem desenvolve** e **para o time de segurança** (atestações que vencem, riscos aceitos, dívida no baseline, risco confirmado e potencial, ameaças, automáticos e tickets) |
| `correcao.html` **5 Correção** | quem desenvolve e quem revisa | **Como a correção automática funciona** (branch `lastro/fix-...`, testes do projeto, descrição do PR; o responsável revisa e aceita, o kit nunca faz push), as falhas que o kit corrige sozinho, as que pedem código (com o que o kit viu e como corrigir) e como os testes provam a correção |
| `validacao.html` **6 Validação** | quem testa e atesta, segurança | **Os testes manuais sem prova**, do mais grave ao menos grave, com como verificar e o link para o roteiro no playbook; os controles que **provavelmente não se aplicam**, para uma pessoa confirmar; o **registro de decisões** (atestações, riscos aceitos, revisão e decisões de ameaça, com quem e até quando) e as **decisões pendentes** |
| `limites.html` **7 Limites** | todos | O que não foi medido e quem resolve: **o que você resolve hoje** (rodar com `--url`, `--active` ou `--auth`, declarar rotas no perfil), **o que o kit precisa evoluir** (com o peso que cada evolução destravaria), **o que fica com uma pessoa** e os **limites de leitura** nesta aplicação. O mesmo relatório sai em `lastro limites`. Nada disso conta como aprovado. No topo, o **alcance do LASTRO** (quanto do catálogo inteiro o kit provou), que serve para o kit evoluir |
| `controles.csv` e `notas.csv` | planilha | Um controle por linha, e uma linha por dimensão. Separados por ponto e vírgula; célula que começa com `=`, `+`, `-` ou `@` ganha um apóstrofo, para a planilha não executar fórmula |
| `referencias.html` **Referências** | todos | As fases, as partes que valem para todas, o **glossário** (pacotes e prefixos, estados, classes de risco, pilares, STRIDE, siglas e termos como sonda, CODEOWNERS, playbook e prova parcial, identificadores) e as fontes oficiais |
| `relatorio.html` | todos | O relatório completo de hoje (o mesmo do `lastro report`), que também abre com "Em resumo" |
| `playbook.html` | quem testa e atesta | Os roteiros dos controles manuais sem prova |

Todas as páginas têm a mesma moldura, no visual da página de apresentação: a faixa do topo com as abas, o cabeçalho roxo com a fase, a pergunta que ela responde e o número desta aplicação, e a **barra de filtros** (escopos aplicáveis, tipo de execução, data e hora em UTC, versão do catálogo). Cada aba de fase termina com **o LASTRO nesta fase** (o que o kit faz, os comandos e o que ainda falta construir) e os links para a fase anterior e a próxima.

Ao gravar numa pasta que já é portal, as páginas de versões anteriores (`analise.html`, `fases.html`, `mapa.html`, `escopos.html`, `decisoes.html`, `historico.html`, `glossario.html`) são apagadas.

### As decisões para agora (Priorização)

Até cinco cartões numerados, na ordem: corrigir o que bloqueia o portão (quem desenvolve); provar os controles altos e críticos sem prova (quem testa); confirmar o que provavelmente não se aplica (segurança); revisar o modelo de ameaças ou decidir as ameaças pendentes (segurança); confirmar a meta e o prazo (liderança). Cada cartão leva à aba com o detalhe. Os cartões só organizam o que o relatório já tem: quem decide continua sendo uma pessoa.

### O mapa da aplicação

Um mapa conceitual desenhado a partir do código, para quem precisa entender a aplicação sem ler o código. As áreas ficam em **faixas por quem as usa** (visitante sem conta, pessoa logada, administração), e os dados à direita, na ordem que cruza menos linhas:

- **Quem usa:** uma faixa para cada tipo de pessoa. O visitante aparece sempre que alguma área tem ação sem autenticação vista, ligado a ela por uma linha tracejada vermelha: é por ali que qualquer pessoa entra.
- **Áreas da aplicação:** os grupos de rotas (`/api/contas`, `/api/admin`...), com a cor de quem pode usar (verde exige login, azul é pública, vermelho tem ação sem autenticação vista).
- **Dados guardados:** as tabelas das migrações SQL e os modelos do Prisma, em destaque quando guardam dado pessoal, com quantas áreas usam cada um, e os serviços externos que o código chama.

Sem script (a CSP do portal não permite), o mapa ainda responde ao leitor:

- **Passar o mouse** (ou o foco do teclado) numa área, num dado ou em quem usa apaga o resto e destaca só as ligações dele.
- **O balão** de cada área lista as rotas, com o método, o caminho e se exige login; o de cada dado lista as áreas que o usam.
- **Clicar numa área** leva ao cartão dela, logo abaixo, com a lista completa das rotas.

Abaixo do mapa, cada área em linguagem simples (o que dá para fazer: consultar, criar, alterar, apagar; quem usa; que dados toca) e a tabela **"Se eu mudar um dado, o que é afetado"**, com as áreas que usam cada dado. É a resposta para "onde uma funcionalidade nova pode ter impacto".

A ligação entre área e dado é um indício: o nome da tabela ou do modelo aparece no código das rotas da área (`prisma.conta`, `FROM contas`, `Conta.find`). O kit não segue importações, então uma área que passa por um serviço pode tocar dados que o mapa não mostra.

### A jornada e as camadas

A **jornada** desenha as páginas em colunas: entrada (a raiz e as páginas de acesso), um clique, dois cliques, três ou mais, e as páginas que nenhum caminho alcança. Página sem caminho pode ser navegação que o kit não lê (um menu montado por dados, um link mandado por mensagem) ou página esquecida. Passar o mouse numa página destaca para onde ela leva; o balão traz o arquivo, os destinos e as áreas da API que ela chama. A tabela abaixo lista todas, com quem vê cada uma.

"Quem vê" é indício. A página é de **pessoa logada** quando confere a sessão: no servidor (`getServerSession`), num guarda de rota (`ProtectedRoute`, `useAuth`), coberta pelo middleware, ou perguntando à API quem está logado (`/api/auth/me`). **Sem checagem vista** não quer dizer pública, quer dizer que o kit não viu; a proteção que vale é a da API, no servidor.

As **camadas** vão da tela aos serviços de fora. Cada uma mostra o que o kit viu e em quais arquivos: as páginas e os frameworks de interface; as rotas e as áreas da API; as pastas de serviços, filas e tarefas; os bancos e as tabelas; o Dockerfile, os serviços do Compose (só os nomes), os recursos do Terraform e do Kubernetes (só os tipos) e as plataformas de hospedagem; o CI; e os SDKs e os hosts externos. Camada vazia não é falha, mas o que vive fora do repositório também fica fora do que o kit verifica.

A paleta padrão do LASTRO é roxa com destaque âmbar, sobre fundo lavanda claro (com versão para o modo escuro). Para outra aparência, um arquivo de tema (`--theme`) redefine as variáveis de cor (`--brand` e `--brand-2` para o cabeçalho e a faixa do topo, `--highlight` para o sublinhado dos títulos, `--accent` para links e números, `--ok-fill`, `--warn-fill`, `--bad-fill` e `--info-fill` para as barras).

Regras de segurança do portal:

- **Sem script, sem servidor, sem recurso externo.** Cada página tem CSP `default-src 'none'`. O gráfico é SVG estático.
- **Links em lista fechada.** Entre páginas, só para as páginas do próprio portal (com ou sem âncora, como `priorizacao.html#acao` ou `playbook.html#pb-AUTH-001`). Para fora, só para as fontes oficiais que os relatórios já usam (CWE, CVE, GHSA, ASVS e LGPD).
- **Tudo que vem do projeto é escapado.** Os testes conferem com um nome de perfil que contém HTML.
- **Não apaga nada que não seja dele.** O comando só grava numa pasta nova, vazia ou que já seja um portal (tem o marcador `.lastro-site`) e só com os nomes das páginas do portal.
- **Para compartilhar:** `--redact` troca os termos por `[omitido]` em todas as páginas, inclusive no histórico.

## A história dos resultados

O relatório (HTML e Markdown) e o portal abrem com a mesma narrativa, montada só com o que o relatório já tem:

| Parte | O que entra |
|---|---|
| **Já foi feito** | Controles provados pela máquina e por atestação; escopos com todos os controles provados; ameaças mitigadas; revisão do modelo de ameaças; o que melhorou e se a nota subiu desde o registro anterior (só no portal, que tem o histórico) |
| **Precisa de atenção** | O que piorou; controles falhando que não bloqueiam (gravidade menor, baseline ou risco aceito); atestações que vencem em 30 dias ou já venceram; mudança na superfície do código desde o modelo de ameaças; ameaças expostas; sondas HTTP que não rodaram; troca de versão do catálogo |
| **O que fazer agora** | Cada bloqueante com a correção; aviso quando `lastro fix` resolve; os controles altos e críticos sem prova (playbook); o próximo passo da maturidade |
| **O que alguém precisa decidir** | Revisar o modelo de ameaças; ameaças sem decisão; aceitações que vencem; dívida no baseline; aceitar ou corrigir bloqueantes; a meta de maturidade |

Cada lista mostra até oito itens e diz quantos ficaram de fora.

Comparar execuções de tipos diferentes engana. Se a anterior rodou as sondas HTTP (`--url`), as ativas (`--active`) ou as autenticadas (`--auth`) e esta não, o que virou "sem prova" não piorou, só não foi medido agora. Esses controles aparecem num aviso próprio, e não em "Pioraram", e os indicadores avisam a troca. Para acompanhar a evolução, grave o histórico sempre com o mesmo tipo de execução (por exemplo, o job agendado com `--url` em staging). Em "O que fazer agora", cada bloqueante traz o motivo concreto do achado (por exemplo, "o modelo de ameaças é um rascunho"); o texto genérico do catálogo só entra quando o achado não diz nada. A narrativa não cria prova nem muda estado: se um controle não tem evidência, ele aparece como "falta provar", mesmo que o código pareça certo.

## No CI

Um job agendado pode rodar `lastro history --write` e `lastro site --out portal`, e publicar a pasta como artefato ou numa página interna. O portal não precisa de login porque não tem formulário nem ação: só leitura. Ainda assim, ele descreve fraquezas da aplicação. Publique só onde o time de segurança e o time dono têm acesso.

## Limites

- O portal não decide nada. Atestar, aceitar risco e decidir ameaças continuam sendo feitos nos arquivos de `.lastro/`, por uma pessoa (ou pelo agente, com a confirmação dela).
- Números de versões diferentes do catálogo não são comparáveis: o Dashboard avisa quando o catálogo mudou entre dois registros.
- O gráfico mostra evidência, não segurança. Uma linha subindo quer dizer mais prova, não "mais seguro".
