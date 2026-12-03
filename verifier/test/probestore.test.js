'use strict';

// A última prova das sondas HTTP (.lastro/probes.json): a rodada com --url grava; a rodada sem --url reaproveita o que
// não mediu, por até 30 dias, com a data à vista. Prova vencida, inválida, de outro alvo ou desligada (--fresh) não
// volta; falha guardada volta como falha; e com --url as sondas passivas sempre medem de novo.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runCheck } = require('../src/engine');
const { loadCatalog } = require('../src/catalog');
const PS = require('../src/probestore');
const H = require('../src/history');
const ST = require('../src/story');
const { makeProject, profileJson, cleanup, serve } = require('./helpers');

const NOW = new Date('2026-12-01T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const later = (days) => new Date(NOW.getTime() + days * DAY);
const ONLY = ['WEB-004', 'WEB-006'];
const byId = (r, id) => r.controls.find((c) => c.id === id);

const goodHeaders = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'permissions-policy': 'camera=()', 'content-type': 'application/json' };
const good = (q, s) => { s.writeHead(q.url === '/__lastro_probe_404__' ? 404 : 200, goodHeaders); s.end('{"status":"ok"}'); };
const bad = (q, s) => { s.writeHead(q.url === '/__lastro_probe_404__' ? 404 : 200, { 'content-type': 'application/json' }); s.end('{"status":"ok"}'); };

async function withServer(handler, fn) {
  const srv = await serve(handler);
  try { return await fn(srv.url); } finally { await srv.close(); }
}

