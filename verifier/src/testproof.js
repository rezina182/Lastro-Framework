'use strict';

// Teste como prova (docs/TESTE-COMO-PROVA.md). Um teste da aplicação marcado com o ID de um controle manual, por
// exemplo "[LASTRO AUTH-027] a conta B não lê o pedido da conta A", vira prova de máquina quando:
//   1. o resultado do CI (arquivo JUnit, --test-results) diz que ele passou nesta execução;
//   2. o código do teste tem um caso negativo (recusa, 401/403/404, exceção): teste que só passa no caminho feliz
//      não prova o controle (lição L-R18);
//   3. a versão atual do arquivo do teste foi aprovada num PR por outra pessoa (conferido com --github).
// Falta 2 ou 3: prova parcial, com o que falta dito na nota. Teste marcado que falhou: o controle falha, com prova
// de máquina. O kit nunca roda os testes da aplicação: lê o arquivo que o CI gerou, como dado não confiável.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { isTestPath } = require('./engineering');

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_CASES = 20000;
const TAG = /\[LASTRO\s+([A-Z]{2,4}-\d{3}(?:\s*,\s*[A-Z]{2,4}-\d{3})*)\]/g;
const TEST_START = /^\s*(?:(?:test|it|describe)(?:\.\w+)?\s*\(|(?:async\s+)?def\s+test_|@Test\b|func\s+Test)/;
const BLOCK_LINES = 60;
// Caso negativo: o teste espera uma recusa, um erro ou um "não".
const NEGATIVE = /\b(?:40[13459]|422|429)\b|\brejects\b|toThrow|\bthrows\b|assertRaises|pytest\.raises|\.not\.|toBe\(\s*false\s*\)|toBeFalsy|assert\.ok\(\s*!|assert\s+not\b|notEqual|deny|denied|forbidden|unauthori[sz]ed|recus|negad|bloquead|n[aã]o\s+(?:pode|deve|permite|aceita|l[eê])/i;

const clip = (s, n) => String(s === undefined || s === null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s) => String(s).replace(/&(amp|lt|gt|quot|apos);|&#(\d{1,6});|&#x([0-9a-f]{1,6});/gi, (m, n, d, h) => (n ? ENTITIES[n.toLowerCase()] : String.fromCodePoint(Number(d ? d : `0x${h}`))));

function attr(tag, name) {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unescape(m[2] !== undefined ? m[2] : m[3]) : '';
}

const tagsOf = (text) => [...String(text).matchAll(TAG)].flatMap((m) => m[1].split(/\s*,\s*/));

/** Lê os casos de um JUnit XML (Node, Jest, Vitest, pytest, JUnit, Go com conversor). Só o que interessa: nome e resultado. */
function parseJUnit(xml) {
  if (!/<testsuites?\b|<testcase\b/.test(xml)) return { ok: false, error: 'formato não reconhecido: esperado JUnit XML (<testsuite>/<testcase>)' };
  const cases = [];
  const re = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    if (cases.length >= MAX_CASES) return { ok: false, error: `mais de ${MAX_CASES} casos de teste` };
    const body = m[3] || '';
    const status = /<(failure|error)\b/.test(body) ? 'failed' : /<skipped\b/.test(body) ? 'skipped' : 'passed';
    const fail = /<(?:failure|error)\b([^>]*)/.exec(body);
    cases.push({ name: clip(attr(m[1], 'name'), 300), classname: clip(attr(m[1], 'classname'), 200), status, message: fail ? clip(attr(fail[1], 'message'), 200) : '' });
  }
  return { ok: true, value: cases };
}

/** Lê o arquivo de resultado. Erro de leitura ou de formato é erro de configuração (falha fechada), não "passou". */
function loadResults(file) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return { ok: false, error: `arquivo não encontrado (${file})` }; }
  if (!st.isFile()) return { ok: false, error: 'não é um arquivo' };
  if (st.size > MAX_BYTES) return { ok: false, error: `arquivo grande demais (acima de ${MAX_BYTES / 1024 / 1024} MB)` };
  const r = parseJUnit(fs.readFileSync(file, 'utf8'));
  return r.ok ? { ok: true, value: r.value, mtimeMs: st.mtimeMs } : r;
}

