'use strict';

// Servidor de teste das sondas autenticadas. Cada opção liga uma falha:
//   bola: qualquer conta logada lê o objeto de outra; anonRead: objeto legível sem login; csrf: aceita origem estranha;
//   logoutBug: o logout só apaga o cookie; openProtected: a rota "protegida" responde a anônimos;
//   cacheBug: /api/me sem Cache-Control: no-store; fixation: o login reaproveita o id de sessão que o cliente mandou;
//   tamperBug: aceita um id de sessão com o último caractere trocado;
//   bolaWrite: qualquer conta logada altera (PUT/PATCH) e apaga (DELETE) o pedido de outra; writeBroken: a edição
//   legítima do próprio pedido é recusada (a sonda de escrita deve ficar inconclusiva).
//   idleMs: encerra no servidor a sessão parada por mais que isso (sem idleMs, a sessão nunca expira);
//   maxAge: o cookie de sessão leva Max-Age.
// Contas: alice/pa e bob/pb. Pedido 1 é de alice e pedido 2 é de bob.

const { serve } = require('./helpers');
const { stepOf, codeForStep } = require('../src/totp');
const { clock } = require('../src/authclient');

const OWNER = { 1: 'alice', 2: 'bob' };
// Segredos TOTP de TESTE (Base32). Cada conta tem o seu; só a conta de teste e o servidor de teste os conhecem.
const SECRETS = { alice: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', bob: 'JBSWY3DPEHPK3PXP' };
const ACCOUNTS = { a: { user: 'alice', password: 'pa', totp: SECRETS.alice }, b: { user: 'bob', password: 'pb', totp: SECRETS.bob } };
// opt.mfa: o login tem dois passos (como em muitas aplicações): POST /login devolve um desafio e NENHUM cookie, e
// POST /mfa com { desafio, codigo } abre a sessão. Como o RFC 6238 manda, um código já usado é recusado (opt.stats.reuse).
//   mfaBug: o primeiro passo já abre a sessão (o MFA não é exigido); extra: o login exige o campo fixo "turnstile".
const TEST_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

function app(opt = {}) {
  const sessions = new Map();
  const tokens = new Map();
  const profiles = new Map();
  const orders = new Map();
  const deleted = new Set();
  const pending = new Map();
  const lastStep = new Map();
  const seen = new Map();
  const stats = opt.stats || {};
  Object.assign(stats, { mfaOk: 0, reuse: 0, badCode: 0 });
  let counter = 0;
  // opt.token: como muitas aplicações reais, exige o cabeçalho X-CSRF-Token (devolvido no login) em toda escrita.
  const tokenOk = (req, sid) => !opt.token || (sid && req.headers['x-csrf-token'] === tokens.get(sid));
  return serve((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const send = (status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
      const sid = (/sid=(\w+)/.exec(req.headers.cookie || '') || [])[1];
      // tamperBug: aceita qualquer valor que só difere no último caractere (não confere o token emitido).
      const loose = opt.tamperBug && sid ? [...sessions.keys()].find((k) => k.slice(0, -1) === sid.slice(0, -1)) : null;
      let user = sessions.get(sid) || (loose ? sessions.get(loose) : null) || null;
      // idleMs: a sessão parada por mais que isso é encerrada no servidor (o certo). Sem idleMs, nunca expira.
      if (user && opt.idleMs) {
        const key = sessions.has(sid) ? sid : loose;
        if (Date.now() - (seen.get(key) || 0) > opt.idleMs) { sessions.delete(key); user = null; } else seen.set(key, Date.now());
      }
      const url = req.url;
      // flakyProtected: N primeiras chamadas a /api/me caem (conexão fechada), como um staging que "acorda" devagar.
      if (url === '/api/me' && opt.flakyProtected && (stats.flaky = (stats.flaky || 0) + 1) <= opt.flakyProtected) { req.socket.destroy(); return undefined; }
      // coldStart: { afterMs, drops }: depois de afterMs sem nenhuma requisição, o servidor "dormiu" e as próximas
      // `drops` requisições caem sem chegar à aplicação (nem à sessão), como numa hospedagem gratuita.
      if (opt.coldStart) {
        const quiet = stats.lastReq && Date.now() - stats.lastReq > opt.coldStart.afterMs;
        stats.lastReq = Date.now();
        if (quiet) stats.coldLeft = opt.coldStart.drops;
        if (stats.coldLeft > 0) { stats.coldLeft -= 1; req.socket.destroy(); return undefined; }
      }
      if (url === '/login' && req.method === 'POST') {
        // limited: o limitador do app bloqueia o login (HTTP 429), como depois de uma rodada com --active.
        if (opt.limited) return send(429, { error: 'muitas tentativas' });
        const j = JSON.parse(raw || '{}');
        const ok = (j.username === 'alice' && j.password === 'pa') || (j.username === 'bob' && j.password === 'pb');
        if (!ok) return send(401, { error: 'credenciais' });
        if (opt.extra && j.turnstile !== TEST_TOKEN) return send(400, { error: 'anti-robo' });
        counter += 1;
        if (opt.mfa && !opt.mfaBug) {
          const d = `d${counter}x${String(counter * 104729).padStart(12, '0')}`;
          pending.set(d, j.username);
          return send(200, { mfa: 'codigo', desafio: d });
        }
        // fixation: reaproveita o id que o cliente já mandava, em vez de emitir um novo.
        const t = opt.fixation && sid ? sid : `t${counter}x${String(counter * 7919).padStart(10, '0')}a`;
        sessions.set(t, j.username);
        seen.set(t, Date.now());
        tokens.set(t, `csrf${counter}`);
        // maxAge: o cookie leva Max-Age (validade no navegador), como muitas aplicações.
        if (!(opt.fixation && sid)) res.setHeader('Set-Cookie', `sid=${t}; Path=/; HttpOnly${opt.sameSite ? `; SameSite=${opt.sameSite}` : ''}${opt.maxAge ? `; Max-Age=${opt.maxAge}` : ''}`);
        return send(200, opt.token ? { ok: true, csrfToken: `csrf${counter}` } : { ok: true });
      }
      if (url === '/mfa' && req.method === 'POST') {
        const j = JSON.parse(raw || '{}');
        const who = pending.get(j.desafio);
        if (!who) return send(401, { error: 'desafio' });
        // Janela de um passo para cada lado (relógios próximos) e recusa de reuso do mesmo passo, como o RFC 6238 manda.
        const now = stepOf(clock.now());
        const step = [now - 1, now, now + 1].find((s) => codeForStep(SECRETS[who], s) === String(j.codigo));
        if (step === undefined) { stats.badCode += 1; return send(401, { error: 'codigo' }); }
        if (step <= (lastStep.get(who) || 0)) { stats.reuse += 1; return send(401, { error: 'codigo ja usado' }); }
        lastStep.set(who, step);
        pending.delete(j.desafio);
        stats.mfaOk += 1;
        counter += 1;
        const t = `t${counter}x${String(counter * 7919).padStart(10, '0')}a`;
        sessions.set(t, who);
        tokens.set(t, `csrf${counter}`);
        res.setHeader('Set-Cookie', `sid=${t}; Path=/; HttpOnly`);
        return send(200, opt.token ? { ok: true, csrfToken: `csrf${counter}` } : { ok: true });
      }
      if (url === '/api/me') {
        // cacheBug: a rota autenticada sai sem Cache-Control: no-store.
        if (!opt.cacheBug) res.setHeader('Cache-Control', 'no-store');
        // leak: a resposta leva o hash da senha junto com os dados da conta.
        if (opt.openProtected || user) return send(200, opt.leak ? { user, senha_hash: '$2b$12$abcdefghijklmnopqrstuv' } : { user });
        return send(401, { error: 'login' });
      }
      // Edição do próprio perfil. mass: grava qualquer campo enviado; sem mass, só "nome".
      if (url === '/api/conta' && req.method === 'PATCH') {
        if (!user) return send(401, { error: 'login' });
        const j = JSON.parse(raw || '{}');
        // strict: recusa qualquer campo além de "nome" (validação por lista de permissão).
        if (opt.strict && Object.keys(j).some((k) => k !== 'nome')) return send(400, { error: 'campo desconhecido' });
        const cur = profiles.get(user) || { nome: user };
        profiles.set(user, opt.mass ? { ...cur, ...j } : { ...cur, nome: j.nome || cur.nome });
        return send(200, { ok: true });
      }
      if (url === '/api/conta' && req.method === 'GET') return user ? send(200, profiles.get(user) || { nome: user }) : send(401, { error: 'login' });
      const m = /^\/api\/orders\/(\d+)$/.exec(url);
      if (m) {
        if (!opt.anonRead && !user) return send(401, { error: 'login' });
        const isWrite = ['PUT', 'PATCH', 'DELETE'].includes(req.method);
        // bola: falha de leitura. bolaWrite: falha só de escrita (lê com o dono certo, mas deixa qualquer conta escrever).
        if (!isWrite && !opt.bola && !opt.anonRead && OWNER[m[1]] !== user) return send(403, { error: 'proibido' });
        if (isWrite) {
          if (!user) return send(401, { error: 'login' });
          if (!tokenOk(req, sid)) return send(403, { error: 'token' });
          if (!opt.bolaWrite && OWNER[m[1]] !== user) return send(404, { error: 'nao encontrado' });
          if (deleted.has(m[1])) return send(404, { error: 'nao encontrado' });
          if (req.method === 'DELETE') { deleted.add(m[1]); return send(204, {}); }
          // writeBroken: a dona não consegue nem editar o próprio pedido (corpo recusado): a sonda fica inconclusiva.
          if (opt.writeBroken) return send(400, { error: 'corpo' });
          const j = JSON.parse(raw || '{}');
          orders.set(m[1], { ...(orders.get(m[1]) || {}), ...j });
          return send(200, { ok: true });
        }
        if (deleted.has(m[1])) return send(404, { error: 'nao encontrado' });
        return send(200, { id: Number(m[1]), owner: OWNER[m[1]], total: 99, ...(orders.get(m[1]) || {}) });
      }
      if (url === '/api/profile' && req.method === 'POST') {
        if (!user) return send(401, { error: 'login' });
        const same = req.headers['sec-fetch-site'] === 'same-origin' && req.headers.origin === `http://${req.headers.host}`;
        if (!opt.csrf && (!same || !tokenOk(req, sid))) return send(403, { error: 'origem' });
        return send(200, { ok: true });
      }
      if (url === '/logout' && req.method === 'POST') {
        if (!tokenOk(req, sid)) return send(403, { error: 'token' });
        if (!opt.logoutBug) sessions.delete(sid);
        res.setHeader('Set-Cookie', 'sid=; Path=/; Max-Age=0');
        return send(200, { ok: true });
      }
      return send(404, { error: 'nao encontrado' });
    });
  });
}

module.exports = { app, ACCOUNTS, SECRETS, TEST_TOKEN };
