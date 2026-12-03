'use strict';

// Processo de desenvolvimento declarado (profile.process) e o comando lastro processo. Na dúvida, vale o mais exigente:
// declarar menos que o repositório mostra vira contradição, declarar mais não vale até o repositório mostrar.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const SSDLC = require('../src/ssdlc');
const { validateProfile } = require('../src/schema');
const { makeProject, profileJson, cleanup } = require('./helpers');

const NOW = new Date('2026-12-01T12:00:00Z');
const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');
const SPEC = ['.kiro/specs/app/requirements.md', '.kiro/specs/app/design.md'];
const sig = (process, { files = [], declaredAi = true } = {}) => SSDLC.processSignals({ root: '.', files, read: () => '# spec', isGit: false, now: NOW, declaredAi, process });
const decl = (declared, confirmedAt = '2026-11-30') => ({ declared, confirmedBy: 'Ana', confirmedAt });

test('processo declarado: confere e fica confirmado; menos exigente, mais exigente ou data no futuro viram contradição', () => {
  const ok = sig(decl('assistido'), { files: SPEC });
  assert.equal(ok.kind, 'assistido', 'spec sem Git: não dá para medir a fração, então é assistido');
  assert.equal(ok.confirmed, true);
  assert.equal(ok.contradiction, null);
  assert.deepEqual(ok.declared, { kind: 'assistido', by: 'Ana', at: '2026-11-30', valid: true });

  const less = sig(decl('sem-ia'), { files: SPEC });
  assert.equal(less.confirmed, false);
  assert.match(less.contradiction, /declara "sem IA", mas o repositório mostra "assistido por IA": vale o mais exigente/);

  const more = sig(decl('ai-dlc'), { files: SPEC });
  assert.equal(more.confirmed, false);
  assert.match(more.contradiction, /ainda não mostra isso/);
  assert.equal(more.kind, 'assistido', 'declarar não muda a conta');

  const future = sig(decl('assistido', '2027-01-10'), { files: SPEC });
  assert.equal(future.confirmed, false);
  assert.match(future.contradiction, /data inválida ou no futuro/);

  assert.equal(sig(null).declared, null);
});

test('esquema do perfil: process exige declarado válido, quem confirmou e a data', () => {
  const base = JSON.parse(profileJson({}));
  assert.deepEqual(validateProfile({ ...base, process: decl('ai-dlc') }), []);
  assert.match(validateProfile({ ...base, process: { declared: 'talvez', confirmedBy: 'Ana', confirmedAt: '2026-11-30' } }).join(' '), /profile\.process\.declared/);
  assert.match(validateProfile({ ...base, process: { declared: 'assistido' } }).join(' '), /confirmedBy/);
  assert.match(validateProfile({ ...base, process: { ...decl('assistido'), extra: 1 } }).join(' '), /extra/);
});

test('CLI processo: mostra o que o repositório mostra e o bloco; --write exige --by e grava um perfil válido', () => {
  const root = makeProject({ '.lastro/profile.json': profileJson({ aiCodingAgents: true }), [SPEC[0]]: '# Requisitos\n', [SPEC[1]]: '# Desenho\n' });
  const file = path.join(root, '.lastro', 'profile.json');
  const cli = (...a) => spawnSync(process.execPath, [CLI, 'processo', ...a, '--root', root], { encoding: 'utf8' });
  try {
    let r = cli();
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Spec com requisitos e desenho \(\.kiro\/specs\): app/);
    assert.match(r.stdout, /"declared": "assistido"/);
    assert.match(r.stdout, /Nada foi gravado/);
    r = cli('--write');
    assert.equal(r.status, 3, 'sem nome de quem confirma, não grava');
    r = cli('--declare', 'nada', '--by', 'Ana', '--write');
    assert.equal(r.status, 3);
    r = cli('--by', 'Ana', '--write');
    assert.equal(r.status, 0, r.stderr);
    const prof = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(prof.process.declared, 'assistido');
    assert.equal(prof.process.confirmedBy, 'Ana');
    assert.deepEqual(validateProfile(prof), []);
    assert.match(cli().stdout, /Declarado no perfil: assistido, por Ana em \d{4}-\d{2}-\d{2} \(confere com o repositório\)/);
  } finally { cleanup(root); }
});
