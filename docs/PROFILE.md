# Perfil (`.lastro/profile.json`)

Descreve a aplicação. Os flags decidem quais pacotes e controles se aplicam.

| Flag | Ativa | Marque `true` quando |
|------|-------|----------------------|
| `webApp` | pacote `web` | a aplicação serve páginas ou API por HTTP |
| `hasAuth` | pacote `auth` | há login ou sessão |
| `personalData` | pacote `pii` | a aplicação guarda dado pessoal |
| `realtime` | pacote `realtime` | usa WebSocket ou SSE |
| `uploads` | pacote `uploads` | aceita arquivos enviados por usuários |
| `thirdPartyAssets` | pacote `assets` | versiona mídia (áudio, imagem, fonte, vídeo) |
| `aiCodingAgents` | pacote `agent` | agentes de IA escrevem ou alteram código |
| `llmFeatures` | pacote `llm` | a aplicação coloca um modelo de linguagem diante do usuário (chat, resumo, agente com ferramentas, RAG). Flag nova: perfil antigo sem ela continua válido e ela vale `false`, com aviso no relatório (mais alto quando o código usa um SDK de modelo) |
| `federatedLogin` | `AUTH-020` e `AUTH-021` | o login usa provedor de identidade externo (OIDC, SAML, SSO) |
| `tokenAuth` | `AUTH-030`, `AUTH-031`, `AUTH-034` | a aplicação emite ou valida tokens autocontidos (JWT e semelhantes) ou tokens de acesso OAuth |
| `oauthProvider` | `AUTH-035` a `AUTH-039` | a aplicação atua como servidor de autorização OAuth ou provedor OpenID |
| `anonymousUsers` | reservado | há usuários sem conta |
| `minorsData` | `PII-004` | há dados de crianças ou adolescentes |
| `publicInternet` | prioridade do backlog | a aplicação é acessível pela internet |

O pacote `core` sempre se aplica.

## Sondas autenticadas

O bloco opcional `authProbes` declara o login, os nomes das variáveis de ambiente com duas contas de teste e as rotas que as sondas autenticadas vão testar (`lastro check --auth`). Veja [SONDAS-AUTENTICADAS.md](SONDAS-AUTENTICADAS.md). O perfil nunca guarda senha, só o nome da variável.

## Rotas de redirecionamento

O campo opcional `redirectProbes` lista até 10 rotas que redirecionam para um destino vindo da requisição, para a sonda do WEB-015 (`lastro check --url`):

```json
"redirectProbes": [{ "path": "/entrar", "param": "next" }]
```

A sonda pede a rota com o parâmetro apontando para `lastro-sonda.invalid`, em três formatos (`https://...`, `//...` e `/\...`). Ela só faz GET e nunca segue o redirecionamento, e o domínio `.invalid` não resolve: nenhuma requisição sai da aplicação. Se a resposta mandar para esse domínio (cabeçalho `Location` ou redirecionamento no corpo da página), o WEB-015 falha com prova de máquina. Se recusar, vira só nota. Sem `redirectProbes`, a sonda testa o `paths.login` com `next`, `redirect` e `returnTo`.

## Rotas para a sonda em volume

O campo opcional `rateProbes` lista até 5 rotas sensíveis (cadastro, envio de e-mail, contato, exportação) para a sonda em volume do WEB-017:

```json
"rateProbes": [
  { "path": "/api/cadastro", "body": { "email": "lastro+{rand}@invalid.test", "nome": "Teste {n}" } },
  { "path": "/api/exportar", "method": "GET" }
]
```

A sonda só roda com `lastro check --url <staging> --active --confirm-non-production`, nunca na URL de produção do perfil, e só nas rotas listadas aqui. Sem `rateProbes`, nenhuma requisição é feita.

- **Como ela funciona:** para cada rota, manda até 30 requisições seguidas, no ritmo e no teto de requisições das outras sondas, e para no primeiro 429, bloqueio ou mensagem de "muitas tentativas".
- **O corpo:** `method` é POST por padrão (aceita PUT, PATCH e GET), e `format` é `json` ou `form`. No corpo, `{n}` vira o número da tentativa e `{rand}`, um valor aleatório. Assim, cada requisição usa um dado de teste novo. O corpo é de teste: use domínio `.invalid` e nunca dado real.
- **Resultado:**
  - limitou: vira nota com o número de requisições até o limite;
  - 30 sem limite: o WEB-017 falha com prova HTTP;
  - 404, 405, falta de resposta ou só erro do servidor: inconclusivo;
  - recusa antes de processar (400, 415, 422) ou sessão exigida (401, 403): inconclusivo, porque a função cara não rodou. Confira os campos obrigatórios e o token de teste do anti-robô.
- **Staging que dorme:** se a primeira requisição fica sem resposta, a sonda espera e tenta mais duas vezes, porque a primeira só acorda o servidor.
- **Código e execução juntos:** a rota que limitou na sonda não é acusada pelo detector no código, porque o limite pode estar no gateway ou num middleware que o kit não lê.
- **Cuidados:**
  - Cada requisição que passa cria o que a rota cria (uma conta, um e-mail). Aponte só rotas cujo efeito o staging aguenta.
  - Rode numa rodada separada das sondas autenticadas e da força bruta do login, porque um limitador global conta as requisições de todas as sondas (lição L-A17).

## Campos opcionais

```json
{
  "urls": { "staging": "https://...", "production": "https://..." },
  "paths": { "health": "/health", "login": "/login", "api": "/api/status", "static": "/app.js" },
  "thresholds": { "hstsMinSeconds": 31536000, "threatModelMaxAgeDays": 180, "alwaysOnInstructionBytes": 8192 },
  "scan": { "excludePrefixes": ["fixtures/", "vendor-local/"] },
  "agent": { "instructionPaths": ["docs/agent/"] }
}
```

- `paths.api` e `paths.static` indicam uma rota de API e um arquivo estático reais. As sondas de cabeçalho (CSP, HSTS, nosniff, Referrer-Policy, frame-ancestors) também as consultam, além da página inicial, de um erro 404, da rota de saúde e do login. Sem elas, a amostra fica menor. A amostra reduz o ponto cego de cabeçalhos presentes só na home, mas não prova "todas as respostas".
- `context.criticality` (`low`, `medium` ou `high`) e `context.targetLevel` (0 a 4) sobrescrevem o risco inerente e a meta de maturidade que o relatório estima a partir dos flags. Veja [SCORE.md](SCORE.md).
- `context.sensitiveData` (`true` ou `false`) declara que a aplicação trata dado pessoal **sensível** (LGPD, art. 5º, II: saúde, biometria, origem racial, convicção religiosa e semelhantes). Junto com `personalData` e `minorsData`, sobe o impacto dos riscos de confidencialidade na [análise de risco](RISCO.md).
- `scan.safeFunctions` lista funções do projeto que escapam ou convertem a saída com segurança (por exemplo `brlFmt`). O CORE-009 já reconhece `escHtml`, `escapeHtml`, `esc`, `sanitize`, `DOMPurify.sanitize`, `encodeURIComponent`, `Number`, `parseInt` e `parseFloat`. Liste só funções que você revisou: uma função aqui deixa de ser acusada.
- `scan.excludePrefixes` tira pastas das varreduras de código e de mídia. Use só para fixtures de teste e código de terceiros. Cada exclusão é um ponto cego.
- `agent.instructionPaths` acrescenta pastas à lista de arquivos de instrução.
- Campo desconhecido é recusado, para evitar erro de digitação silencioso.
