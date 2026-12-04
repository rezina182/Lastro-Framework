'use strict';

// Playbook executável (docs/CENARIOS.md). O agente QA escreve em .lastro/scenarios/*.json o passo a passo de um
// controle manual com as rotas da aplicação: quem faz a requisição (conta a, conta b ou anônimo), o quê, e o que o
// servidor deve responder. Quem executa é o motor do kit, nunca o agente, e só com as travas das sondas:
// --auth ou --active, --confirm-non-production e fora da URL de produção. O host é sempre o de --url.
//
// Resultado (mesma regra do teste como prova):
//  - um passo que espera recusa (ou que não volte um texto) e não é atendido: o controle falha, prova de máquina;
//  - passou, com passo negativo, e a versão atual do arquivo foi aprovada num PR por outra pessoa (--github): verificado;
//  - passou sem isso: prova parcial, com o que falta dito na nota;
//  - sem resposta, login que não entra ou passo de preparação que não deu certo: inconclusivo, nunca "passou".

const path = require('node:path');
const crypto = require('node:crypto');
const { makeClient, login, tokenHeader, encodeBody, contentType, granted } = require('./authclient');
const { makeJar } = require('./cookiejar');
const { reviewsOf } = require('./testproof');

const DIR = '.lastro/scenarios';
const FOREIGN_ORIGIN = 'https://lastro-cenario.invalid';
const MAX_SCENARIOS = 30;
const MAX_STEPS = 10;
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const ACTORS = ['a', 'b', 'anon'];
const ID_CONTROL = /^[A-Z]{2,4}-\d{3}$/;
const VAR_NAME = /^[A-Za-z][\w]{0,39}$/;
const VAR_VALUE = /^[\w.\-~@:+=]{1,100}$/;
const SAFE_PATH = /^\/[\w\-./~%{}?=&+,:@]*$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const negativeStep = (s) => !!(s.expect && (s.expect.denied === true || (Array.isArray(s.expect.status) && s.expect.status.every((n) => n >= 400)) || (Array.isArray(s.expect.bodyExcludes) && s.expect.bodyExcludes.length)));

