'use strict';

// Prova assistida para controles MANUAIS: a máquina faz a parte do teste que dá para automatizar.
//  - achou a falha: o controle fica "falhou", com prova de máquina (vence a atestação, como nas sondas autenticadas);
//  - passou: vira nota "Prova parcial da máquina", que o playbook e a atestação reaproveitam. NÃO verifica o
//    controle: o roteiro do catálogo pede mais do que a máquina consegue ver;
//  - não deu para testar: fica sem nota, ou com a razão.
// Três famílias, cada uma com a sua trava:
//  - código (sempre roda): só lê o repositório;
//  - HTTP passivo (--url): GET em caminhos conhecidos, como as sondas HTTP de hoje;
//  - HTTP ativo (--url --active --confirm-non-production): tentativas de login erradas, nunca com conta real.

const crypto = require('node:crypto');
const { encodeBody, contentType } = require('./authclient');
const { hasPrefix } = require('./util');

const NOTE = 'Prova parcial da máquina:';
const TEST_FILE = /(^|\/)(test|tests|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]s$/;
const result = () => ({ findings: [], notes: [], tested: 0 });

const workflows = (ctx) => ctx.files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f));
// As pastas de scan.excludePrefixes do perfil ficam de fora, como nas varreduras estáticas (checks/repo.js).
const codeFiles = (ctx) => ctx.files.filter((f) => /\.([cm]?[jt]sx?|py)$/.test(f) && !TEST_FILE.test(f) && !/(^|\/)node_modules\//.test(f) && !hasPrefix(f, ctx.excludePrefixes)).slice(0, 500);

// --- Código ------------------------------------------------------------------------------------------------

const TEST_CMD = /\b(npm|yarn|pnpm)\s+(run\s+)?test\b|\bnpm\s+t\b|\bmake\s+test\b|\bnode\s+--test\b|\bpytest\b|\bjest\b|\bvitest\b|\bmocha\b|\bgo\s+test\b|\bpython\s+-m\s+unittest\b/;
const DB_SERVICE = /^\s{4,}(postgres|postgresql|mysql|mariadb|mongo|mongodb|redis|db|database)\s*:|image:\s*['"]?(postgres|mysql|mariadb|mongo|redis)/im;
const DB_DOCKER = /docker\s+(run|compose\s+up)[^\n]*(postgres|mysql|mariadb|mongo)/i;

/** CORE-015: o CI roda os testes contra um banco real e descartável. */
function ciTestsWithDb(ctx, disc) {
  const r = result();
  const wf = workflows(ctx);
  if (!wf.length) return r;
  const tests = wf.filter((f) => TEST_CMD.test(ctx.read(f) || ''));
  r.tested += 1;
  if (!tests.length) {
    r.findings.push({ soft: true, severity: 'medium', key: 'ci-no-tests', message: 'Nenhum workflow do CI roda a suíte de testes (npm test, node --test, pytest, jest...).' });
    return r;
  }
  const withDb = tests.find((f) => DB_SERVICE.test(ctx.read(f) || '') || DB_DOCKER.test(ctx.read(f) || ''));
  const usesDb = disc && (disc.stores || []).some((s) => /PostgreSQL|MySQL|MongoDB|SQLite|ORM/.test(s));
  if (!withDb && usesDb) {
    r.findings.push({ soft: true, severity: 'medium', key: 'ci-no-db', location: tests[0], message: `${tests[0]} roda os testes, mas nenhum workflow sobe um banco real (serviço do CI ou contêiner): consultas e regras de autorização ficam testadas só contra mock ou não ficam.` });
    return r;
  }
  r.notes.push(`${NOTE} ${withDb || tests[0]} roda os testes${withDb ? ' com um banco real no CI' : ''}. Falta confirmar que o deploy só acontece depois do CI verde.`);
  return r;
}

const PW_LIB = /\b(bcrypt|bcryptjs|argon2|@node-rs\/argon2|@node-rs\/bcrypt|scrypt|passlib|argon2-cffi)\b/;
const BCRYPT_COST = /\b(?:bcrypt\w*)\.(?:hash|hashSync|genSalt|genSaltSync)\s*\(\s*(?:[^,()]+,\s*)?(\d{1,2})\s*\)/g;
// Só nomes inequívocos: "CUSTO" ou "ROUNDS" soltos pegariam outras constantes do arquivo.
const ROUNDS_CONST = /\b(?:SALT_?ROUNDS|BCRYPT_?(?:ROUNDS|COST)|CUSTO_?BCRYPT)\s*=\s*(\d{1,2})\b/gi;
const SCRYPT_N = /\bN\s*:\s*(\d+)/;

/** AUTH-002: algoritmo de hash de senha e custo, lidos do código. */
function passwordHash(ctx) {
  const r = result();
  const files = codeFiles(ctx).filter((f) => PW_LIB.test(ctx.read(f) || '') || /\bscrypt(Sync)?\s*\(/.test(ctx.read(f) || ''));
  // Nome do pacote importado (require/import), não o nome da variável: "const bcrypt = require('bcryptjs')".
  const libOf = (text) => {
    const m = /(?:require\(\s*|from\s+)['"]([^'"]*(?:bcrypt|argon2|scrypt|passlib)[^'"]*)['"]/.exec(text) || /^\s*(?:import|from)\s+(bcrypt|argon2|passlib)\b/m.exec(text);
    return m ? m[1] : /scrypt/.test(text) ? 'scrypt (node:crypto)' : null;
  };
  if (!files.length) return r;
  r.tested += 1;
  const seen = [];
  for (const f of files) {
    const text = ctx.read(f) || '';
    for (const re of [BCRYPT_COST, ROUNDS_CONST]) {
      for (const m of text.matchAll(re)) {
        const cost = Number(m[1]);
        seen.push(`custo ${cost} em ${f}`);
        if (cost < 10) r.findings.push({ severity: 'high', key: `bcrypt-cost:${f}:${cost}`, location: f, message: `Custo do bcrypt ${cost} em ${f}: abaixo de 10, o hash sai rápido demais para resistir a força bruta offline. Use 12 ou mais (ou Argon2id).` });
      }
    }
    const n = SCRYPT_N.exec(text);
    if (n && /scrypt/.test(text)) {
      seen.push(`scrypt N=${n[1]} em ${f}`);
      if (Number(n[1]) < 16384) r.findings.push({ severity: 'high', key: `scrypt-n:${f}`, location: f, message: `scrypt com N=${n[1]} em ${f}: abaixo de 2^14 (16384) o custo é baixo. Use N de 2^15 ou mais.` });
    }
  }
  if (!r.findings.length) {
    const lib = files.map((f) => libOf(ctx.read(f) || '')).find(Boolean);
    const isBcrypt = /bcrypt/i.test(lib || '');
    const scryptDefault = /scrypt/i.test(lib || '') && !seen.length ? ' (sem N explícito: o padrão do Node é 16384)' : '';
    r.notes.push(`${NOTE} hash de senha com ${lib || 'biblioteca reconhecida'} em ${files.slice(0, 2).join(', ')}${seen.length ? ` (${[...new Set(seen)].slice(0, 3).join('; ')})` : scryptDefault}. Falta conferir ${isBcrypt ? 'como o limite de 72 bytes do bcrypt é tratado' : 'se há truncamento da senha'} e que a senha é verificada exatamente como recebida.`);
  }
  return r;
}

// Senha fixa no código usada para criar ou redefinir conta (AUTH-043): uma constante com nome de senha padrão, ou um
// texto literal, passada para a função de hash de senha. O valor NUNCA é copiado para o achado.
const PW_CONST = /\b(?:const|let|var)\s+([A-Z_]*(?:SENHA|PASSWORD|PASSWD|PASS|PWD)[A-Z_]*(?:PADRAO|DEFAULT|INICIAL|INITIAL|TEMP|PROVISORIA)[A-Z_]*|DEFAULT_?(?:PASSWORD|PASS|PWD|SENHA)|SENHA_?(?:PADRAO|INICIAL))\s*=\s*(['"`])[^'"`]{1,200}\2/g;
const DECOY_TARGET = /\b\w*(?:fals[oa]|fake|dummy|decoy)\w*\s*(?:\|\||\?\?)?=\s*(?:await\s+)?[\w.]*$/i;
const HASH_CALL = /\b(?:bcrypt\w*\.(?:hash|hashSync)|argon2\.hash|hashPassword|hashSenha|gerarHash|scrypt(?:Sync)?)\s*\(\s*([^,)]+)/g;

function defaultPasswords(ctx) {
  const r = result();
  for (const f of codeFiles(ctx)) {
    const text = ctx.read(f) || '';
    // Regex com /g guarda a posição (lastIndex): o teste usa uma cópia sem /g para não estragar a busca por linha.
    if (!new RegExp(HASH_CALL.source).test(text)) continue;
    r.tested += 1;
    const consts = new Set([...text.matchAll(PW_CONST)].map((m) => m[1]));
    const lines = text.split(/\r?\n/);
    const uses = [];
    lines.forEach((line, i) => {
      for (const m of line.matchAll(HASH_CALL)) {
        // Hash de enganação para igualar o tempo de resposta quando o e-mail não existe: não cria conta. Só vale se o
        // nome que recebe o hash diz isso (hashFalso, fakeHash, dummyHash); o texto da senha não conta como prova.
        const decoy = DECOY_TARGET.test(line.slice(0, m.index));
        const arg = m[1].trim();
        // senha || SENHA_PADRAO também conta: sem senha informada, a conta nasce com a fixa.
        const hit = [...consts].find((c) => new RegExp(`\\b${c}\\b`).test(arg)) || (/^(['"`])[^'"`]{4,}\1$/.test(arg) ? 'texto literal' : null);
        // O nome do destino só dispensa um texto solto; uma constante de senha padrão continua sendo achado.
        if (hit && !(decoy && hit === 'texto literal')) uses.push({ line: i + 1, what: hit });
      }
    });
    if (uses.length) {
      r.findings.push({ severity: 'high', key: `default-password:${f}:${uses[0].what}`, location: `${f}:${uses[0].line}`, message: `Conta criada ou redefinida com senha fixa no código (${uses[0].what === 'texto literal' ? 'texto literal' : uses[0].what}, ${uses.length} uso(s) em ${f}, linhas ${uses.slice(0, 5).map((u) => u.line).join(', ')}): quem conhece o código ou a documentação entra como esse usuário até a senha ser trocada. Gere uma senha aleatória por conta, entregue por canal seguro, com troca obrigatória e prazo.` });
    }
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} nenhuma senha fixa passada para a função de hash em ${r.tested} arquivo(s).`);
  return r;
}

/** AG-001 e AG-007: existe um mecanismo (hook ou permissão), não só uma instrução, que barra o agente. */
function agentGuard(ctx, profile) {
  const out = { 'AG-001': result(), 'AG-007': result() };
  if (!profile.flags || !profile.flags.aiCodingAgents) return out;
  const hookFiles = ctx.files.filter((f) => /^\.kiro\/hooks\/[^/]+\.(json|js|kiro\.hook)$/.test(f));
  const hookText = hookFiles.map((f) => ctx.read(f) || '').join('\n');
  const claude = ['.claude/settings.json', '.claude/settings.local.json'].filter((f) => ctx.has(f)).map((f) => ctx.read(f) || '').join('\n');
  const env = /\.env|segredo|secret/i;
  const conf = /\.kiro|settings\.json|mcp\.json|steering|hooks/i;
  const blocks = /PreToolUse|"deny"|permissionDecision|exit\(2\)|process\.exit\(\s*2\s*\)/;
  for (const [id, re, what] of [['AG-001', env, 'a leitura de arquivos de segredo'], ['AG-007', conf, 'a escrita na configuração do próprio agente']]) {
    const r = out[id];
    r.tested += 1;
    const viaHook = hookFiles.length && blocks.test(hookText) && re.test(hookText);
    const viaClaude = /"deny"/.test(claude) && re.test(claude);
    if (viaHook || viaClaude) r.notes.push(`${NOTE} há mecanismo que barra ${what} (${viaHook ? `hook em ${hookFiles.slice(0, 2).join(', ')}` : '.claude/settings.json com deny'}). Falta provar numa sessão de teste que o bloqueio acontece.`);
    // Média, não alta: o mecanismo pode estar fora do repositório (sandbox, política da empresa). Pede revisão, não bloqueia.
    else r.findings.push({ soft: true, severity: 'medium', key: `${id.toLowerCase()}-no-mechanism`, message: `O perfil declara agentes de IA, mas nenhum hook ou regra de permissão barra ${what}: uma instrução no prompt não é mecanismo. Instale o adaptador (lastro adapter kiro --write) ou configure deny.` });
  }
  return out;
}

// --- HTTP passivo ------------------------------------------------------------------------------------------

const DOC_PATHS = ['/docs', '/swagger', '/swagger-ui', '/swagger-ui.html', '/swagger.json', '/api-docs', '/openapi.json', '/v3/api-docs', '/redoc', '/metrics', '/actuator', '/server-status', '/debug', '/phpinfo.php'];
const LIST_PATHS = ['/uploads/', '/static/', '/public/', '/assets/', '/files/', '/backup/'];
const DOC_BODY = /swagger|openapi|redoc|"paths"\s*:/i;
const METRICS_BODY = /^# (HELP|TYPE) /m;
const LIST_BODY = /<title>\s*(Index of|Directory listing)|<h1>\s*Index of \//i;
const DEBUG_BODY = /phpinfo\(\)|Server Status for|Apache Server Status|actuator|"_links"\s*:/i;

/** WEB-016: listagem de diretório, documentação interna e monitoramento expostos. */
async function exposedPaths(ctx, { extra = [] } = {}) {
  const r = result();
  for (const p of [...new Set([...DOC_PATHS, ...LIST_PATHS, ...extra])]) {
    const res = await ctx.fetch(p);
    if (!res.ok) continue;
    r.tested += 1;
    if (res.status < 200 || res.status >= 300) continue;
    const body = res.body || '';
    const kind = LIST_BODY.test(body) ? 'listagem de diretório' : METRICS_BODY.test(body) ? 'métricas de monitoramento' : DOC_BODY.test(body) ? 'documentação da API' : DEBUG_BODY.test(body) ? 'página de diagnóstico' : null;
    if (kind) r.findings.push({ severity: 'medium', key: `exposed:${p}`, location: p, message: `${p} responde ${res.status} com ${kind}, acessível sem login. Tire de produção ou proteja com autenticação.` });
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} ${r.tested} caminho(s) comuns de documentação, monitoramento e listagem sem exposição. Falta conferir os caminhos próprios da aplicação.`);
  return r;
}

/** WEB-018: Content-Type presente, e charset nas respostas de texto. */
async function contentTypes(ctx) {
  const r = result();
  const samples = [['/', 'página inicial'], [`/lastro-probe-${crypto.randomBytes(4).toString('hex')}`, 'rota inexistente']];
  for (const [p, label] of samples) {
    const res = await ctx.fetch(p);
    if (!res.ok || !(res.body || '').length) continue;
    r.tested += 1;
    const ct = String(res.headers['content-type'] || '');
    if (!ct) r.findings.push({ severity: 'medium', key: `ct-missing:${label}`, location: p, message: `A ${label} (${p}) responde com corpo e sem Content-Type: o navegador adivinha o tipo (MIME sniffing).` });
    else if (/^text\//i.test(ct) && !/charset=/i.test(ct)) r.findings.push({ severity: 'low', key: `ct-charset:${label}`, location: p, message: `A ${label} responde ${ct} sem charset. Declare charset=utf-8.` });
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} Content-Type correto em ${r.tested} resposta(s) de amostra. Falta conferir rotas de API, de erro e os cabeçalhos do proxy.`);
  return r;
}

// --- Redirecionamento aberto em execução (WEB-015) ---------------------------------------------------------
// Só GET, sem seguir o redirecionamento (maxRedirects 0): a requisição nunca sai da aplicação. O destino de teste
// é um domínio .invalid, que não resolve. Rotas: as de profile.redirectProbes e, sem elas, o login do perfil com os
// parâmetros mais comuns.
const PROBE_HOST = 'lastro-sonda.invalid';
const COMMON_PARAMS = ['next', 'redirect', 'returnTo'];
const PAYLOADS = [`https://${PROBE_HOST}/x`, `//${PROBE_HOST}/x`, `/\\${PROBE_HOST}/x`];

/** O destino aponta para o host de teste? Resolve relativo à própria aplicação, como o navegador faria. */
function leavesTo(location) {
  try { return new URL(String(location).trim().replace(/\\/g, '/'), 'https://app.local/').hostname === PROBE_HOST; } catch { return false; }
}

async function redirectProbe(ctx, profile) {
  const r = result();
  const declared = (profile && profile.redirectProbes) || [];
  const login = profile && profile.paths && profile.paths.login;
  const targets = declared.length ? declared.map((d) => [d.path, d.param]) : login ? COMMON_PARAMS.map((p) => [login, p]) : [];
  for (const [p, param] of targets) {
    for (const payload of PAYLOADS) {
      const sep = p.includes('?') ? '&' : '?';
      const url = `${p}${sep}${encodeURIComponent(param)}=${encodeURIComponent(payload)}`;
      const res = await ctx.fetch(url);
      if (!res.ok) continue;
      r.tested += 1;
      const loc = res.headers && res.headers.location;
      const body = String(res.body || '').slice(0, 64 * 1024);
      const viaHeader = res.status >= 300 && res.status < 400 && loc && leavesTo(loc);
      const viaBody = res.status === 200 && new RegExp(String.raw`(?:http-equiv=["']?refresh["']?[^>]*url=|location(?:\.href)?\s*=\s*["']|location\.(?:assign|replace)\(\s*["'])\s*(?:https?:)?//${PROBE_HOST.replace('.', '\\.')}`, 'i').test(body);
      if (viaHeader || viaBody) {
        r.findings.push({ severity: 'medium', key: `open-redirect-http:${p}:${param}`, location: p, message: `${p}?${param}=${payload} leva para fora da aplicação (${viaHeader ? `HTTP ${res.status}, Location ${String(loc).slice(0, 80)}` : 'redirecionamento no corpo da página'}): um link com o domínio da aplicação pode levar a pessoa a um site falso. Aceite só caminho interno (começa com uma "/" e não com "//" nem "/\\") ou um destino de lista fixa.` });
        break;
      }
    }
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} ${targets.length} rota(s) de redirecionamento recusaram destino externo (${PAYLOADS.length} formatos cada, sem seguir o redirecionamento). Falta conferir as outras rotas e parâmetros da aplicação.`);
  if (!targets.length && ctx.url) r.notes.push('Redirecionamento em execução: nada a testar. Declare as rotas em profile.redirectProbes (por exemplo [{ "path": "/entrar", "param": "next" }]) ou o login em profile.paths.login.');
  return r;
}

/** Junta dois resultados de prova assistida do mesmo controle (código e HTTP). */
function joinResults(a, b) {
  if (!a) return b;
  if (!b) return a;
  return { findings: [...a.findings, ...b.findings], notes: [...a.notes, ...b.notes], tested: (a.tested || 0) + (b.tested || 0) };
}

// --- HTTP ativo (login com credenciais erradas) -----------------------------------------------------------

const DEFAULT_CREDS = [['admin', 'admin'], ['admin', 'password'], ['admin', '123456'], ['root', 'root'], ['test', 'test'], ['admin@admin.com', 'admin'], ['admin@example.com', 'admin123'], ['user', 'user']];
const LIMITED = (res) => res.status === 429 || res.status === 423 || /too many|muitas tentativas|tente (novamente )?mais tarde|bloquead|limite de tentativas|rate limit/i.test(res.body || '');

// Recusa da requisição antes de conferir a senha (campo faltando, anti-robô, formato): a tentativa não testou nada.
const NOT_CHECKED = (res) => res.status === 400 || res.status === 415 || res.status === 422;
const notChecked = (login, res) => `${NOTE} inconclusiva: ${login.path} recusou a requisição antes de conferir a senha (HTTP ${res.status}). Confira o formato do login e os campos fixos (authProbes.login.extra, por exemplo o token de teste do anti-robô).`;

async function tryLogin(ctx, login, user, password) {
  const format = login.format || 'json';
  // Os campos fixos (login.extra) vão primeiro: usuário e senha nunca são sobrescritos por eles.
  const body = encodeBody(format, { ...(login.extra || {}), [login.userField || 'username']: user, [login.passwordField || 'password']: password });
  const origin = new URL(ctx.url).origin;
  return ctx.fetch(login.path, { method: 'POST', headers: { 'content-type': contentType(format), origin, 'sec-fetch-site': 'same-origin' }, body, cacheKey: `assist-login:${crypto.randomBytes(6).toString('hex')}` });
}

/** AUTH-011: nenhuma das credenciais padrão mais comuns entra. Roda antes da força bruta, para o limite não esconder nada. */
async function defaultCreds(ctx, login) {
  const r = result();
  for (const [u, p] of DEFAULT_CREDS) {
    const res = await tryLogin(ctx, login, u, p);
    if (!res.ok) continue;
    if (NOT_CHECKED(res)) { r.notes.push(notChecked(login, res)); return r; }
    r.tested += 1;
    if (LIMITED(res)) { r.notes.push(`${NOTE} o login começou a limitar durante o teste de contas padrão; ${r.tested} tentativa(s) recusadas.`); break; }
    if (res.status >= 200 && res.status < 300 && (res.setCookie || []).length) {
      r.findings.push({ severity: 'critical', key: `default-cred:${u}`, location: login.path, message: `O login em ${login.path} aceitou a credencial padrão "${u}" (HTTP ${res.status}, com cookie de sessão). Desative contas padrão e de exemplo.` });
    }
  }
  if (r.tested && !r.findings.length && !r.notes.length) r.notes.push(`${NOTE} ${r.tested} credenciais padrão comuns recusadas em ${login.path}. Falta conferir contas de seed, de documentação e dicas de senha.`);
  return r;
}

const BRUTE_ATTEMPTS = 25;

/** AUTH-016: tentativas erradas em sequência, numa conta inexistente, são limitadas. */
async function bruteForce(ctx, login, { prior = 0, priorLimited = false } = {}) {
  const r = result();
  const user = `lastro-probe-${crypto.randomBytes(4).toString('hex')}@invalid.test`;
  for (let i = 1; i <= BRUTE_ATTEMPTS; i += 1) {
    const res = await tryLogin(ctx, login, user, `errada-${i}-${crypto.randomBytes(3).toString('hex')}`);
    if (!res.ok) { r.notes.push(`${NOTE} força bruta inconclusiva: ${login.path} parou de responder (${res.error}).`); return r; }
    if (NOT_CHECKED(res) && !LIMITED(res)) { r.notes.push(notChecked(login, res)); return r; }
    r.tested = i;
    if (LIMITED(res)) {
      // As tentativas do teste de contas padrão contam no mesmo limitador. Se ele já limitava na primeira daqui, o
      // limite veio na última tentativa daquele teste (que já está em "prior"): não soma de novo.
      const carried = priorLimited && i === 1;
      const at = carried ? prior : prior + i;
      const how = !prior ? '' : carried ? ' (o limite já vinha do teste de contas padrão)' : ` (${prior} do teste de contas padrão e ${i} deste)`;
      r.notes.push(`${NOTE} o login em ${login.path} passou a limitar depois de ${at} tentativa(s) erradas seguidas do mesmo endereço${how} (HTTP ${res.status}). Falta conferir o limite por conta (de IPs diferentes) e a documentação.`);
      return r;
    }
    if (res.status >= 200 && res.status < 300 && (res.setCookie || []).length) { r.notes.push(`${NOTE} força bruta inconclusiva: ${login.path} respondeu 2xx com cookie para uma senha errada; confira o formato do login no perfil.`); return r; }
  }
  r.findings.push({ severity: 'high', key: `no-bruteforce-limit:${login.path}`, location: login.path, message: `${BRUTE_ATTEMPTS} tentativas de login erradas seguidas em ${login.path}, do mesmo endereço, sem nenhum limite (nem 429, nem bloqueio, nem desafio).` });
  return r;
}

// --- Sonda em volume das rotas sensíveis (WEB-017) -----------------------------------------------------------
// Só com --url, --active e --confirm-non-production (o motor confere as travas), e só nas rotas de profile.rateProbes.
// Até RATE_ATTEMPTS requisições seguidas por rota, no ritmo e no teto das outras sondas; para no primeiro limite.
// {n} e {rand} no corpo viram o número da tentativa e um valor aleatório, para não repetir o mesmo dado de teste.
const RATE_ATTEMPTS = 30;
const RATE_WAKE_RETRIES = 2;
const RATE_WAKE_WAIT_MS = 15000;

function fillBody(body, n) {
  const out = {};
  for (const [k, v] of Object.entries(body || {})) out[k] = typeof v === 'string' ? v.replace(/\{n\}/g, String(n)).replace(/\{rand\}/g, () => crypto.randomBytes(4).toString('hex')) : v;
  return out;
}

async function rateProbe(ctx, profile) {
  const r = { ...result(), limited: [] };
  const probes = (profile && profile.rateProbes) || [];
  const origin = new URL(ctx.url).origin;
  for (const p of probes) {
    const method = p.method || 'POST';
    const format = p.format || 'json';
    let limitedAt = 0;
    let errors5xx = 0;
    let sent = 0;
    let stop = null;
    const send = (i) => ctx.fetch(p.path, method === 'GET' ? { method, cacheKey: `rate:${p.path}:${i}:${crypto.randomBytes(4).toString('hex')}` }
      : { method, headers: { 'content-type': contentType(format), origin, 'sec-fetch-site': 'same-origin' }, body: encodeBody(format, fillBody(p.body, i)), cacheKey: `rate:${p.path}:${i}:${crypto.randomBytes(4).toString('hex')}` });
    for (let i = 1; i <= RATE_ATTEMPTS; i += 1) {
      let res = await send(i);
      // Staging que dorme sem tráfego (L-B20): a primeira requisição só acorda o servidor. Só a primeira ganha novas
      // tentativas; falta de resposta no meio da série continua inconclusiva.
      for (let k = 0; i === 1 && !res.ok && k < RATE_WAKE_RETRIES; k += 1) {
        await new Promise((ok) => setTimeout(ok, Number.isInteger(ctx.retryWaitMs) && ctx.retryWaitMs >= 0 ? ctx.retryWaitMs : RATE_WAKE_WAIT_MS));
        res = await send(i);
      }
      if (!res.ok) { stop = `parou de responder na tentativa ${i}${i === 1 ? `, também depois de ${RATE_WAKE_RETRIES} novas tentativas para acordar o servidor` : ''} (${res.error})`; break; }
      sent = i;
      if (LIMITED(res)) { limitedAt = i; break; }
      if (res.status >= 500) errors5xx += 1;
      if (res.status === 404 || res.status === 405) { stop = `respondeu ${res.status}: confira o caminho e o método em profile.rateProbes`; break; }
      // Recusa antes de processar (corpo, anti-robô, formato) ou sessão exigida: a função cara não rodou, e o limitador
      // que conta só o pedido processado nunca seria testado. Não é "sem limite": é inconclusivo.
      if (NOT_CHECKED(res) || res.status === 401 || res.status === 403) { stop = `recusou o pedido antes de processar (HTTP ${res.status}); confira o corpo em profile.rateProbes (campos obrigatórios, token de teste do anti-robô) ou se a rota exige sessão`; break; }
    }
    if (stop) { r.notes.push(`${NOTE} sonda em volume inconclusiva em ${method} ${p.path}: ${stop}.`); continue; }
    if (errors5xx === sent && sent) { r.notes.push(`${NOTE} sonda em volume inconclusiva em ${method} ${p.path}: as ${sent} respostas foram erro do servidor (5xx); a rota não chegou a processar o pedido.`); continue; }
    r.tested += 1;
    if (limitedAt) r.limited.push(p.path);
    if (limitedAt) r.notes.push(`${NOTE} ${method} ${p.path} passou a limitar depois de ${limitedAt} requisição(ões) seguidas do mesmo endereço.${errors5xx ? ` Antes disso, ${errors5xx} resposta(s) foram erro do servidor (5xx).` : ''} Falta conferir o limite por conta e que a chave do limitador não é burlável (WEB-011).`);
    else r.findings.push({ severity: 'medium', key: `rate-volume:${p.path}`, location: p.path, message: `${RATE_ATTEMPTS} requisições seguidas a ${method} ${p.path}, do mesmo endereço, sem nenhum limite (nem 429, nem bloqueio, nem desafio)${errors5xx ? `; ${errors5xx} delas deram erro do servidor (5xx), sinal de que o volume já pesa` : ''}. Aplique um limitador por conta e por origem, ou um desafio antirrobô.` });
  }
  return r;
}

/**
 * Roda as provas assistidas que as travas permitem. Devolve { 'CTRL-ID': { findings, notes, tested } }.
 * `disc` é a descoberta (discover) já feita pelo motor.
 */
async function runAssists(ctx, profile, { active = false, disc = null, want = () => true } = {}) {
  const out = {};
  const put = (id, r, source) => { if (r && (r.tested || r.notes.length || r.findings.length)) out[id] = { ...r, source }; };
  // WEB-016, WEB-018, AUTH-011, AUTH-016 e AUTH-002 tinham prova parcial aqui; o pedaço que a máquina prova por
  // inteiro virou controle automático próprio (WEB-022, WEB-023, AUTH-041, AUTH-040 e AUTH-042, checks/assisted.js),
  // para a mesma falha não contar duas vezes. Ficam aqui só as provas que continuam parciais.
  if (want('CORE-015')) put('CORE-015', ciTestsWithDb(ctx, disc), 'verifier-repo');
  if (want('AG-001') || want('AG-007')) {
    const ag = agentGuard(ctx, profile);
    if (want('AG-001')) put('AG-001', ag['AG-001'], 'verifier-repo');
    if (want('AG-007')) put('AG-007', ag['AG-007'], 'verifier-repo');
  }
  if (want('UP-002')) put('UP-002', uploadLimits(ctx), 'verifier-repo');
  if (want('WEB-015')) {
    // Código sempre; em execução, com --url (só GET, sem seguir o redirecionamento). Achado em execução vale como prova HTTP.
    const live = ctx.url ? await redirectProbe(ctx, profile) : null;
    put('WEB-015', joinResults(openRedirect(ctx), live), live && live.findings.length ? 'verifier-http' : 'verifier-repo');
  }
  if (want('CORE-036')) put('CORE-036', ssrf(ctx), 'verifier-repo');
  if (want('LLM-005')) put('LLM-005', llmLimits(ctx), 'verifier-repo');
  if (want('CORE-045')) put('CORE-045', weakCiphers(ctx), 'verifier-repo');
  if (want('CORE-028') || want('PII-003')) {
    const logs = sensitiveLogs(ctx);
    if (want('CORE-028')) put('CORE-028', logs, 'verifier-repo');
    if (want('PII-003')) put('PII-003', { ...logs, findings: logs.findings.map((f) => ({ ...f, key: `${f.key}:pii` })) }, 'verifier-repo');
  }
  if (want('CORE-049')) put('CORE-049', plaintextServices(ctx), 'verifier-repo');
  if (want('WEB-017')) {
    // Código sempre; em execução, só com --active e as rotas de profile.rateProbes. Achado em execução vale como prova HTTP.
    const live = ctx.url && active && profile && (profile.rateProbes || []).length ? await rateProbe(ctx, profile) : null;
    // A rota que limitou em execução não é acusada pelo código: o limite pode estar fora dele (gateway, middleware).
    put('WEB-017', joinResults(rateLimits(ctx, disc, { limitedLive: live ? live.limited : [] }), live), live && live.findings.length ? 'verifier-http' : 'verifier-repo');
  }
  if (want('CORE-025')) put('CORE-025', securityEvents(ctx, disc), 'verifier-repo');
  return out;
}

// --- Rotas de escrita sem autenticação vista (AUTH-044) -----------------------------------------------------
// Usa a descoberta de rotas (Express, Flask/FastAPI, Next.js). Rota administrativa sem autenticação é alta; as demais
// também, a não ser que haja montagem de roteador com autenticação que o kit não conseguiu ligar às rotas: aí a rota
// pode estar protegida, e o achado vira médio (revisar), sem bloquear.
const ADMIN_PATH = /(^|\/)(admin|administra\w*|gestao|manage|internal|interno|backoffice|sistema)(\/|$)/i;

function unauthWriteRoutes(disc) {
  const r = result();
  const routes = disc && disc.routes;
  if (!routes || !routes.total) return r;
  r.tested += 1;
  const unsure = routes.authMounts > 0;
  const list = routes.unauthWrites || [];
  const admin = list.filter((x) => ADMIN_PATH.test(x.path));
  const rest = list.filter((x) => !ADMIN_PATH.test(x.path));
  const fmt = (xs) => xs.slice(0, 8).map((x) => `${x.method} ${x.path} (${x.location})`).join('; ');
  const viaJson = list.some((x) => x.via === 'json-server');
  const tail = (unsure ? ' Há montagem de roteador com autenticação que o kit não ligou a estas rotas: confira se ela as cobre.' : '')
    // json-server: o JSON vira uma API REST completa e sem autenticação. É ferramenta de desenvolvimento; o db.json não aceita o comentário de justificativa.
    + (viaJson ? ' Parte destas rotas vem do db.json do json-server, que não tem autenticação e serve só para desenvolvimento: se ele nunca roda fora da máquina de desenvolvimento, registre isso como risco aceito (com dono e validade); se roda, a API precisa de autenticação.' : '');
  if (admin.length) {
    r.findings.push({ severity: unsure ? 'medium' : 'high', key: `unauth-admin:${admin.map((x) => `${x.method} ${x.path}`).join(',')}`, location: admin[0].location, message: `${admin.length} rota(s) administrativa(s) de escrita sem autenticação vista no código: ${fmt(admin)}${admin.length > 8 ? ' ...' : ''}. Qualquer pessoa que alcance a aplicação pode executá-las.${tail}` });
  }
  if (rest.length) {
    r.findings.push({ severity: unsure ? 'medium' : 'high', key: `unauth-write:${rest.map((x) => `${x.method} ${x.path}`).join(',')}`, location: rest[0].location, message: `${rest.length} rota(s) de escrita sem autenticação vista no código: ${fmt(rest)}${rest.length > 8 ? ' ...' : ''}. Se alguma é pública de propósito, justifique com 'lastro-ignore unauth-write: motivo' na linha da rota.${tail}` });
  }
  if (!r.findings.length) r.notes.push(`${NOTE} nenhuma rota de escrita sem autenticação vista, entre as ${routes.total} rota(s) lidas no código.`);
  return r;
}

// --- Corpo da requisição gravado direto no banco (AUTH-045) -------------------------------------------------
// Prisma: data: body | data: await req.json() | data: { ...body }. Sequelize/Mongoose/TypeORM: Model.create(req.body),
// .update(req.body), findByIdAndUpdate(id, req.body), Object.assign(x, req.body). Variável que passa por um esquema
// (parse, safeParse, validate, pick) no mesmo arquivo não conta.
const ORM_WRITE = /\.(create|createMany|update|updateMany|upsert|insert|save|findByIdAndUpdate|findOneAndUpdate|updateOne|replaceOne)\s*\(/;
const RAW_BODY_DEF = /\b(?:const|let|var)\s+(\w+)\s*=\s*(?:await\s+\w+\.json\(\)|req(?:uest)?\.body)\s*;?\s*$/;
const VALIDATED = (name) => new RegExp(`\\.(?:parse|safeParse|parseAsync|validate|validateSync|pick|strict)\\s*\\(\\s*(?:await\\s+)?${name}\\b|\\b${name}\\s*=\\s*\\w+\\.(?:parse|safeParse|parseAsync)\\s*\\(`);

function massAssignment(ctx) {
  const r = result();
  for (const f of codeFiles(ctx)) {
    const text = ctx.read(f) || '';
    if (!ORM_WRITE.test(text)) continue;
    r.tested += 1;
    const lines = text.split(/\r?\n/);
    const raw = new Set();
    for (const line of lines) { const m = RAW_BODY_DEF.exec(line); if (m && !VALIDATED(m[1]).test(text)) raw.add(m[1]); }
    const hits = [];
    lines.forEach((line, i) => {
      if (/lastro-ignore\s+mass-assignment/.test(line) || /^\s*(\/\/|\*|#)/.test(line)) return;
      const names = [...raw].map((n) => n.replace(/\$/g, '\\$')).join('|');
      const viaVar = names && new RegExp(`\\bdata\\s*:\\s*(?:\\{\\s*\\.\\.\\.\\s*)?(?:${names})\\b(?!\\s*\\.)`).test(line);
      const direct = /\bdata\s*:\s*(?:\{\s*\.\.\.\s*)?(?:await\s+\w+\.json\(\)|req(?:uest)?\.body\b(?!\s*\.))/.test(line)
        || (ORM_WRITE.test(line) && /\(\s*(?:[\w.]+\s*,\s*)?req\.body\s*[,)]/.test(line))
        || /Object\.assign\s*\(\s*\w+\s*,\s*req\.body\s*\)/.test(line);
      if (viaVar || direct) hits.push(i + 1);
    });
    if (hits.length) r.findings.push({ severity: 'high', key: `mass-assignment:${f}`, location: `${f}:${hits[0]}`, message: `Corpo da requisição gravado direto no banco, sem esquema nem lista de campos, em ${f} (linha(s) ${hits.slice(0, 5).join(', ')}): o cliente pode mudar qualquer campo do registro, inclusive dono, saldo ou papel. Valide com um esquema e grave só os campos permitidos.` });
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} nenhuma gravação do corpo cru da requisição em ${r.tested} arquivo(s) com escrita no banco.`);
  return r;
}

// --- Dado da requisição levado a um destino perigoso (WEB-015 e CORE-036) ------------------------------------
// Leitura por linha, dentro de um arquivo: o valor vem da requisição (req.query, req.body, req.params, ctx.query,
// request.args do Flask, request.GET do Django; searchParams.get só em rota do servidor para o SSRF) direto no destino
// ou por uma variável atribuída antes. Se o arquivo mostra uma conferência dessa variável (startsWith('/'), hostname,
// origin, lista de permitidos), não é achado: a máquina não prova que a conferência basta, então vira só nota.
const REQ_SRC = String.raw`(?:req|request|ctx(?:\.request)?)\.(?:query|body|params)(?:\.\w+|\[\s*['"][\w-]+['"]\s*\])|request\.(?:args|form|values|GET|POST)(?:\.get\(\s*['"][\w-]+['"][^)]*\)|\[\s*['"][\w-]+['"]\s*\])`;
const SEARCH_SRC = String.raw`(?:[\w$]+\.)*\w*[sS]earchParams\.get\(\s*['"][\w-]+['"]\s*\)`;
const SERVER_ROUTE = /(^|\/)(app\/.*\/route\.[cm]?[jt]s|pages\/api\/|server|api|routes?|controllers?)(\/|\.|$)/i;

/** Variáveis que recebem o dado da requisição no arquivo: atribuição simples e desestruturação. */
function taintedVars(text, src) {
  const vars = new Set();
  for (const m of text.matchAll(new RegExp(String.raw`\b(?:const|let|var)?\s*(\w+)\s*=\s*(?:String\(\s*)?(?:${src})`, 'g'))) vars.add(m[1]);
  for (const m of text.matchAll(/\b(?:const|let|var)\s*\{([^}]{1,200})\}\s*=\s*(?:req|request|ctx(?:\.request)?)\.(?:query|body|params)\b/g)) {
    for (const part of m[1].split(',')) { const n = part.split(':').pop().split('=')[0].trim(); if (/^\w+$/.test(n)) vars.add(n); }
  }
  for (const k of ['const', 'let', 'var', 'await', 'return']) vars.delete(k);
  return vars;
}

/**
 * A variável passa por uma conferência visível no arquivo? Três formas: método de conferência sobre ela
 * (v.startsWith('/'), v.hostname...), new URL(v) com leitura de hostname ou origin, ou uma função de conferência
 * chamada com ela (isAllowed(v), validarUrl(v), safeRedirect(v)).
 */
function guarded(text, v) {
  const n = v.replace(/\$/g, '\\$');
  if (new RegExp(String.raw`\b${n}\b[^\n;]{0,80}(?:\.startsWith\(\s*['"]\/|\.hostname\b|\.origin\b|\.host\b|\.protocol\b)`).test(text)) return true;
  if (new RegExp(String.raw`new\s+URL\(\s*${n}\b`).test(text) && /\.(hostname|origin|host)\b/.test(text)) return true;
  return new RegExp(String.raw`\b(?:allow|permit|whitelist|safe|isRelative|isInternal|valid|segur)\w*\s*\(\s*${n}\b`, 'i').test(text);
}

/**
 * Procura, em cada arquivo, o destino (`sink`) cujo primeiro argumento é o dado da requisição. Devolve o resultado
 * no formato das provas assistidas. `srcExtra(arquivo)` acrescenta outras fontes (searchParams.get) por arquivo.
 */
function taintToSink(ctx, { sink, key, severity, ignore, what, fix, srcExtra = null, skipFile = () => false }) {
  const r = result();
  for (const f of codeFiles(ctx)) {
    if (skipFile(f)) continue;
    const text = ctx.read(f) || '';
    const sinkRe = new RegExp(sink);
    if (!sinkRe.test(text)) continue;
    r.tested += 1;
    const src = srcExtra && srcExtra(f) ? `${REQ_SRC}|${srcExtra(f)}` : REQ_SRC;
    const vars = [...taintedVars(text, src)];
    const hits = [];
    let guardedSeen = false;
    text.split(/\r?\n/).forEach((line, i) => {
      if (new RegExp(`lastro-ignore\\s+${ignore}`).test(line) || /^\s*(\/\/|\*|#)/.test(line)) return;
      for (const m of line.matchAll(new RegExp(String.raw`${sink}\s*\(?\s*(?:await\s+)?`, 'g'))) {
        const rest = line.slice(m.index + m[0].length);
        const direct = new RegExp(String.raw`^\(?\s*(?:String\()?\s*(?:${src})`).test(rest);
        const v = vars.find((x) => new RegExp(String.raw`^\(?\s*(?:\`\$\{\s*)?${x.replace(/\$/g, '\\$')}\b(?!\s*\.\w+\()`).test(rest));
        if (direct) hits.push(i + 1);
        else if (v) { if (guarded(text, v)) guardedSeen = true; else hits.push(i + 1); }
      }
    });
    if (hits.length) r.findings.push({ severity, key: `${key}:${f}`, location: `${f}:${hits[0]}`, message: `${what} em ${f} (linha(s) ${[...new Set(hits)].slice(0, 5).join(', ')}). ${fix} Se o valor já é conferido em outro lugar, justifique com 'lastro-ignore ${ignore}: motivo' na linha.` });
    else if (guardedSeen) r.notes.push(`${NOTE} ${f} leva um dado da requisição ao destino, mas o arquivo mostra uma conferência dele. Falta testar a conferência com os casos do roteiro.`);
  }
  if (r.tested && !r.findings.length && !r.notes.length) r.notes.push(`${NOTE} nenhum dado da requisição levado direto ao destino em ${r.tested} arquivo(s) que o usam.`);
  return r;
}

/** WEB-015: redirecionamento para um destino que vem da requisição (servidor ou navegador). */
function openRedirect(ctx) {
  return taintToSink(ctx, {
    sink: String.raw`(?:\bres\.redirect|\bctx\.redirect|\bredirect|NextResponse\.redirect|\bwindow\.location(?:\.href)?\s*=|\blocation\.(?:href\s*=|assign|replace))`,
    key: 'open-redirect', severity: 'medium', ignore: 'open-redirect',
    srcExtra: () => SEARCH_SRC,
    what: 'Redirecionamento para um destino que vem da requisição, sem conferência visível',
    fix: 'Um link com o domínio da aplicação pode levar a pessoa a um site falso. Aceite só caminhos internos (começando com uma "/" e sem "//") ou destinos de uma lista fixa.',
  });
}

/** CORE-036: o servidor busca uma URL que vem da requisição (SSRF). */
function ssrf(ctx) {
  return taintToSink(ctx, {
    sink: String.raw`(?:\bfetch|\baxios(?:\.(?:get|post|put|request|head))?|\bgot(?:\.(?:get|post))?|\bhttps?\.(?:get|request)|\bneedle|\bsuperagent\.get|\brequests\.(?:get|post|head|request)|\bhttpx\.(?:get|post|request)|\burllib\.request\.urlopen|\burlopen)`,
    key: 'ssrf', severity: 'high', ignore: 'ssrf',
    srcExtra: (f) => (SERVER_ROUTE.test(f) ? SEARCH_SRC : null),
    // Página do navegador (public/, componentes) não é SSRF: o fetch sai do navegador de quem acessa.
    skipFile: (f) => /(^|\/)(public|static|assets|components|pages(?!\/api))\//.test(f),
    what: 'O servidor busca uma URL que vem da requisição, sem conferência visível (SSRF)',
    fix: 'Quem chama a rota faz o servidor acessar a rede interna ou os metadados da nuvem (169.254.169.254). Confira protocolo, host e porta contra uma lista permitida e bloqueie faixas internas depois de resolver o endereço.',
  });
}

// --- Limite de tamanho no upload (UP-002) --------------------------------------------------------------------
// multer, busboy e express-fileupload não limitam o tamanho do arquivo por padrão. Flask: request.files sem
// MAX_CONTENT_LENGTH. Lê o objeto de opções da chamada (até 12 linhas depois).
const UPLOAD_CALL = /\b(multer|busboy|Busboy|fileUpload|expressFileUpload)\s*\(/;

function uploadLimits(ctx) {
  const r = result();
  for (const f of codeFiles(ctx)) {
    const text = ctx.read(f) || '';
    const lines = text.split(/\r?\n/);
    const py = /\.py$/.test(f);
    if (py) {
      if (!/\brequest\.files\b/.test(text)) continue;
      r.tested += 1;
      const anyLimit = ctx.files.filter((x) => /\.py$/.test(x)).some((x) => /MAX_CONTENT_LENGTH|max_content_length/.test(ctx.read(x) || ''));
      if (!anyLimit) {
        const i = lines.findIndex((l) => /\brequest\.files\b/.test(l));
        r.findings.push({ severity: 'medium', key: `upload-no-limit:${f}`, location: `${f}:${i + 1}`, message: `Upload lido de request.files em ${f} e nenhum MAX_CONTENT_LENGTH no projeto: o servidor aceita arquivo de qualquer tamanho. Defina app.config['MAX_CONTENT_LENGTH'].` });
      }
      continue;
    }
    if (!UPLOAD_CALL.test(text) || !/require\(\s*['"](multer|busboy|express-fileupload)['"]|from\s+['"](multer|busboy|express-fileupload)['"]/.test(text)) continue;
    r.tested += 1;
    const hits = [];
    lines.forEach((line, i) => {
      if (/lastro-ignore\s+upload-limit/.test(line) || /^\s*(\/\/|\*)/.test(line) || /require\(|import\s/.test(line)) return;
      const m = UPLOAD_CALL.exec(line);
      if (!m) return;
      const window = lines.slice(i, i + 12).join('\n');
      const limited = /limits\s*:\s*\{[^}]*fileSize/.test(window);
      if (!limited) hits.push({ line: i + 1, lib: m[1] });
    });
    if (hits.length) r.findings.push({ severity: 'medium', key: `upload-no-limit:${f}`, location: `${f}:${hits[0].line}`, message: `Upload com ${hits[0].lib} sem limits.fileSize em ${f} (linha(s) ${hits.slice(0, 5).map((h) => h.line).join(', ')}): sem limite, um arquivo enorme enche o disco ou a memória do servidor. Defina limits: { fileSize, files } na configuração.` });
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} limite de tamanho visto em ${r.tested} configuração(ões) de upload. Falta conferir a dimensão máxima das imagens e o uso de memória ao decodificar.`);
  return r;
}

// --- Limite de tokens nas chamadas ao modelo (LLM-005) --------------------------------------------------------
// Chamadas de geração dos SDKs comuns (JS e Python). Sem limite de tokens de saída, uma requisição barata para quem
// pede pode custar caro para a aplicação. O limite pode vir num objeto de opções montado antes da chamada, então
// basta ele aparecer no mesmo arquivo; o arquivo que chama o modelo e não limita em lugar nenhum é achado.
const LLM_IMPORT = /(?:require\(\s*|from\s+|import\s+)['"]?(?:openai|@anthropic-ai\/sdk|anthropic|@google\/generative-ai|@google\/genai|google\.generativeai|google\.genai|langchain[\w./-]*|@langchain\/[\w-]+|ai|ollama|llamaindex|llama_index|@aws-sdk\/client-bedrock-runtime|@mistralai\/mistralai|mistralai|cohere-ai|cohere|@huggingface\/inference|groq-sdk|groq|litellm)['"]?(?=[\s;),.]|$)|from\s+google\s+import\s+genai\b/m;
const LLM_CALL = /\.(?:chat\.completions\.create|completions\.create|responses\.create|messages\.create|messages\.stream|generateContent|generateContentStream|generate_content)\s*\(|\b(?:generateText|streamText|generateObject|streamObject|litellm\.completion|ollama\.chat|ollama\.generate)\s*\(|\bnew\s+Chat(?:OpenAI|Anthropic|GoogleGenerativeAI|Ollama|Mistral)\s*\(|\bChat(?:OpenAI|Anthropic|GoogleGenerativeAI)\s*\(/;
const LLM_LIMIT = /\b(?:max_tokens|max_completion_tokens|max_output_tokens|maxTokens|maxOutputTokens|maxCompletionTokens|num_predict|max_new_tokens)\b/;

function llmLimits(ctx) {
  const r = result();
  for (const f of codeFiles(ctx)) {
    if (!/\.(?:[cm]?js|jsx|ts|tsx|py)$/.test(f)) continue;
    const text = ctx.read(f) || '';
    if (!LLM_IMPORT.test(text) || !LLM_CALL.test(text)) continue;
    r.tested += 1;
    if (LLM_LIMIT.test(text)) continue;
    const lines = text.split(/\r?\n/);
    const hits = [];
    lines.forEach((line, i) => {
      if (/lastro-ignore\s+llm-limit/.test(line) || /^\s*(\/\/|\*|#)/.test(line)) return;
      if (LLM_CALL.test(line)) hits.push(i + 1);
    });
    if (hits.length) r.findings.push({ severity: 'medium', key: `llm-no-limit:${f}`, location: `${f}:${hits[0]}`, message: `Chamada ao modelo sem limite de tokens de saída em ${f} (linha(s) ${hits.slice(0, 5).join(', ')}): uma requisição barata pode gerar uma resposta longa e cara. Passe max_tokens (ou o equivalente do SDK) e limite também o tamanho da entrada.` });
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} limite de tokens visto em ${r.tested} arquivo(s) que chamam o modelo. Falta conferir a cota por usuário, o limite de taxa, o teto de gasto e os limites de passos dos agentes.`);
  return r;
}

// --- Detectores no código para controles genéricos (CORE-045, CORE-028 e PII-003, CORE-049) -------------------
// Todos seguem a mesma regra da prova assistida: achou o padrão, o controle falha com prova de máquina; não achou,
// fica a nota do que foi lido e do que falta conferir. Linha de comentário não conta, e 'lastro-ignore <regra>: motivo'
// na linha justifica um caso de propósito.

const COMMENT = /^\s*(\/\/|\*|\/\*|#)/;
const ignored = (line, rule) => new RegExp(`lastro-ignore\\s+${rule}\\s*:\\s*\\S{4,}`).test(line);

/** Linhas que casam com `re`, por arquivo, fora de comentário e sem justificativa. */
function scanLines(ctx, { files, re, rule, skip }) {
  const hits = [];
  for (const f of files) {
    (ctx.read(f) || '').split(/\r?\n/).forEach((line, i) => {
      if (line.length > 2000 || COMMENT.test(line) || ignored(line, rule)) return;
      const m = re.exec(line);
      if (m && !(skip && skip(line, m))) hits.push({ file: f, line: i + 1, m, text: line });
    });
  }
  return hits;
}

const groupBy = (hits) => {
  const by = new Map();
  for (const h of hits) { if (!by.has(h.file)) by.set(h.file, []); by.get(h.file).push(h); }
  return by;
};

// CORE-045: cifra quebrada (DES, 3DES, RC4, RC2, Blowfish), modo ECB, ou createCipher (sem IV, chave derivada com MD5).
const WEAK_CIPHER_NAME = /^(?:des(?:-ede3?)?(?:-\w+)?|des3|rc[24](?:-\w+)?|bf(?:-\w+)?|blowfish(?:-\w+)?|[\w-]*-ecb)$/i;
const CIPHER_USE = /\b(?:createCipheriv|createDecipheriv)\s*\(\s*(['"`])([^'"`]+)\1|\bcreateCipher\s*\(|\b(?:AES|DES3?|Blowfish|ARC[24])\.new\s*\([^)]*?\b(MODE_ECB)\b|\b(?:DES3?|ARC4|ARC2|Blowfish)\.new\s*\(|\balgorithms\.(?:TripleDES|ARC4|Blowfish|CAST5|IDEA)\s*\(|\bmodes\.ECB\s*\(/;

function weakCiphers(ctx) {
  const r = result();
  const files = codeFiles(ctx).filter((f) => /\b(?:createCipher|createDecipher|Crypto\.Cipher|cryptography\.hazmat|\.new\s*\(|modes\.)/.test(ctx.read(f) || ''));
  r.tested = files.filter((f) => /createCipher|createDecipher|Crypto\.Cipher|Cipher\(/.test(ctx.read(f) || '')).length;
  const hits = scanLines(ctx, {
    files, re: CIPHER_USE, rule: 'weak-cipher',
    // createCipheriv com o nome do algoritmo: só conta o fraco (aes-256-gcm passa; des, rc4, bf e *-ecb contam).
    // O resto (createCipher, AES.new com MODE_ECB...) só conta fora de texto entre aspas: uma mensagem que cita o nome
    // não é o uso.
    skip: (line, m) => (m[2] !== undefined ? !WEAK_CIPHER_NAME.test(m[2]) : !CIPHER_USE.test(stripStrings(line))),
  });
  for (const [f, hs] of groupBy(hits)) {
    const what = hs[0].m[2] ? `algoritmo "${hs[0].m[2]}"` : /createCipher\s*\(/.test(hs[0].text) ? 'createCipher (sem IV, chave derivada com MD5)' : 'cifra ou modo fraco';
    r.findings.push({ severity: 'medium', key: `weak-cipher:${f}`, location: `${f}:${hs[0].line}`, message: `Cifra ou modo inseguro em ${f} (linha(s) ${hs.slice(0, 5).map((h) => h.line).join(', ')}): ${what}. DES, 3DES, RC4, Blowfish e o modo ECB não protegem o dado. Use AES-GCM ou ChaCha20-Poly1305 com IV aleatório (createCipheriv), que também protege a integridade.` });
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} nenhuma cifra ou modo fraco em ${r.tested} arquivo(s) que cifram dados. Falta conferir a proteção de integridade (modo autenticado ou MAC) e o preenchimento usado em RSA.`);
  return r;
}

// CORE-028 e PII-003: segredo ou corpo inteiro da requisição escrito no log. O texto entre aspas é tirado antes, para
// a mensagem "senha incorreta" não contar: só variável e propriedade com nome de segredo.
const LOG_CALL = /\b(?:console\.(?:log|info|warn|error|debug|trace)|(?:logger|log|this\.logger|req\.log|fastify\.log|app\.log)\.(?:log|info|warn|error|debug|trace|fatal)|logging\.(?:info|warning|error|debug|critical|exception)|print)\s*\((.*)$/;
const SECRET_ARG = /\b(?:req(?:uest)?\.(?:body|headers|cookies)\b(?!\s*[.[])|\w*(?:password|passwd|senha|secret|token|authorization|api_?key|apikey|cookie|cvv|card_?number|cartao|cpf)\w*)\b/i;
const stripStrings = (s) => s.replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');

function sensitiveLogs(ctx) {
  const r = result();
  const inFile = new RegExp(LOG_CALL.source, 'm');
  const files = codeFiles(ctx).filter((f) => inFile.test(ctx.read(f) || ''));
  r.tested = files.length;
  const hits = scanLines(ctx, {
    files, re: LOG_CALL, rule: 'sensitive-log',
    skip: (line, m) => {
      const args = stripStrings(m[1]);
      const sec = SECRET_ARG.exec(args);
      // Comprimento, booleano ou máscara: não é o valor (token.length, !!senha, mask(token), hash(...)).
      return !sec || /\.length\b|!!|\b(?:mask|redact|hash|mascarar|ocultar)\w*\s*\(/i.test(args.slice(Math.max(0, sec.index - 12), sec.index + sec[0].length + 10));
    },
  });
  for (const [f, hs] of groupBy(hits)) {
    const name = SECRET_ARG.exec(stripStrings(hs[0].m[1]))[0];
    r.findings.push({ severity: 'medium', key: `sensitive-log:${f}`, location: `${f}:${hs[0].line}`, message: `Log com segredo ou dado sensível em ${f} (linha(s) ${hs.slice(0, 5).map((h) => h.line).join(', ')}): "${name.slice(0, 40)}" vai para o log. Quem lê os logs ganha a senha, o token ou o dado. Registre só o necessário (id, resultado), mascare o resto e nunca o corpo ou os cabeçalhos inteiros.` });
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} nenhum segredo, corpo nem cabeçalho inteiro da requisição escrito no log em ${r.tested} arquivo(s) que registram. Falta conferir os logs reais (valor de teste reconhecível) e o escape de quebras de linha.`);
  return r;
}

// CORE-049: conexão entre serviços com TLS desligado de propósito (sslmode=disable, ssl/tls: false perto de um
// cliente de banco, fila ou cache). Desligar a verificação do certificado já é o CORE-007.
const DB_CLIENT = /\b(?:pg|postgres|Pool|Client|knex|Sequelize|mysql2?|createPool|createConnection|mongoose|MongoClient|createClient|Redis|ioredis|amqp|connect)\b/;
const TLS_OFF = /sslmode\s*=\s*disable|\b(?:ssl|tls)\s*:\s*false\b|\buseSSL\s*:\s*false\b|[?&](?:ssl|tls)=false\b/i;

function plaintextServices(ctx) {
  const r = result();
  const files = codeFiles(ctx).filter((f) => DB_CLIENT.test(ctx.read(f) || '') && /(?:postgres|mysql|mongo|redis|amqp|sequelize|knex|pg)\b/i.test(ctx.read(f) || ''));
  r.tested = files.length;
  const hits = scanLines(ctx, { files, re: TLS_OFF, rule: 'plaintext-service' });
  for (const [f, hs] of groupBy(hits)) {
    r.findings.push({ severity: 'medium', key: `plaintext-service:${f}`, location: `${f}:${hs[0].line}`, message: `Conexão com banco, fila ou cache com TLS desligado em ${f} (linha(s) ${hs.slice(0, 5).map((h) => h.line).join(', ')}): a senha e os dados passam em texto puro na rede. Ligue o TLS (sslmode=verify-full, ssl: { ca }) e, se é só para desenvolvimento local, deixe isso na configuração do ambiente, não no código.` });
  }
  if (r.tested && !r.findings.length) r.notes.push(`${NOTE} nenhuma conexão com TLS desligado no código, em ${r.tested} arquivo(s) que se conectam a banco, fila ou cache. Falta conferir a configuração de cada ambiente (variáveis de ambiente, URLs) e o certificado validado.`);
  return r;
}

// WEB-017: rota de escrita sensível ou cara (cadastro, recuperação de senha, envio de código ou e-mail, contato,
// convite, exportação, pagamento, geração por IA) sem limitador nem desafio antirrobô à vista no código. As rotas vêm da
// descoberta (disc.routes.sensitive). Conta como limitada a rota com limitador global (app.use, register, default_limits,
// middleware do Next.js, limit_req do nginx), com limitador ou captcha ao lado da rota (decorador ou middleware) ou
// dentro do handler. Limite feito fora do código (gateway, WAF, CDN) se justifica com 'lastro-ignore rate-limit: motivo'.
const RATE = /rate.?limit|limiter|limitador|throttl|slow.?down|express-brute|\.consume\s*\(|captcha|turnstile|status\(\s*429\s*\)|\b429\b|Retry-After|too many requests|muitas tentativas/i;
const RATE_GLOBAL = /\.(?:use|register)\s*\([^)]*(?:rate.?limit|limiter|limitador|throttl|slow.?down)|default_limits\s*=|\bThrottlerModule\b|\bThrottlerGuard\b/i;
const LIMIT_MODULE = /limit|throttl|brute|captcha|turnstile|anti-?bot|antirrobo/i;
// Rota que só quem já entrou alcança: o detector não acusa (a nota diz que ela não foi conferida). A "pública esperada"
// pelo nome (reset, cadastro...) que mora num roteador montado com autenticação é de quem já entrou, como as vizinhas.
const anonymous = (x) => x.auth === undefined || x.auth === 'nao-vista' || (x.auth === 'publica-esperada' && !x.mounted);

/**
 * Nomes que, no arquivo, valem como limitador: o que vem de um módulo com nome de limitador ou de captcha (const limite =
 * require('./limite'), import { checar } from './rate-limit') e a função local cujo corpo usa o limitador ou responde 429
 * (também por meio de outra função local, até três níveis).
 */
function limiterNames(text) {
  return helperNames(text, { module: LIMIT_MODULE, body: RATE });
}

/**
 * Nomes que, no arquivo, fazem o papel de uma defesa: o que vem de um módulo cujo caminho casa com `module`, a constante
 * montada com algo que casa com `body` e a função local cujo corpo casa com `body` ou chama um desses nomes (até três
 * níveis). Usado pelo limitador (WEB-017) e pelo registro de eventos de segurança (CORE-025).
 */
function helperNames(text, { module, body }) {
  const names = new Set();
  for (const m of text.matchAll(/(?:const|let|var)\s+(\w+|\{[^}]*\})\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)|import\s+(\w+|\{[^}]*\}|\*\s+as\s+\w+)(?:\s*,\s*\{[^}]*\})?\s+from\s+['"]([^'"]+)['"]/g)) {
    const bind = m[1] || m[3];
    if (!module.test(m[2] || m[4] || '')) continue;
    for (const n of bind.replace(/[{}]|\*\s+as\s+/g, '').split(',').map((s) => s.trim().split(/\s*(?::|\bas\b)\s*/).pop()).filter(Boolean)) names.add(n);
  }
  const lines = text.split(/\r?\n/);
  // Constante montada com a defesa: const limiteCadastro = rateLimit({ ... }).
  for (const l of lines) {
    const m = /^\s*(?:const|let|var)\s+(\w+)\s*=\s*(.+)$/.exec(l);
    if (m && !COMMENT.test(l) && body.test(m[2])) names.add(m[1]);
  }
  const defs = [];
  lines.forEach((l, i) => {
    const m = /\bfunction\s+(\w+)\s*\(|(?:const|let)\s+(\w+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|\w+\s*=>)/.exec(l);
    if (m) defs.push({ name: m[1] || m[2], body: lines.slice(i + 1, i + 20).filter((x) => !COMMENT.test(x)).join('\n') });
  });
  const calls = (b) => [...names].some((n) => new RegExp(`\\b${n}\\s*[.(]`).test(b));
  for (let pass = 0; pass < 3; pass += 1) for (const d of defs) if (!names.has(d.name) && (body.test(d.body) || calls(d.body))) names.add(d.name);
  return names;
}

const MAX_HANDLER_LINES = 300;
const PY_WINDOW = 80;

/**
 * Linhas da chamada que começa na linha `i` até os parênteses (ou as chaves, com `open = '{'`) fecharem, sem contar o
 * que está entre aspas. Para numa linha só, se a chamada fecha nela, e em MAX_HANDLER_LINES no máximo.
 */
function balancedSpan(lines, i, open = '(') {
  const close = open === '(' ? ')' : '}';
  let depth = 0;
  let started = false;
  let quote = null;
  for (let k = i; k < Math.min(lines.length, i + MAX_HANDLER_LINES); k += 1) {
    const line = lines[k];
    for (let j = 0; j < line.length; j += 1) {
      const ch = line[j];
      if (quote) { if (ch === '\\') j += 1; else if (ch === quote) quote = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '/' && line[j + 1] === '/') break;
      if (ch === open) { depth += 1; started = true; } else if (ch === close && started) { depth -= 1; if (depth === 0) return lines.slice(i, k + 1); }
    }
    if (quote !== '`') quote = null;
  }
  return lines.slice(i, Math.min(lines.length, i + MAX_HANDLER_LINES));
}

/**
 * O código do handler de uma rota: o arquivo inteiro numa rota do Next.js; senão, a chamada inteira da rota (até os
 * parênteses fecharem) e, se o último argumento é o nome de uma função do mesmo arquivo, o corpo dessa função.
 */
function routeWindow(lines, rt) {
  const i = rt.line - 1;
  const nextFile = /(^|\/)(app\/.*\/route|pages\/api\/.*)\.(?:ts|js|mjs)$/.test(rt.file);
  if (nextFile) return lines.filter((l) => !COMMENT.test(l)).join('\n');
  // Python: o decorador da rota vem antes de outros decoradores e da função; a janela vai até a próxima rota.
  if (/\.py$/.test(rt.file)) {
    const end = lines.findIndex((l, k) => k > i + 1 && /^\s*@\w+\.(?:route|get|post|put|patch|delete)\s*\(/.test(l));
    return lines.slice(Math.max(0, i - 3), end > 0 ? end : i + PY_WINDOW).filter((l) => !COMMENT.test(l)).join('\n');
  }
  // Só a própria chamada: as linhas de antes são de outra rota (a justificativa da linha anterior é conferida à parte).
  const span = balancedSpan(lines, i);
  const last = /,\s*([A-Za-z_$][\w$]*)\s*\)\s*;?\s*$/.exec(span[span.length - 1] || '');
  if (last) {
    const def = lines.findIndex((l) => new RegExp(`\\bfunction\\s+${last[1]}\\s*\\(|\\b(?:const|let|var)\\s+${last[1]}\\s*=`).test(l));
    if (def >= 0) span.push(...balancedSpan(lines, def, '{'));
  }
  return span.filter((l) => !COMMENT.test(l)).join('\n');
}
const usesName = (win, names) => [...names].some((n) => new RegExp(`\\b${n}\\s*[.(]`).test(win) || new RegExp(`[(,]\\s*${n}\\s*[,)]`).test(win));

function rateLimits(ctx, disc, { limitedLive = [] } = {}) {
  const r = result();
  const all = (disc && disc.routes && disc.routes.sensitive) || [];
  // O caminho do código pode ser relativo ao roteador montado (/esqueci) e o da sonda, o completo (/api/auth/esqueci).
  const seenLive = (p) => p.length > 1 && limitedLive.some((x) => x === p || x.endsWith(p) || p.endsWith(x));
  const anon = all.filter(anonymous);
  const routes = anon.filter((x) => !seenLive(x.path));
  const behindLogin = all.length - anon.length;
  // Todas as rotas anônimas já limitaram em execução: a nota da sonda diz o resto.
  if (anon.length && !routes.length) return r;
  const tail = behindLogin ? ` ${behindLogin} rota(s) sensível(is) com sessão ou de administração não foram conferidas aqui (só quem já entrou as alcança).` : '';
  if (!routes.length) {
    if (behindLogin) { r.tested = behindLogin; r.notes.push(`${NOTE} nenhuma rota sensível alcançável sem login no código.${tail} Falta conferir o limite por conta nas funções caras.`); }
    return r;
  }
  // Limitador global: em qualquer arquivo de código, no middleware do Next.js ou na configuração do nginx.
  const code = codeFiles(ctx);
  const global = code.find((f) => (ctx.read(f) || '').split(/\r?\n/).some((l) => !COMMENT.test(l) && RATE_GLOBAL.test(l)))
    || ctx.files.find((f) => /^(?:src\/)?middleware\.(?:ts|js|mjs)$/.test(f) && RATE.test(ctx.read(f) || ''))
    || ctx.files.find((f) => /\.conf$/.test(f) && /\blimit_req(?:_zone)?\b/.test(ctx.read(f) || ''));
  r.tested = routes.length;
  if (global) {
    r.notes.push(`${NOTE} limitador global em ${global}, que vale para as ${routes.length} rota(s) sensível(is) lidas no código (${routes.slice(0, 4).map((x) => `${x.method} ${x.path}`).join(', ')}${routes.length > 4 ? '...' : ''}). Falta conferir em volume no staging que o limite dispara nessas rotas e que a chave do limitador não é burlável (WEB-011).${tail}`);
    return r;
  }
  const open = [];
  const namesOf = new Map();
  for (const rt of routes) {
    const text = ctx.read(rt.file) || '';
    if (!namesOf.has(rt.file)) namesOf.set(rt.file, limiterNames(text));
    const names = namesOf.get(rt.file);
    const lines = text.split(/\r?\n/);
    const i = rt.line - 1;
    if (ignored(`${lines[i - 1] || ''} ${lines[i] || ''}`, 'rate-limit')) continue;
    const win = routeWindow(lines, rt);
    if (!RATE.test(win) && !usesName(win, names)) open.push(rt);
  }
  for (const [f, hs] of groupBy(open)) {
    r.findings.push({ severity: 'medium', key: `rate-limit:${f}`, location: `${f}:${hs[0].line}`, message: `${hs.length} rota(s) sensível(is) sem limitador nem desafio antirrobô à vista em ${f}: ${hs.slice(0, 6).map((x) => `${x.method} ${x.path} (linha ${x.line})`).join('; ')}${hs.length > 6 ? '...' : ''}. Sem freio, a rota vira ferramenta de criação de contas falsas, de spam ou de gasto. Aplique um limitador por conta e por origem (express-rate-limit, rate-limiter-flexible, @fastify/rate-limit, Flask-Limiter) ou um desafio antirrobô. Se o limite é feito fora do código (gateway, WAF, CDN), justifique com 'lastro-ignore rate-limit: motivo' na linha da rota.` });
  }
  if (!r.findings.length) r.notes.push(`${NOTE} limitador ou desafio antirrobô visto junto de ${routes.length} rota(s) sensível(is) lidas no código. Falta conferir em volume no staging que o limite dispara e que a chave do limitador não é burlável (WEB-011).${tail}`);
  return r;
}

// CORE-025: rota de login ou de senha (entrar, troca, recuperação, redefinição, segundo fator) sem registro de evento de
// segurança à vista. O ASVS (V16.3.1) pede o registro da autenticação, com sucesso e falha. Vale como registro uma chamada
// de log ou de auditoria no handler, o módulo com nome de log ou de auditoria e a função local que registra. Log de
// acesso (morgan, pino-http) mostra o status, mas não quem tentou nem com qual fator: vira nota, não achado nem prova.
const SEC_EVENT = /\b(?:console\.(?:log|info|warn|error)|(?:logger|log|req\.log|request\.log|fastify\.log|app\.log|this\.logger|this\.log)\.(?:info|warn|warning|error|notice|audit|log|security)|logging\.(?:info|warning|error|critical)|audit\w*|auditoria\w*|auditar\w*|historico\.create|registrar\w*(?:Evento|Historico|Auditoria|Log|Acesso|Tentativa)\w*|securityEvent\w*|logEvent\w*|logSecurity\w*|eventoSeguranca\w*)\s*\(/i;
const EVENT_MODULE = /(?:^|[/\\.-])(?:log|logs|logger|logging|audit\w*|auditoria|historico|eventos?|events?|monitor\w*|telemetr\w*)(?:$|[/\\.-])/i;
const ACCESS_LOG = /require\(\s*['"](?:morgan|pino-http|express-winston|express-pino-logger)['"]\s*\)|from\s+['"](?:morgan|pino-http|express-winston|express-pino-logger)['"]/;
const ERROR_ONLY_LOG = /\b(?:console|logger|log|this\.logger)\.\w+\(\s*(?:(['"`])[^'"`\n]{0,80}\1\s*,\s*)?(?:e|err|error|erro|ex|exc|exception|excecao)(?:\.message|\.stack)?\s*\)/gi;

function securityEvents(ctx, disc) {
  const r = result();
  const routes = (disc && disc.routes && disc.routes.authEvents) || [];
  if (!routes.length) return r;
  r.tested = routes.length;
  const accessLog = codeFiles(ctx).find((f) => ACCESS_LOG.test(ctx.read(f) || ''));
  const open = [];
  const namesOf = new Map();
  for (const rt of routes) {
    const text = ctx.read(rt.file) || '';
    if (!namesOf.has(rt.file)) namesOf.set(rt.file, helperNames(text, { module: EVENT_MODULE, body: SEC_EVENT }));
    const lines = text.split(/\r?\n/);
    const i = rt.line - 1;
    if (ignored(`${lines[i - 1] || ''} ${lines[i] || ''}`, 'security-event')) continue;
    // console.error(err) no catch registra a exceção, não o evento de segurança: sai da conta.
    const win = routeWindow(lines, rt).replace(ERROR_ONLY_LOG, '');
    if (!SEC_EVENT.test(win) && !usesName(win, namesOf.get(rt.file))) open.push(rt);
  }
  const access = accessLog ? ` Há log de acesso (${accessLog}): ele mostra o status da resposta, mas não quem tentou nem com qual fator.` : '';
  for (const [f, hs] of groupBy(open)) {
    r.findings.push({ severity: 'medium', key: `security-event:${f}`, location: `${f}:${hs[0].line}`, message: `${hs.length} rota(s) de login ou de senha sem registro de evento de segurança à vista em ${f}: ${hs.slice(0, 6).map((x) => `${x.method} ${x.path} (linha ${x.line})`).join('; ')}${hs.length > 6 ? '...' : ''}. Sem o registro, força bruta, troca de senha indevida e recuperação abusada passam sem ninguém ver.${access} Registre o resultado (sucesso ou falha), o usuário ou o identificador tentado, o fator e a origem, sem a senha nem o código. Se o registro é feito em outro ponto (middleware central, gateway), justifique com 'lastro-ignore security-event: motivo' na linha da rota.` });
  }
  if (!r.findings.length) r.notes.push(`${NOTE} registro de evento de segurança visto junto de ${routes.length} rota(s) de login ou de senha lidas no código.${access} Falta conferir no log real que sucesso e falha aparecem com o usuário, o fator e a origem, e os eventos de autorização negada e de tentativa de burlar regras.`);
  return r;
}

const COVERS = ['CORE-015', 'AG-001', 'AG-007', 'UP-002', 'WEB-015', 'CORE-036', 'LLM-005', 'CORE-045', 'CORE-028', 'PII-003', 'CORE-049', 'WEB-017', 'CORE-025'];

module.exports = { runAssists, NOTE, COVERS, rateLimits, rateProbe, RATE_ATTEMPTS, securityEvents, helperNames, uploadLimits, llmLimits, weakCiphers, sensitiveLogs, plaintextServices, openRedirect, redirectProbe, leavesTo, PROBE_HOST, ssrf, taintedVars, ciTestsWithDb, passwordHash, defaultPasswords, unauthWriteRoutes, massAssignment, agentGuard, exposedPaths, contentTypes, defaultCreds, bruteForce, BRUTE_ATTEMPTS };
