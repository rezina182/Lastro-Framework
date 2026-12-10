# Registro de mudanças

Segue [SemVer](https://semver.org/lang/pt-BR/). O catálogo tem versão própria em `catalog/packs.json`.

## [0.1.0] - não publicado

### Adicionado (sonda em volume do WEB-017)
- `profile.rateProbes` ([docs/PROFILE.md](docs/PROFILE.md#rotas-para-a-sonda-em-volume)): até 5 rotas sensíveis para a sonda em volume. Ela só roda com `--url`, `--active` e `--confirm-non-production`, nunca na URL de produção, e só nas rotas declaradas.
- **Como funciona:** até 30 requisições seguidas por rota, no ritmo e no teto das outras sondas, parando no primeiro limite. `{n}` e `{rand}` no corpo mudam o dado de teste a cada tentativa.
- **Resultado:**
  - limitou: nota com o número de requisições até o limite;
  - 30 sem limite: o WEB-017 falha com prova HTTP;
  - 404, 405, falta de resposta ou só erro do servidor: inconclusivo.
- A sonda soma com o detector no código: o controle continua manual, e falta conferir o limite por conta e a chave do limitador (WEB-011). A rota que limitou em execução não é acusada pelo código, porque o limite pode estar fora dele (gateway, middleware).
- Inconclusivo, nunca "passou" nem "sem limite": a recusa antes de processar (400, 415, 422) e a rota que exige sessão (401, 403). No App B, o desafio antirrobô é conferido antes do limitador, e um pedido recusado nunca seria contado.
- A primeira requisição sem resposta ganha duas novas tentativas, com espera, porque um staging que dorme sem tráfego só acorda com ela (L-B20). Falta de resposta no meio da série continua inconclusiva.
- Na rodada no staging do App B, a recuperação de senha passou a limitar na 9ª requisição seguida (429), com e-mails `@invalid.test`.

### Adicionado (mais quatro modelos de política)
- [docs/POLITICAS.md](docs/POLITICAS.md): modelos para **CORE-054** (funções caras e defesas), **AUTH-015** (caminhos de autenticação), **PII-004** (aviso de privacidade para crianças e adolescentes) e **RT-002** (limites de conexão em tempo real). Agora são 12 dos 45 controles de processo.
- Conferência com o código:
  - **CORE-054:** a defesa declarada aparece no arquivo citado.
  - **AUTH-015:** a rota está no arquivo. Toda rota de entrada que a descoberta acha no código está na política, porque o controle pede que nenhum caminho fique sem documento. E a força é a mesma: um caminho que dá acesso à conta sem o segundo fator que outro caminho pede tira a política da conta.
  - **PII-004:** o texto do aviso está na tela.
  - **RT-002:** os três limites estão no código, e o limite por origem cabe uma sala cheia atrás do mesmo IP.
- Os rascunhos passaram a buscar só no código do servidor. Navegador, testes e a configuração do agente e do CI ficam fora. O palpite do tipo do caminho no AUTH-015 confere a recuperação primeiro e exige "sso" como pedaço inteiro do caminho. No App B, "professores" saía como SSO.

### Adicionado (eventos de segurança registrados, CORE-025, lição L-B22)
- Prova assistida do **CORE-025** (verifier/src/assist.js `securityEvents`). A descoberta de rotas lista as rotas de escrita de login e de senha: entrar, troca, recuperação, redefinição e segundo fator. A rota sem nenhum registro de evento de segurança no handler faz o controle falhar com prova de máquina (médio). Com registro, fica a nota, e o controle continua sem prova: falta conferir no log real o usuário, o fator e a origem.
- Vale como registro:
  - uma chamada de log ou de auditoria no handler (`logger.warn`, `audit(...)`, `historico.create`, `registrarEvento`);
  - o módulo importado com nome de log ou de auditoria;
  - a função local que registra, seguindo as chamadas.
- Não vale como registro:
  - o `console.error(err)` do catch, que registra a exceção, não o evento;
  - o log de acesso (morgan, pino-http), que mostra o status mas não quem tentou. Ele é citado no achado.
- `lastro-ignore security-event: motivo` justifica o registro feito em outro ponto.
- **Leitura do handler inteiro**, que vale também para o WEB-017: da linha da rota até os parênteses fecharem, sem contar o texto entre aspas. Quando a rota passa a função pelo nome, o detector lê o corpo dela. Em Python, a leitura vai até a próxima rota.
- Bench: P-028 e a gêmea C-037. Resultado: 44 de 48, 0 falso positivo em 37 limpas. A primeira leitura deu falso positivo no App B (registro de auditoria fora da janela fixa), que virou a lição L-B22.

### Adicionado (irmão automático e mapa de prova mais preciso)
- **Irmão automático** (verifier/src/siblings.js): quando o controle automático de um requisito do ASVS passa no código de produção, o manual do mesmo requisito ganha prova parcial da máquina, com a nota do que falta conferir. São 15 pares, escritos à mão com o motivo. Alguns exemplos: CORE-031 com CORE-059 (SQL), CORE-032 e CORE-037 com CORE-008 (comando e execução dinâmica), CORE-030 com CORE-009 (HTML), CORE-046 com CORE-061 (hash) e CORE-047 com CORE-060 (aleatoriedade).
- O manual nunca fica verificado por essa ligação. Irmão que falha no código de produção não dá crédito nem derruba o manual: a mesma falha não conta duas vezes, e a nota aponta o irmão. Achado só em arquivo de teste não trava o crédito, como na Nota SSDLC.
- Ficam fora, de propósito, os pares que compartilham requisito mas enganariam. O AUTH-044 (a rota exige login) não prova o AUTH-027 (acesso por objeto), e o AUTH-040 (limite por IP) não prova o AUTH-005 nem o AUTH-006.
- Mapa de prova: CORE-018 (revisão de outra pessoa) e CORE-053 (prazos do Dependabot) passam para o caminho "plataforma", porque o `--github` já os lê. Eles e os manuais com irmão aparecem no `lastro gaps` como "a máquina já testa em parte".
- Nos clones, sem nenhuma ação humana, ganharam prova parcial 6 controles manuais no App A, 15 no App B e 7 no App C.

### Adicionado (antiautomação nas rotas sensíveis, WEB-017, lição L-B21)
- Prova assistida do **WEB-017** (verifier/src/assist.js `rateLimits`). A descoberta de rotas lista as rotas de escrita sensíveis ou caras: cadastro, recuperação de senha, envio de código ou e-mail, contato, convite, exportação, pagamento e geração por IA. O login fica com AUTH-016 e AUTH-040.
- Se uma rota alcançável sem login não tem limitador nem desafio antirrobô à vista, o controle falha com prova de máquina (médio). Se tem, fica só a nota, e o controle continua sem prova: falta testar em volume no staging.
- O que vale como limitador:
  - limitador global: `app.use`, `register`, `default_limits`, middleware do Next.js ou `limit_req` do nginx;
  - limitador ou captcha ao lado da rota ou dentro do handler;
  - resposta 429;
  - módulo importado com nome de limitador ou de captcha;
  - função local que usa o limitador, seguindo as chamadas;
  - constante montada com um limitador.
- A rota com sessão, ou a de um roteador montado com autenticação, não é acusada: ela aparece na nota como não conferida. `lastro-ignore rate-limit: motivo` justifica o limite feito fora do código (gateway, WAF, CDN).
- Bench: P-027 e a gêmea C-036. Resultado: 43 de 47, 0 falso positivo em 36 limpas. A primeira leitura deu falso positivo no App B (limitador com nome próprio e rota de administração que parecia pública), que virou a lição L-B21. No App C, três rotas sem limite no código.

### Adicionado (políticas estruturadas)
- **Políticas em `.lastro/policies/<ID>.json`** (verifier/src/policy.js, [docs/POLITICAS.md](docs/POLITICAS.md)): o documento que um controle manual pede, num formato que o kit lê. Há modelos para CORE-023 (destinos de log), CORE-040 (regras de validação), CORE-043 (chaves), CORE-050 (classificação), PII-001 (coleta mínima), PII-002 (retenção e exclusão), UP-004 (uploads) e AUTH-026 (funções). O kit confere os campos, o prazo de revisão (até 400 dias) e a coerência com o código: o arquivo citado existe e tem a chamada de log, o segredo, a exclusão, a função; o algoritmo não é fraco; o limite `fileSize` do código não passa do da política.
- A política válida, coerente e com a versão atual aprovada num PR por outra pessoa (`--github`) vira prova parcial do controle sem prova, na Nota SSDLC, na parte revisada por outra pessoa. Inválida, incoerente, vencida ou sem revisão não conta, e a nota ou o aviso dizem por quê. Nunca verifica o controle, não vale para controle automático e não esconde falha.
- `lastro politica [novo ID [--write]]`: lista o estado de cada política e gera o rascunho com o que o código já mostra (arquivos de log, variáveis com nome de chave, uploads e o limite de tamanho). O resto sai com `LASTRO-PREENCHER`, que impede a política de contar. O `lastro gaps` mostra os controles que têm modelo.
- ROADMAP: a contagem dos manuais por caminho foi corrigida (plataforma 2, processo 45), depois que o AG-010 voltou para uma pessoa.

### Mudado (o agente sobe o PR quando a pessoa deixa)
- Hook `lastro-publish`: o push de uma branch de trabalho pelo nome e a abertura do PR passam a **pedir confirmação** no Kiro, em vez de bloquear. Continuam bloqueados push na branch principal ou de entrega, push sem branch explícita, force push, apagar branch, `--all`/`--mirror`/`--tags`, push encadeado com outros comandos, merge, aprovação, release e publicação. Entrada grande demais para conferir agora bloqueia (antes passava).
- `lastro pr-open`: abre o PR da branch de trabalho pela API do GitHub, sem precisar do `gh`. Recusa a branch principal como origem, devolve o PR já aberto em vez de abrir outro, nunca faz merge e não deixa o token em mensagem.
- Agentes `lastro` e `lastro-qa-si` e skill `lastro-pr`: perguntam "posso subir o PR?", e com o sim fazem o commit, o push e abrem o PR. As permissões negam merge, aprovação, release, publicação e force push.

### Adicionado (detectores no código: cifra, log e TLS entre serviços)
- Prova assistida de quatro controles manuais: **CORE-045** (DES, 3DES, RC4, Blowfish, modo ECB e `createCipher` em JS e Python), **CORE-028** e **PII-003** (senha, token, segredo, corpo ou cabeçalhos inteiros da requisição no log; texto entre aspas, tamanho e máscara não contam) e **CORE-049** (`sslmode=disable`, `ssl: false` ou `tls: false` em cliente de banco, fila ou cache). Achou: o controle falha com prova de máquina (médio). Não achou: nota do que foi lido e do que falta. `lastro-ignore weak-cipher|sensitive-log|plaintext-service: motivo` justifica.
- Bench: P-024 a P-026 e as gêmeas C-033 a C-035. Resultado: 42 de 46, 0 falso positivo em 35 limpas. Sem achado nos clones dos Apps A, B e C.

### Adicionado (portão do agente lido no GitHub, AG-009)
- Com `--github` e o token que o agente usa, o kit lê a permissão dessa credencial, a proteção da branch padrão e, em cada regra de PR, se o GitHub deixa a credencial ignorá-la. Sem escrita, ou com escrita mas sem como passar por cima da aprovação: prova parcial. Escrita com branch sem PR ou PR sem aprovação: achado alto; administrador sem a trava de bypass ou credencial que pode ignorar a regra: médio. Sem token ou sem a permissão informada: inconclusivo. O kit só faz GET; nunca tenta o push. A leitura da proteção é feita uma vez e serve ao CORE-014 e ao AG-009.
- O AG-010 (rede do agente) saiu do caminho "plataforma" no mapa de prova: nenhuma API do GitHub mostra isso, e ele continua com uma pessoa.

### Adicionado (prova dos cenários guardada)
- A rodada que executa os cenários grava a prova em `.lastro/probes.json` (passaram, passo negativo, falhas e o SHA-256 de cada arquivo, nunca o corpo da resposta). A rodada sem `--auth` reaproveita por 30 dias, com a data: falha volta como falha, cenário que mudou perde a prova com aviso, e a revisão no PR é conferida de novo nesta execução. Rodada inconclusiva não apaga a prova anterior; registro adulterado invalida o arquivo. Veja [docs/CENARIOS.md](docs/CENARIOS.md#prova-guardada).

### Corrigido (sonda de inatividade com staging que dorme, lição L-B20)
- Depois da espera do AUTH-024, a rota protegida sem resposta é pedida de novo, até duas vezes, com o mesmo intervalo da primeira tentativa da rodada. Na rodada do App B, a hospedagem do staging dormiu durante os 33 minutos parados e o controle ficou inconclusivo. A requisição que não chega ao servidor não renova a sessão, então a tentativa nova não esconde a falha; sem resposta nas três, continua inconclusivo.

### Adicionado (playbook executável e agente QA de SI)
- **Cenários em `.lastro/scenarios/*.json`:** o passo a passo de um controle manual escrito para a máquina (quem pede, o quê, o que o servidor deve responder). O motor executa com `--auth` ou `--active` e `--confirm-non-production`, nunca na URL de produção, com host fixo em `--url`. Passo negativo não atendido derruba o controle com prova de máquina; cenário que passa, com passo negativo e PR aprovado por outra pessoa (`--github`), verifica; sem isso, prova parcial; preparação que falha ou sem resposta é inconclusivo. Arquivo inválido é ignorado com aviso. O corpo da resposta nunca vai para o relatório. Veja [docs/CENARIOS.md](docs/CENARIOS.md).
- **Agente `lastro-qa-si`** (QA de Segurança da Informação) e skill **`lastro-cenarios`**: um tema por vez, escolhe entre cenário, teste marcado, leitura do código ou pessoa para cada controle sem prova, roda no staging com aviso, manda a falha para correção e prepara um PR por tema.

### Adicionado (teste como prova, lição L-R18)
- `lastro check --test-results <JUnit>`: teste da aplicação marcado `[LASTRO <ID>]` de um controle manual prova o controle quando passa no CI, tem caso negativo no código e a versão atual do arquivo foi aprovada num PR por outra pessoa (conferido com `--github`). Sem isso, prova parcial com o que falta. Teste marcado que falha derruba o controle com prova de máquina. Arquivo ausente ou fora do formato é erro (falha fechada); clone raso e resultado mais antigo que o último commit não contam. Veja [docs/TESTE-COMO-PROVA.md](docs/TESTE-COMO-PROVA.md).
- Action: entradas `test-results` e `review-check`.
- Kiro: skill `lastro-testes` reescrita para o ciclo por tema (teste marcado, caso negativo, um PR por tema), steering novo `lastro-prova.md` para arquivos de teste e agente `lastro` com o fluxo "corrigir e provar".

### Adicionado (pacote `llm`, aplicação com modelo de linguagem)
- **Pacote `llm`** com a flag nova `llmFeatures`: LLM-001 a LLM-010, escritos a partir do texto oficial do OWASP Top 10 para aplicações com LLM 2026 (lições L-R16 e L-R17). Cobrem segredo fora do contexto oculto, autorização no código, saída do modelo como entrada não confiável, ferramentas mínimas com aprovação humana, limites de consumo, RAG autorizado antes da busca, conteúdo externo marcado e sem caracteres invisíveis, prompts fora do log cru, artefatos de modelo conferidos e teste adversarial.
- **Prova assistida do LLM-005:** arquivo que chama o modelo (SDKs comuns de JS e Python) sem limite de tokens em lugar nenhum é achado médio; `lastro-ignore llm-limit: motivo` justifica.
- **Perfil:** `llmFeatures` é opcional por ter entrado depois da versão 1 do perfil. Perfil antigo continua válido e a flag vale `false`, com aviso no relatório; o aviso cita o SDK quando o código usa um. Perfil com `false` e SDK no código também é avisado. `lastro init` deriva a flag das dependências e pergunta quando não vê.
- Steering `lastro-escopo-llm.md`, `lastro scope llm`, legenda, contexto de risco e skill de requisitos. O modelo de ameaças usa a superfície web para estes controles; superfície própria fica para depois.

### Mudado (sonda de inatividade até 30 minutos, lição L-B19)
- O teto de `authProbes.idleTimeout.seconds` subiu de 900 para 1800 segundos. O App B encerra a sessão depois de 30 minutos sem uso, e a sonda do AUTH-024 não conseguia testar esse prazo. Com 30 minutos, a rodada fica cerca de 33 minutos parada, e o aviso antes da rodada diz isso.

### Mudado (CORE-059 menos ruidoso, lição L-B18)
- A interpolação em SQL de literal, de ternário de literais ou de valor que só pode ser número (`Number`, `parseInt`, `Math.trunc` e afins, ou um `const` do mesmo arquivo declarado assim) sai da lista de achados e vira nota no relatório. Variável `let`, texto, concatenação e dado de requisição continuam achado. No App B, isso tirou a única falha real do CORE-059, um intervalo em milissegundos vindo da configuração. O bench ganhou o caso na gêmea limpa C-001 e continua com 0 falso positivo.

### Adicionado (cadeia de suprimentos do CI)
- **CORE-064** (automático, `repo.ci.script-injection`, alta, lição L-R13): texto que quem abre issue, PR ou comentário controla (título, corpo, mensagem de commit, nome de branch, `github.head_ref`), colado por `${{ }}` dentro de `run:` ou do `script:` do `actions/github-script`, é achado. O valor por `env:` passa, e `lastro-ignore script-injection: motivo` justifica.
- **CORE-065** (automático, `repo.ci.provenance`, baixa, lição L-R14, SLSA Build L1): o workflow que publica artefato (release, tag, npm publish, docker push, gh release...) gera atestação de proveniência (`actions/attest-build-provenance`, `npm publish --provenance`, `provenance:` do build-push-action). Sem workflow de publicação, não se aplica.
- **CORE-066** (automático, `repo.code.binary-artifacts`, média, lição L-R15, Scorecard Binary-Artifacts): executável, biblioteca compilada ou bytecode versionado no Git (.exe, .dll, .so, .jar, .class, .pyc, .wasm e outros, e arquivo sem extensão com cabeçalho PE, ELF ou Mach-O) é achado. Dependência instalada fica com o CORE-063, o wrapper do Gradle vira nota, `scan.excludePrefixes` tira pastas de propósito e, sem Git, fica sem prova. Sem caso no bench: as aplicações do bench não são repositórios Git; os testes usam repositórios temporários.
- **Bench:** P-022 e P-023, com as gêmeas C-031 e C-032. Resultado: 39 de 43 (91%), 0 falso positivo em 32 limpas. Catálogo: 166 controles, 58 lições, 45 verificações.

### Adicionado (frameworks de mercado)
- **[docs/FRAMEWORKS.md](docs/FRAMEWORKS.md):** primeira rodada da revisão do item 8. Mapeia por ID, aos controles do catálogo, o OWASP Top 10 for LLM Applications 2026, o Top 10 for Agentic Applications 2026, o SLSA 1.1, o OpenSSF Scorecard, o OWASP SAMM 2, o NIST AI RMF 1.0 e o AWS AI-DLC, com as lacunas de leitura e cinco propostas para o catálogo (pacote `llm`, proveniência, injeção de contexto em workflow, binário no repositório, colunas SAMM e AI RMF). Nenhum controle mudou. O `RESEARCH-REGISTER.md` ganhou as fontes e as lacunas. A edição 2025 do LLM Top 10, que o roadmap citava, foi arquivada pela 2026.

### Adicionado (prazos da sessão)
- **AUTH-024 nas sondas autenticadas** (`verifier/src/authprobe.js`, [docs/SONDAS-AUTENTICADAS.md](docs/SONDAS-AUTENTICADAS.md#prazos-da-sessão-auth-024)): com `--auth`, a validade do cookie de sessão do login (`Max-Age` ou `Expires`) sempre vira nota e prova parcial, nunca achado, com aviso acima de 30 dias. Com `authProbes.idleTimeout: { seconds: N }` (1 a 900), a sonda deixa a sessão da conta b parada por N segundos mais a margem e pede a rota protegida. Se a sessão ainda vale, é achado médio; se é recusada, nota. O aviso antes da rodada diz o tempo de espera. O login passou a devolver a validade do cookie (`lifetimeOf`, só o atributo, nunca o valor).

### Adicionado (sonda de redirecionamento)
- **WEB-015 em execução** (`redirectProbe` em `verifier/src/assist.js`): com `--url`, pede as rotas de `profile.redirectProbes` (ou o login, com `next`, `redirect` e `returnTo`) com o destino `lastro-sonda.invalid` em três formatos. Só faz GET, não segue o redirecionamento e usa um domínio que não resolve. Se mandar para fora (Location ou corpo da página), o controle falha com prova de máquina (média); se recusar, vira nota. O resultado se junta à leitura do código do mesmo controle. O esquema do perfil ganhou `redirectProbes` (até 10 rotas, caminho e parâmetro validados).
- **Bench:** D-012 (redirecionamento aberto no `vuln-web`) e o gêmeo C-030 no `clean-web`. Resultado: 37 de 41 (90%), 0 falso positivo em 30 limpas.

### Adicionado (contribuição)
- **Modelo de PR** (`.github/pull_request_template.md`), com o que muda, onde olhar com atenção, o que é leitura rápida, o que não muda, a validação e o checklist do revisor. O CONTRIBUTING ganhou as regras de tamanho: um assunto por PR, dividir quando o código passa de algumas centenas de linhas, refatoração separada, e dizer ao revisor onde está o risco.

### Adicionado (decisões de arquitetura)
- **ADR em `.lastro/decisions/`** (`verifier/src/adr.js`, [docs/ADR.md](docs/ADR.md)): um Markdown por decisão, com cabeçalho validado (id, título, status, data, quem decidiu, controles, ameaças, substitui) e texto livre com a seção "Decisão". A decisão "aceita", válida e com quem decidiu, vira prova parcial autodeclarada (metade do peso) dos controles manuais de desenho que lista, na Nota SSDLC. Nunca verifica um controle nem esconde falha. Proposta, rejeitada, substituída ou inválida não contam; inválida, substituída ainda aceita e controle fora do desenho viram aviso.
- **`lastro adr`** lista as decisões; **`lastro adr novo "Título" --controls ID,ID [--write]`** gera o rascunho, sempre "proposta" e sem quem decidiu, com o próximo id livre e sem sobrescrever.
- Portal: a aba Desenho mostra as decisões, a situação e onde cada uma conta. O relatório JSON traz `decisions`.
- Kiro: o hook `lastro-protect` pede confirmação ao gravar em `.lastro/decisions/` ou rodar `lastro adr novo --write`; a skill `lastro-requisitos` oferece o rascunho de cada decisão e nunca marca "aceita".

### Adicionado (prova assistida no código e bench)
- **UP-002, WEB-015 e CORE-036** ganharam prova assistida no código (`verifier/src/assist.js`). Upload com multer, busboy ou express-fileupload sem `limits.fileSize`, ou `request.files` do Flask sem `MAX_CONTENT_LENGTH`, reprova o UP-002 (média). Redirecionamento para um destino que vem da requisição reprova o WEB-015 (média); isso vale no servidor e no navegador. O servidor buscar uma URL que vem da requisição (fetch, axios, got, http, requests, httpx, urlopen) reprova o CORE-036 (alta). A leitura acompanha a variável atribuída no mesmo arquivo. Uma conferência visível (`startsWith('/')`, `hostname`, `origin`, função de lista permitida) vira só nota, e `lastro-ignore open-redirect`, `ssrf` ou `upload-limit` justifica na linha. Não achar não verifica o controle.
- **Corrigido:** as provas assistidas no código passaram a respeitar `scan.excludePrefixes` do perfil e a ler `.jsx` e `.tsx`.
- **Bench:** apps `vuln-input` e `clean-input`, com 3 falhas plantadas (P-019 a P-021) e 3 gêmeas (C-027 a C-029). Caso limpo com `probe: true` aceita também a nota da prova assistida. Resultado: 36 de 40 (90%), 0 falso positivo em 29 limpas.

### Adicionado (modo corrigir)
- **`lastro fix` para o AG-003** (`verifier/src/fix/codeowners.js`, [docs/CORRIGIR.md](docs/CORRIGIR.md)): cria `.github/CODEOWNERS` com dono para os arquivos de instrução do agente, `.lastro/` e `.github/`, ou acrescenta as linhas que faltam num CODEOWNERS existente. O dono vem de `--codeowner`, validado (`@usuario`, `@organizacao/time` ou e-mail). Sem ele, o modelo sai com `@LASTRO-PREENCHER`, e o AG-003 passou a recusar o marcador como dono: o controle segue falhando até uma pessoa preencher.

### Adicionado (pipeline)
- **Portal no CI:** a Action ganhou `portal`, `portal-redact` e `portal-retention-days`. Com `portal: 'true'`, roda `lastro site` depois do check e guarda o portal como artefato `lastro-portal`, pela Action oficial de artefatos fixada por SHA. Vem desligado por padrão. Valor inválido falha o job. Se o check não rodou, o portal não é gerado. Falhar na geração só avisa. O CI do kit passou a gerar o portal.
- **Comentário no PR** (`verifier/src/prcomment.js`, [docs/PIPELINE.md](docs/PIPELINE.md)): `lastro check --pr-comment ARQ.md` grava o veredito, os achados novos desde o baseline (bloqueante primeiro), a dívida, os riscos aceitos, os controles altos sem prova e a Nota SSDLC. O texto do repositório é neutralizado (sem menção, link de issue, HTML ou quebra de tabela). `lastro pr-comment` cria ou atualiza o comentário marcado pela API do GitHub, só em `api.github.com` e sem expor o token. Na Action, a entrada `pr-comment` vem desligada; ligada, roda só em `pull_request`, e falhar no envio só avisa. O relatório ganhou `baseline` (contagem e data).
- **Action reutilizável** (`action.yml` na raiz, [docs/PIPELINE.md](docs/PIPELINE.md)): uma Action composta que roda o `lastro check` com o kit que vem junto, grava o SARIF, envia pela Action oficial de upload (fixada por SHA, v4.39.5) e só então aplica o portão. As entradas passam por variável de ambiente, nunca coladas no script. Booleano inválido ou falta de código de saída falha o job. SARIF de execução que não rodou não é enviado. Por padrão, "incompleto" falha (`allow-incomplete: 'false'`). Não roda sondas HTTP.
- **`lastro check --sarif ARQ`** (`verifier/src/sarif.js`, [docs/PIPELINE.md](docs/PIPELINE.md)): grava os achados em SARIF 2.1.0 para a aba Security do GitHub. Uma regra por controle com achado e um resultado por achado de controle que falhou, com nível e severidade de segurança. A identidade do alerta é a impressão digital do kit. Risco aceito vira supressão com o ID e achado do baseline sai como `unchanged`. Achado sem arquivo aponta para `.lastro/profile.json`, com o lugar real na mensagem. Controle sem prova não entra. O caminho local da máquina não vai para o arquivo, e o código de saída do check não muda.

### Ajustes vindos do teste completo no App B
- **Modelo de ameaças:** cada ameaça abre com a pergunta do STRIDE, os controles com o estado e o porquê, o que a expõe ou deixa sem prova e a decisão registrada; a seção explica cada decisão (mitigar, aceitar, não se aplica) com o que muda e o que não muda. Só expõe a ameaça o achado médio ou maior, fora de arquivo de teste e sem risco aceito. Com `--write` e `--out` juntos, o Markdown descreve o modelo gravado.
- **CORE-012:** com o `threat-model.json` ignorado pelo Git, o achado diz que o arquivo existe mas não está versionado.
- **Sondas autenticadas:** uma nova tentativa, com 5 segundos de espera, quando a rota protegida não responde; login com HTTP 429 fica inconclusivo com o motivo (limitador do app) e o que fazer.
- **`lastro adapter kiro`:** avisa quando `LASTRO_CLI` não está definida, com o comando para Windows, macOS e Linux.
- **Backlog:** achado só em teste vai para P3; prova parcial da máquina desce um nível na verificação.

### Adicionado (Nota SSDLC no relatório técnico e "o que muda / o que não muda")
- **Relatório técnico (HTML e Markdown) abre pela Nota SSDLC**: a nota com o comprovado e a composição, as tabelas por fase e por escopo, o processo e a fila do que fazer em três partes, cada item com o que muda e o que não muda. A nota antiga aparece como "Alcance do LASTRO" na seção de maturidade.
- **Decisões para agora** (aba Priorização) dizem, cada uma, o que muda quando a pessoa confirma e o que não muda.
- **Governança do ciclo** (`govern`, SAMM Governance e grupo PO do NIST SSDF), transversal: começa no desenho e acompanha todas as fases, com nota e comprovado próprios no dashboard, no relatório e no terminal, fora da média das fases. Reúne CORE-011, CORE-013, CORE-014, CORE-043, CORE-050, CORE-053, AG-003, AG-014 e AG-015, que continuam também nas fases em que atuam.
- [docs/PLATAFORMA.md](docs/PLATAFORMA.md): o que ligar na plataforma (proteção de branch, alertas e atualizações do Dependabot) e quando registrar como risco aceito.

### Adicionado (processo declarado, AG-015 e temas da spec no catálogo)
- **`lastro processo`** e o bloco `process` do perfil (`declared`: `ai-dlc`, `assistido` ou `sem-ia`; `confirmedBy`; `confirmedAt`): compara o processo declarado por uma pessoa com o que o repositório mostra. Confere: o dashboard mostra "confirmado". Declarar menos que o repositório mostra é contradição (vale o mais exigente); declarar mais não sobe a nota. Skill nova `lastro-processo`; o agente valida o processo antes de apresentar a Nota SSDLC, e o hook `lastro-protect` pede confirmação para `lastro processo ... --write`.
- **AG-015** (automático, `repo.process.spec-fraction`, lição L-B17): a fração das mudanças de código dos últimos 90 dias que atualizaram a spec no mesmo commit. 80% ou mais é verificado; abaixo, falha média, sem bloquear o portão. Sem Git ou sem mudança de código, sem prova. Na Nota SSDLC vale a fração medida e substitui o item PROCESSO-SPEC.
- **Campo `specTopic` no catálogo**: o tema que a spec pode documentar sai do código (`ssdlc.js`) e vai para o controle (AUTH-026, CORE-023, CORE-040, CORE-043, CORE-050, PII-001, PII-002 e UP-004). O esquema confere a expressão e recusa quantificador aninhado.

### Adicionado (leitura da plataforma: GitHub)
- **`--github`** (`verifier/src/github.js`, [docs/PLATAFORMA.md](docs/PLATAFORMA.md)): lê, com token só de leitura em `LASTRO_GITHUB_TOKEN`, a proteção da branch padrão (CORE-014), a aprovação de outra pessoa nos últimos PRs mesclados (CORE-018) e os alertas do Dependabot críticos e altos abertos há mais de 30 dias (CORE-053). Só GET em `api.github.com`, sem redirecionamento, com tempo limite e teto de 40 requisições; o token nunca aparece no resultado. Passar vira prova parcial; push direto aceito e alerta vencido são achados altos; erro de permissão ou de rede é inconclusivo. O repositório vem do remoto `origin`, ou de `--github-repo`.

### Adicionado (atestação validada por outra pessoa e lastro atestar)
- **`validatedBy`, `validatedAt` e `validationRef`** no registro de atestação (`.lastro/status.json`): validada por outra pessoa, a atestação vale inteira na Nota SSDLC; só de quem fez, metade. O esquema recusa a mesma pessoa e validação anterior à coleta; validação com data no futuro conta como autodeclarada até lá.
- **`lastro atestar ID`** (`verifier/src/attest.js`): monta a atestação de um controle manual (`--by`, `--ref`, `--note`, `--days`, `--na`) ou a validação da que existe (`--validated-by`, `--validation-ref`). Sem `--write`, só mostra o trecho e os passos do PR; com `--write`, valida o arquivo inteiro antes de gravar e só troca uma atestação com `--replace`. Recusa controle automático.
- **Skill `lastro-atestar`** e o hook `lastro-protect` passando a pedir confirmação para `lastro atestar ... --write`. O playbook mostra o comando em "Como registrar".

### Adicionado (prova guardada das sondas e AUTH-044 entre arquivos)
- **Prova guardada das sondas HTTP** (`verifier/src/probestore.js`, `.lastro/probes.json`): a execução com `--url` grava o que as sondas mediram; a que não mede usa a última medida por até 30 dias, com a data na nota do controle, no topo do relatório e na barra do portal. Falha guardada volta como falha; sonda autenticada que passou continua prova parcial; arquivo inválido, de outro catálogo, de outro alvo ou vencido fica de fora com aviso. `--fresh` ignora a prova guardada e `--no-save-probes` não grava. O histórico marca a prova reaproveitada (`reusedModes`), e a comparação entre execuções não acusa "perdeu as sondas" quando ela foi usada. Item 11 dos ajustes do App B.
- **AUTH-044 segue o middleware entre arquivos**: montagens `app.use(...)` em várias linhas e o middleware que a montagem injeta na fábrica de rotas (`criarRotas(pool, { antesUpload: [sessao] })`, usado na rota como `...antesUpload`). Só conta se todas as montagens da fábrica passam autenticação naquele nome e se o nome é parâmetro da função. Tira o falso positivo de `POST /uploads/imagem` do App B. Item 5 dos ajustes do App B.

### Adicionado (Nota SSDLC e Dashboard)
- **Nota SSDLC da aplicação** (`verifier/src/ssdlc.js`, regra em docs/SCORE.md): o quanto a aplicação segue o ciclo de desenvolvimento seguro, fase por fase e por escopo, no que foi comprovado, sempre junto do **comprovado**. Verificado ou validado por outra pessoa vale 1; prova parcial e atestação autodeclarada valem 0,5; falhando e prática do time sem evidência valem 0; o que o LASTRO ainda não alcança fica fora da conta. Peso pelo risco, média das fases (a fraca entra, marcada), teto por vulnerabilidade confirmada real, e faixas pelo comprovado (abaixo de 30% não avaliável; até 69% preliminar; 70% ou mais consistente). Base: OWASP SAMM e OpenSSF Scorecard, com as fases do NIST SSDF, do Microsoft SDL e do AWS AI-DLC.
- **Processo detectado no repositório:** spec do Kiro (requisitos e desenho), arquivos de agente e a fração das mudanças de código dos últimos 90 dias que passaram pela spec (histórico do Git). A spec vale como prova parcial das práticas de desenho que ela documenta. Declarar menos que o encontrado vira contradição, e vale o mais exigente.
- **Dashboard** (`dashboard.html`, a fase 8, logo depois do Início, no lugar do Painel): a Nota SSDLC, o comprovado por origem, as fases, os escopos e a fila do que fazer, do maior risco para o menor (corrigir, comprovar, criar práticas), cada item com o que fazer, o que muda e o que não muda.
- **O portal abre na página de apresentação do LASTRO** (`docs/index.html`, aba Apresentação): o botão "Abrir a interface de" e o nome da aplicação leva à interface da aplicação, que começa no Dashboard. O antigo Início sai; o cartão por fase passa para o Dashboard e as decisões para agora ficam na Priorização. Sem a landing no kit, sai uma página simples com o mesmo link.
- A Nota SSDLC aparece no topo de todas as páginas da interface, no Dashboard, no Diagnóstico (fases e escopos), no histórico (`ssdlcGrade`, `ssdlcProvenPct`) e na saída do `lastro check`. A nota antiga passa a se chamar **alcance do LASTRO** e fica na aba Limites: ela serve para o kit evoluir.

### Adicionado (lote de ajustes do App D: MFA, Angular, correções e catálogo)
- **Login com segundo fator na sonda autenticada**: `login.extra` (campos fixos, como o token de teste do anti-robô), `login.mfa` (etapa do código, com o desafio devolvido pela primeira etapa) e `accounts.*.totpEnv` (nome da variável de ambiente com o segredo TOTP da conta de teste; o valor nunca vai ao perfil nem ao relatório). TOTP próprio, sem dependência (RFC 6238). Não contorna o MFA: o kit confere que a senha sozinha não abre sessão (AUTH-014) e espera o próximo passo de 30 s se o código já foi usado.
- **Descoberta**: json-server (`db.json`) vira superfície sem autenticação vista em AUTH-044 (só nomes de coleção e campo, nunca valores), roteador do Angular, `HttpClient` como chamada externa e SDKs do Firebase como serviço externo.
- **`lastro fix`** passa a corrigir também CORE-001 (bloco no `.gitignore` da raiz) e CORE-005 (Dependabot agrupando minor e patch, com major separado), orienta quando só `.lastro/` está sem rastreio e roda o teste em subpasta com um único `package.json`.
- **CORE-063** (automático, `repo.deps.vendored`): `node_modules`, `.venv`, `venv` ou `site-packages` versionados em qualquer nível. Usa `git ls-files`; sem Git ou com erro, fica sem prova. Relata contagem e pastas, nunca arquivo por arquivo.
- **CORE-062 calibrado**: a chave de API do Google dentro de uma configuração web do Firebase (3 ou mais campos típicos a até 8 linhas) vira aviso, não achado, com o lembrete de conferir as APIs permitidas, as regras de segurança e o App Check.
- Cinco lições novas (L-B15, L-D01 a L-D04, a fonte `app-d` entra no esquema). Catálogo com 163 controles, 54 lições e 42 verificações automáticas.

### Corrigido (teste completo no App B)
- As sondas de login errado (AUTH-040 e AUTH-041) passam a mandar os campos fixos de `login.extra`, como o token de teste do anti-robô. Recusa antes de conferir a senha (HTTP 400, 415 ou 422) fica **inconclusiva**: antes, virava "sem limite" na força bruta e "aprovado" nas credenciais padrão (L-B16).
- AUTH-044 trata como públicas por natureza a redefinição de senha (`/redefinir`), a segunda etapa do login com MFA (`/mfa`, `/2fa`, `/otp`, `/totp`) e a verificação ou o aceite de convite (`/convite/verificar`, `/invite/accept`). Criar convite (`/convites`) e rotas como `/mfa-config` continuam precisando de autenticação vista.
- O relatório diz o motivo real de um automático sem prova (por exemplo, "o limitador cortou o teste"), em vez de sempre pedir `--url`.
- AUTH-043 não acusa mais o hash de enganação que iguala o tempo de resposta quando o e-mail não existe (`hashFalso = await hashSenha('...')`). Só o nome do destino dispensa, e só para texto solto: uma constante de senha padrão continua sendo achado.

### Adicionado (sonda de escrita entre contas)
- A sonda de acesso por objeto (AUTH-027) passa a tentar também `PUT`, `PATCH` e `DELETE` no objeto da outra conta, quando o item de `authProbes.objects` declara `writes`. Achado crítico se a escrita for aceita, nos dois sentidos, com a releitura pela dona para dizer se o valor foi gravado. Foi a lacuna que o App C mostrou: as rotas por id só têm `PUT` e `DELETE`, e a sonda só lia.
- Travas, porque a sonda muda dados no ambiente de teste: a dona precisa conseguir a mesma edição no próprio objeto antes da tentativa entre contas (senão fica inconclusiva, nunca aprovada); `DELETE` só roda com `"allowDelete": true` no perfil e é validado pelo esquema; `DELETE` não leva corpo; passar não verifica o controle. Nenhum resultado carrega cookie, senha, usuário nem o corpo enviado.

### Adicionado (fase 7: relatório dos limites do kit)
- `lastro limites` (com `--out` e `--json`) e a aba Limites refeita em quatro partes: o que você resolve hoje sem mudar o kit (rodar com `--url`, `--active` ou `--auth`, declarar rotas no perfil), o que o kit precisa evoluir (sondas novas, sondas com duas contas, leituras do código, configuração da plataforma, cada uma com o peso de nota que destravaria), o que fica com uma pessoa e os limites de leitura nesta aplicação (rotas sem autenticação vista, dados sem área, páginas sem caminho, framework não lido, infraestrutura e CI fora do repositório). Só organiza o que o relatório já tem; não muda estado nem nota.

### Adicionado (fase 8: notas por dimensão e exportação)
- No Painel, a nota separada em cinco dimensões: segurança, qualidade (QA) e boas práticas (a mesma conta da nota geral, só com os controles daquela natureza e o teto dos bloqueantes dela), maturidade do SSDLC (média das fases do ciclo, mostrando a mais fraca) e conformidade com o catálogo (controles verificados sobre os aplicáveis, e os requisitos do ASVS nível 2 verificados). Natureza sem controle aplicável fica "n/d", nunca 10.
- `lastro report --format csv` (ou `--out arquivo.csv`): um controle por linha, separado por ponto e vírgula, com proteção contra injeção de fórmula nas células. O portal grava junto `controles.csv` e `notas.csv`, também redigidos pelo `--redact`. PDF pela impressão do navegador, já preparada no CSS.

### Adicionado (fase 1: jornada do usuário e camadas)
- **Jornada do usuário** na aba Desenho: as páginas (Next.js App e Pages Router, HTML estático com os scripts locais que cada página carrega, React Router e Vue Router), para onde cada uma leva (links, `router.push`, `location.href`, `href` em objeto), que áreas da API ela chama, a navegação global (layouts e menus) e quem vê cada página. Reconhece a página servida em outro endereço pelo Express (`sendFile`) e os redirecionamentos. Desenho em colunas por cliques a partir de uma entrada, com destaque no hover e sem script, e a lista das páginas que nenhum caminho alcança.
- **A aplicação em camadas**: interface, API, serviços, dados, infraestrutura (Dockerfile, serviços do Compose só pelo nome, tipos de recurso do Terraform e do Kubernetes, plataformas de hospedagem), CI e serviços externos (SDKs e hosts), cada uma com os arquivos onde aparece.
- Consulta e âncora dos links saem antes de guardar, para um token na URL nunca chegar ao relatório; do Compose, só o nome dos serviços. Calculadas uma vez por execução, fora da assinatura da superfície; erro nelas não derruba a verificação.
- Testadas nos três apps (clones): App C com 38 páginas e 109 ligações, e a constatação de que as páginas do Next.js não conferem a sessão (quem confere é a API); App B com `/login` servindo o painel; App A como página única.

### Alterado (portal com uma aba por fase)
- O portal foi refeito em abas: Início, uma aba por fase (1 Desenho, 2 Construção, 3 Diagnóstico, 4 Priorização, 5 Correção, 6 Validação, 7 Limites, 8 Painel) e Referências, com o visual da página de apresentação (cabeçalho roxo em degradê, abas numeradas, link para a fase anterior e a próxima). O relatório técnico e o playbook ficam à direita na faixa do topo.
- Cada aba de fase abre com a pergunta da fase e o número desta aplicação, e termina com o que o kit faz na fase, os comandos e o que ainda falta construir.
- Abas novas: **Construção** (os requisitos de cada escopo, com como fazer certo e como é provado), **Correção** (o que o kit corrige numa branch para o PR, as falhas que pedem código e como os testes provam a correção) e **Validação** (os testes manuais sem prova, ligados ao roteiro no playbook, o que provavelmente não se aplica e as decisões).
- O conteúdo das páginas antigas foi redistribuído: mapa e modelo de ameaças no Desenho; escopos e sumário executivo no Diagnóstico; lista de ação e "por que importam" na Priorização; indicadores, evolução e histórico no Painel; glossário nas Referências. Ao gravar numa pasta que já é portal, as páginas antigas (`analise.html`, `fases.html`, `mapa.html`, `escopos.html`, `decisoes.html`, `historico.html`, `glossario.html`) são apagadas; numa pasta sem o marcador, nada é apagado.

### Alterado (o LASTRO em fases)
- O kit passa a ser apresentado em fases: 0 apresentação, 1 desenho, 2 construção, 3 diagnóstico, 4 priorização, 5 correção automática, 6 validação humana, 7 limites do LASTRO e 8 painel, mais as partes que valem para todas (glossário e referências, atualização das normas, base de conhecimento, adaptadores e governança). Nenhum comando mudou; cada um foi colocado na sua fase. Veja `docs/FASES.md`.
- `lastro fases [N]`: as fases no terminal, com os comandos, as páginas do portal e o que ainda falta em cada uma. A lista vem de `verifier/src/phases.js`, e um teste confere que a CLI, a documentação e os comandos citados andam juntos.
- Página nova do portal, `fases.html`: cada fase com os números da aplicação, e a fase 7 com o que não foi medido nesta execução e os controles que a máquina ainda não testa, pelo caminho que poderia prová-los. A navegação do portal segue a ordem das fases (nove páginas).
- README, página de apresentação e o agente `lastro` do Kiro reorganizados pelas fases.
- Página `glossario.html` no portal (dez páginas), com as fases e a legenda completa. Termos novos no glossário e na legenda dos relatórios: sonda (passiva, ativa e autenticada), prova parcial da máquina, playbook, CODEOWNERS, proteção de branch, steering, skill e hook, AI-DLC, OWASP, SSDF e fase.

### Adicionado (mapa da aplicação)
- O mapa é organizado em faixas por quem usa, com os dados na ordem que cruza menos linhas. Sem script: o hover (ou o foco) destaca só as ligações de uma área, de um dado ou de quem usa; o balão lista as rotas; o clique numa área abre o cartão com todas as rotas dela.
- Página nova `mapa.html` e o mesmo mapa no fim da visão geral: um mapa conceitual em SVG estático (quem usa, áreas da aplicação, dados guardados e serviços externos), cada área em linguagem simples e a tabela "Se eu mudar um dado, o que é afetado". Feito para produto, negócio e quem não é técnico. O portal tem oito páginas.
- A descoberta monta o mapa (`discovery.map`): áreas pelo prefixo das rotas, ações (consultar, criar, alterar, apagar), quem pode usar e os dados que o código de cada área toca (indício pelo nome da tabela ou do modelo).

### Adicionado (terceira aplicação: App C, Next.js com Prisma)
- A descoberta lê as rotas do Next.js pelo caminho do arquivo (App Router `app/**/route.ts` e `pages/api/**`), com grupos `(x)` e segmentos `[id]`, e o `middleware.ts` com o `matcher`. Antes, uma aplicação Next.js saía com 0 rotas, classificada como frontend. Repositório que serve páginas do framework e API passa a ser full stack.
- Os modelos do Prisma (`schema.prisma`) entram como tabelas no desenho e no inventário de dados, com as categorias que os campos sugerem.
- AUTH-044 (automático, leitura do código): rota de escrita sem autenticação visível. Rota administrativa e rota comum são altas; quando há montagem de roteador com autenticação que o kit não ligou às rotas, o achado vira médio. Rota pública de propósito se justifica com `lastro-ignore unauth-write: motivo`.
- AUTH-045 (automático, leitura do código): o corpo da requisição gravado direto no banco (`data: body` no Prisma, `Model.create(req.body)`), sem esquema nem lista de campos. Corpo que passa por `parse`/`safeParse`/`validate` no mesmo arquivo não conta.
- Caminhos públicos em português (`cadastro`, `esqueci`, `recuperar`, `redefinir-senha`, `entrar`, `sair`) contam como públicos por natureza.
- Seis lições do App C (L-C01 a L-C06), a última vinda da rodada dinâmica: o logout não encerra a sessão no servidor quando o cookie carrega a sessão inteira. Catálogo com 162 controles, 49 lições e 41 verificações automáticas.

### Alterado (visão geral curta, README e página de apresentação)
- A visão geral do portal ficou curta: os números grandes (nota com a meta, portão, controles que bloqueiam, peso provado e controles sem prova), as **decisões para agora** (até cinco cartões numerados, cada um com quem decide, o que fazer, por quê e o link para o detalhe), a nota por escopo e os links para as outras páginas. O conteúdo longo foi para a página nova `analise.html` (Análise completa). O portal tem sete páginas.
- Links entre páginas do portal podem levar âncora (`analise.html#acao`), sempre para as páginas do próprio portal.
- README reescrito para explicar o LASTRO de forma simples: por que existe, o que faz em cinco passos, os números, como começar, as peças para a IA (1 agente, 5 skills, 7 steering, 3 hooks) e como ativar.
- Página de apresentação `docs/index.html`, autocontida (sem script, CSP restritiva), pronta para o GitHub Pages. Um teste confere os números dela e do README contra o catálogo e o adaptador.

### Alterado (portal no formato de relatório de maturidade e base de conhecimento do App A)
- Página inicial do portal reorganizada como um relatório de maturidade: barra de filtros (escopos, tipo de execução, data, catálogo), quatro indicadores (nota, portão, peso provado e maior gap), sumário executivo em prosa, barras de nota por escopo e por fase do ciclo, evolução, até 12 controles que exigem ação em ordem de prioridade, cartões "por que importam" (risco para o negócio, o que o kit encontrou, pilares afetados e como corrigir) e as visões do dev e do time de segurança lado a lado. A seção recolhida "Mais detalhes" saiu.
- Visual novo em todas as páginas e no relatório: faixa do topo com a navegação, títulos com sublinhado de destaque, cartões com sombra, tabelas zebradas. Paleta padrão do LASTRO roxa com destaque âmbar; outra aparência entra pelo `--theme`, com variáveis novas (`--brand`, `--highlight`, `--ok-fill`, `--warn-fill`, `--bad-fill`, `--info-fill`).
- Seis lições novas do App A (L-A12 a L-A17), ligadas a AUTH-003, AUTH-011, AUTH-016, AUTH-040, AUTH-041, AUTH-043, WEB-007, WEB-013, WEB-016 e WEB-022. Catálogo com 43 lições.
- `CONTRIBUTING.md` descreve o ciclo de enriquecer a base de conhecimento a cada aplicação nova.

### Adicionado (pedaços automáticos e perfil derivado)
- Cinco controles automáticos novos, separados dos manuais: WEB-022 (caminhos comuns de documentação, métricas e listagem), WEB-023 (Content-Type e charset), AUTH-040 (login limita tentativas erradas), AUTH-041 (nenhuma credencial padrão comum entra) e AUTH-042 (hash de senha com algoritmo e custo adequados). Cada um segue um requisito do ASVS (cobertura `partial`) e, verificado, vale o peso inteiro na nota. Os manuais de origem (WEB-016, WEB-018, AUTH-016, AUTH-011, AUTH-002) ficam com a parte humana, e a prova assistida deles saiu para a mesma falha não contar duas vezes. Catálogo com 160 controles e 39 verificações automáticas.
- `lastro init` deriva o perfil do código (mesma classificação do `lastro app`), diz o motivo de cada flag ligada e pergunta o que o código não mostra (dados de menores, usuários anônimos, exposição à internet). `--blank` mantém o modelo antigo, tudo desligado. Achado no primeiro teste em outra aplicação (App A): o perfil em branco deixava 78 controles de fora.
- A força bruta não conta duas vezes a tentativa em que o limitador já cortou o teste de contas padrão.
- AUTH-043 (automático, leitura do código): conta criada, semeada ou redefinida com senha fixa (constante de senha padrão ou texto literal passados para a função de hash). O valor nunca vai para o achado. Achado no App A, onde o administrador inicial e a redefinição de senha usam a mesma constante.
- CSRF aceito com cookie de sessão `SameSite=Strict` (ou `Lax`, numa escrita) passa a ser achado médio, de defesa em profundidade, e não bloqueia. Sem `SameSite` ou com `None`, continua alto. O texto explica o motivo. Calibrado no App A.
- WEB-022 testa também as rotas GET de métrica, diagnóstico e documentação declaradas no próprio código (a descoberta lista em `routes.diag`). Achado no App A, que tem uma rota de métricas internas fora dos caminhos comuns.

### Alterado (só a nota de 0 a 10)
- Nota `v4`: o nível de 0 a 4 foi removido de vez (relatório, portal, histórico, aplicação com vários repositórios e a mensagem do `lastro history`). O próximo passo fala da próxima faixa da nota. A meta de maturidade virou nota de 0 a 10 (`context.targetGrade`; padrões 6, 7 e 8 para risco baixo, moderado e alto). Perfis com `targetLevel` continuam valendo, convertidos para a nota. O histórico ainda lê registros antigos que têm só o nível.

### Alterado (nota v3 e o kit usando os próprios hooks)
- Nota `v3`: controle manual com prova parcial da máquina vale metade do peso na cobertura e na postura da nota de 0 a 10. O peso provado continua estrito. Novos campos `partialPct` e `partialControls`, também no histórico. Veja `docs/SCORE.md`.
- O repositório do kit passa a usar o próprio adaptador do Kiro (`.kiro/agents`, `skills`, `steering` e `hooks`). Push e PR feitos pelo agente passam pela autorização de quem mantém o repositório.

### Adicionado (automação dos controles manuais)
- Prova assistida (`verifier/src/assist.js`): a máquina faz a parte automatizável de controles manuais. Achou a falha, o controle falha com prova de máquina; passou, fica a nota "Prova parcial da máquina". Cobertura inicial: CORE-015 (testes no CI com banco real), AUTH-002 (biblioteca e custo do hash de senha), AG-001 e AG-007 (mecanismo que barra o agente), WEB-016 (documentação, métricas e listagem expostas), WEB-018 (Content-Type), AUTH-011 (credenciais padrão, com `--active`) e AUTH-016 (25 tentativas erradas sem limite, com `--active`).
- Sondas autenticadas novas: AUTH-022 (cookie de sessão adulterado aceito; fixação de sessão no login), WEB-010 (rota autenticada sem `Cache-Control: no-store`), CORE-056 (hash de senha, segredo do MFA ou token nas respostas, sem configuração extra) e AUTH-028 (atribuição em massa nas rotas de `massAssignment` do perfil).
- Achado por ausência ("soft": a máquina não viu o hook, os testes ou o banco no CI) não derruba a atestação de uma pessoa: vira aviso "A máquina não confirmou o que foi atestado". Falha medida continua vencendo a atestação.
- CORE-017 (SBOM por release) passa a ser automático: o kit confere se algum workflow gera o SBOM e o guarda como artefato ou na release. O CI do próprio kit passa a gerar o SBOM (CycloneDX, `npm sbom`) e guardá-lo como artefato.
- O playbook mostra "O que a máquina já testou" e pré-preenche a atestação com essa prova parcial.
- Com `--active` ou `--auth`, o teto padrão de requisições sobe para 250.

### Adicionado (por que a nota está assim e caminho de prova)
- `lastro gaps [--json]`: explica as lacunas. Diz quantos controles manuais estão sem atestação e por qual caminho cada um pode ser provado (sonda do kit, sonda com duas contas, leitura do código, configuração da plataforma ou pessoa), os indícios que o código já mostra, os que provavelmente não se aplicam pela tecnologia (com o trecho pronto para registrar), os automáticos que não rodaram e o tipo de cada falha. Só lê o repositório (`verifier/src/proofmap.js`, `verifier/src/tech.js`).
- Atestação "não se aplica" por controle (`state: "not_applicable"` em `.lastro/status.json`), com justificativa obrigatória e prazo. O controle sai da nota e do playbook até vencer, e aparece no registro de decisões do portal.
- A descoberta passa a listar as tecnologias usadas (GraphQL, OAuth, JWT, SMS, LDAP, XML, WebRTC, WebSocket, arquivos compactados, código nativo, templates, busca de URL do usuário).
- Relatório e portal mostram "Por que a nota está assim". A visão geral do portal ficou mais curta: três números, o porquê e os três próximos passos; o restante fica em "Mais detalhes".

### Adicionado (nota de 0 a 10, escopos e a história dos resultados)
- Nota de 0 a 10 (`score.method` `v2`): postura (do que foi decidido, quanto passou), cobertura (quanto do peso tem prova) e nota geral (média das duas), com teto de 6 quando há bloqueante e de 4 quando há bloqueante crítico. Faixas: Inicial, Em evolução, Bom, Forte e Exemplar. Também por pacote e por fase, sem teto. Aparece no texto, no Markdown, no HTML, no portal e no histórico (campo `grade`, opcional para registros antigos). O nível de 0 a 4 continua valendo para a meta. Veja `docs/SCORE.md`.
- Relatório (HTML e Markdown) e portal abrem com "Em resumo": já foi feito, precisa de atenção, o que fazer agora e o que alguém precisa decidir, montados só com o que o relatório já tem (`verifier/src/story.js`).
- A história não acusa piora quando a execução anterior rodou as sondas HTTP e esta não: esses controles vão para um aviso próprio, e o card de diferença do portal avisa. "O que fazer agora" usa o motivo do achado bloqueante em vez do texto genérico do catálogo. Achado no teste do portal do App B.
- Portal com duas páginas novas: `escopos.html` (o que já está implementado em cada escopo, como foi provado e o próximo passo) e `decisoes.html` (registro de atestações, riscos aceitos, revisão e decisões de ameaças, com vencimentos, e as decisões pendentes). Veja `docs/PORTAL.md`.

### Alterado (arquitetura e modelo de ameaças vivo)
- Desenho da arquitetura refeito. Cada componente mostra o que o código revela: módulos de rotas pelo prefixo de montagem, com a proteção vista em cada um; as defesas vistas no código; as tabelas das migrações SQL, com o tipo de dado; os jobs do CI; os hosts externos. Os fluxos viram números sobre as linhas, sem rótulo cortado nem escondido, e fluxos paralelos não se sobrepõem. O relatório ganha a seção "Componentes descobertos no código".
- Modelo de ameaças vivo: `threat-model.json` guarda a assinatura da superfície, e o CORE-012 avisa quando a superfície muda depois da gravação ou quando a revisão é anterior à última mudança. A revisão humana nunca é apagada.
- Descoberta: a rota `/` dentro de um roteador montado com autenticação não conta mais como página pública. Lista espalhada (`...middlewares`) na montagem é reconhecida. A coluna `senha_hash` entra na categoria de credenciais.

### Corrigido (teste real com sondas autenticadas no App B)
- Sondas autenticadas aceitam `csrfToken` no perfil (campo do JSON do login e cabeçalho das escritas). A requisição legítima e o logout mandam o token, e a forjada não. Antes, a sonda de CSRF ficava inconclusiva numa aplicação com token.
- Logout recusado (por exemplo, por falta de token) agora é inconclusivo. Antes, ele virava um falso positivo de "sessão não encerrada".
- `body` das rotas de CSRF aceita JSON estruturado (listas e objetos, até 4000 caracteres). Em formulário, continuam só valores simples.

### Adicionado (histórico e portal)
- `lastro history [--write]`: compara a execução de agora com o último registro e, com `--write`, grava em `.lastro/history/` um registro só com números, IDs e estados de controle (nada de caminho, mensagem, URL ou segredo). Nunca sobrescreve; registro inválido é ignorado com aviso.
- `lastro site --out PASTA`: portal estático com quatro páginas (visão geral, relatório atual, playbook e histórico), sem script nem servidor, com CSP restritiva, links em lista fechada e `--theme`/`--redact`. A visão geral separa o que fazer agora (dev) das decisões e prazos (segurança: atestações que vencem, riscos aceitos, dívida, ameaças sem decisão, tickets). O histórico mostra os controles que pioraram e melhoraram. Só grava em pasta nova, vazia ou que já seja portal. Veja `docs/PORTAL.md`.

### Adicionado (agente do Kiro)
- `lastro adapter kiro` passa a instalar o agente `lastro` (`.kiro/agents/lastro.md`), que conduz os fluxos "aplicação nova" (requisitos antes do código) e "aplicação existente" (medir, corrigir, provar, preparar PR) e tem `git commit`, `git push` e `gh pr` negados nas permissões.
- Cinco skills: `lastro-requisitos`, `lastro-triagem`, `lastro-corrigir`, `lastro-testes` e `lastro-pr`.
- Hook `lastro-publish`: bloqueia push, PR, merge, release e publicação de pacote vindos do agente (saída 2).
- Hook `lastro-stop`: roda `lastro check` quando o agente termina e, com achado novo alto ou crítico, faz o agente continuar, uma vez por sessão. Acha o kit por `LASTRO_CLI` e nunca grava caminho pessoal no repositório.
- `docs/KIRO.md` reescrito, com os limites do formato do Kiro conferidos na documentação oficial.

### Adicionado (modo corrigir)
- `lastro fix`: correções determinísticas numa branch nova (`lastro/fix-...`), prontas para um PR que uma pessoa revisa. Sem `--write` só mostra o plano. Corrige Action por tag (CORE-006, troca pelo SHA do commit com a tag em comentário, com `--allow-network`), workflow sem `permissions` (CORE-010) e SECURITY.md ausente (CORE-011, modelo com campos `LASTRO-PREENCHER`). Recusa árvore suja, nunca mexe na branch atual, nunca faz push nem abre PR, e só commita com `--commit` e autor informado. `--run-tests` roda os testes do projeto e desfaz tudo se falharem. `--pr-body` grava, fora do repositório, a descrição do PR com o que muda, a validação, as atenções do revisor e um checklist. Veja `docs/CORRIGIR.md`.
- CORE-011 recusa SECURITY.md que ainda tenha o marcador `LASTRO-PREENCHER`: modelo em branco não é canal de reporte.

### Adicionado (sondas autenticadas)
- `lastro check --auth`: entra com duas contas de teste e prova o acesso por objeto entre contas e sem login (AUTH-027), o CSRF (WEB-013) e o logout que encerra a sessão (AUTH-023), e passa o cookie do login pela análise de cookies (AUTH-003). Só com `--url` e `--confirm-non-production`, recusada contra `urls.production`. O perfil ganha o bloco opcional `authProbes`, que guarda só os nomes das variáveis de ambiente das contas, nunca a senha. Achar a falha vale mais que uma atestação e o controle falha; passar não verifica o controle (só vira nota), e dúvida vira "inconclusivo". Veja `docs/SONDAS-AUTENTICADAS.md`.
- No banco de falhas: servidores com login e sessão, 4 falhas de lógica em execução (todas detectadas) e 3 gêmeas limpas. Recall geral: 33 de 37; 0 falso positivo em 26 controles limpos.

### Adicionado (efetividade medida)
- `lastro bench` e o banco de falhas plantadas (`fixtures/planted/`): 35 falhas conhecidas (código, configuração, HTTP e lógica) e 23 gêmeas limpas, com servidores de teste que só sobem em `127.0.0.1`. Mede quantas falhas o kit detecta, quantas viram pergunta e quantas perde, e os falsos positivos. O resultado esperado de cada caso é a linha de base: piorar sai com 1 e quebra o `npm test`. Primeira medição: 29 de 29 em código, configuração e HTTP; 0 de 6 na lógica (as 6 viram pergunta); 0 falso positivo. Veja `docs/BENCH.md`.
- Plano com a visão do kit como base do ciclo de desenvolvimento com IA (aplicação nova e existente), fase de desenho, pipeline e revisão dos frameworks de mercado, em `docs/ESTADO-E-PLANOS.md`.

### Corrigido (achado pelo bench)
- CORE-059 não pegava a concatenação clássica com a outra aspa dentro do texto SQL (`"... name = '" + nome + "'"`). Agora o texto fecha com a mesma aspa que abriu.
- O próprio kit exclui `fixtures/planted/` do `lastro check` e do gitleaks.

### Corrigido (teste de ponta a ponta numa aplicação real)
- Perfil, system.json e resultado do `npm audit` gravados no Windows (UTF-8 com BOM ou UTF-16) agora são lidos normalmente.
- Dependências vulneráveis: um aviso herdado por outros pacotes conta uma vez só; dependência só de desenvolvimento tem probabilidade baixa e não vira risco crítico; CWE sem pilar mapeado não infla o impacto com dado pessoal; CVSS 0 é tratado como "não calculado". O relatório mostra onde o pacote entra (produção ou só desenvolvimento) e quem ele afeta.

### Adicionado
- `docs/ESTADO-E-PLANOS.md`: estado do kit, efetividade medida nas aplicações reais, uso no dia a dia e planos.
- `lastro playbook`: roteiro passo a passo para testar cada controle manual sem prova, com o que preparar, os passos numerados, a lista do que conferir, a evidência a guardar, o que fazer se falhar e o trecho pronto da atestação (validade sugerida de 180 dias para alto e crítico). Por escopo (`--scope`), por controle (`--only`) ou todos (`--all`), em Markdown ou HTML. Veja `docs/PLAYBOOK.md`.
- `lastro app --name "App X" --root PASTA`: você diz o nome da aplicação e a pasta com os repositórios, e o kit identifica sozinho o papel de cada um (frontend, backend, gateway, worker, infraestrutura, aplicativo móvel, biblioteca), com motivo e confiança; deriva um perfil provisório para quem não tem `.lastro/profile.json`; verifica cada repositório (só leitura, nada é gravado neles); infere bancos, serviços externos e as ligações; e gera um relatório único (HTML ou Markdown) com a arquitetura, os riscos de todos os repositórios, privacidade, avisos e legenda. `--write-system` grava o rascunho do system.json para corrigir, `--system` o reaproveita, `--out-dir` grava o relatório completo de cada repositório. Veja `docs/APLICACAO.md`.
- Aplicação com vários repositórios ou componentes: `.lastro/system.json` (componentes, papéis, exposição, classes de dado e fluxos) combinado com a descoberta de cada repositório. Cada repositório com perfil é verificado por conta própria, só leitura; o que foi descoberto e não declarado aparece marcado; fluxos sem declaração são inferidos pelos papéis. Repositório fora da pasta analisada só é lido com `--allow-external-repos`. O desenho é dinâmico (zonas, vários componentes e uma faixa de entrega por repositório).
- Links para as fontes oficiais nos relatórios: CWE (MITRE), CVE (NVD), GHSA (GitHub), ASVS e LGPD. Só endereços montados pelo kit a partir de identificadores validados viram link; o relatório segue sem script, fonte ou imagem externa.
- Legenda nos relatórios (pacotes e prefixos, estados, natureza, classes, pilares, STRIDE, siglas e identificadores) e `docs/GLOSSARIO.md`.
- A descoberta liga a montagem do roteador (`app.use('/api', auth, rotas)`) ao arquivo das rotas, inclusive os roteadores montados por ele, o que reduz as rotas "sem autenticação vista".
- Hook do Kiro que pede confirmação antes de o agente mexer em atestações, riscos aceitos, decisões de ameaças e baseline, e steering de escopo para web, upload e tempo real.
- `lastro scope <pacote>`: só os controles de um assunto (auth, web, pii, realtime, uploads, assets, agent, core), com o estado e como provar ou corrigir cada um.
- `lastro adapter kiro [--write]` e `adapters/kiro/steering/`: regras do agente (sempre ativas), escopos de autenticação e de dados (carregados pelo tipo de arquivo) e a condução da revisão do modelo de ameaças. Nunca sobrescreve arquivo existente. Veja `docs/KIRO.md`.
- Taxa de aprovação dos controles automáticos no relatório: separa melhor duas aplicações do que o nível de maturidade. O que não rodou (como as sondas HTTP sem `--url`) fica fora da taxa e nunca conta como aprovado.
- Arquitetura no modelo de ameaças: fluxo de dados com fronteiras de confiança (internet, aplicação, dados, terceiros, cadeia de entrega), desenhado a partir da descoberta e do perfil, e, em cada fluxo, as ameaças e os controles exigidos com o estado de cada um. Saída em Mermaid (Markdown) e em SVG estático sem script (HTML). O kit não inventa a arquitetura.
- Modelo de ameaças assistido (`lastro threat-model`, `docs/THREAT-MODEL-ASSISTIDO.md`): rascunho STRIDE por superfície a partir do perfil, do catálogo e da leitura do código (rotas e autenticação vista, armazenamento, tempo real, uploads, chamadas externas, nomes de variáveis de ambiente e indícios de tipos de dado, inclusive possível dado sensível), com ativos, perguntas e mitigações do catálogo. As decisões humanas (mitigar, aceitar, não se aplica, probabilidade) ficam em `.lastro/threat-model.json` e são preservadas. O CORE-012 passa a exigir, quando esse arquivo existe, um modelo revisado com todas as ameaças decididas e dentro do prazo. A probabilidade informada alimenta a análise de risco, e ameaças marcadas para mitigar sobem a prioridade dos tickets (campo `threat`). O relatório ganha a seção "Modelo de ameaças".
- Análise de risco (`docs/RISCO.md`), que passa a abrir o relatório. Separa **risco de segurança**, **boa prática** e **qualidade** (`catalog/risk-map.json`, validado: todo controle precisa de uma entrada, e controle de segurança precisa de CWE). Só o risco de segurança recebe probabilidade x impacto (1 a 4), classe (crítico, alto, médio, baixo), pilares afetados (confidencialidade, integridade, disponibilidade, autenticidade, irretratabilidade, privacidade, conformidade, auditabilidade), CWE e requisitos do ASVS. A probabilidade considera o estado do controle, a força da evidência e a exposição declarada; o impacto sobe com dado pessoal, de menores e sensível (`context.sensitiveData` no perfil). Risco sem prova é "potencial" e nunca passa de "Alto": crítico exige evidência. Cada número traz o motivo no relatório.
- Seção de privacidade e LGPD (art. 6º, 14, 15, 16, 18, 46 e 48), matriz de risco e quadro por pilar, em Markdown, HTML e texto.
- `--audit-file` lê o resultado do `npm audit --json` (rodado pelo usuário; o kit não consulta a internet) e traz as vulnerabilidades conhecidas das dependências, com GHSA, CWE, CVSS e CVE quando o título o informa, como riscos confirmados. O arquivo é tratado como dado não confiável.
- Mapa dos 345 requisitos do ASVS 5.0.0 (`catalog/asvs-map.json`), comando `lastro asvs` (cobertura por capítulo e nível, `--state`), `asvs verify` e `asvs sync`, e conferência no CI contra o CSV oficial com checksum fixo.
- Validação do catálogo: toda referência ASVS de um controle precisa existir no mapa.
- Licença: Apache-2.0 para o código e CC BY 4.0 para a documentação.
- Catálogo com 154 controles em 8 pacotes e 37 lições de origem, e 32 verificações automáticas.
- Quatro varreduras estáticas novas, que rodam em cada PR e não tocam a aplicação: SQL montado por concatenação ou interpolação (CORE-059), aleatoriedade previsível em linhas que geram segredos (CORE-060), MD5 e SHA-1 (CORE-061) e segredos literais no código (CORE-062). São heurísticas de texto, linha a linha, e as referências ASVS correspondentes ficam como `partial`. O achado de segredo nunca repete o valor encontrado.
- Relatório centrado em contexto e em ação: bloqueios agrupados por causa, com a correção do catálogo; visão "com baseline" (o que acontece se a dívida atual for registrada); contexto da aplicação (risco inerente estimado pelos flags, meta de maturidade e escopo, com `context.criticality` e `context.targetLevel` no perfil para sobrescrever); aderência por fase do SSDLC; e fatos de engenharia (código, testes, CI, ferramentas, documentação) que não entram na nota. O rótulo "Veredito" virou "Portão de CI", para não parecer uma reprovação da aplicação.
- `lastro report --redact termo1,termo2` troca os termos por `[omitido]` em todos os textos do relatório (nome do perfil, caminhos, mensagens, avisos), sem diferenciar maiúsculas, para compartilhar o relatório sem nomes de empresa, produto ou cliente. A troca é feita nos dados antes de formatar, então o Markdown e o HTML continuam íntegros.
- Relatório em HTML (`lastro report --out arquivo.html`): arquivo único, sem scripts, fontes ou imagens externas, com política de conteúdo restritiva, tudo escapado e modo claro e escuro automático. A aparência do kit é neutra; `--theme arquivo.css` aplica um CSS do usuário (validado: sem `<`, `@import`, `url()` externo, escapes ou `expression()`), de modo que a identidade visual de cada um fica fora do kit.
- Pontuação de maturidade (nível 0 a 4, percentuais provado por máquina, autodeclarado, falhando e sem prova, e por pacote), no relatório de texto, no JSON (`score`) e no novo comando `lastro report`, que gera um relatório em Markdown. Método e limites em `docs/SCORE.md`.
- Mais duas calibrações a partir do mesmo app real: o CORE-009 passou a ler o template literal inteiro (várias linhas), inclusive os de HTML montados em variável (`html += ...`), retornados ou em arrow, a tratar `innerHTML = variável` como evidência fraca (baixa), a reconhecer escapes (`escHtml`, `Number`, `encodeURIComponent` e os de `scan.safeFunctions` no perfil) e gerar um achado por atribuição, em vez de acusar às cegas a primeira linha; e o CORE-011 reconhece `security.txt`, versionado ou servido pela aplicação, como canal de reporte.
- Calibração do CORE-059 depois da primeira aplicação em um app real (cópia somente leitura do App A): interpolar um fragmento fixo e passar os valores por parâmetro é um padrão legítimo, e a primeira versão o tratava como injeção bloqueante (33 bloqueios, que caíram para 10 sem perder nenhum achado real de CI, TLS e documentação). Agora a gravidade segue a força da evidência: alta para concatenação, para `%` e `format` e para dado de requisição à vista na linha; média (revisar, não bloqueia) para interpolação de fragmento; constantes em MAIÚSCULAS são ignoradas.
- Trava das verificações dinâmicas: aviso impresso antes de toda verificação HTTP (staging recomendado), intervalo mínimo entre requisições (`--delay`, padrão 150 ms, mínimo 50 ms), teto de 120 requisições, e sondas ativas que exigem `--active --confirm-non-production` e são recusadas contra `urls.production` do perfil. Passado o teto, as sondas viram "não verificado".
- Sondas HTTP de cabeçalho (CSP, HSTS, nosniff, Referrer-Policy, frame-ancestors) passam a amostrar várias respostas: página inicial, erro 404, saúde e as rotas `paths.login`, `paths.api` e `paths.static` do perfil. Cada achado indica a resposta e o caminho. A amostra reduz o ponto cego de cabeçalhos só na home, mas não prova "todas as respostas": os requisitos ASVS V3.4.x seguem como `partial`.
- Classificação do ASVS concluída para todos os 17 capítulos até L2 (253 requisitos): V9 a V12, V14, V15 e V17 com 29 controles novos (AUTH-030 a AUTH-039, CORE-043 a CORE-058, WEB-021, RT-005 e RT-006). Cobertura: 253 com controle, 237 inteiros e 16 parciais.
- Novas flags de perfil `tokenAuth` (emite ou valida tokens autocontidos) e `oauthProvider` (atua como servidor de autorização). Perfis antigos precisam acrescentá-las.
- Classificação do ASVS também em V1, V2 e V4 (48 requisitos até L2): 20 controles novos (CORE-029 a CORE-042, WEB-017 a WEB-020, RT-004), com revisão independente aplicada.
- Classificação do ASVS também em V3, V5, V8, V13 e V16 (64 requisitos até L2): 22 controles novos (WEB-012 a WEB-016, UP-004 a UP-007, AUTH-026 a AUTH-029, CORE-020 a CORE-028). As sondas automáticas existentes ficam como `partial`, porque amostram a página inicial e não todas as respostas.
- Classificação do ASVS nos capítulos V6 e V7 até L2 (53 requisitos): 18 controles novos de autenticação e sessão (AUTH-008 a AUTH-025), com o teste que prova cada requisito. Referências ASVS ganham o campo opcional `covers` (`full` ou `partial`); sem ele a referência fica "não classificada".
- Nova flag de perfil `federatedLogin` (provedor de identidade externo), que ativa AUTH-020 e AUTH-021. Perfis antigos precisam acrescentá-la.
- Verificador com 18 verificações de repositório e 10 HTTP, CLI (`init`, `catalog validate`, `check`, `baseline`, `backlog`).
- Veredito `pass`, `fail` ou `incomplete`; baseline; riscos aceitos com validade; atestações com prazo.
- Modelo de ameaças do próprio kit, CI com Actions fixadas por SHA e varredura de segredos.
- Testes com `node:test` (catálogo, verificações, motor, cliente HTTP, CLI e autoverificação).