/** Valida um cenário. Devolve a lista de erros (vazia se válido). Campo desconhecido é erro: cenário é dado não confiável. */
function validateScenario(s, where) {
  const errs = [];
  const keys = (o, req, opt, w) => {
    for (const k of req) if (!(k in o)) errs.push(`${w}: campo obrigatório ausente "${k}"`);
    for (const k of Object.keys(o)) if (!req.includes(k) && !opt.includes(k)) errs.push(`${w}: campo desconhecido "${k}"`);
  };
  if (!isObj(s)) return [`${where}: deve ser objeto`];
  keys(s, ['schemaVersion', 'title', 'controls', 'steps'], ['vars', 'note'], where);
  if (s.schemaVersion !== 1) errs.push(`${where}.schemaVersion: use 1`);
  if (!text(s.title, 140)) errs.push(`${where}.title: texto de 1 a 140 caracteres`);
  if (s.note !== undefined && !text(s.note, 400)) errs.push(`${where}.note: texto de até 400 caracteres`);
  if (!Array.isArray(s.controls) || !s.controls.length || s.controls.length > 5 || !s.controls.every((c) => typeof c === 'string' && ID_CONTROL.test(c))) errs.push(`${where}.controls: de 1 a 5 IDs de controle`);
  const vars = s.vars === undefined ? {} : s.vars;
  if (!isObj(vars) || Object.keys(vars).length > 20) errs.push(`${where}.vars: objeto com até 20 nomes`);
  else for (const [k, v] of Object.entries(vars)) if (!VAR_NAME.test(k) || typeof v !== 'string' || !VAR_VALUE.test(v)) errs.push(`${where}.vars.${k}: nome simples e valor curto (letras, números, . - _ ~ @ : + =)`);
  if (!Array.isArray(s.steps) || !s.steps.length || s.steps.length > MAX_STEPS) { errs.push(`${where}.steps: de 1 a ${MAX_STEPS} passos`); return errs; }
  s.steps.forEach((st, i) => {
    const w = `${where}.steps[${i}]`;
    if (!isObj(st)) { errs.push(`${w}: deve ser objeto`); return; }
    keys(st, ['as', 'method', 'path', 'expect'], ['body', 'format', 'origin', 'csrf', 'allowDelete'], w);
    if (!ACTORS.includes(st.as)) errs.push(`${w}.as: a, b ou anon`);
    if (!METHODS.includes(st.method)) errs.push(`${w}.method: ${METHODS.join(', ')}`);
    if (st.method === 'DELETE' && st.allowDelete !== true) errs.push(`${w}: DELETE exige "allowDelete": true (só em objeto criado para o teste)`);
    if (typeof st.path !== 'string' || st.path.length > 300 || !SAFE_PATH.test(st.path) || st.path.startsWith('//') || st.path.includes('..')) errs.push(`${w}.path: caminho da aplicação, começando com uma "/", sem "//" nem ".."`);
    else for (const m of st.path.matchAll(/\{([^}]*)\}/g)) if (!(m[1] in (isObj(vars) ? vars : {}))) errs.push(`${w}.path: variável {${m[1]}} não declarada em vars`);
    if (st.body !== undefined && (!isObj(st.body) || JSON.stringify(st.body).length > 4000)) errs.push(`${w}.body: objeto de até 4000 caracteres`);
    if (st.format !== undefined && !['json', 'form'].includes(st.format)) errs.push(`${w}.format: json ou form`);
    if (st.origin !== undefined && !['same', 'foreign'].includes(st.origin)) errs.push(`${w}.origin: same ou foreign`);
    if (st.csrf !== undefined && typeof st.csrf !== 'boolean') errs.push(`${w}.csrf: true ou false`);
    if (st.allowDelete !== undefined && typeof st.allowDelete !== 'boolean') errs.push(`${w}.allowDelete: true ou false`);
    const e = st.expect;
    if (!isObj(e)) { errs.push(`${w}.expect: deve ser objeto`); return; }
    keys(e, [], ['status', 'denied', 'granted', 'bodyExcludes'], `${w}.expect`);
    const kinds = ['status', 'denied', 'granted'].filter((k) => k in e).length;
    if (kinds !== 1) errs.push(`${w}.expect: use exatamente um entre status, denied e granted`);
    if (e.status !== undefined && (!Array.isArray(e.status) || !e.status.length || e.status.length > 6 || !e.status.every((n) => Number.isInteger(n) && n >= 100 && n <= 599))) errs.push(`${w}.expect.status: lista de 1 a 6 códigos HTTP`);
    if (e.denied !== undefined && e.denied !== true) errs.push(`${w}.expect.denied: só true`);
    if (e.granted !== undefined && e.granted !== true) errs.push(`${w}.expect.granted: só true`);
    if (e.bodyExcludes !== undefined && (!Array.isArray(e.bodyExcludes) || e.bodyExcludes.length > 10 || !e.bodyExcludes.every((x) => text(x, 100)))) errs.push(`${w}.expect.bodyExcludes: até 10 textos curtos`);
  });
  return errs;
}

/** Lê os cenários do repositório. Arquivo inválido vira aviso e não conta como prova (falha fechada). */
function loadScenarios(ctx) {
  const warnings = [];
  const items = [];
  const files = ctx.files.filter((f) => f.startsWith(`${DIR}/`) && f.endsWith('.json') && !f.slice(DIR.length + 1).includes('/')).sort();
  if (files.length > MAX_SCENARIOS) warnings.push(`${files.length} cenários em ${DIR}: só os ${MAX_SCENARIOS} primeiros rodam.`);
  for (const f of files.slice(0, MAX_SCENARIOS)) {
    let s;
    try { s = JSON.parse((ctx.read(f) || '').replace(/^\uFEFF/, '')); } catch (e) { warnings.push(`${f}: JSON inválido, cenário ignorado (não conta como prova).`); continue; }
    const errs = validateScenario(s, path.posix.basename(f));
    if (errs.length) { warnings.push(`${f} inválido, ignorado (não conta como prova): ${errs.slice(0, 3).join('; ')}`); continue; }
    items.push({ file: f, ...s, vars: s.vars || {} });
  }
  return { items, warnings };
}

const fillPath = (p, vars) => p.replace(/\{([^}]+)\}/g, (m, k) => encodeURIComponent(vars[k]));
const expectText = (e) => (e.denied ? 'recusa (não 2xx, ou negação)' : e.granted ? 'acesso concedido' : `HTTP ${e.status.join(' ou ')}`);

/**
 * Executa um cenário. Devolve { outcome: 'passed'|'failed'|'inconclusive', reason, failures: [{ step, message }], negative }.
 * O texto da resposta nunca vai para o resultado: só o código HTTP e qual texto proibido apareceu.
 */