/** Onde cada controle aparece marcado no código dos testes, e se o bloco do teste tem caso negativo. */
function sourceTags(ctx) {
  const out = [];
  for (const f of ctx.files.filter(isTestPath)) {
    const text = ctx.read(f);
    if (!text || !text.includes('[LASTRO')) continue;
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      const ids = tagsOf(line);
      if (!ids.length) return;
      let end = Math.min(lines.length, i + BLOCK_LINES);
      for (let k = i + 1; k < end; k += 1) if (TEST_START.test(lines[k]) && !tagsOf(lines[k]).length) { end = k; break; }
      out.push({ file: f, line: i + 1, ids, negative: NEGATIVE.test(lines.slice(i, end).join('\n')) });
    });
  }
  return out;
}

function gitOut(root, args) {
  try { return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 8 * 1024 * 1024 }).trim(); } catch (e) { return null; }
}

/**
 * Revisão de cada arquivo de teste: a última mudança dele está num PR aprovado por outra pessoa? Só com --github
 * (cliente de github.js). Arquivo com mudança fora de commit nunca conta como revisado.
 */
async function reviewsOf(root, files, client, slug) {
  const out = new Map();
  // Clone raso (fetch-depth 1): todo arquivo parece mudado no último commit, e a revisão dele não diz nada do teste.
  const shallow = client && slug && gitOut(root, ['rev-parse', '--is-shallow-repository']) === 'true';
  for (const f of files) {
    if (!client || !slug) { out.set(f, { reviewed: false, why: 'sem --github, o kit não confere a revisão no PR' }); continue; }
    if (shallow) { out.set(f, { reviewed: false, why: 'o clone é raso: use fetch-depth: 0 no checkout' }); continue; }
    if (gitOut(root, ['status', '--porcelain', '--', f])) { out.set(f, { reviewed: false, why: 'o arquivo tem mudança fora de commit' }); continue; }
    const sha = gitOut(root, ['log', '-1', '--format=%H', '--', f]);
    if (!sha || !/^[0-9a-f]{40}$/.test(sha)) { out.set(f, { reviewed: false, why: 'o arquivo não está no histórico do Git' }); continue; }
    const prs = await client.get(`/repos/${slug}/commits/${sha}/pulls`);
    const pr = prs.ok && Array.isArray(prs.body) ? prs.body.find((p) => p && p.merged_at) : null;
    if (!pr) { out.set(f, { reviewed: false, why: `a última mudança (${sha.slice(0, 7)}) não veio de um PR mesclado` }); continue; }
    const rv = await client.get(`/repos/${slug}/pulls/${pr.number}/reviews?per_page=100`);
    const author = pr.user && pr.user.login;
    const ok = rv.ok && Array.isArray(rv.body) && rv.body.some((x) => x && x.state === 'APPROVED' && x.user && x.user.login !== author);
    out.set(f, ok ? { reviewed: true, pr: pr.number } : { reviewed: false, why: `o PR #${pr.number} não tem aprovação de outra pessoa` });
  }
  return out;
}

/**
 * Junta resultado e código. `manualIds`: controles manuais aplicáveis. Devolve { byControl: Map(id -> prova), warnings }.
 * Prova: { passed, failed: [{ name, message, location }], tagged, negative, reviewed, why: [...], locations }.
 */
function evaluate({ cases, sources, reviews, manualIds, stale }) {
  const warnings = [];
  const byControl = new Map();
  const get = (id) => {
    if (!byControl.has(id)) byControl.set(id, { passed: 0, failed: [], skipped: 0, sources: [] });
    return byControl.get(id);
  };
  const unknown = new Set();
  for (const c of cases) {
    for (const id of new Set(tagsOf(`${c.classname} ${c.name}`))) {
      if (!manualIds.has(id)) { unknown.add(id); continue; }
      const p = get(id);
      if (c.status === 'passed') p.passed += 1;
      else if (c.status === 'skipped') p.skipped += 1;
      else p.failed.push({ name: c.name, message: c.message });
    }
  }
  for (const s of sources) for (const id of s.ids) if (manualIds.has(id) && byControl.has(id)) get(id).sources.push(s);
  if (unknown.size) warnings.push(`Teste marcado com controle que não é manual aplicável neste perfil (ignorado): ${[...unknown].slice(0, 8).join(', ')}.`);
  for (const [id, p] of byControl) {
    const why = [];
    if (!p.sources.length) why.push('o kit não achou o teste marcado no código dos testes do repositório');
    else if (!p.sources.some((s) => s.negative)) why.push('o teste não tem caso negativo (recusa, 401/403/404 ou exceção): só o caminho feliz não prova o controle');
    const files = [...new Set(p.sources.map((s) => s.file))];
    const rev = files.map((f) => ({ f, ...(reviews.get(f) || { reviewed: false, why: 'revisão não conferida' }) }));
    if (files.length && !rev.every((r) => r.reviewed)) why.push(`revisão: ${rev.filter((r) => !r.reviewed).map((r) => `${r.f} (${r.why})`).join('; ')}`);
    if (stale) why.push('o arquivo de resultado é mais antigo que o último commit: rode os testes e o check no mesmo job do CI');
    if (!p.passed && !p.failed.length) why.push('nenhum teste marcado rodou (todos pulados)');
    p.why = why;
    p.prs = [...new Set(rev.filter((r) => r.reviewed).map((r) => r.pr))];
    p.locations = p.sources.map((s) => `${s.file}:${s.line}`);
  }
  return { byControl, warnings };
}

