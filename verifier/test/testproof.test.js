'use strict';

// Teste como prova: o resultado JUnit do CI, com testes marcados [LASTRO <ID>], prova controle manual só com caso
// negativo no código e revisão do PR por outra pessoa. Teste marcado que falha derruba o controle.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const TP = require('../src/testproof');
const { runCheck, ConfigError } = require('../src/engine');
const { makeProject, profileJson, cleanup } = require('./helpers');

const junit = (cases) => `<?xml version="1.0"?>\n<testsuites><testsuite name="s">${cases.map(([name, st, msg]) => (st === 'passed' ? `<testcase name="${name}" classname="acesso"/>` : `<testcase name="${name}" classname="acesso"><${st === 'skipped' ? 'skipped/' : `failure message="${msg || 'falhou'}"`}>${st === 'skipped' ? '' : '</failure>'}</testcase>`)).join('')}</testsuite></testsuites>\n`;

const GOOD_TEST = [
  "test('[LASTRO AUTH-027] a conta B não lê o pedido da conta A', async () => {",
  "  const r = await b.get('/api/pedidos/' + idDeA);",
  '  assert.equal(r.status, 404);',
  '});',
  "test('lista os pedidos da própria conta', async () => {",
  '  assert.equal((await a.get("/api/pedidos")).status, 200);',
  '});',
].join('\n');
const HAPPY_ONLY = "test('[LASTRO AUTH-027] a conta A lê o próprio pedido', async () => {\n  assert.equal((await a.get('/api/pedidos/1')).status, 200);\n});\n";

function gitRepo(files) {
  const root = makeProject(files);
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('remote', 'add', 'origin', 'https://github.com/exemplo/app.git');
  git('add', '-A');
  git('commit', '-q', '-m', 'testes');
  return root;
}
// O resultado é gravado depois do commit, como no CI.
const writeResults = (root, xml) => { const f = path.join(root, 'junit.xml'); fs.writeFileSync(f, xml); return f; };

// GitHub falso: o commit veio do PR #7, mesclado, e aprovado por "revisora" (o autor é "dev").
function fakeGithub({ approvedBy = 'revisora', merged = true } = {}) {
  return async (url) => {
    const p = new URL(url).pathname;
    const json = (status, body) => ({ status, json: async () => body });
    if (/\/commits\/[0-9a-f]{40}\/pulls$/.test(p)) return json(200, [{ number: 7, merged_at: merged ? '2026-12-01T00:00:00Z' : null, user: { login: 'dev' } }]);
    if (/\/pulls\/7\/reviews$/.test(p)) return json(200, approvedBy ? [{ state: 'APPROVED', user: { login: approvedBy } }] : []);
    return json(404, { message: 'Not Found' });
  };
}

const PROFILE = profileJson({ webApp: true, hasAuth: true });
const auth27 = (r) => r.controls.find((c) => c.id === 'AUTH-027');

test('JUnit: lê passou, falhou e pulou, decodifica entidades e recusa o que não é JUnit', () => {
  const r = TP.parseJUnit('<testsuite><testcase name="[LASTRO AUTH-027] a &amp; b"/><testcase name="x"><failure message="esperava 403"/></testcase><testcase name="y"><skipped/></testcase></testsuite>');
  assert.ok(r.ok);
  assert.deepEqual(r.value.map((c) => c.status), ['passed', 'failed', 'skipped']);
  assert.equal(r.value[0].name, '[LASTRO AUTH-027] a & b');
  assert.equal(r.value[1].message, 'esperava 403');
  assert.equal(TP.parseJUnit('{"tests": []}').ok, false);
  assert.deepEqual(TP.tagsOf('[LASTRO AUTH-027, WEB-013] dois controles'), ['AUTH-027', 'WEB-013']);
});

test('código do teste: o bloco marcado com recusa tem caso negativo; o que só testa o caminho feliz não tem', () => {
  const ctx = (text) => ({ files: ['tests/a.test.js'], read: () => text });
  assert.deepEqual(TP.sourceTags(ctx(GOOD_TEST)).map((s) => [s.line, s.negative]), [[1, true]]);
  assert.deepEqual(TP.sourceTags(ctx(HAPPY_ONLY)).map((s) => s.negative), [false]);
  // Arquivo que não é de teste não conta, mesmo com a marca.
  assert.equal(TP.sourceTags({ files: ['src/a.js'], read: () => GOOD_TEST }).length, 0);
});