async function runScenario(s, { client, sessions, legitOrigin }) {
  const failures = [];
  for (let i = 0; i < s.steps.length; i += 1) {
    const st = s.steps[i];
    const n = i + 1;
    const who = st.as === 'anon' ? null : sessions[st.as];
    if (st.as !== 'anon' && (!who || !who.ok)) return { outcome: 'inconclusive', reason: `passo ${n}: a conta ${st.as} não entrou${who && who.reason ? ` (${who.reason})` : ''}` };
    const p = fillPath(st.path, s.vars);
    const format = st.format || 'json';
    const headers = { origin: st.origin === 'foreign' ? FOREIGN_ORIGIN : legitOrigin, 'sec-fetch-site': st.origin === 'foreign' ? 'cross-site' : 'same-origin' };
    if (who && st.csrf !== false && st.origin !== 'foreign') Object.assign(headers, tokenHeader(who.cfg, who.token));
    const opts = { jar: who ? who.jar : makeJar(), headers };
    if (st.body !== undefined) { headers['content-type'] = contentType(format); opts.body = encodeBody(format, st.body); }
    const res = await client.send(st.method, p, opts);
    if (!res.ok) return { outcome: 'inconclusive', reason: `passo ${n}: ${st.method} ${p} sem resposta (${res.error})` };
    const e = st.expect;
    const met = e.denied ? !granted(res) : e.granted ? granted(res) : e.status.includes(res.status);
    const leaked = (e.bodyExcludes || []).filter((x) => String(res.body || '').toLowerCase().includes(x.toLowerCase()));
    const where = `passo ${n}: ${st.method} ${p} como ${st.as === 'anon' ? 'anônimo' : `conta ${st.as}`}${st.origin === 'foreign' ? ', de outra origem' : ''}`;
    if (leaked.length) failures.push({ step: n, message: `${where} devolveu o texto proibido "${leaked[0].slice(0, 40)}" (HTTP ${res.status})` });
    if (!met) {
      // Passo de preparação (espera acesso ou um 2xx) que não deu certo: o cenário não chegou à prova.
      if (!negativeStep({ expect: { ...e, bodyExcludes: undefined } })) return { outcome: 'inconclusive', reason: `${where}: esperava ${expectText(e)} e veio HTTP ${res.status} (preparação do cenário)` };
      failures.push({ step: n, message: `${where}: esperava ${expectText(e)} e veio HTTP ${res.status}` });
    }
  }
  return { outcome: failures.length ? 'failed' : 'passed', failures, negative: s.steps.some(negativeStep) };
}

/**
 * Roda os cenários e monta a prova por controle. `manualIds`: controles manuais aplicáveis. `accounts`: contas de
 * teste (ou null, só anônimo). `github`: { client, slug } para conferir a revisão do arquivo.
 */
async function runScenarios({ ctx, root, cfg, accounts, manualIds, github }) {
  const { items, warnings } = loadScenarios(ctx);
  const byControl = new Map();
  if (!items.length) return { byControl, warnings, ran: 0, files: [] };
  const client = makeClient(ctx);
  const legitOrigin = new URL(ctx.url).origin;
  const sessions = {};
  const needs = new Set(items.flatMap((s) => s.steps.map((st) => st.as)).filter((a) => a !== 'anon'));
  for (const label of ['a', 'b']) {
    if (!needs.has(label)) continue;
    if (!cfg || !accounts || !accounts[label]) { sessions[label] = { ok: false, reason: 'sem --auth e contas de teste no perfil' }; continue; }
    const r = await login(client, cfg, accounts[label], label, { origin: legitOrigin, 'sec-fetch-site': 'same-origin' });
    sessions[label] = r.ok ? { ok: true, jar: r.jar, token: r.token, cfg } : { ok: false, reason: r.reason };
  }
  const reviews = await reviewsOf(root, items.map((s) => s.file), github && github.client, github && github.slug);
  const unknown = new Set();
  for (const s of items) {
    const res = await runScenario(s, { client, sessions, legitOrigin });
    for (const id of s.controls) {
      if (!manualIds.has(id)) { unknown.add(id); continue; }
      if (!byControl.has(id)) byControl.set(id, { passed: 0, failed: [], inconclusive: [], files: [], negative: false, reviews: [] });
      const p = byControl.get(id);
      p.files.push(s.file);
      if (res.outcome === 'passed') { p.passed += 1; p.negative = p.negative || res.negative; p.reviews.push({ file: s.file, ...(reviews.get(s.file) || { reviewed: false, why: 'revisão não conferida' }) }); }
      else if (res.outcome === 'failed') for (const f of res.failures) p.failed.push({ name: `${s.title} (${f.step})`, message: f.message, location: s.file, title: s.title });
      else p.inconclusive.push(`${s.file}: ${res.reason}`);
    }
  }
  if (unknown.size) warnings.push(`Cenário com controle que não é manual aplicável neste perfil (ignorado): ${[...unknown].slice(0, 8).join(', ')}.`);
  for (const p of byControl.values()) {
    p.hashes = Object.fromEntries([...new Set(p.files)].map((f) => [f, hashOf(ctx, f)]));
    finish(p);
  }
  return { byControl, warnings, ran: items.length, files: items.map((s) => s.file) };
}

