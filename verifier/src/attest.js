'use strict';

// lastro atestar: monta a atestação de um controle manual em .lastro/status.json, ou acrescenta a validação de outra
// pessoa a uma atestação que já existe. O caminho recomendado é o PR: quem testou registra numa branch, e quem valida
// (AppSec ou par, CODEOWNERS) aprova o PR. Validada por outra pessoa, a atestação vale inteira na Nota SSDLC; só de
// quem fez, vale metade. Regras:
//  - só controle manual (o automático é provado pela máquina e não aceita atestação);
//  - quem valida não pode ser quem atestou;
//  - sem --write, nada é gravado: o comando mostra o trecho e os passos;
//  - com --write, o arquivo inteiro é validado antes de gravar, e uma atestação existente só é trocada com --replace.

const fs = require('node:fs');
const path = require('node:path');
const U = require('./util');
const schema = require('./schema');

const FILE = '.lastro/status.json';
const DAY = 24 * 60 * 60 * 1000;
const MAX_DAYS = 366;
const VALIDITY_DAYS = { critical: 180, high: 180, medium: 365, low: 365 };
const isoDay = (d) => d.toISOString().slice(0, 10);

class AttestError extends Error {}

/** Lê o status.json (ou um vazio). Arquivo inválido é erro: não se acrescenta nada em cima de algo quebrado. */
function loadStatus(root) {
  const full = path.join(root, FILE);
  if (!fs.existsSync(full)) return { schemaVersion: 1, attestations: {} };
  const j = U.readJson(root, FILE);
  if (!j.ok) throw new AttestError(`${FILE} ilegível (${j.error}).`);
  const errs = schema.validateStatus(j.value);
  if (errs.length) throw new AttestError(`${FILE} inválido: ${errs[0]}. Corrija antes de acrescentar uma atestação.`);
  return j.value;
}

/**
 * Monta a mudança. `opts`: { id, by, ref, note, days, na, validatedBy, validationRef, replace, now }.
 * Devolve { status, entry, mode: 'nova'|'troca'|'validacao', warnings }.
 */
function planAttestation(catalog, status, opts) {
  const now = opts.now || new Date();
  const c = catalog.controls.find((x) => x.id === opts.id);
  if (!c) throw new AttestError(`Controle desconhecido: ${opts.id}.`);
  if (c.check.type !== 'manual') throw new AttestError(`${c.id} é automático: a máquina prova, e o motor ignora atestação dele.`);
  const warnings = [];
  const current = status.attestations[c.id];
  const next = { ...status, attestations: { ...status.attestations } };
  let entry;
  let mode;
  if (opts.by) {
    if (current && !opts.replace) throw new AttestError(`${c.id} já tem atestação (de ${current.attestedBy}, até ${String(current.expiresAt).slice(0, 10)}). Use --replace para trocar, ou só --validated-by para validar a que existe.`);
    const days = opts.days === undefined ? VALIDITY_DAYS[c.severity] || 365 : Number(opts.days);
    if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw new AttestError(`--days: inteiro de 1 a ${MAX_DAYS}.`);
    if (opts.na && !(typeof opts.note === 'string' && opts.note.trim().length >= 20)) throw new AttestError('--na exige --note com a justificativa (ao menos 20 caracteres), para outra pessoa poder discordar.');
    entry = {
      state: opts.na ? 'not_applicable' : 'verified',
      attestedBy: opts.by,
      collectedAt: isoDay(now),
      expiresAt: isoDay(new Date(now.getTime() + days * DAY)),
      ...(opts.ref ? { evidenceRef: opts.ref } : {}),
      ...(opts.note ? { note: opts.note } : {}),
    };
    mode = current ? 'troca' : 'nova';
    if (!opts.ref) warnings.push('Sem --ref: diga onde está a evidência (link do PR, ticket ou pasta). Sem isso, quem valida não tem o que conferir.');
  } else {
    if (!opts.validatedBy) throw new AttestError('Informe --by (quem testou) para uma atestação nova, ou --validated-by para validar a que existe.');
    if (!current) throw new AttestError(`${c.id} não tem atestação para validar. Registre primeiro com --by.`);
    entry = { ...current };
    mode = 'validacao';
  }
  if (opts.validatedBy) {
    Object.assign(entry, { validatedBy: opts.validatedBy, validatedAt: isoDay(now), ...(opts.validationRef ? { validationRef: opts.validationRef } : {}) });
    if (!opts.validationRef) warnings.push('Sem --validation-ref: aponte a aprovação (link do PR aprovado ou da revisão).');
  } else if (['critical', 'high'].includes(c.severity) && entry.state === 'verified') {
    warnings.push(`${c.id} é ${c.severity === 'critical' ? 'crítico' : 'alto'}: atestado só por quem fez, vale metade na Nota SSDLC. Peça a outra pessoa para validar (lastro atestar ${c.id} --validated-by NOME --validation-ref LINK).`);
  }
  next.attestations[c.id] = entry;
  const errs = schema.validateStatus(next);
  if (errs.length) throw new AttestError(errs[0]);
  return { status: next, entry, mode, warnings, control: c };
}

/** Grava o status.json (arquivo temporário e troca). */
function writeStatus(root, status) {
  const full = path.join(root, FILE);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const tmp = `${full}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(status, null, 2)}\n`);
  fs.renameSync(tmp, full);
  return FILE;
}

/** Os passos do caminho recomendado (PR com aprovação de outra pessoa), em texto simples. */
function nextSteps(plan) {
  const id = plan.control.id;
  if (plan.mode === 'validacao') {
    return [
      `Quem valida (${plan.entry.validatedBy}) conferiu a evidência de ${plan.entry.attestedBy} e aprova o PR com esta mudança.`,
      'O que muda: a atestação passa a valer inteira na Nota SSDLC. O que não muda: o prazo de validade e o resultado do teste.',
    ];
  }
  return [
    `Grave numa branch (lastro/atestar-${id.toLowerCase()}) e abra o PR com a evidência no corpo.`,
    'Peça a revisão de outra pessoa (AppSec ou par, pelo CODEOWNERS). Quem aprova roda, na mesma branch:',
    `  lastro atestar ${id} --validated-by "NOME" --validation-ref "LINK DO PR" --write`,
    `O que muda: o controle conta como ${plan.entry.state === 'verified' ? 'comprovado' : 'não se aplica'} até ${plan.entry.expiresAt}. O que não muda: o código, e o motor ainda deixa uma sonda que acha a falha vencer a atestação.`,
  ];
}

module.exports = { FILE, AttestError, loadStatus, planAttestation, writeStatus, nextSteps, VALIDITY_DAYS };
