'use strict';

// lastro fix para o AG-003: CODEOWNERS com dono para os arquivos de instrução do agente. O dono vem de uma pessoa
// (--codeowner); sem ele, o modelo sai com LASTRO-PREENCHER e o controle continua falhando (falha fechado).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { runFix } = require('../src/fix');
const { runCheck } = require('../src/engine');
const CO = require('../src/fix/codeowners');
const { formatPrBody } = require('../src/fix/format');
const { makeProject, profileJson, cleanup } = require('./helpers');

const NOW = new Date('2026-12-04T12:00:00Z');
const sh = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const ID = ['-c', 'user.name=base', '-c', 'user.email=base@exemplo.invalid'];
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

function repo(extra = {}) {
  const root = makeProject({
    '.lastro/profile.json': profileJson({ aiCodingAgents: true }),
    'AGENTS.md': '# Regras do agente\n',
    '.kiro/steering/base.md': '# Base\n',
    'README.md': '# x\n',
    ...extra,
  });
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['add', '-A']);
  sh(root, [...ID, 'commit', '-q', '-m', 'base']);
  return root;
}
const ag003 = async (root) => (await runCheck({ root, now: NOW, only: ['AG-003'] })).controls[0];

test('dono do CODEOWNERS: aceita @usuario, @org/time e e-mail; recusa o resto', () => {
  for (const ok of ['@ana', '@org-x/seguranca', 'ana@exemplo.com']) assert.equal(CO.checkOwner(ok), ok);
  for (const bad of ['', 'ana', '@', '@ana silva', '@ana\n* @intruso', '*', '@LASTRO-PREENCHER', '@-ana', '@a/b/c', '@ana;rm']) assert.throws(() => CO.checkOwner(bad), /dono inválido/, JSON.stringify(bad));
  // Caminho fora do padrão simples nunca vira linha do arquivo.
  assert.deepEqual(CO.patternsFor(['.kiro/steering', 'AGENTS.md', 'pasta com espaço', '../fora', '*'], ['AGENTS.md']), ['/.kiro/steering/', '/AGENTS.md']);
});

test('fix AG-003 com --codeowner: cria o CODEOWNERS e o controle passa', async () => {
  const root = repo();
  try {
    assert.equal((await ag003(root)).state, 'failed');
    const r = await runFix({ root, now: NOW, only: ['AG-003'], write: true, codeowner: '@ana' });
    assert.deepEqual([r.statesBefore['AG-003'], r.statesAfter['AG-003']], ['failed', 'verified']);
    const text = read(root, '.github/CODEOWNERS');
    assert.match(text, /^\* @ana$/m);
    assert.match(text, /^\/AGENTS\.md @ana$/m);
    assert.match(text, /^\/\.kiro\/steering\/ @ana$/m);
    assert.ok(!text.includes(CO.MARKER));
    assert.equal(sh(root, ['rev-parse', '--abbrev-ref', 'HEAD']), r.branch, 'numa branch nova');
    assert.match(formatPrBody(r, NOW), /\*\*CODEOWNERS:\*\* confira se o dono/);
  } finally { cleanup(root); }
});

test('fix AG-003 sem --codeowner: o modelo sai com o marcador e o AG-003 continua falhando até uma pessoa preencher', async () => {
  const root = repo();
  try {
    const r = await runFix({ root, now: NOW, only: ['AG-003'], write: true });
    assert.deepEqual([r.statesBefore['AG-003'], r.statesAfter['AG-003']], ['failed', 'failed']);
    const text = read(root, '.github/CODEOWNERS');
    assert.match(text, /^\* @LASTRO-PREENCHER$/m);
    const c = await ag003(root);
    assert.ok(c.findings.some((f) => /dono a preencher/.test(f.message)));
    assert.ok(c.findings.some((f) => /Sem dono no CODEOWNERS: AGENTS\.md/.test(f.message)), 'o marcador não conta como dono');
    // A pessoa troca o marcador e o controle passa.
    fs.writeFileSync(path.join(root, '.github/CODEOWNERS'), text.split(CO.PLACEHOLDER).join('@ana'));
    assert.equal((await ag003(root)).state, 'verified');
  } finally { cleanup(root); }
});

test('fix AG-003 com CODEOWNERS que não cobre as instruções: acrescenta no fim com dono; sem dono, vai para uma pessoa', async () => {
  const root = repo({ '.github/CODEOWNERS': '/src/ @time-app\n' });
  try {
    const plan = await runFix({ root, now: NOW, only: ['AG-003'] });
    assert.equal(plan.plan.edits.length, 0);
    assert.ok(plan.plan.manual.some((m) => m.control === 'AG-003' && /--codeowner/.test(m.reason)));

    const r = await runFix({ root, now: NOW, only: ['AG-003'], write: true, codeowner: '@org-x/seguranca' });
    const text = read(root, '.github/CODEOWNERS');
    assert.ok(text.startsWith('/src/ @time-app\n'), 'o que já existia fica no começo');
    assert.match(text, /\/AGENTS\.md @org-x\/seguranca\n/);
    assert.match(text, /\/\.kiro\/steering\/ @org-x\/seguranca\n/);
    assert.deepEqual([r.statesBefore['AG-003'], r.statesAfter['AG-003']], ['failed', 'verified']);
  } finally { cleanup(root); }
});

test('CLI fix: --codeowner inválido é recusado antes de qualquer ação', () => {
  const root = repo();
  try {
    const cli = path.join(__dirname, '..', 'bin', 'lastro.js');
    const r = spawnSync(process.execPath, [cli, 'fix', '--root', root, '--only', 'AG-003', '--write', '--codeowner', 'ninguem'], { encoding: 'utf8' });
    assert.equal(r.status, 3);
    assert.match(r.stderr, /dono inválido/);
    assert.equal(sh(root, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main');
    assert.ok(!fs.existsSync(path.join(root, '.github/CODEOWNERS')));
  } finally { cleanup(root); }
});
