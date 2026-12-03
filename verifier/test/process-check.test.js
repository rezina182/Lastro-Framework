'use strict';

// AG-015: a fração das mudanças de código dos últimos 90 dias que passaram pela spec no mesmo commit. Com 80% ou mais,
// verificado; abaixo, falha média (não bloqueia o portão). Sem Git ou sem mudança de código, sem prova.
// Na Nota SSDLC, vale a fração medida (por exemplo, 0,5), não só passou ou falhou.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { runCheck } = require('../src/engine');
const { makeProject, profileJson, cleanup } = require('./helpers');

const git = (root, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd: root, stdio: 'ignore' });
const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };

/** Repositório com `withSpec` commits de código que tocam a spec e `without` que não tocam. */
function repo(withSpec, without) {
  const root = makeProject({ '.lastro/profile.json': profileJson({ aiCodingAgents: true }), '.kiro/specs/app/requirements.md': '# R\n', '.kiro/specs/app/design.md': '# D\n' });
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'base');
  for (let i = 0; i < withSpec; i += 1) {
    put(root, `src/a${i}.js`, `module.exports = ${i};\n`);
    put(root, '.kiro/specs/app/tasks.md', `- [x] tarefa ${i}\n`);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', `com spec ${i}`);
  }
  for (let i = 0; i < without; i += 1) {
    put(root, `src/b${i}.js`, `module.exports = ${i};\n`);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', `sem spec ${i}`);
  }
  return root;
}

const ag = (r) => r.controls.find((c) => c.id === 'AG-015');

test('AG-015: 4 de 5 mudanças pela spec é verificado; 1 de 2 falha média, sem bloquear, e a Nota usa a fração', async () => {
  const good = repo(4, 1);
  const half = repo(1, 1);
  try {
    const g = await runCheck({ root: good, only: ['AG-015'] });
    assert.equal(ag(g).state, 'verified');
    assert.match(ag(g).notes[0], /^4 de 5 mudança\(s\) de código dos últimos 90 dias \(80%\) passaram pela spec/);

    const h = await runCheck({ root: half, only: ['AG-015'] });
    const c = ag(h);
    assert.equal(c.state, 'failed');
    assert.equal(c.findings[0].severity, 'medium');
    assert.equal(c.findings[0].blocking, false, 'prática do processo: não bloqueia o portão');
    assert.match(c.findings[0].message, /Só 1 de 2 mudança\(s\).*\(50%\).*o mínimo é 80%/);
    const design = h.ssdlc.phases.find((p) => p.key === 'design');
    assert.equal(design.grade, 5, 'a fração 1/2 vale 5 de 10, não zero');
    assert.ok(!h.ssdlc.queue.practices.some((p) => p.id === 'PROCESSO-SPEC'), 'sem o item antigo duplicado');
    assert.equal(h.ssdlc.queue.practices[0].id, 'AG-015');
    assert.match(h.ssdlc.queue.practices[0].action, /passe as próximas mudanças pela spec/);
  } finally { cleanup(good); cleanup(half); }
});

test('AG-015: sem Git, ou sem mudança de código recente, fica sem prova; sem agente de IA no perfil, não se aplica', async () => {
  const noGit = makeProject({ '.lastro/profile.json': profileJson({ aiCodingAgents: true }), 'src/a.js': '1;\n' });
  const docsOnly = makeProject({ '.lastro/profile.json': profileJson({ aiCodingAgents: true }), 'README.md': '# x\n' });
  const noAi = makeProject({ '.lastro/profile.json': profileJson({ aiCodingAgents: false }), 'src/a.js': '1;\n' });
  try {
    git(docsOnly, 'init', '-q');
    git(docsOnly, 'add', '-A');
    git(docsOnly, 'commit', '-q', '-m', 'docs');
    const a = ag(await runCheck({ root: noGit, only: ['AG-015'] }));
    assert.equal(a.state, 'unverified');
    assert.match(a.notes[0], /Sem histórico do Git/);
    const b = ag(await runCheck({ root: docsOnly, only: ['AG-015'] }));
    assert.equal(b.state, 'unverified');
    assert.match(b.notes[0], /Nenhuma mudança de código/);
    assert.equal(ag(await runCheck({ root: noAi, only: ['AG-015'] })), undefined);
  } finally { cleanup(noGit); cleanup(docsOnly); cleanup(noAi); }
});
