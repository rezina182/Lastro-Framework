'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { toSarif, fileLocation, FALLBACK_URI } = require('../src/sarif');
const { makeProject, profileJson, cleanup } = require('./helpers');

const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');
const cli = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });

const finding = (over = {}) => ({ fingerprint: 'abc123', severity: 'high', message: 'Achado de teste.', location: null, accepted: false, riskId: null, inBaseline: false, blocking: true, ...over });
const control = (over = {}) => ({ id: 'CORE-006', title: 'Actions fixadas por SHA', pack: 'core', severity: 'high', remediation: 'Fixe pelo SHA.', state: 'failed', findings: [finding()], ...over });
const report = (controls) => ({ tool: { name: 'lastro', version: '0.1.0' }, catalogVersion: '0.1.0', verdict: 'fail', controls });

test('fileLocation aceita caminho do repositório e recusa rota HTTP, caminho absoluto, URL e ".."', () => {
  assert.deepEqual(fileLocation('.github/workflows/ci.yml:12'), { uri: '.github/workflows/ci.yml', line: 12 });
  assert.deepEqual(fileLocation('package.json'), { uri: 'package.json', line: null });
  assert.deepEqual(fileLocation('src\\app.js:3'), { uri: 'src/app.js', line: 3 });
  assert.deepEqual(fileLocation('./src/a.js'), { uri: 'src/a.js', line: null });
  for (const bad of ['/', '/api/contas/1', 'C:/Users/x/a.js', 'C:\\a.js', 'https://exemplo.test/a', '../fora.js', 'a/../../b', '', null, 42]) {
    assert.equal(fileLocation(bad), null, `deveria recusar ${String(bad)}`);
  }
});

test('SARIF: um resultado por achado de controle que falhou, com nível, severidade e impressão digital estável', () => {
  const log = toSarif(report([
    control({ findings: [finding({ location: '.github/workflows/ci.yml:7' }), finding({ fingerprint: 'def456', severity: 'medium', location: '.github/workflows/ci.yml:9', blocking: false })] }),
    control({ id: 'WEB-001', title: 'CSP', pack: 'web', severity: 'high', findings: [finding({ fingerprint: 'web1', location: '/' })] }),
    control({ id: 'CORE-011', title: 'SECURITY.md', state: 'verified', findings: [] }),
    control({ id: 'AUTH-027', title: 'Acesso por objeto', state: 'unverified', findings: [] }),
  ]));
  assert.equal(log.version, '2.1.0');
  assert.match(log.$schema, /sarif-2\.1\.0\.json$/);
  const run = log.runs[0];
  assert.equal(run.tool.driver.name, 'LASTRO');
  assert.deepEqual(run.tool.driver.rules.map((r) => r.id), ['CORE-006', 'WEB-001'], 'só controles com achado viram regra');
  assert.equal(run.tool.driver.rules[0].properties['security-severity'], '8.0');
  assert.ok(run.tool.driver.rules[0].properties.tags.includes('security'));
  assert.equal(run.results.length, 3, 'controle verificado ou sem prova não vira resultado');
  const [a, b, c] = run.results;
  assert.equal(a.level, 'error');
  assert.equal(b.level, 'warning');
  assert.equal(a.locations[0].physicalLocation.artifactLocation.uri, '.github/workflows/ci.yml');
  assert.equal(a.locations[0].physicalLocation.region.startLine, 7);
  assert.equal(a.partialFingerprints.primaryLocationLineHash, 'abc123:1');
  assert.equal(a.ruleIndex, 0);
  assert.equal(c.ruleIndex, 1);
  // Achado de sonda HTTP: sem arquivo, aponta para o perfil e diz onde está de fato.
  assert.equal(c.locations[0].physicalLocation.artifactLocation.uri, FALLBACK_URI);
  assert.match(c.message.text, /onde: \//);
  for (const r of run.results) assert.ok(r.locations.length === 1, 'o GitHub exige uma localização');
});

test('SARIF: risco aceito vira supressão com o ID; baseline vira "unchanged"; achado novo vira "new"', () => {
  const run = toSarif(report([control({ findings: [
    finding({ fingerprint: 'r1', accepted: true, riskId: 'RISK-0001', blocking: false }),
    finding({ fingerprint: 'b1', inBaseline: true, blocking: false }),
    finding({ fingerprint: 'n1' }),
  ] })])).runs[0];
  const [acc, base, fresh] = run.results;
  assert.deepEqual(acc.suppressions, [{ kind: 'external', status: 'accepted', justification: 'Risco aceito RISK-0001' }]);
  assert.equal(base.baselineState, 'unchanged');
  assert.equal(base.suppressions, undefined, 'dívida do baseline não é risco aceito');
  assert.equal(fresh.baselineState, 'new');
  assert.equal(fresh.properties.blocking, true);
});

test('SARIF: relatório sem lista de controles é erro (falha fechada), não um SARIF vazio', () => {
  assert.throws(() => toSarif({}), /relatório inválido/);
  assert.throws(() => toSarif(null), /relatório inválido/);
  // Sem achados: SARIF válido e vazio, para o painel fechar alertas antigos.
  assert.deepEqual(toSarif(report([control({ state: 'verified', findings: [] })])).runs[0].results, []);
});

test('CLI: check --sarif grava o arquivo com os achados do repositório; --sarif sem arquivo dá 3', () => {
  const root = makeProject({
    '.lastro/profile.json': profileJson({ aiCodingAgents: true }),
    '.github/workflows/ci.yml': 'name: ci\non: push\njobs:\n  b:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n',
  });
  try {
    const out = path.join(root, 'saida', 'lastro.sarif');
    const r = cli(['check', '--allow-incomplete', '--sarif', out], root);
    assert.ok([0, 1].includes(r.status), r.stderr);
    const log = JSON.parse(fs.readFileSync(out, 'utf8'));
    const res = log.runs[0].results;
    const tag = res.find((x) => x.ruleId === 'CORE-006');
    assert.ok(tag, 'Action por tag aparece como resultado');
    assert.equal(tag.locations[0].physicalLocation.artifactLocation.uri, '.github/workflows/ci.yml');
    assert.equal(tag.locations[0].physicalLocation.region.startLine, 7);
    assert.equal(tag.level, 'error');
    assert.ok(res.every((x) => x.locations.length === 1 && !path.isAbsolute(x.locations[0].physicalLocation.artifactLocation.uri)), 'nenhum caminho absoluto da máquina vai para o SARIF');
    const text = fs.readFileSync(out, 'utf8');
    assert.ok(!text.includes(JSON.stringify(root).slice(1, -1)) && !text.includes(root.replace(/\\/g, '/')), 'a pasta local não aparece no SARIF');
    assert.equal(cli(['check', '--sarif'], root).status, 3);
    assert.equal(cli(['check', '--sarif', '--json'], root).status, 3);
    assert.equal(cli(['baseline', '--sarif', 'x.sarif'], root).status, 3);
  } finally { cleanup(root); }
});
