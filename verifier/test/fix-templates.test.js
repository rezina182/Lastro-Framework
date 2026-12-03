'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { runFix } = require('../src/fix');
const { FIXABLE } = require('../src/fix/plan');
const { formatPrBody } = require('../src/fix/format');
const T = require('../src/fix/templates');
const { makeProject, profileJson, cleanup } = require('./helpers');

const NOW = new Date('2026-11-17T12:00:00Z');
const sh = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const ID = ['-c', 'user.name=base', '-c', 'user.email=base@exemplo.invalid'];
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');

/** Repositório git com um commit inicial, SEM .gitignore e SEM bot de atualização (os dois controles falham). */
function bare(extra = {}) {
  const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: false }), 'package.json': '{"name":"x","version":"1.0.0"}\n', 'README.md': '# x\n', ...extra });
  sh(root, ['init', '-q', '-b', 'main']);
  sh(root, ['add', '-A']);
  sh(root, [...ID, 'commit', '-q', '-m', 'base']);
  return root;
}
const run = (root, o = {}) => runFix({ root, now: NOW, only: ['CORE-001', 'CORE-005'], ...o });
const states = (r, id) => [r.statesBefore[id], r.statesAfter[id]];

test('fix CORE-001: sem .gitignore, cria o bloco e o controle passa; o .env novo passa a ser ignorado e o exemplo não', async () => {
  const root = bare();
  try {
    const r = await run(root, { write: true });
    assert.deepEqual(states(r, 'CORE-001'), ['failed', 'verified']);
    const gi = read(root, '.gitignore');
    assert.match(gi, /^# LASTRO \(CORE-001\)/);
    for (const p of ['.env', '.env.*', '!.env.example', '*.pem', 'id_rsa']) assert.ok(gi.split('\n').includes(p), p);
    fs.writeFileSync(path.join(root, '.env'), 'X=1\n');
    fs.writeFileSync(path.join(root, '.env.example'), 'X=\n');
    assert.equal(sh(root, ['status', '--porcelain', '--', '.env']), '', '.env ignorado');
    assert.match(sh(root, ['status', '--porcelain', '--', '.env.example']), /\?\? \.env\.example/, 'o exemplo continua versionável');
  } finally { cleanup(root); }
});

test('fix CORE-001: .gitignore existente é preservado (o bloco vem no fim), e rodar de novo não duplica', async () => {
  const root = bare({ '.gitignore': 'node_modules/\ndist/' });
  try {
    const r = await run(root, { write: true });
    const gi = read(root, '.gitignore');
    assert.ok(gi.startsWith('node_modules/\ndist/\n\n# LASTRO (CORE-001)'), 'o que já existia fica no começo, com uma linha em branco antes do bloco');
    assert.equal(gi.split('# LASTRO (CORE-001)').length, 2);
    assert.deepEqual(states(r, 'CORE-001'), ['failed', 'verified']);
    // Depois de corrigido, o controle passa e não há mais o que planejar para ele.
    sh(root, ['add', '-A']);
    sh(root, [...ID, 'commit', '-q', '-m', 'aceita']);
    const again = await run(root);
    assert.deepEqual(again.plan.edits.filter((e) => e.controls.includes('CORE-001')), []);
  } finally { cleanup(root); }
});

test('fix CORE-001: arquivo de ambiente JÁ versionado vai para uma pessoa, e o controle segue falhando (o kit não tira nem apaga)', async () => {
  const root = bare({ '.env': 'SEGREDO=nao-aparece\n' });
  try {
    const r = await run(root, { write: true });
    assert.ok(r.plan.manual.some((m) => m.control === 'CORE-001' && m.file === '.env' && /git rm --cached/.test(m.reason) && /troque o segredo/.test(m.reason)));
    assert.equal(r.statesAfter['CORE-001'], 'failed', 'continua falhando enquanto o arquivo estiver no repositório');
    assert.equal(read(root, '.env'), 'SEGREDO=nao-aparece\n', 'o arquivo não é tocado');
    assert.doesNotMatch(JSON.stringify(r.plan), /nao-aparece/, 'o valor do segredo nunca aparece no plano');
  } finally { cleanup(root); }
});

test('fix CORE-001: bloco do LASTRO já presente mas .env ainda não ignorado não é duplicado; pede conferir regra posterior', async () => {
  const root = bare({ '.gitignore': `${T.GITIGNORE_BLOCK}!.env\n` });
  try {
    const r = await run(root);
    assert.deepEqual(r.plan.edits.filter((e) => e.file === '.gitignore'), []);
    assert.ok(r.plan.manual.some((m) => m.control === 'CORE-001' && /regra posterior/.test(m.reason)));
  } finally { cleanup(root); }
});

test('fix CORE-005: cria o Dependabot pelos gerenciadores encontrados e o controle passa', async () => {
  const root = bare({
    'Backend/package.json': '{"name":"b","version":"1.0.0"}\n',
    'Dockerfile': 'FROM node:22\n',
    'requirements.txt': 'flask==3.0.0\n',
    '.github/workflows/ci.yml': 'name: CI\non: [push]\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo oi\n',
    'node_modules/pacote/package.json': '{"name":"nao-entra"}\n',
  });
  try {
    const r = await run(root, { write: true });
    assert.deepEqual(states(r, 'CORE-005'), ['failed', 'verified']);
    const y = read(root, '.github/dependabot.yml');
    assert.match(y, /^# Gerado pelo LASTRO \(CORE-005\)/);
    assert.match(y, /version: 2\nupdates:\n/);
    for (const [eco, dir] of [['npm', '/'], ['npm', '/Backend'], ['docker', '/'], ['pip', '/'], ['github-actions', '/']]) {
      assert.ok(y.includes(`  - package-ecosystem: "${eco}"\n    directory: "${dir}"\n`), `${eco} ${dir}`);
    }
    assert.doesNotMatch(y, /nao-entra|node_modules/);
    // Menores e correções agrupadas (menos Docker); atualização maior nunca é ignorada.
    assert.equal(y.split('menores-e-correcoes').length - 1, 4);
    const start = y.indexOf('package-ecosystem: "docker"');
    const docker = y.slice(start, y.indexOf('  - package-ecosystem', start + 10));
    assert.match(docker, /directory: "\/"/);
    assert.doesNotMatch(docker, /groups/);
    assert.doesNotMatch(y, /ignore:|semver-major/, 'majors não são escondidos');
    assert.match(r.plan.edits.find((e) => e.file === '.github/dependabot.yml').summary[0].text, /cada atualização maior em PR próprio/);
  } finally { cleanup(root); }
});

test('fix CORE-005: sem nenhum gerenciador de pacotes reconhecido, não inventa configuração e deixa para uma pessoa', async () => {
  const root = bare();
  try {
    fs.rmSync(path.join(root, 'package.json'), { force: true });
    sh(root, ['add', '-A']);
    sh(root, [...ID, 'commit', '-q', '-m', 'sem package.json']);
    const r = await run(root);
    assert.deepEqual(r.plan.edits.filter((e) => e.controls.includes('CORE-005')), []);
    assert.ok(r.plan.manual.some((m) => m.control === 'CORE-005' && /nenhum gerenciador de pacotes reconhecido/.test(m.reason)));
  } finally { cleanup(root); }
});

test('modelo do Dependabot: diretório com caracteres estranhos nunca entra no YAML', () => {
  const y = T.dependabotConfig(['ok/package.json', 'a b/package.json', 'x"y/package.json', 'ã/package.json']);
  assert.deepEqual(y.entries.map((e) => e.dir), ['/ok']);
  assert.deepEqual(y.text.split('\n').filter((l) => /directory:/.test(l)), ['    directory: "/ok"'], 'só o diretório simples entra');
  assert.doesNotMatch(y.text, /a b\/|x"y|ã\//);
  assert.equal(T.dependabotConfig(['README.md', 'src/a.js']), null);
});

test('PR e CLI: a descrição traz as atenções dos dois conversores, e --only aceita os novos controles', async () => {
  const root = bare();
  try {
    const r = await run(root, { write: true });
    const body = formatPrBody(r, NOW);
    assert.match(body, /\*\*\.gitignore:\*\* o bloco só impede arquivos \*\*novos\*\*/);
    assert.match(body, /\*\*Dependabot:\*\* a configuração vem dos arquivos de dependência/);
    assert.match(body, /Re-verificação do CORE-001: falhando → verificado/);
    assert.deepEqual(FIXABLE, ['AG-003', 'CORE-001', 'CORE-005', 'CORE-006', 'CORE-010', 'CORE-011']);
  } finally { cleanup(root); }
  const cli = path.join(__dirname, '..', 'bin', 'lastro.js');
  const root2 = bare();
  try {
    const ok = spawnSync(process.execPath, [cli, 'fix', '--root', root2, '--only', 'CORE-001,CORE-005'], { encoding: 'utf8' });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /criar \.gitignore {2}\[CORE-001\]/);
    assert.match(ok.stdout, /criar \.github\/dependabot\.yml {2}\[CORE-005\]/);
    const bad = spawnSync(process.execPath, [cli, 'fix', '--root', root2, '--only', 'CORE-999'], { encoding: 'utf8' });
    assert.equal(bad.status, 3);
    assert.match(bad.stderr, /Corrigíveis: AG-003, CORE-001, CORE-005, CORE-006, CORE-010, CORE-011/);
  } finally { cleanup(root2); }
});

// --- Perfil sem commit e testes em subpasta (vistos no Project_Angular) ---

test('fix: só o perfil .lastro/ sem commit tem mensagem própria, e deixá-lo fora do Git só no clone resolve', async () => {
  const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: false }), 'package.json': '{"name":"x","version":"1.0.0"}\n', 'README.md': '# x\n' });
  try {
    sh(root, ['init', '-q', '-b', 'main']);
    sh(root, ['add', 'README.md', 'package.json']);
    sh(root, [...ID, 'commit', '-q', '-m', 'base']);
    await assert.rejects(() => run(root, { write: true }), (e) => /perfil do LASTRO \(\.lastro\/\) ainda não foi commitado/.test(e.message) && /\.git\/info\/exclude/.test(e.message));
    assert.equal(sh(root, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main', 'nada mudou');
    fs.appendFileSync(path.join(root, '.git', 'info', 'exclude'), '\n.lastro/\n');
    const r = await run(root, { write: true });
    assert.equal(r.applied, true);
  } finally { cleanup(root); }
  // Outra sujeira continua com a mensagem de sempre.
  const suja = bare();
  try {
    fs.writeFileSync(path.join(suja, 'novo.txt'), 'x');
    await assert.rejects(() => run(suja, { write: true }), /mudanças não commitadas ou arquivos novos/);
  } finally { cleanup(suja); }
});