test('teste marcado que passou, com caso negativo e PR aprovado por outra pessoa, verifica o controle manual', async () => {
  const root = gitRepo({ '.lastro/profile.json': PROFILE, 'tests/acesso.test.js': GOOD_TEST });
  try {
    const file = writeResults(root, junit([['[LASTRO AUTH-027] a conta B não lê o pedido da conta A', 'passed']]));
    const r = await runCheck({ root, testResults: file, github: true, githubFetch: fakeGithub() });
    const c = auth27(r);
    assert.equal(c.state, 'verified', c.notes.join(' | '));
    assert.equal(c.evidence.source, 'verifier-test');
    assert.deepEqual(c.evidence.reviewedIn, [7]);
    assert.match(c.notes[0], /tests\/acesso\.test\.js:1/);
    assert.deepEqual(r.testProof.controls, ['AUTH-027']);
  } finally { cleanup(root); }
});

test('sem revisão de outra pessoa, sem --github ou só com caminho feliz, o teste que passou é só prova parcial', async () => {
  const root = gitRepo({ '.lastro/profile.json': PROFILE, 'tests/acesso.test.js': GOOD_TEST });
  try {
    const file = writeResults(root, junit([['[LASTRO AUTH-027] a conta B não lê o pedido da conta A', 'passed']]));
    for (const [opts, why] of [[{}, /sem --github/], [{ github: true, githubFetch: fakeGithub({ approvedBy: 'dev' }) }, /não tem aprovação de outra pessoa/], [{ github: true, githubFetch: fakeGithub({ merged: false }) }, /não veio de um PR mesclado/]]) {
      const c = auth27(await runCheck({ root, testResults: file, ...opts }));
      assert.equal(c.state, 'unverified');
      assert.equal(c.partial && c.partial.source, 'verifier-test');
      assert.match(c.notes[0], why);
    }
  } finally { cleanup(root); }
  const happy = gitRepo({ '.lastro/profile.json': PROFILE, 'tests/acesso.test.js': HAPPY_ONLY });
  try {
    const file = writeResults(happy, junit([['[LASTRO AUTH-027] a conta A lê o próprio pedido', 'passed']]));
    const c = auth27(await runCheck({ root: happy, testResults: file, github: true, githubFetch: fakeGithub() }));
    assert.equal(c.state, 'unverified');
    assert.match(c.notes[0], /caso negativo/);
  } finally { cleanup(happy); }
});

test('teste marcado que falhou derruba o controle com prova de máquina, mesmo com atestação', async () => {
  const status = JSON.stringify({ schemaVersion: 1, attestations: { 'AUTH-027': { state: 'verified', attestedBy: 'Ana', collectedAt: new Date().toISOString().slice(0, 10), expiresAt: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), evidenceRef: 'https://exemplo/pr/1', note: 'testado à mão' } } });
  const root = gitRepo({ '.lastro/profile.json': PROFILE, '.lastro/status.json': status, 'tests/acesso.test.js': GOOD_TEST });
  try {
    const file = writeResults(root, junit([['[LASTRO AUTH-027] a conta B não lê o pedido da conta A', 'failed', 'esperava 404, veio 200']]));
    const c = auth27(await runCheck({ root, testResults: file }));
    assert.equal(c.state, 'failed');
    assert.equal(c.evidence.source, 'verifier-test');
    assert.match(c.findings[0].message, /falhou no CI.*esperava 404, veio 200/);
    assert.equal(c.findings[0].location, 'tests/acesso.test.js:1');
  } finally { cleanup(root); }
});

test('falha fechada: arquivo ausente ou fora do formato é erro de configuração; resultado antigo e teste pulado não provam', async () => {
  const root = gitRepo({ '.lastro/profile.json': PROFILE, 'tests/acesso.test.js': GOOD_TEST });
  try {
    await assert.rejects(runCheck({ root, testResults: path.join(root, 'nao-existe.xml') }), ConfigError);
    await assert.rejects(runCheck({ root, testResults: writeResults(root, '{"ok":true}') }), ConfigError);
    const file = writeResults(root, junit([['[LASTRO AUTH-027] a conta B não lê o pedido da conta A', 'passed']]));
    fs.utimesSync(file, new Date('2020-01-01'), new Date('2020-01-01'));
    const old = auth27(await runCheck({ root, testResults: file, github: true, githubFetch: fakeGithub() }));
    assert.equal(old.state, 'unverified');
    assert.match(old.notes[0], /mais antigo que o último commit/);
    const skipped = auth27(await runCheck({ root, testResults: writeResults(root, junit([['[LASTRO AUTH-027] a conta B não lê o pedido da conta A', 'skipped']])), github: true, githubFetch: fakeGithub() }));
    assert.equal(skipped.state, 'unverified');
    assert.equal(skipped.partial, null);
    // Marca de controle automático ou de outro pacote não vale e vira aviso.
    const r = await runCheck({ root, testResults: writeResults(root, junit([['[LASTRO CORE-059] SQL', 'passed']])) });
    assert.ok(r.warnings.some((w) => /CORE-059/.test(w)), JSON.stringify(r.warnings));
  } finally { cleanup(root); }
});
