'use strict';

// Playbook executável: cenários em .lastro/scenarios/ que o motor executa no staging com as travas das sondas.
// Passo negativo não atendido derruba o controle; cenário que passa, com passo negativo e revisão do PR, verifica.

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const SC = require('../src/scenarios');
const { runCheck } = require('../src/engine');
const { makeProject, profileJson, cleanup } = require('./helpers');
const { app } = require('./authapp');

const NOW = new Date('2026-11-12T12:00:00Z');
const ENV = { T_A_USER: 'alice', T_A_PASS: 'pa', T_B_USER: 'bob', T_B_PASS: 'pb' };
const AUTH = {
  login: { path: '/login' },
  accounts: { a: { userEnv: 'T_A_USER', passwordEnv: 'T_A_PASS' }, b: { userEnv: 'T_B_USER', passwordEnv: 'T_B_PASS' } },
  protected: '/api/me',
};
const PROFILE = profileJson({ webApp: true, hasAuth: true }, { authProbes: AUTH });

// AUTH-029: a conta b não lê o pedido da conta a, e o anônimo também não. O primeiro passo prepara (a lê o próprio).
const TENANT = {
  schemaVersion: 1,
  title: 'Pedido da conta A fora do alcance da conta B',
  controls: ['AUTH-029'],
  vars: { pedidoA: '1' },
  steps: [
    { as: 'a', method: 'GET', path: '/api/orders/{pedidoA}', expect: { granted: true } },
    { as: 'b', method: 'GET', path: '/api/orders/{pedidoA}', expect: { denied: true } },
    { as: 'anon', method: 'GET', path: '/api/orders/{pedidoA}', expect: { status: [401, 403, 404] } },
  ],
};

function gitRepo(files) {
  const root = makeProject(files);
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('remote', 'add', 'origin', 'https://github.com/exemplo/app.git');
  git('add', '-A');
  git('commit', '-q', '-m', 'cenarios');
  return root;
}
const fakeGithub = (approvedBy = 'revisora') => async (url) => {
  const p = new URL(url).pathname;
  const json = (status, body) => ({ status, json: async () => body });
  if (/\/commits\/[0-9a-f]{40}\/pulls$/.test(p)) return json(200, [{ number: 9, merged_at: '2026-12-01T00:00:00Z', user: { login: 'dev' } }]);
  if (/\/pulls\/9\/reviews$/.test(p)) return json(200, approvedBy ? [{ state: 'APPROVED', user: { login: approvedBy } }] : []);
  return json(404, {});
};
const run = (root, url, opts = {}) => runCheck({ root, url, now: NOW, auth: true, confirmNonProduction: true, delayMs: 50, env: ENV, ...opts });
const ctl = (r, id) => r.controls.find((c) => c.id === id);

test('esquema: aceita o cenário e recusa caminho para fora, DELETE sem permissão, variável não declarada e expectativa dupla', () => {
  assert.deepEqual(SC.validateScenario(TENANT, 't'), []);
  const step = (s) => ({ ...TENANT, steps: [{ ...TENANT.steps[1], ...s }] });
  for (const bad of [
    step({ path: 'https://outro.exemplo/x' }), step({ path: '//outro/x' }), step({ path: '/a/../b' }),
    step({ method: 'DELETE' }), step({ path: '/api/{naoDeclarada}' }), step({ expect: { denied: true, granted: true } }),
    step({ as: 'admin' }), step({ host: 'x' }), { ...TENANT, controls: ['auth-029'] }, { ...TENANT, steps: Array(11).fill(TENANT.steps[1]) },
  ]) assert.ok(SC.validateScenario(bad, 't').length > 0, JSON.stringify(bad).slice(0, 120));
  assert.deepEqual(SC.validateScenario(step({ method: 'DELETE', allowDelete: true }), 't'), []);
});

test('cenário que passa, com passo negativo e PR aprovado por outra pessoa, verifica o controle', async () => {
  const srv = await app({});
  const root = gitRepo({ '.lastro/profile.json': PROFILE, '.lastro/scenarios/inquilino.json': JSON.stringify(TENANT) });
  try {
    const c = ctl(await run(root, srv.url, { github: true, githubFetch: fakeGithub() }), 'AUTH-029');
    assert.equal(c.state, 'verified', c.notes.join(' | '));
    assert.equal(c.evidence.source, 'verifier-scenario');
    assert.deepEqual(c.evidence.reviewedIn, [9]);
    // Sem revisão de outra pessoa: só prova parcial, com o motivo.
    const p = ctl(await run(root, srv.url, { github: true, githubFetch: fakeGithub('dev') }), 'AUTH-029');
    assert.equal(p.state, 'unverified');
    assert.equal(p.partial.source, 'verifier-scenario');
    assert.match(p.notes[0], /não tem aprovação de outra pessoa/);
  } finally { await srv.close(); cleanup(root); }
});

test('passo negativo não atendido derruba o controle com prova de máquina, sem trazer o corpo da resposta', async () => {
  const srv = await app({ bola: true });
  const root = gitRepo({ '.lastro/profile.json': PROFILE, '.lastro/scenarios/inquilino.json': JSON.stringify(TENANT) });
  try {
    const c = ctl(await run(root, srv.url), 'AUTH-029');
    assert.equal(c.state, 'failed');
    assert.equal(c.evidence.source, 'verifier-scenario');
    assert.equal(c.findings[0].location, '.lastro/scenarios/inquilino.json');
    assert.match(c.findings[0].message, /passo 2: GET \/api\/orders\/1 como conta b: esperava recusa .* e veio HTTP 200/);
    assert.ok(!/total|owner/.test(c.findings[0].message), 'o corpo da resposta não vai para o achado');
  } finally { await srv.close(); cleanup(root); }
});

test('só caminho feliz, preparação que falha e arquivo inválido não provam nada; sem --auth, o cenário não roda', async () => {
  const srv = await app({});
  const happy = { ...TENANT, steps: [TENANT.steps[0]] };
  const prepFails = { ...TENANT, vars: { pedidoA: '2' } };
  const root = gitRepo({
    '.lastro/profile.json': PROFILE,
    '.lastro/scenarios/feliz.json': JSON.stringify({ ...happy, controls: ['AUTH-029'] }),
    '.lastro/scenarios/quebrado.json': '{ não é json',
  });
  const prep = gitRepo({ '.lastro/profile.json': PROFILE, '.lastro/scenarios/prep.json': JSON.stringify(prepFails) });
  try {
    const r = await run(root, srv.url, { github: true, githubFetch: fakeGithub() });
    const c = ctl(r, 'AUTH-029');
    assert.equal(c.state, 'unverified');
    assert.match(c.notes[0], /nenhum passo espera recusa/);
    assert.ok(r.warnings.some((w) => /quebrado\.json: JSON inválido/.test(w)));
    // A conta a não lê o pedido 2 (que é de b): o cenário não chegou à prova.
    const p = ctl(await run(prep, srv.url), 'AUTH-029');
    assert.equal(p.state, 'unverified');
    assert.equal(p.partial, null);
    assert.match(p.notes[0], /inconclusivo: .*preparação do cenário/);
    const passive = await runCheck({ root, url: srv.url, now: NOW, delayMs: 50 });
    assert.equal(passive.scenarios, null);
    assert.ok(!ctl(passive, 'AUTH-029').notes.some((n) => /Cenário/.test(n)));
  } finally { await srv.close(); cleanup(root); cleanup(prep); }
});
