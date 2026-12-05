'use strict';

// Irmão automático: o controle automático que passou dá prova parcial da máquina ao manual do mesmo requisito do
// ASVS; o que falhou não dá crédito nem derruba o manual; o que não rodou não muda nada.

const test = require('node:test');
const assert = require('node:assert/strict');
const { SIBLINGS, applySiblings } = require('../src/siblings');
const PM = require('../src/proofmap');
const { loadCatalog } = require('../src/catalog');
const { runCheck } = require('../src/engine');
const { makeProject, profileJson, cleanup } = require('./helpers');

const cat = loadCatalog();
const byId = new Map(cat.controls.map((c) => [c.id, c]));
const asvs = (c) => (c.refs || []).filter((r) => r.std === 'ASVS').map((r) => r.id);
const NOW = new Date('2026-12-04T12:00:00Z');

test('tabela: todo par liga um manual a automáticos do catálogo que cobrem um mesmo requisito do ASVS', () => {
  for (const [id, s] of Object.entries(SIBLINGS)) {
    const m = byId.get(id);
    assert.ok(m && m.check.type === 'manual', `${id} deveria ser manual`);
    assert.ok(s.rest.length > 20, `${id}: diga o que falta conferir`);
    for (const a of s.from) {
      const c = byId.get(a);
      assert.ok(c && c.check.type === 'automated', `${a} deveria ser automático`);
      assert.ok(asvs(c).some((x) => asvs(m).includes(x)), `${id} e ${a} não compartilham requisito do ASVS`);
    }
  }
  // Pares que compartilham requisito mas enganariam: ficam fora de propósito.
  for (const id of ['AUTH-027', 'AUTH-005', 'AUTH-006']) assert.ok(!SIBLINGS[id], `${id} não pode herdar prova`);
});

const ctl = (id, checkType, state, extra = {}) => ({ id, checkType, state, notes: [], findings: [], partial: null, ...extra });
const inTest = { findings: [{ message: 'SQL por interpolação (arquivo de teste: gravidade limitada a baixa)' }] };

test('automático que passou dá prova parcial com o que falta; o que falhou só deixa a nota; o que não rodou não muda nada', () => {
  const pass = [ctl('CORE-031', 'manual', 'unverified'), ctl('CORE-059', 'automated', 'verified')];
  assert.deepEqual(applySiblings(pass), ['CORE-031']);
  assert.deepEqual(pass[0].partial, { source: 'verifier-sibling', from: ['CORE-059'] });
  assert.match(pass[0].notes[0], /^Prova parcial da máquina: o controle automático CORE-059 passou .*Falta conferir consultas montadas fora do padrão/);
  assert.equal(pass[0].state, 'unverified', 'nunca verifica o manual');

  const fail = [ctl('CORE-031', 'manual', 'unverified'), ctl('CORE-059', 'automated', 'failed')];
  assert.deepEqual(applySiblings(fail), []);
  assert.equal(fail[0].partial, null);
  assert.equal(fail[0].state, 'unverified', 'a falha não conta duas vezes');
  assert.match(fail[0].notes[0], /CORE-059 falhou nesta execução/);

  const notRun = [ctl('CORE-031', 'manual', 'unverified'), ctl('CORE-059', 'automated', 'unverified')];
  assert.deepEqual(applySiblings(notRun), []);
  assert.deepEqual(notRun[0].notes, []);

  // Falha só em arquivo de teste: o código de produção passou, e a nota diz isso.
  const tests = [ctl('CORE-031', 'manual', 'unverified'), ctl('CORE-059', 'automated', 'failed', inTest)];
  assert.deepEqual(applySiblings(tests), ['CORE-031']);
  assert.match(tests[0].notes[0], /no código de produção \(CORE-059 só acusou arquivo de teste\)/);
  // Uma falha de produção junto com a de teste continua travando.
  const mixed = [ctl('CORE-031', 'manual', 'unverified'), ctl('CORE-059', 'automated', 'failed', { findings: [...inTest.findings, { message: 'SQL por interpolação' }] })];
  assert.deepEqual(applySiblings(mixed), []);

  // Dois irmãos: só com os dois passando.
  const half = [ctl('CORE-022', 'manual', 'unverified'), ctl('CORE-001', 'automated', 'verified'), ctl('CORE-062', 'automated', 'unverified')];
  assert.deepEqual(applySiblings(half), []);
  const both = [ctl('CORE-022', 'manual', 'unverified'), ctl('CORE-001', 'automated', 'verified'), ctl('CORE-062', 'automated', 'verified')];
  assert.deepEqual(applySiblings(both), ['CORE-022']);

  // Manual já verificado, que falha, ou que já tem outra prova parcial: não muda.
  const other = [ctl('CORE-031', 'manual', 'verified'), ctl('CORE-032', 'manual', 'failed'), ctl('CORE-046', 'manual', 'unverified', { partial: { source: 'verifier-test' } }),
    ctl('CORE-059', 'automated', 'verified'), ctl('CORE-008', 'automated', 'verified'), ctl('CORE-061', 'automated', 'verified')];
  assert.deepEqual(applySiblings(other), []);
  assert.deepEqual(other[2].partial, { source: 'verifier-test' });
});

test('mapa de prova: CORE-018 e CORE-053 são lidos na plataforma, e os manuais com irmão aparecem como "a máquina já testa em parte"', () => {
  assert.ok(PM.ROUTE.plataforma.includes('CORE-018') && PM.ROUTE.plataforma.includes('CORE-053'));
  assert.ok(!PM.ROUTE.codigo.includes('CORE-018') && !PM.ROUTE.codigo.includes('CORE-053'));
  for (const id of ['CORE-018', 'CORE-053', ...Object.keys(SIBLINGS)]) assert.equal(PM.proofFor({ id }, null).runsToday, true, id);
  // Cada manual aparece em um caminho só.
  const all = Object.values(PM.ROUTE).flat();
  assert.equal(all.length, new Set(all).size);
});

test('motor: SQL parametrizado dá prova parcial ao CORE-031; SQL por concatenação derruba o CORE-059 e deixa o CORE-031 sem crédito', async () => {
  const good = "const { Pool } = require('pg');\nconst pool = new Pool();\nasync function pedido(id) { return pool.query('SELECT * FROM pedidos WHERE id = $1', [id]); }\nmodule.exports = { pedido };\n";
  const bad = "const { Pool } = require('pg');\nconst pool = new Pool();\nasync function pedido(req) { return pool.query('SELECT * FROM pedidos WHERE id = ' + req.params.id); }\nmodule.exports = { pedido };\n";
  for (const [code, expectPartial] of [[good, true], [bad, false]]) {
    const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: true }), 'src/db.js': code });
    try {
      const r = await runCheck({ root, now: NOW });
      const auto = r.controls.find((x) => x.id === 'CORE-059');
      const man = r.controls.find((x) => x.id === 'CORE-031');
      assert.equal(auto.state, expectPartial ? 'verified' : 'failed', auto.notes.join(' | '));
      assert.equal(man.state, 'unverified');
      assert.equal(!!man.partial, expectPartial);
      assert.equal(r.siblings.credited.includes('CORE-031'), expectPartial);
      assert.match(man.notes[0], expectPartial ? /CORE-059 passou/ : /CORE-059 falhou/);
    } finally { cleanup(root); }
  }
});
