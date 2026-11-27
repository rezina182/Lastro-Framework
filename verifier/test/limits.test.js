'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const L = require('../src/limits');
const { runCheck } = require('../src/engine');
const { makeProject, profileJson, cleanup } = require('./helpers');

const NOW = new Date('2026-11-17T12:00:00Z');
const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');

test('ação para cada motivo de "não rodou": --url, --active, --auth ou o motivo da nota', () => {
  assert.equal(L.actionFor('Informe --url para executar esta verificação.').id, 'url');
  assert.equal(L.actionFor('Verificação ativa: execute com --active (envia TRACE).').id, 'active');
  assert.equal(L.actionFor('Sonda autenticada: rode com --auth').id, 'auth');
  assert.equal(L.actionFor('outra coisa').id, 'outro');
  // Motivos vistos num app real (Angular com Firebase): cada um tem uma ação própria, nenhum cai no balde genérico.
  assert.equal(L.actionFor('O perfil não declara a rota de login (authProbes.login): sem ela não há o que testar.').id, 'perfil');
  assert.equal(L.actionFor('Nenhum cookie observado nas páginas públicas. Informe paths.login no perfil ou registre uma atestação.').id, 'perfil');
  assert.equal(L.actionFor('Nenhuma rota HTTP encontrada no código (Express, Flask, FastAPI, Next.js): confira como as rotas são declaradas.').id, 'nada');
  assert.equal(L.actionFor('Nenhuma chamada a função de hash de senha no código: nada a conferir.').id, 'nada');
  // O --url continua vencendo quando o motivo é esse.
  assert.equal(L.actionFor('Informe --url para executar esta verificação.').id, 'url');
});

test('limites: separa o que se resolve hoje, o que o kit precisa evoluir e o que fica com uma pessoa', async () => {
  const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }), 'src/a.js': 'module.exports = 1;\n' });
  try {
    const report = await runCheck({ root, now: NOW });
    const lim = L.buildLimits(report);
    const url = lim.today.find((a) => a.id === 'url');
    assert.ok(url && url.controls.length > 0, 'sem --url, as sondas HTTP viram ação de hoje');
    assert.ok(url.weightPct > 0 && url.weightPct <= 100);
    assert.ok(lim.evolutions.length > 0, 'há controles manuais que só uma evolução do kit provaria');
    for (const e of lim.evolutions) assert.ok(L.EVOLUTION[e.via], `evolução conhecida: ${e.via}`);
    assert.ok(lim.human.controls.length > 0, 'processo e documento ficam com uma pessoa');
    // Um controle não aparece em duas filas ao mesmo tempo (evolução e pessoa).
    const evo = new Set(lim.evolutions.flatMap((e) => e.controls));
    assert.ok(lim.human.controls.every((id) => !evo.has(id)));
    // Nada aqui muda estado: o relatório continua o mesmo.
    assert.ok(report.controls.every((c) => c.state !== 'verified' || c.evidence));
    assert.ok(lim.reading.some((x) => /Nenhuma rota lida/.test(x.title)), 'aplicação web sem rota lida é limite de leitura');
    const md = L.formatLimits(report, lim);
    for (const re of [/^# Limites do LASTRO:/, /## 1\. O que você resolve hoje/, /## 2\. O que o kit precisa evoluir/, /## 3\. O que fica com uma pessoa/, /## 4\. Limites de leitura/, /Nada aqui conta como aprovado/]) assert.match(md, re);
  } finally { cleanup(root); }
});

test('CLI limites: imprime, grava com --out e devolve JSON com --json', () => {
  const root = makeProject({ '.lastro/profile.json': profileJson({}), 'src/a.js': 'module.exports = 1;\n' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lastro-lim-'));
  try {
    let r = spawnSync(process.execPath, [CLI, 'limites', '--root', root], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /# Limites do LASTRO/);
    r = spawnSync(process.execPath, [CLI, 'limites', '--root', root, '--out', path.join(dir, 'l.md')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(fs.readFileSync(path.join(dir, 'l.md'), 'utf8'), /## 2\. O que o kit precisa evoluir/);
    r = spawnSync(process.execPath, [CLI, 'limites', '--root', root, '--json'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const j = JSON.parse(r.stdout);
    assert.ok(Array.isArray(j.today) && Array.isArray(j.evolutions) && Number.isFinite(j.kitWeightPct));
  } finally { cleanup(root); fs.rmSync(dir, { recursive: true, force: true }); }
});