test('fix --run-tests: sem script na raiz, usa o único package.json de subpasta com "test"; vermelho desfaz tudo', async () => {
  const ok = bare({ 'app/package.json': '{"name":"app","version":"1.0.0","scripts":{"test":"node -e \\"process.exit(0)\\""}}\n' });
  const ruim = bare({ 'app/package.json': '{"name":"app","version":"1.0.0","scripts":{"test":"node -e \\"process.exit(1)\\""}}\n' });
  try {
    const r = await run(ok, { write: true, runTests: true });
    assert.equal(r.tests.status, 'passed');
    assert.equal(r.tests.command, 'npm test (em app)');
    const f = await run(ruim, { write: true, runTests: true });
    assert.equal(f.tests.status, 'failed');
    assert.equal(f.rolledBack, true);
    assert.equal(sh(ruim, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main');
    assert.equal(sh(ruim, ['status', '--porcelain']), '');
  } finally { cleanup(ok); cleanup(ruim); }
});

test('fix --run-tests: com mais de um package.json de teste, não escolhe por você e pede --test-cmd (nada é executado)', async () => {
  const dois = bare({
    'a/package.json': '{"name":"a","version":"1.0.0","scripts":{"test":"node -e \\"process.exit(1)\\""}}\n',
    'b/package.json': '{"name":"b","version":"1.0.0","scripts":{"test":"node -e \\"process.exit(0)\\""}}\n',
  });
  try {
    const r = await run(dois, { write: true, runTests: true });
    assert.equal(r.tests.status, 'no-command');
    assert.match(r.tests.tail, /mais de um package\.json com script "test" \(a, b\)/);
    assert.equal(r.applied, true, 'sem comando de teste, as mudanças ficam na branch e o PR marca que não foram testadas');
  } finally { cleanup(dois); }
});
