'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const D = require('../src/dimensions');
const { runCheck } = require('../src/engine');
const { loadCatalog } = require('../src/catalog');
const asvs = require('../src/asvs');
const { makeProject, profileJson, cleanup } = require('./helpers');

const NOW = new Date('2026-11-17T12:00:00Z');
const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');
const ctl = (id, state, severity, extra = {}) => ({ id, title: `t ${id}`, pack: 'core', severity, state, checkType: 'automated', phase: ['build'], findings: [], notes: [], evidence: state === 'verified' ? { source: 'verifier-repo' } : null, ...extra });
const RISK = { 'S-1': { kind: 'security' }, 'S-2': { kind: 'security' }, 'S-3': { kind: 'security' }, 'Q-1': { kind: 'quality' }, 'P-1': { kind: 'practice' } };

test('dimensões: cada natureza com a sua nota; sem prova conta zero; bloqueante põe teto só na dimensão dele', () => {
  const report = {
    controls: [
      ctl('S-1', 'failed', 'critical', { findings: [{ blocking: true, severity: 'critical', message: 'x' }] }),
      ctl('S-2', 'verified', 'high'),
      ctl('S-3', 'verified', 'critical'),
      ctl('Q-1', 'verified', 'medium'),
      ctl('P-1', 'unverified', 'low'),
      ctl('N-1', 'not_applicable', 'high'),
    ],
    score: { byPhase: [{ name: 'Projeto', grade: 8 }, { name: 'Teste', grade: 2 }] },
  };
  const dims = Object.fromEntries(D.computeDimensions(report, { riskMap: RISK }).map((d) => [d.id, d]));
  assert.equal(dims.security.controls, 3);
  assert.equal(dims.security.grade, 4, 'sem o teto seria 6,2: o bloqueante crítico limita a segurança a 4');
  assert.match(dims.security.capReason, /limitada a 4/);
  assert.equal(dims.quality.grade, 10, 'o único controle de qualidade está provado');
  assert.equal(dims.quality.capReason, null, 'o bloqueante de segurança não limita a qualidade');
  assert.equal(dims.practice.grade, 0, 'sem prova não é aprovado');
  assert.equal(dims.ssdlc.grade, 5, 'média das fases');
  assert.equal(dims.ssdlc.weakest.name, 'Teste');
  assert.equal(dims.conformidade.verified, 3);
  assert.equal(dims.conformidade.controls, 5, 'não se aplica fica fora da conta');
  assert.equal(dims.conformidade.grade, 6);
  assert.equal(dims.conformidade.asvs, null, 'sem estado do ASVS, não inventa número');
});

test('dimensões: natureza sem controle aplicável fica "n/d", nunca 10', () => {
  const dims = D.computeDimensions({ controls: [ctl('S-1', 'verified', 'high')], score: { byPhase: [] } }, { riskMap: RISK });
  const q = dims.find((d) => d.id === 'quality');
  assert.equal(q.grade, null);
  assert.equal(dims.find((d) => d.id === 'ssdlc').grade, null);
  assert.match(D.dimensionsCsv(dims), /\r\nQualidade \(QA\);n\/d;/);
});

test('CSV: aspas, ponto e vírgula, quebra de linha e proteção contra fórmula', () => {
  assert.equal(D.csvCell('simples'), 'simples');
  assert.equal(D.csvCell('a;b'), '"a;b"');
  assert.equal(D.csvCell('diz "oi"'), '"diz ""oi"""');
  assert.equal(D.csvCell('linha1\nlinha2'), 'linha1 linha2');
  for (const evil of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\tx']) assert.ok(D.csvCell(evil).replace(/^"/, '').startsWith("'"), `fórmula neutralizada: ${JSON.stringify(evil)}`);
  assert.equal(D.csvCell(null), '');
  const csv = D.controlsCsv({ controls: [ctl('S-1', 'failed', 'high', { findings: [{ blocking: true, message: '=cmd|calc' }] })] }, { riskMap: RISK });
  assert.match(csv, /S-1;t S-1;core;segurança;alta;automática;falhando;sim;;'=cmd\|calc\r\n$/);
});

test('com o kit de verdade: as cinco dimensões, conformidade com ASVS e a exportação pela CLI', async () => {
  const root = makeProject({ '.lastro/profile.json': profileJson({}), 'src/a.js': 'const o = { rejectUnauthorized: false };\n' });
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lastro-csv-')), 'controles.csv');
  try {
    const report = await runCheck({ root, now: NOW });
    const cat = loadCatalog();
    const coverage = asvs.coverage(cat.controls, cat.asvsMap, { level: 2, states: new Map(report.controls.map((c) => [c.id, c.state])) });
    const dims = D.computeDimensions(report, { riskMap: cat.riskMap, coverage });
    assert.deepEqual(dims.map((d) => d.id), ['security', 'quality', 'practice', 'ssdlc', 'conformidade']);
    const conf = dims.find((d) => d.id === 'conformidade');
    assert.ok(conf.asvs && conf.asvs.base > 0, 'com o estado do ASVS, a conformidade traz o número');
    assert.ok(conf.verified < conf.controls, 'projeto de teste não está todo verificado');
    const r = spawnSync(process.execPath, [CLI, 'report', '--root', root, '--out', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const csv = fs.readFileSync(out, 'utf8');
    assert.match(csv, /^controle;titulo;/);
    assert.equal(csv.split('\r\n').filter(Boolean).length, report.controls.length + 1, 'uma linha por controle, mais o cabeçalho');
    assert.equal(spawnSync(process.execPath, [CLI, 'report', '--root', root, '--format', 'pdf'], { encoding: 'utf8' }).status, 3, 'formato desconhecido é erro de uso');
  } finally { cleanup(root); fs.rmSync(path.dirname(out), { recursive: true, force: true }); }
});