// Como a prova se apresenta. O cenário executável (scenarios.js) usa o mesmo caminho, com outra fonte e outro texto.
const TEST_KIND = { label: 'Teste como prova', source: 'verifier-test', unit: 'teste(s) marcado(s)', ran: 'no CI', key: 'test-failed', fail: (id, t) => `Teste marcado com ${id} falhou no CI: "${clip(t.name, 160)}"${t.message ? ` (${t.message})` : ''}.` };

/** Aplica a prova dos testes sobre o resultado de um controle manual. Falha de outra prova de máquina continua valendo. */
function applyTestProof(r, p, control, now, kind = TEST_KIND) {
  if (!p) return r;
  const at = now.toISOString();
  if (p.failed.length) {
    const loc = p.locations[0] || null;
    const findings = p.failed.slice(0, 5).map((t) => ({ severity: control.severity, key: `${kind.key}:${t.name}`, location: t.location || loc, message: kind.fail(control.id, t) }));
    if (r.state === 'failed') return { ...r, findings: [...r.findings, ...findings] };
    return { state: 'failed', findings, notes: [`${kind.label}: ${p.failed.length} ${kind.unit} falharam.`, ...(r.notes || [])], evidence: { source: kind.source, collectedAt: at } };
  }
  if (r.state === 'failed' || r.state === 'not_applicable') return { ...r, notes: [`${kind.label}: ${p.passed} ${kind.unit} passaram, mas ${r.state === 'failed' ? 'outra prova de máquina achou a falha' : 'uma pessoa registrou que não se aplica'}.`, ...(r.notes || [])] };
  const where = p.locations.length ? ` (${p.locations.slice(0, 3).join(', ')})` : '';
  if (p.passed && !p.why.length) {
    return {
      state: 'verified', findings: [],
      notes: [`${kind.label}: ${p.passed} ${kind.unit} passaram ${kind.ran}${where}, com caso negativo, revisados no PR ${p.prs.map((n) => `#${n}`).join(', ')}.`],
      evidence: { source: kind.source, collectedAt: at, tests: p.passed, reviewedIn: p.prs },
    };
  }
  const note = `${kind.label}: ${p.passed} ${kind.unit} passaram${where}, mas ainda não provam o controle: ${p.why.join('; ')}.`;
  if (r.state !== 'unverified') return { ...r, notes: [note, ...(r.notes || [])] };
  return { ...r, notes: [note, ...(r.notes || [])], partial: p.passed ? { source: kind.source, tested: p.passed } : r.partial || null };
}

/** Tudo de uma vez, para o motor. `github`: { client, slug } ou null. */
async function runTestProof({ root, file, ctx, manualIds, github }) {
  const res = loadResults(path.resolve(String(file)));
  if (!res.ok) return res;
  const head = Number(gitOut(root, ['log', '-1', '--format=%ct'])) * 1000;
  const stale = Number.isFinite(head) && head > 0 && res.mtimeMs + 60 * 1000 < head;
  const sources = sourceTags(ctx);
  const files = [...new Set(sources.filter((s) => s.ids.some((id) => manualIds.has(id))).map((s) => s.file))];
  const reviews = await reviewsOf(root, files, github && github.client, github && github.slug);
  const ev = evaluate({ cases: res.value, sources, reviews, manualIds, stale });
  return { ok: true, value: { ...ev, cases: res.value.length, tagged: [...ev.byControl.keys()] } };
}

module.exports = { parseJUnit, loadResults, sourceTags, tagsOf, reviewsOf, evaluate, applyTestProof, runTestProof, NEGATIVE, gitOut };
