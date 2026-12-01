'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { PHASES, formatPhases } = require('../src/phases');

const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');
const ROOT = path.join(__dirname, '..', '..');

test('fases: de 0 a 8, cada uma com pergunta e o que faz; comandos citados existem na ajuda da CLI', () => {
  assert.deepEqual(PHASES.map((p) => p.n), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  const help = spawnSync(process.execPath, [CLI, 'help'], { encoding: 'utf8' }).stdout;
  for (const p of PHASES) {
    assert.ok(p.question && p.does.length, `fase ${p.n}`);
    assert.ok(['pronta', 'parcial'].includes(p.status));
    // Fase "parcial" diz o que falta: nada de prometer o que o kit não faz.
    if (p.status === 'parcial') assert.ok(p.missing.length, `fase ${p.n} parcial sem "falta"`);
    for (const c of p.commands) {
      const sub = c.split(' ')[1];
      assert.match(help, new RegExp(`lastro ${sub}\\b`), `comando citado na fase ${p.n} não existe: ${c}`);
    }
  }
});

test('CLI fases: lista e detalhe; número inválido é erro de uso', () => {
  let r = spawnSync(process.execPath, [CLI, 'fases'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /1\. Desenho/);
  assert.match(r.stdout, /8\. Dashboard/);
  r = spawnSync(process.execPath, [CLI, 'fases', '5'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^Fase 5\. Correção automática/);
  assert.match(r.stdout, /lastro fix/);
  assert.equal(spawnSync(process.execPath, [CLI, 'fases', '12'], { encoding: 'utf8' }).status, 3);
  assert.equal(formatPhases(99), null);
});

test('docs/FASES.md cita as nove fases na mesma ordem', () => {
  const md = fs.readFileSync(path.join(ROOT, 'docs', 'FASES.md'), 'utf8');
  let at = -1;
  for (const p of PHASES) {
    const i = md.indexOf(`## Fase ${p.n}. ${p.title}`);
    assert.ok(i > at, `docs/FASES.md: falta ou está fora de ordem a fase ${p.n} (${p.title})`);
    at = i;
  }
});
