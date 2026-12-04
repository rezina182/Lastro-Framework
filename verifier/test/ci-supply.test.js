'use strict';

// CORE-064 (texto do evento colado no script do workflow) e CORE-065 (proveniência do build na publicação).

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeProject, cleanup, ctxFor, runOne } = require('./helpers');
const { workflowScripts } = require('../src/checks/repo');

async function check(id, files) {
  const root = makeProject(files);
  try { return await runOne(id, ctxFor(root)); } finally { cleanup(root); }
}
const wf = (body) => ({ '.github/workflows/w.yml': body });

test('workflowScripts: lê run em linha e em bloco, e o script do github-script; ignora o resto', () => {
  const t = [
    'jobs:',
    '  a:',
    '    steps:',
    '      - run: echo um',
    '      - run: |',
    '          echo dois',
    '          echo tres',
    '      - name: depois',
    '      - uses: actions/github-script@abc',
    '        with:',
    '          script: core.info("x")',
    '      - uses: outra/acao@abc',
    '        with:',
    '          script: nao-e-codigo',
  ].join('\n');
  assert.deepEqual(workflowScripts(t).map((s) => [s.line, s.text.trim()]), [[4, 'echo um'], [6, 'echo dois'], [7, 'echo tres'], [11, 'core.info("x")']]);
});

test('CORE-064: título, corpo, mensagem e nome de branch colados no script são achado alto', async () => {
  const r = await check('repo.ci.script-injection', wf([
    'on: [issues, pull_request]',
    'jobs:',
    '  a:',
    '    steps:',
    '      - run: echo "${{ github.event.issue.title }}"',
    '      - run: |',
    '          git checkout ${{ github.head_ref }}',
    '          echo "${{ github.event.pull_request.body }}"',
    '      - uses: actions/github-script@abc',
    '        with:',
    '          script: console.log(`${{ github.event.comment.body }}`)',
    '      - run: echo "${{ github.event.head_commit.message }}"',
  ].join('\n')));
  assert.equal(r.state, 'failed');
  const where = r.findings.map((f) => f.location);
  assert.deepEqual(where, ['.github/workflows/w.yml:5', '.github/workflows/w.yml:7', '.github/workflows/w.yml:8', '.github/workflows/w.yml:11', '.github/workflows/w.yml:12']);
  assert.ok(r.findings.every((f) => f.severity === 'high' && /Passe o valor por env:/.test(f.message)));
});

test('CORE-064: valor por env, campos que o atacante não controla e expressão fora do script passam', async () => {
  const r = await check('repo.ci.script-injection', wf([
    'on: [issues, push]',
    'jobs:',
    '  a:',
    '    if: github.event.issue.title != \'\'',
    '    steps:',
    '      - env:',
    '          TITULO: ${{ github.event.issue.title }}',
    '        run: echo "$TITULO"',
    '      - run: echo "${{ github.event.issue.number }} ${{ github.sha }} ${{ github.event.repository.full_name }}"',
    '      - uses: acao/x@abc',
    '        with:',
    '          entrada: ${{ github.event.pull_request.title }}',
    '      - run: echo "${{ github.event.issue.title }}" # lastro-ignore script-injection: só registra no log de um runner isolado',
  ].join('\n')));
  assert.equal(r.state, 'verified', JSON.stringify(r.findings));
  assert.equal((await check('repo.ci.script-injection', { 'README.md': 'x' })).state, 'not_applicable');
});

test('CORE-065: workflow que publica sem proveniência falha; com proveniência passa; sem publicação não se aplica', async () => {
  const pub = (extra) => wf(['on:', '  release:', '    types: [published]', 'jobs:', '  p:', '    steps:', ...extra].join('\n'));
  const bad = await check('repo.ci.provenance', pub(['      - run: npm publish']));
  assert.equal(bad.state, 'failed');
  assert.equal(bad.findings[0].severity, 'low');
  assert.match(bad.findings[0].message, /sem gerar atestação de proveniência/);
  for (const ok of [['      - run: npm publish --provenance'], ['      - uses: actions/attest-build-provenance@abc'], ['      - uses: docker/build-push-action@abc', '        with:', '          provenance: mode=max'], ['      - env:', '          NPM_CONFIG_PROVENANCE: true', '        run: npm publish']]) {
    assert.equal((await check('repo.ci.provenance', pub(ok))).state, 'verified', ok.join(' '));
  }
  const noProv = await check('repo.ci.provenance', pub(['      - uses: docker/build-push-action@abc', '        with:', '          provenance: false']));
  assert.equal(noProv.state, 'failed', 'provenance: false não conta');
  // Tag também é publicação; CI só de teste não se aplica.
  assert.equal((await check('repo.ci.provenance', wf('on:\n  push:\n    tags: ["v*"]\njobs:\n  p:\n    steps:\n      - run: gh release create x\n'))).state, 'failed');
  assert.equal((await check('repo.ci.provenance', wf('on: [push]\njobs:\n  t:\n    steps:\n      - run: npm test\n'))).state, 'not_applicable');
});
