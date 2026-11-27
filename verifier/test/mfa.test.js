'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/totp');
const { clock, setClock, freshTotp } = require('../src/authclient');
const { runAuthProbes, readAccounts } = require('../src/authprobe');
const { validateAuthProbes } = require('../src/authschema');
const { ctxFor, makeProject, cleanup } = require('./helpers');
const { app, ACCOUNTS, SECRETS, TEST_TOKEN } = require('./authapp');

// Segredo de teste da RFC 6238 (ASCII "12345678901234567890") em Base32.
const RFC = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('TOTP: vetores oficiais da RFC 6238 (SHA-1), com 8 e com 6 dígitos', () => {
  const vectors = [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']];
  for (const [secs, code8] of vectors) {
    assert.equal(T.codeForStep(RFC, Math.floor(secs / 30), 8), code8, `T=${secs}`);
    assert.equal(T.totpAt(RFC, secs * 1000), code8.slice(-6), `T=${secs}, 6 dígitos`);
  }
  assert.equal(T.stepOf(59000), 1);
  assert.equal(T.stepOf(60000), 2);
});

test('TOTP: Base32 aceita espaço, hífen, minúscula e "="; segredo inválido ou curto demais é recusado', () => {
  assert.ok(T.validSecret(RFC));
  assert.ok(T.validSecret('gezd gnbv-gy3t qojq gezd gnbv gy3t qojq'));
  assert.ok(T.validSecret(`${RFC}====`));
  for (const bad of ['', 'abc', '1111111111111111', 'GEZDGNBV!GY3TQOJQ', 'GEZDGNBVGY', 42, null, undefined, 'A'.repeat(600)]) assert.equal(T.validSecret(bad), false, String(bad));
  assert.equal(T.base32Decode('MZXW6===').toString(), 'foo', 'vetor do RFC 4648');
  assert.equal(T.base32Decode('MZXW6YQ=').toString(), 'foob', 'vetor do RFC 4648');
  assert.equal(T.base32Decode('MZXW6YTB').toString(), 'fooba', 'vetor do RFC 4648');
  assert.throws(() => T.codeForStep('1!', 1), /segredo TOTP inválido/);
});

// Relógio falso: o "sleep" só avança o tempo, então o teste não espera 30 s de verdade.
function fakeClock(startMs) {
  const real = { now: clock.now, sleep: clock.sleep };
  const state = { t: startMs, slept: 0 };
  setClock({ now: () => state.t, sleep: async (ms) => { state.t += ms; state.slept += ms; } });
  return { state, restore: () => setClock(real) };
}
const BASE = Date.UTC(2026, 10, 17, 12, 0, 5); // 5 s depois da virada de um passo de 30 s

test('código fresco: o primeiro é do passo atual; o segundo da mesma conta espera a virada; perto do fim do passo também espera', async () => {
  const fc = fakeClock(BASE);
  try {
    const acc = { totp: RFC };
    const s0 = T.stepOf(BASE);
    assert.equal(await freshTotp(acc), T.codeForStep(RFC, s0));
    assert.equal(fc.state.slept, 0, 'sem espera no primeiro');
    // Mesmo passo outra vez: o servidor recusaria o reuso, então espera o próximo (25 s até a virada + 1,5 s).
    assert.equal(await freshTotp(acc), T.codeForStep(RFC, s0 + 1));
    assert.equal(fc.state.slept, 26500);
    // Faltando 2 s para o passo acabar, o código venceria no meio da requisição: espera a virada.
    fc.state.t = (s0 + 1) * 30000 + 28000;
    const before = fc.state.slept;
    assert.equal(await freshTotp(acc), T.codeForStep(RFC, s0 + 2));
    assert.equal(fc.state.slept - before, 3500);
    // Outra conta, com o seu próprio controle de passo, não espera.
    fc.state.t = (s0 + 5) * 30000 + 5000;
    const other = { totp: SECRETS.bob };
    const mark = fc.state.slept;
    await freshTotp(other);
    assert.equal(fc.state.slept, mark);
  } finally { fc.restore(); }
});

const CFG = {
  login: { path: '/login', mfa: { path: '/mfa', codeField: 'codigo', challenge: { from: 'desafio', field: 'desafio' } } },
  accounts: { a: { userEnv: 'T_A_USER', passwordEnv: 'T_A_PASS', totpEnv: 'T_A_TOTP' }, b: { userEnv: 'T_B_USER', passwordEnv: 'T_B_PASS', totpEnv: 'T_B_TOTP' } },
  protected: '/api/me',
  logout: { path: '/logout', method: 'POST' },
  objects: [{ path: '/api/orders/{id}', ids: { a: '1', b: '2' } }],
};

async function probe(opt, cfg = CFG, accounts = ACCOUNTS) {
  const fc = fakeClock(BASE);
  const srv = await app(opt);
  const root = makeProject({});
  try {
    const r = await runAuthProbes(ctxFor(root, { url: srv.url }), cfg, accounts);
    return { r, slept: fc.state.slept };
  } finally { await srv.close(); cleanup(root); fc.restore(); }
}

test('MFA (TOTP): login em dois passos funciona, a senha sozinha não abre sessão e nenhum código é reusado', async () => {
  const stats = {};
  const { r, slept } = await probe({ mfa: true, stats });
  assert.equal(r.inconclusive, null);
  assert.deepEqual(r.results['AUTH-014'].findings, []);
  assert.equal(r.results['AUTH-014'].tested, 2, 'a senha sozinha foi testada nas duas contas');
  assert.match(r.results['AUTH-014'].notes[0], /passou em 2 teste\(s\) \(a senha sozinha não abre sessão em conta com MFA\)/);
  assert.match(r.results['AUTH-014'].notes[0], /não verifica o controle/);
  // Três logins com código: a, b e a de novo (renovação de sessão, no mesmo passo: esperou a virada).
  assert.equal(stats.mfaOk, 3);
  assert.equal(stats.reuse, 0, 'o kit nunca mandou um código já usado');
  assert.equal(stats.badCode, 0);
  assert.ok(slept >= 26500, 'esperou o passo seguinte para o segundo login da mesma conta');
  // As demais sondas seguem funcionando depois do login em dois passos.
  assert.deepEqual(r.results['AUTH-027'].findings, []);
  assert.equal(r.results['AUTH-027'].tested, 3);
});

test('MFA (TOTP): se só a senha abre a sessão, é achado alto no AUTH-014 (o MFA não é exigido)', async () => {
  const { r } = await probe({ mfa: true, mfaBug: true });
  assert.deepEqual(r.results['AUTH-014'].findings.map((f) => f.key), ['mfa-password-only:a', 'mfa-password-only:b']);
  assert.ok(r.results['AUTH-014'].findings.every((f) => f.severity === 'high'));
  assert.match(r.results['AUTH-014'].findings[0].message, /abriu sessão só com a senha/);
});

test('MFA (TOTP): segredo errado deixa tudo inconclusivo, sem achado, e a razão não traz código nem segredo', async () => {
  const wrong = { a: { ...ACCOUNTS.a, totp: SECRETS.bob }, b: ACCOUNTS.b };
  const stats = {};
  const { r } = await probe({ mfa: true, stats }, CFG, wrong);
  assert.match(r.inconclusive, /segundo passo do login da conta a foi recusado \(HTTP 401\)/);
  assert.equal(stats.badCode, 1);
  const text = JSON.stringify(r);
  assert.doesNotMatch(text, new RegExp(`${SECRETS.alice}|${SECRETS.bob}|d1x|\\b\\d{6}\\b`));
  for (const id of Object.keys(r.results)) assert.deepEqual(r.results[id].findings, [], id);
});

test('login.extra: o campo fixo (token de teste do anti-robô) vai junto; sem ele o login é recusado e fica inconclusivo', async () => {
  const withExtra = { ...CFG, login: { ...CFG.login, extra: { turnstile: TEST_TOKEN } } };
  const ok = await probe({ mfa: true, extra: true }, withExtra);
  assert.equal(ok.r.inconclusive, null);
  const missing = await probe({ mfa: true, extra: true }, CFG);
  assert.match(missing.r.inconclusive, /login da conta a recusado \(HTTP 400\)/);
});

test('sem login.mfa no perfil, o AUTH-014 diz que não há o que testar e o login segue como antes', async () => {
  const cfg = { login: { path: '/login' }, accounts: { a: CFG.accounts.a, b: CFG.accounts.b }, protected: '/api/me' };
  delete cfg.accounts.a.totpEnv;
  const { r } = await probe({}, { login: cfg.login, accounts: { a: { userEnv: 'T_A_USER', passwordEnv: 'T_A_PASS' }, b: { userEnv: 'T_B_USER', passwordEnv: 'T_B_PASS' } }, protected: '/api/me' });
  assert.equal(r.inconclusive, null);
  assert.match(r.results['AUTH-014'].notes[0], /nada a testar/);
});

test('esquema: login.mfa exige o segredo nas duas contas; totpEnv sem login.mfa, nomes repetidos e campos fixos inválidos são recusados', () => {
  const base = { login: { path: '/login' }, accounts: { a: { userEnv: 'A_U', passwordEnv: 'A_P' }, b: { userEnv: 'B_U', passwordEnv: 'B_P' } }, protected: '/api/me' };
  const withMfa = (patch = {}, acc = {}) => ({
    ...base,
    login: { path: '/login', mfa: { path: '/mfa', codeField: 'codigo', challenge: { from: 'desafio', field: 'desafio' } }, ...patch },
    accounts: { a: { ...base.accounts.a, totpEnv: 'A_T', ...acc.a }, b: { ...base.accounts.b, totpEnv: 'B_T', ...acc.b } },
  });
  assert.deepEqual(validateAuthProbes(withMfa()), []);
  assert.deepEqual(validateAuthProbes(withMfa({ extra: { turnstile: TEST_TOKEN } })), []);
  assert.match(validateAuthProbes(withMfa({}, { b: { totpEnv: undefined } })).join(' '), /accounts\.b\.totpEnv: login\.mfa está declarado/);
  assert.match(validateAuthProbes({ ...base, accounts: { a: { ...base.accounts.a, totpEnv: 'A_T' }, b: base.accounts.b } }).join(' '), /accounts\.a\.totpEnv: sem login\.mfa/);
  assert.match(validateAuthProbes(withMfa({}, { b: { totpEnv: 'A_T' } })).join(' '), /segredos TOTP diferentes/);
  assert.match(validateAuthProbes(withMfa({}, { a: { totpEnv: 'valor-direto' } })).join(' '), /NOME de uma variável/);
  assert.match(validateAuthProbes(withMfa({ mfa: { path: 'mfa' } })).join(' '), /mfa\.path/);
  assert.match(validateAuthProbes(withMfa({ mfa: { path: '/mfa', challenge: { from: 'x' } } })).join(' '), /challenge: campo obrigatório ausente "field"/);
  assert.match(validateAuthProbes(withMfa({ extra: { username: 'x' } })).join(' '), /é o campo do usuário ou da senha/);
  assert.match(validateAuthProbes(withMfa({ extra: { a: { b: 1 } } })).join(' '), /use texto, número ou booleano/);
  assert.match(validateAuthProbes(withMfa({ extra: {} })).join(' '), /objeto com 1 a 5 campos fixos/);
});

test('readAccounts: lê o segredo TOTP só do ambiente; aponta só NOMES de quem falta ou é inválido', () => {
  const acc = { a: { userEnv: 'A_U', passwordEnv: 'A_P', totpEnv: 'A_T' }, b: { userEnv: 'B_U', passwordEnv: 'B_P', totpEnv: 'B_T' } };
  const ok = readAccounts({ accounts: acc }, { A_U: 'u1', A_P: 'p1', A_T: SECRETS.alice, B_U: 'u2', B_P: 'p2', B_T: SECRETS.bob });
  assert.deepEqual(ok.missing, []);
  assert.deepEqual(ok.invalid, []);
  assert.equal(ok.accounts.a.totp, SECRETS.alice);
  const bad = readAccounts({ accounts: acc }, { A_U: 'u1', A_P: 'p1', A_T: 'isto-nao-e-base32!', B_U: 'u2', B_P: 'p2' });
  assert.deepEqual(bad.missing, ['B_T']);
  assert.deepEqual(bad.invalid, ['A_T']);
  assert.equal(bad.accounts.a.totp, undefined, 'segredo inválido nunca é guardado');
  assert.doesNotMatch(JSON.stringify({ missing: bad.missing, invalid: bad.invalid }), /isto-nao-e-base32/);
});
