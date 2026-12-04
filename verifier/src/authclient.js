'use strict';

// Cliente das sondas autenticadas. Todas as requisições passam pelo ctx.fetch do motor, então valem o ritmo
// mínimo e o teto de requisições. Cookies e senhas nunca são copiados para resultados, avisos ou mensagens.

const { makeJar } = require('./cookiejar');
const { stepOf, codeForStep, STEP_SECONDS } = require('./totp');

function encodeBody(format, obj) {
  if (format === 'form') return new URLSearchParams(Object.entries(obj).map(([k, v]) => [k, String(v)])).toString();
  return JSON.stringify(obj);
}

const contentType = (format) => (format === 'form' ? 'application/x-www-form-urlencoded' : 'application/json');

const is2xx = (res) => res && res.ok === true && res.status >= 200 && res.status < 300;

// Resposta 2xx que é, na verdade, uma negação curta ("{"error":"forbidden"}"): não conta como acesso concedido.
const DENIAL = /not\s*found|forbidden|unauthori[sz]ed|access denied|permission|negad|proibid|n[aã]o encontrad|sem permiss/i;
const looksDenied = (res) => typeof res.body === 'string' && res.body.length < 300 && DENIAL.test(res.body);

/** Acesso concedido: 2xx que não parece uma negação disfarçada. */
const granted = (res) => is2xx(res) && !looksDenied(res);

// Contador do módulo: a chave de cache nunca se repete, nem entre clientes que compartilham o mesmo contexto.
let sequence = 0;

function makeClient(ctx) {
  /** Envia uma requisição. `jar` envia e absorve cookies; `cookie` força um cabeçalho Cookie (replay de sessão antiga). */
  async function send(method, path, { jar = null, cookie = null, headers = {}, body } = {}) {
    const h = { ...headers };
    const c = cookie !== null ? cookie : (jar && jar.size() ? jar.header() : '');
    if (c) h.cookie = c;
    sequence += 1;
    const res = await ctx.fetch(path, { method, headers: h, body, cacheKey: `auth:${sequence}` });
    if (jar && res.ok) jar.absorb(res.setCookie);
    return res;
  }
  return { send };
}

// Relógio das sondas. Fica num objeto para os testes trocarem por um relógio falso (sem esperar 30 s de verdade).
const clock = { now: () => Date.now(), sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };
function setClock(c) { clock.now = c.now; clock.sleep = c.sleep; }

// Margem para o código não vencer no meio da requisição, e pausa extra depois da virada do passo (relógios próximos).
const EDGE_MS = 3000;
const AFTER_MS = 1500;

/**
 * Código TOTP da conta, sempre de um passo novo. Servidores sérios gravam o último passo aceito e recusam reuso
 * (o RFC 6238 manda), então um segundo login da mesma conta dentro dos mesmos 30 s espera a virada do passo.
 * Também espera quando o passo atual está acabando. Nunca gera mais de um código por passo.
 */
async function freshTotp(account) {
  const stepMs = STEP_SECONDS * 1000;
  let now = clock.now();
  let step = stepOf(now);
  const endsIn = (step + 1) * stepMs - now;
  const reused = account.lastStep !== undefined && step <= account.lastStep;
  if (reused || endsIn < EDGE_MS) {
    await clock.sleep(endsIn + AFTER_MS);
    now = clock.now();
    step = stepOf(now);
  }
  account.lastStep = step;
  return codeForStep(account.totp, step);
}

/**
 * Entra com uma conta. Devolve { ok, jar, token, sameSite, mfa } ou { ok: false, reason }.
 * A razão nunca traz usuário, senha, código TOTP, segredo ou cookie.
 *
 * Com `login.mfa` no perfil, o login tem dois passos: senha (e os campos fixos de `login.extra`, como o token de
 * teste do anti-robô) e depois o código TOTP. Entre os dois, confere que só a senha NÃO abre a sessão
 * (`mfa.passwordOnly`: 'closed' é o esperado; 'open' quer dizer que o MFA não é exigido nesta conta).
 */