const hashOf = (ctx, f) => { const t = ctx.read(f); return typeof t === 'string' ? crypto.createHash('sha256').update(t).digest('hex') : null; };

/** O que ainda falta para a prova valer inteira, os PRs que a revisaram e onde ela está. */
function finish(p) {
  const why = [];
  if (p.passed && !p.negative) why.push('nenhum passo espera recusa: só o caminho feliz não prova o controle');
  const notReviewed = p.reviews.filter((r) => !r.reviewed);
  if (notReviewed.length) why.push(`revisão: ${notReviewed.map((r) => `${r.file} (${r.why})`).join('; ')}`);
  if (p.inconclusive.length) why.push(`inconclusivo: ${p.inconclusive.slice(0, 2).join('; ')}`);
  if (!p.passed && !p.failed.length) why.push('nenhum cenário chegou ao fim');
  p.why = why;
  p.prs = [...new Set(p.reviews.filter((r) => r.reviewed).map((r) => r.pr))];
  p.locations = [...new Set(p.files)];
  return p;
}

/**
 * Forma guardada em .lastro/probes.json (probestore.js), por controle. Só o que concluiu (passou ou falhou): uma rodada
 * inconclusiva não apaga a prova anterior. Guarda o hash de cada arquivo: cenário mudado não reaproveita a prova.
 */
function toStored(byControl, { now, origin }) {
  const out = {};
  for (const [id, p] of byControl) {
    if (!p.passed && !p.failed.length) continue;
    const files = Object.entries(p.hashes || {}).filter(([, sha]) => sha).map(([file, sha256]) => ({ file, sha256 }));
    if (!files.length) continue;
    out[id] = {
      passed: p.passed, negative: !!p.negative,
      failed: p.failed.slice(0, 10).map((t) => ({ name: String(t.name).slice(0, 300), message: String(t.message).slice(0, 600), location: t.location ? String(t.location).slice(0, 300) : null, title: String(t.title || t.name).slice(0, 140) })),
      files: files.slice(0, 30), collectedAt: now.toISOString(), origin,
    };
  }
  return out;
}

/**
 * Remonta a prova a partir do que foi guardado. Devolve null se algum arquivo do cenário mudou ou sumiu desde a
 * rodada (a prova era de outro cenário). A revisão é conferida de novo agora (`reviews`, de testproof.reviewsOf).
 */
function fromStored(e, ctx, reviews) {
  if (e.files.some((f) => hashOf(ctx, f.file) !== f.sha256)) return null;
  const p = { passed: e.passed, negative: e.negative, failed: e.failed.map((t) => ({ ...t })), inconclusive: [], files: e.files.map((f) => f.file), reviews: [] };
  if (p.passed) for (const f of p.files) p.reviews.push({ file: f, ...(reviews.get(f) || { reviewed: false, why: 'revisão não conferida' }) });
  return finish(p);
}

// Texto da prova para testproof.applyTestProof.
const SCENARIO_KIND = {
  label: 'Cenário executável', source: 'verifier-scenario', unit: 'cenário(s)', ran: 'em execução no staging', key: 'scenario-failed',
  fail: (id, t) => `Cenário "${t.title}" (${id}) não foi atendido: ${t.message}.`,
};

module.exports = { DIR, validateScenario, loadScenarios, runScenario, runScenarios, toStored, fromStored, SCENARIO_KIND, FOREIGN_ORIGIN, MAX_STEPS };
