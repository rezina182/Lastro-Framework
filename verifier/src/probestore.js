'use strict';

// A última prova das sondas HTTP (.lastro/probes.json). Uma execução com --url grava o que as sondas mediram (estado,
// achados e notas de cada controle), com a data. Uma execução sem --url, ou sem as sondas ativas ou autenticadas,
// reaproveita essa prova até ela vencer (30 dias), com a data à vista: assim a nota não cai só porque a rodada de
// hoje foi estática. Regras:
//  - só reaproveita o que a execução de agora NÃO mediu; o que ela mede vale sempre mais;
//  - falha guardada também volta: prova antiga não esconde problema;
//  - arquivo ilegível, inválido, de outro catálogo, de outro alvo ou vencido é ignorado com aviso (vira "sem prova");
//  - nunca guarda segredo: só estados, chaves de achado, mensagens com caminho e status HTTP, e a origem do alvo
//    (que já está no perfil). Mensagens com e-mail, token ou senha nunca saem das sondas (authprobe.js).

const fs = require('node:fs');
const path = require('node:path');
const U = require('./util');

const FILE = '.lastro/probes.json';
const TTL_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 400;
const MAX_FINDINGS = 50;
const MAX_NOTES = 5;
const ID = /^[A-Z]+-\d{3}$/;
const CHECK = /^(repo|http)\.[a-z0-9][a-z0-9.-]*$/;
const STATES = ['verified', 'failed', 'unverified', 'not_applicable'];
const SEVS = ['critical', 'high', 'medium', 'low'];
const MODES = ['passive', 'active', 'auth'];
// Verificações automáticas que só rodam com --active: numa execução com --url e sem --active, a prova guardada delas
// pode voltar. As demais, com --url, sempre rodam de novo.
const NEEDS_ACTIVE = new Set(['http.methods.cors', 'http.login.default-creds', 'http.login.bruteforce']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

function validateRecord(rec) {
  const errs = [];
  if (!isObj(rec)) return ['o registro deve ser um objeto'];
  if (rec.schemaVersion !== 1) errs.push('schemaVersion: use 1');
  if (!str(rec.catalog, 40)) errs.push('catalog: versão do catálogo');
  if (U.parseDate(rec.updatedAt) === null) errs.push('updatedAt: data inválida');
  if (!isObj(rec.entries)) return [...errs, 'entries deve ser objeto'];
  const ids = Object.keys(rec.entries);
  if (ids.length > MAX_ENTRIES) errs.push(`entries: no máximo ${MAX_ENTRIES}`);
  for (const id of ids) {
    const e = rec.entries[id];
    const where = `entries.${id}`;
    if (!ID.test(id) || !isObj(e)) { errs.push(`${where}: id ou valor inválido`); continue; }
    if (!['automated', 'manual'].includes(e.kind)) errs.push(`${where}.kind: automated ou manual`);
    if (e.kind === 'automated' && !CHECK.test(String(e.check))) errs.push(`${where}.check: id de verificação`);
    if (!MODES.includes(e.mode)) errs.push(`${where}.mode: ${MODES.join('|')}`);
    if (!STATES.includes(e.state)) errs.push(`${where}.state inválido`);
    if (!Number.isInteger(e.tested) || e.tested < 0) errs.push(`${where}.tested: inteiro >= 0`);
    if (U.parseDate(e.collectedAt) === null) errs.push(`${where}.collectedAt: data inválida`);
    try { if (new URL(e.origin).origin !== e.origin) errs.push(`${where}.origin: só a origem`); } catch { errs.push(`${where}.origin: URL inválida`); }
    if (!Array.isArray(e.findings) || e.findings.length > MAX_FINDINGS) errs.push(`${where}.findings: lista de até ${MAX_FINDINGS}`);
    else for (const f of e.findings) {
      if (!isObj(f) || !SEVS.includes(f.severity) || !str(f.key, 300) || !str(f.message, 600) || (f.location !== null && f.location !== undefined && !str(f.location, 300)) || (f.soft !== undefined && typeof f.soft !== 'boolean')) { errs.push(`${where}.findings: achado inválido`); break; }
    }
    if (!Array.isArray(e.notes) || e.notes.length > MAX_NOTES || !e.notes.every((n) => str(n, 600))) errs.push(`${where}.notes: até ${MAX_NOTES} textos`);
    if (errs.length > 20) break;
  }
  return errs;
}

/**
 * Lê a prova guardada. Devolve { record, warning }: record null quando não há arquivo ou ele não serve.
 * Nunca lança: prova que não dá para ler fica de fora, e o controle continua sem prova.
 */
function loadRecord(root, { catalogVersion }) {
  const full = path.join(root, FILE);
  if (!fs.existsSync(full)) return { record: null, warning: null };
  const j = U.readJson(root, FILE);
  if (!j.ok) return { record: null, warning: `${FILE} ilegível (${j.error}): a prova das sondas HTTP guardada foi ignorada.` };
  const errs = validateRecord(j.value);
  if (errs.length) return { record: null, warning: `${FILE} inválido (${errs[0]}): a prova das sondas HTTP guardada foi ignorada.` };
  if (j.value.catalog !== catalogVersion) return { record: null, warning: `${FILE} é do catálogo ${j.value.catalog}, e o de agora é ${catalogVersion}: a prova guardada foi ignorada. Rode com --url para renovar.` };
  return { record: j.value, warning: null };
}

const expiresAt = (e) => new Date(U.parseDate(e.collectedAt) + TTL_DAYS * DAY_MS).toISOString();
const fresh = (e, now) => {
  const t = U.parseDate(e.collectedAt);
  return t !== null && t <= now.getTime() + DAY_MS && now.getTime() - t < TTL_DAYS * DAY_MS;
};
const dmy = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const MODE_PT = { passive: 'sondas HTTP', active: 'sondas ativas', auth: 'sondas autenticadas' };

/** Nota que acompanha a prova reaproveitada: de quando é, até quando vale e como renovar. */
function reuseNote(e) {
  return `Prova das ${MODE_PT[e.mode]} de ${dmy(e.collectedAt)} em ${e.origin}, reaproveitada até ${dmy(expiresAt(e))}: esta execução não rodou essas sondas. Rode de novo com --url${e.mode === 'active' ? ' e --active' : e.mode === 'auth' ? ' e --auth' : ''} para renovar.`;
}

/**
 * A entrada guardada que pode valer agora para um controle, ou null. `run`: { url, active, auth } da execução atual
 * (auth = a sonda autenticada rodou). `expectedOrigin`: origem do staging do perfil, quando declarada; prova de outro
 * alvo não vale.
 */
function reusable(record, id, { kind, check, run, now, allowedOrigins }) {
  if (!record) return null;
  const e = record.entries[id];
  if (!e || e.kind !== kind || (kind === 'automated' && e.check !== check)) return null;
  if (!fresh(e, now)) return null;
  if (allowedOrigins && allowedOrigins.size && !allowedOrigins.has(e.origin)) return null;
  if (kind === 'automated') {
    if (!run.url) return e;
    return NEEDS_ACTIVE.has(check) && !run.active && e.mode === 'active' ? e : null;
  }
  return run.auth ? null : e;
}

/** Entrada para gravar, a partir do que a execução de agora mediu. */
function entryOf({ kind, check, mode, state, findings, notes, tested, now, origin }) {
  return {
    kind, ...(kind === 'automated' ? { check } : {}), mode, state,
    tested: Math.max(0, Math.floor(tested || 0)),
    findings: (findings || []).slice(0, MAX_FINDINGS).map((f) => ({
      severity: SEVS.includes(f.severity) ? f.severity : 'medium', key: String(f.key || f.message).slice(0, 300), message: String(f.message).slice(0, 600),
      location: f.location ? String(f.location).slice(0, 300) : null, ...(f.soft ? { soft: true } : {}),
    })),
    notes: (notes || []).filter((n) => typeof n === 'string' && n.length).slice(0, MAX_NOTES).map((n) => n.slice(0, 600)),
    collectedAt: now.toISOString(), origin,
  };
}

/** Junta o que foi medido agora com o que estava guardado e ainda vale. O de agora substitui o antigo. */
function mergeRecord(prev, entries, { now, catalogVersion }) {
  const keep = {};
  if (prev && prev.catalog === catalogVersion) for (const [id, e] of Object.entries(prev.entries)) if (fresh(e, now)) keep[id] = e;
  return { schemaVersion: 1, catalog: catalogVersion, updatedAt: now.toISOString(), entries: { ...keep, ...entries } };
}

/** Grava o registro (arquivo temporário e troca), só se for válido. Devolve o caminho relativo. */
function saveRecord(root, rec) {
  const errs = validateRecord(rec);
  if (errs.length) throw new Error(`registro de sondas inválido: ${errs[0]}`);
  const full = path.join(root, FILE);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const tmp = `${full}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(rec, null, 2)}\n`);
  fs.renameSync(tmp, full);
  return FILE;
}

module.exports = { FILE, TTL_DAYS, NEEDS_ACTIVE, validateRecord, loadRecord, reusable, reuseNote, entryOf, mergeRecord, saveRecord, expiresAt };