async function login(client, cfg, account, label, legit, startJar = null) {
  const l = cfg.login;
  const mfa = l.mfa || null;
  const format = l.format || 'json';
  const body = encodeBody(format, { ...(l.extra || {}), [l.userField || 'username']: account.user, [l.passwordField || 'password']: account.password });
  // startJar: cookies que o cliente já tinha antes do login (teste de fixação de sessão).
  const jar = startJar || makeJar();
  let res = await client.send('POST', l.path, { jar, headers: { ...legit, 'content-type': contentType(format) }, body });
  if (!res.ok) return { ok: false, reason: `login da conta ${label} sem resposta (${res.error})` };
  // 429: o limitador do próprio app bloqueou (comum depois de uma rodada com --active, que tenta logins errados).
  if (res.status === 429) return { ok: false, reason: `login da conta ${label} bloqueado pelo limitador de requisições do app (HTTP 429): espere a janela do limitador passar (em geral alguns minutos; confira no app) ou reinicie o app de teste antes da próxima rodada. Rode --active e --auth em rodadas separadas, com espera entre elas`, limited: true };
  if (res.status >= 400) return { ok: false, reason: `login da conta ${label} recusado (HTTP ${res.status})` };

  let mfaInfo = null;
  if (mfa) {
    if (!account.totp) return { ok: false, reason: `a conta ${label} não tem o segredo TOTP, mas o perfil declara login.mfa` };
    // Prova de que o MFA é exigido: com só a senha, a rota protegida não pode abrir.
    const only = await client.send('GET', cfg.protected, { jar });
    mfaInfo = { passwordOnly: is2xx(only) ? 'open' : 'closed' };
    if (mfaInfo.passwordOnly === 'closed') {
      let challenge = null;
      if (mfa.challenge) {
        try { challenge = JSON.parse(res.body)[mfa.challenge.from]; } catch (e) { challenge = null; }
        if (typeof challenge !== 'string' || challenge.length === 0 || challenge.length > 512) {
          return { ok: false, reason: `o login da conta ${label} não devolveu o desafio do MFA no campo "${mfa.challenge.from}"` };
        }
      }
      const code = await freshTotp(account);
      const stepBody = encodeBody(mfa.format || format, { ...(mfa.challenge ? { [mfa.challenge.field]: challenge } : {}), [mfa.codeField || 'code']: code });
      res = await client.send('POST', mfa.path, { jar, headers: { ...legit, 'content-type': contentType(mfa.format || format) }, body: stepBody });
      if (!res.ok) return { ok: false, reason: `o segundo passo do login da conta ${label} ficou sem resposta (${res.error})` };
      if (res.status >= 400) return { ok: false, reason: `o segundo passo do login da conta ${label} foi recusado (HTTP ${res.status}): confira o segredo TOTP, o relógio da máquina e os nomes dos campos em login.mfa` };
    }
  }

  if (jar.size() === 0) return { ok: false, reason: `o login da conta ${label} não devolveu cookie de sessão` };
  let token = null;
  if (cfg.csrfToken) {
    try { token = JSON.parse(res.body)[cfg.csrfToken.field]; } catch (e) { token = null; }
    if (typeof token !== 'string' || token.length === 0 || token.length > 512) {
      return { ok: false, reason: `o login da conta ${label} não devolveu o token anti-CSRF no campo "${cfg.csrfToken.field}"` };
    }
  }
  const me = await client.send('GET', cfg.protected, { jar });
  if (!is2xx(me)) return { ok: false, reason: `a conta ${label} entrou, mas ${cfg.protected} não aceitou a sessão (HTTP ${me.status || 0})` };
  return { ok: true, jar, token, sameSite: sameSiteOf(res.setCookie), lifetime: lifetimeOf(res.setCookie), mfa: mfaInfo };
}

/**
 * Validade do cookie de sessão emitido no login (AUTH-024): Max-Age em segundos, ou Expires convertido em segundos a
 * partir de agora. Sem nenhum dos dois, é cookie de sessão do navegador (some ao fechar). Só o atributo, nunca o valor.
 */
function lifetimeOf(lines, now = Date.now()) {
  const all = (lines || []).map((l) => String(l));
  const pick = all.find((l) => /^[^=]*(sess|sid|auth|token|connect)/i.test(l)) || all[0];
  if (!pick) return null;
  const name = pick.split('=')[0].trim();
  const maxAge = /;\s*max-age\s*=\s*(-?\d+)/i.exec(pick);
  if (maxAge) return { name, seconds: Number(maxAge[1]), via: 'Max-Age' };
  const exp = /;\s*expires\s*=\s*([^;]+)/i.exec(pick);
  const t = exp ? Date.parse(exp[1].trim()) : NaN;
  if (!Number.isNaN(t)) return { name, seconds: Math.round((t - now) / 1000), via: 'Expires' };
  return { name, seconds: null, via: null };
}

/** SameSite do cookie de sessão emitido no login ('strict', 'lax', 'none' ou null). Só o atributo, nunca o valor. */
function sameSiteOf(lines) {
  const all = (lines || []).map((l) => String(l));
  const pick = all.find((l) => /^[^=]*(sess|sid|auth|token|connect)/i.test(l)) || all[0];
  if (!pick) return null;
  const m = /;\s*samesite\s*=\s*(strict|lax|none)/i.exec(pick);
  return m ? m[1].toLowerCase() : null;
}

/** Cabeçalho do token anti-CSRF da conta, para requisições legítimas. Vazio se o perfil não declara token. */
function tokenHeader(cfg, token) {
  return cfg.csrfToken && token ? { [cfg.csrfToken.header.toLowerCase()]: token } : {};
}

module.exports = { makeClient, login, tokenHeader, encodeBody, contentType, is2xx, granted, looksDenied, clock, setClock, freshTotp, lifetimeOf };
