'use strict';

// Atestação validada por outra pessoa (validatedBy) e o comando lastro atestar. Validada, a atestação vale inteira na
// Nota SSDLC; só de quem fez, vale metade. Quem valida não pode ser quem atestou.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { runCheck } = require('../src/engine');
const { loadCatalog } = require('../src/catalog');
const { validateStatus } = require('../src/schema');
const AT = require('../src/attest');
const SSDLC = require('../src/ssdlc');
const { makeProject, profileJson, cleanup } = require('./helpers');

const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');
const NOW = new Date('2026-12-01T12:00:00Z');
const cat = loadCatalog();
const empty = () => ({ schemaVersion: 1, attestations: {} });
const cli = (root, ...args) => spawnSync(process.execPath, [CLI, ...args, '--root', root], { encoding: 'utf8' });
const base = { state: 'verified', attestedBy: 'Ana Souza', collectedAt: '2026-11-30', expiresAt: '2027-05-30', evidenceRef: 'https://example.test/pr/1' };

test('esquema: validação por outra pessoa aceita; pela mesma pessoa, antes da coleta ou sem data, recusada', () => {
  const ok = { schemaVersion: 1, attestations: { 'AUTH-027': { ...base, validatedBy: 'Bruno AppSec', validatedAt: '2026-12-01', validationRef: 'https://example.test/pr/1#review' } } };
  assert.deepEqual(validateStatus(ok), []);
  const bad = (over) => validateStatus({ schemaVersion: 1, attestations: { 'AUTH-027': { ...base, validatedBy: 'Bruno', validatedAt: '2026-12-01', ...over } } }).join(' ');
  assert.match(bad({ validatedBy: '  ana  SOUZA ' }), /outra pessoa/);
  assert.match(bad({ validatedAt: '2026-11-01' }), /anterior à coleta/);
  assert.match(bad({ validatedAt: undefined }), /validatedAt: data inválida/);
  assert.match(validateStatus({ schemaVersion: 1, attestations: { 'AUTH-027': { ...base, validationRef: 'x' } } }).join(' '), /validatedBy/);
});

test('motor e Nota SSDLC: validada vale inteira, autodeclarada vale metade, validação no futuro conta como autodeclarada', async () => {
  const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }) });
  try {
    const write = (a) => fs.writeFileSync(path.join(root, '.lastro', 'status.json'), JSON.stringify({ schemaVersion: 1, attestations: { 'AUTH-027': a } }));
    const one = async () => (await runCheck({ root, now: NOW, only: ['AUTH-027'] })).controls[0];
    const cls = (c) => SSDLC.classify(c, { riskMap: cat.riskMap, disc: null, specText: '' });

    write({ ...base, validatedBy: 'Bruno AppSec', validatedAt: '2026-12-01' });
    const v = await one();
    assert.equal(v.state, 'verified');
    assert.equal(v.evidence.validatedBy, 'Bruno AppSec');
    assert.match(v.notes[0], /^Atestado por Ana Souza e validado por Bruno AppSec em 2026-12-01/);
    assert.deepEqual([cls(v).origin, cls(v).v], ['validado', 1]);

    write(base);
    const self = await one();
    assert.equal(self.evidence.validatedBy, undefined);
    assert.deepEqual([cls(self).origin, cls(self).v], ['autodeclarado', 0.5]);

    write({ ...base, validatedBy: 'Bruno AppSec', validatedAt: '2026-12-20' });
    const future = await one();
    assert.equal(future.evidence.validatedBy, undefined, 'validação com data no futuro não vale ainda');
    assert.ok(future.notes.some((n) => /data no futuro/.test(n)));
  } finally { cleanup(root); }
});

test('planAttestation: nova, troca só com --replace, validação da que existe, e recusas', () => {
  const p = AT.planAttestation(cat, empty(), { id: 'AUTH-027', by: 'Ana', ref: 'https://example.test/pr/1', now: NOW });
  assert.equal(p.mode, 'nova');
  assert.deepEqual([p.entry.collectedAt, p.entry.expiresAt], ['2026-12-01', '2027-05-30'], 'alto: 180 dias');
  assert.ok(p.warnings.some((w) => /vale metade/.test(w)), 'alto sem validação: aviso de meio ponto');

  assert.throws(() => AT.planAttestation(cat, p.status, { id: 'AUTH-027', by: 'Ana', now: NOW }), /já tem atestação/);
  assert.equal(AT.planAttestation(cat, p.status, { id: 'AUTH-027', by: 'Carla', replace: true, now: NOW }).mode, 'troca');

  const v = AT.planAttestation(cat, p.status, { id: 'AUTH-027', validatedBy: 'Bruno', validationRef: 'https://example.test/pr/1#r', now: NOW });
  assert.equal(v.mode, 'validacao');
  assert.equal(v.entry.attestedBy, 'Ana', 'a validação não muda quem testou');
  assert.equal(v.entry.validatedAt, '2026-12-01');

  assert.throws(() => AT.planAttestation(cat, p.status, { id: 'AUTH-027', validatedBy: 'ana', now: NOW }), /outra pessoa/);
  assert.throws(() => AT.planAttestation(cat, empty(), { id: 'AUTH-027', validatedBy: 'Bruno', now: NOW }), /não tem atestação/);
  const auto = cat.controls.find((c) => c.check.type === 'automated').id;
  assert.throws(() => AT.planAttestation(cat, empty(), { id: auto, by: 'Ana', now: NOW }), /automático/);
  assert.throws(() => AT.planAttestation(cat, empty(), { id: 'AUTH-027', by: 'Ana', na: true, note: 'curto', now: NOW }), /--na exige --note/);
  assert.throws(() => AT.planAttestation(cat, empty(), { id: 'AUTH-027', by: 'Ana', days: 400, now: NOW }), /--days/);
  assert.throws(() => AT.planAttestation(cat, empty(), { id: 'XYZ-999', by: 'Ana', now: NOW }), /desconhecido/);
});

test('CLI atestar: sem --write não grava; com --write grava, valida o arquivo inteiro e mostra os passos do PR', () => {
  const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }) });
  const file = path.join(root, '.lastro', 'status.json');
  try {
    let r = cli(root, 'atestar', 'AUTH-027', '--by', 'Ana', '--ref', 'https://example.test/pr/1');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Nada foi gravado/);
    assert.match(r.stdout, /--validated-by "NOME"/);
    assert.ok(!fs.existsSync(file));

    r = cli(root, 'atestar', 'AUTH-027', '--by', 'Ana', '--ref', 'https://example.test/pr/1', '--write');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(validateStatus(JSON.parse(fs.readFileSync(file, 'utf8'))), []);

    r = cli(root, 'atestar', 'AUTH-027', '--validated-by', 'Ana', '--write');
    assert.equal(r.status, 3, 'a mesma pessoa não valida');
    assert.match(r.stderr, /outra pessoa/);

    r = cli(root, 'atestar', 'AUTH-027', '--validated-by', 'Bruno', '--validation-ref', 'https://example.test/pr/1#r', '--write');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Validação por outra pessoa/);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).attestations['AUTH-027'].validatedBy, 'Bruno');

    fs.writeFileSync(file, '{"schemaVersion":1}');
    r = cli(root, 'atestar', 'AUTH-028', '--by', 'Ana', '--write');
    assert.equal(r.status, 3, 'arquivo inválido não recebe atestação nova');
    assert.equal(fs.readFileSync(file, 'utf8'), '{"schemaVersion":1}', 'o arquivo não foi tocado');
  } finally { cleanup(root); }
});