const project = (extra = {}) => makeProject({ '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }, extra) });

test('prova guardada: a rodada com --url grava, a sem --url reaproveita com a data, e vale como prova da máquina', async () => {
  const root = project();
  try {
    const first = await withServer(good, (url) => runCheck({ root, url, now: NOW, only: ONLY, delayMs: 50 }));
    assert.equal(byId(first, 'WEB-004').state, 'verified');
    assert.equal(first.target.probesSaved, PS.FILE);
    const rec = JSON.parse(fs.readFileSync(path.join(root, PS.FILE), 'utf8'));
    assert.deepEqual(PS.validateRecord(rec), []);
    assert.equal(rec.entries['WEB-004'].mode, 'passive');
    assert.doesNotMatch(JSON.stringify(rec), /set-cookie|password|senha|token=/i, 'o arquivo não guarda segredo');

    const again = await runCheck({ root, now: later(3), only: ONLY });
    const c = byId(again, 'WEB-004');
    assert.equal(c.state, 'verified');
    assert.equal(c.evidence.reused, true);
    assert.equal(c.evidence.collectedAt, NOW.toISOString());
    assert.match(c.notes[0], /^Prova das sondas HTTP de 01\/12\/2026 em http:\/\/127\.0\.0\.1:\d+, reaproveitada até 31\/12\/2026/);
    assert.equal(again.target.reusedProbes.count, 2);
    assert.deepEqual(again.target.reusedProbes.modes, ['passive']);
    assert.equal(again.target.probesSaved, null, 'sem --url nada é gravado');
    assert.ok(again.warnings.some((w) => /usam a prova das sondas HTTP guardada/.test(w)));
    // Na Nota SSDLC, a prova reaproveitada conta como prova da máquina, e não mais como "não rodou".
    assert.equal(again.ssdlc.counts.outOfReach, 0);
    // No histórico, a execução marca a prova reaproveitada e não aparece como "perdeu as sondas".
    const snap = H.snapshot(again);
    assert.deepEqual(snap.reusedModes, ['passive']);
    assert.deepEqual(H.validateSnapshot(snap), []);
    assert.deepEqual(ST.probesLost(H.snapshot(first), snap), []);
  } finally { cleanup(root); }
});

test('prova guardada: falha volta como falha, vencida não volta, --fresh não usa e arquivo inválido vira aviso', async () => {
  const root = project();
  try {
    await withServer(bad, (url) => runCheck({ root, url, now: NOW, only: ONLY, delayMs: 50 }));
    const failed = byId(await runCheck({ root, now: later(1), only: ONLY }), 'WEB-004');
    assert.equal(failed.state, 'failed', 'prova antiga não esconde problema');
    assert.ok(failed.findings.length > 0);

    const expired = await runCheck({ root, now: later(31), only: ONLY });
    assert.equal(byId(expired, 'WEB-004').state, 'unverified');
    assert.equal(expired.target.reusedProbes, null);

    const fresh = await runCheck({ root, now: later(1), only: ONLY, reuseProbes: false });
    assert.equal(byId(fresh, 'WEB-004').state, 'unverified');

    fs.writeFileSync(path.join(root, PS.FILE), '{"schemaVersion":1,"entries":"x"}');
    const broken = await runCheck({ root, now: later(1), only: ONLY });
    assert.equal(byId(broken, 'WEB-004').state, 'unverified', 'desconhecido não é aprovado');
    assert.ok(broken.warnings.some((w) => /probes\.json inválido/.test(w)));
  } finally { cleanup(root); }
});

test('prova guardada: com --url as sondas passivas medem de novo (servidor fora do ar não traz a prova antiga), e outro alvo não vale', async () => {
  const root = project({ urls: { staging: 'https://staging.example.test' } });
  try {
    const srv = await serve(good);
    const url = srv.url;
    await runCheck({ root, url, now: NOW, only: ONLY, delayMs: 50 });
    // A origem local está no registro, mas o perfil declara outro staging: sem --url, a prova é de outro alvo.
    assert.equal(byId(await runCheck({ root, now: later(1), only: ONLY }), 'WEB-004').state, 'unverified');
    await srv.close();
    // Com --url para o mesmo alvo, agora fora do ar: a sonda passiva roda, não acessa, e a prova antiga não volta.
    const down = await runCheck({ root, url, now: later(1), only: ONLY, delayMs: 50 });
    assert.equal(byId(down, 'WEB-004').state, 'unverified');
    assert.equal(down.target.reusedProbes, null);
  } finally { cleanup(root); }
});

test('prova guardada das sondas autenticadas: passou vira prova parcial com a data; achado vira falha; atestação continua valendo', async () => {
  const root = project();
  try {
    const version = loadCatalog().version;
    const entry = (findings) => PS.entryOf({ kind: 'manual', mode: 'auth', state: findings.length ? 'failed' : 'unverified', findings, notes: ['Sonda autenticada: passou em 7 teste(s).'], tested: 7, now: NOW, origin: 'https://staging.example.test' });
    PS.saveRecord(root, PS.mergeRecord(null, { 'AUTH-027': entry([]) }, { now: NOW, catalogVersion: version }));
    const ok = byId(await runCheck({ root, now: later(2), only: ['AUTH-027'] }), 'AUTH-027');
    assert.equal(ok.state, 'unverified');
    assert.equal(ok.partial.tested, 7);
    assert.equal(ok.partial.reusedAt, NOW.toISOString());
    assert.match(ok.notes[0], /^Prova das sondas autenticadas de 01\/12\/2026/);
    assert.match(ok.notes[0], /--url e --auth para renovar/);

    const bola = { severity: 'critical', key: 'bola:a->b:/api/x/{id}', location: '/api/x/{id}', message: 'Acesso por objeto quebrado: a conta a leu o objeto da conta b.' };
    PS.saveRecord(root, PS.mergeRecord(null, { 'AUTH-027': entry([bola]) }, { now: NOW, catalogVersion: version }));
    const broken = byId(await runCheck({ root, now: later(2), only: ['AUTH-027'] }), 'AUTH-027');
    assert.equal(broken.state, 'failed');
    assert.equal(broken.evidence.reused, true);
    assert.equal(broken.findings[0].blocking, true, 'falha guardada crítica continua bloqueando');

    // Outro catálogo: a prova é ignorada com aviso.
    const rec = JSON.parse(fs.readFileSync(path.join(root, PS.FILE), 'utf8'));
    fs.writeFileSync(path.join(root, PS.FILE), JSON.stringify({ ...rec, catalog: '0.0.1' }));
    const other = await runCheck({ root, now: later(2), only: ['AUTH-027'] });
    assert.equal(byId(other, 'AUTH-027').state, 'unverified');
    assert.equal(byId(other, 'AUTH-027').partial, null);
    assert.ok(other.warnings.some((w) => /catálogo 0\.0\.1/.test(w)));
  } finally { cleanup(root); }
});

test('prova guardada: a nova rodada junta com a guardada (o que mediu agora substitui) e o esquema recusa entrada malformada', () => {
  const version = loadCatalog().version;
  const e = (state, at) => PS.entryOf({ kind: 'automated', check: 'http.hsts', mode: 'passive', state, findings: [], notes: [], tested: 1, now: at, origin: 'https://s.example.test' });
  const prev = PS.mergeRecord(null, { 'WEB-003': e('failed', NOW), 'WEB-004': { ...e('verified', NOW), check: 'http.headers.basic' } }, { now: NOW, catalogVersion: version });
  const next = PS.mergeRecord(prev, { 'WEB-003': e('verified', later(1)) }, { now: later(1), catalogVersion: version });
  assert.equal(next.entries['WEB-003'].state, 'verified');
  assert.equal(next.entries['WEB-004'].state, 'verified', 'o que não foi medido agora continua guardado');
  assert.equal(Object.keys(PS.mergeRecord(prev, {}, { now: later(40), catalogVersion: version }).entries).length, 0, 'o que venceu sai');
  assert.deepEqual(PS.validateRecord(next), []);
  for (const bad of [
    { ...next, schemaVersion: 2 },
    { ...next, entries: { 'WEB-003': { ...next.entries['WEB-003'], origin: 'https://s.example.test/caminho' } } },
    { ...next, entries: { 'WEB-003': { ...next.entries['WEB-003'], state: 'aprovado' } } },
    { ...next, entries: { 'web-3': next.entries['WEB-003'] } },
  ]) assert.ok(PS.validateRecord(bad).length > 0);
});
