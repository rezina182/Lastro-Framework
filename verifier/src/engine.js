'use strict';

// Motor do LASTRO: carrega o catálogo e o perfil, executa as verificações e calcula o veredito.
//
// Regras de projeto (ver docs/PRINCIPLES.md):
//  - "não sei" nunca vira "passou": sem prova o estado é unverified;
//  - afirmação de quem escreveu o código (atestação) nunca verifica um controle automático;
//  - o portão só bloqueia achados NOVOS de severidade alta/crítica (fora do baseline e sem risco aceito vigente);
//  - risco aceito exige dono, aprovador e validade; vencido, volta a contar como achado;
//  - atestação manual tem validade (no máximo 366 dias).

const fs = require('node:fs');
const path = require('node:path');
const U = require('./util');
const schema = require('./schema');
const { loadCatalog, validateCatalog } = require('./catalog');
const { registry } = require('./checks');
const { request } = require('./http');
const { runAuthProbes, readAccounts } = require('./authprobe');
const { runAssists } = require('./assist');
const { computeScore } = require('./score');
const { deriveContext, describeScope } = require('./context');
const { engineeringFacts } = require('./engineering');
const { analyzeRisk } = require('./risk');
const { loadAuditFile, directDeps } = require('./audit');
const TM = require('./threatmodel');
const { buildArchitecture, buildSystemArchitecture } = require('./architecture');
const { loadSystem, resolveRepos, FILE: SYSTEM_FILE } = require('./system');
const { discover } = require('./discover');
const { packLegend } = require('./legend');
const SSDLC = require('./ssdlc');
const PS = require('./probestore');
const { runGithubProbes, makeClient: githubClient, repoFromGit, TOKEN_ENV: GITHUB_TOKEN_ENV, SLUG: GITHUB_SLUG } = require('./github');
const TP = require('./testproof');
const SC = require('./scenarios');
const POL = require('./policy');
const { applySiblings } = require('./siblings');
const { isInstructionFile } = require('./checks/repo');
const ADR = require('./adr');

class ConfigError extends Error {}

const DEFAULT_THRESHOLDS = { hstsMinSeconds: 31536000, threatModelMaxAgeDays: 180, alwaysOnInstructionBytes: 8192 };
const BLOCKING_SEVERITIES = new Set(['critical', 'high']);
const STATES = new Set(['verified', 'failed', 'unverified', 'not_applicable']);
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ATTESTATION_DAYS = 366;

function kitVersion() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).version;
  } catch (e) {
    return '0.0.0';
  }
}

function loadProfile(root) {
  const j = U.readJson(root, '.lastro/profile.json');
  if (!j.ok) throw new ConfigError(`.lastro/profile.json ausente ou inválido (${j.error}). Rode "lastro init".`);
  const errs = schema.validateProfile(j.value);
  if (errs.length) throw new ConfigError(`.lastro/profile.json inválido:\n- ${errs.join('\n- ')}`);
  return j.value;
}

function loadOptional(root, rel, validator, empty) {
  if (!U.exists(root, rel)) return empty;
  const j = U.readJson(root, rel);
  if (!j.ok) throw new ConfigError(`${rel} inválido (${j.error}).`);
  const errs = validator(j.value);
  if (errs.length) throw new ConfigError(`${rel} inválido:\n- ${errs.join('\n- ')}`);
  return j.value;
}

function loadRisks(root) {
  const dir = path.join(root, '.lastro', 'risks');
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  } catch (e) {
    return [];
  }
  const out = [];
  for (const n of names) {
    const j = U.readJson(root, `.lastro/risks/${n}`);
    // Risco inválido não vale como aceitação; o check repo.risks.valid o reporta.
    if (j.ok && schema.validateRisk(j.value, n).length === 0) out.push({ ...j.value, scope: j.value.scope || 'findings' });
  }
  return out;
}

function isApplicable(control, packs, flags) {
  const req = (packs[control.pack] && packs[control.pack].requires) || [];
  return req.every((f) => flags[f]) && (control.appliesIf || []).every((f) => flags[f]);
}

// Freios de segurança do verificador contra a aplicação alvo (padrões usados pelo CLI).
const DEFAULT_DELAY_MS = 150;
const MIN_DELAY_MS = 50;
const DEFAULT_MAX_REQUESTS = 120;
const ACTIVE_MAX_REQUESTS = 250;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sameOrigin(a, b) {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch (e) {
    return false;
  }
}

function buildContext({ root, profile, catalog, url, active, now, delayMs = 0, maxRequests = DEFAULT_MAX_REQUESTS }) {
  const files = U.listFiles(root);
  const fileSet = new Set(files);
  const readCache = new Map();
  const httpCache = new Map();
  let sent = 0;
  let lastAt = 0;
  let base = null;
  if (url) {
    const u = new URL(url);
    base = `${u.origin}${u.pathname.replace(/\/$/, '')}`;
  }
  return {
    root,
    now,
    profile,
    catalog,
    url,
    active: !!active,
    files,
    thresholds: { ...DEFAULT_THRESHOLDS, ...(profile.thresholds || {}) },
    excludePrefixes: (profile.scan && profile.scan.excludePrefixes) || [],
    safeFunctions: (profile.scan && profile.scan.safeFunctions) || [],
    isGit: fs.existsSync(path.join(root, '.git')),
    has: (rel) => fileSet.has(rel),
    read(rel) {
      if (!readCache.has(rel)) readCache.set(rel, U.readText(root, rel));
      return readCache.get(rel);
    },
    async fetch(p, o = {}) {
      const key = o.cacheKey || `${o.method || 'GET'} ${p} ${o.maxRedirects || 0}`;
      if (httpCache.has(key)) return httpCache.get(key);
      // Teto de requisições: passado dele, nenhuma sonda chega à aplicação e o resultado vira "não verificado".
      if (sent >= maxRequests) {
        return { ok: false, url: `${base}${p}`, status: 0, headers: {}, setCookie: [], body: '', truncated: false, error: `teto de ${maxRequests} requisições do verificador atingido`, redirects: [] };
      }
      sent += 1;
      const wait = lastAt + delayMs - Date.now();
      if (wait > 0) await sleep(wait);
      const res = await request(`${base}${p}`, { method: o.method || 'GET', headers: o.headers, body: o.body, maxRedirects: o.maxRedirects || 0 });
      lastAt = Date.now();
      httpCache.set(key, res);
      return res;
    },
    requestCount: () => sent,
    allSetCookies: () => [...httpCache.values()].flatMap((r) => r.setCookie || []),
  };
}

function evaluateManual(control, status, now) {
  const a = status.attestations[control.id];
  if (!a) return { state: 'unverified', findings: [], notes: ['Sem atestação registrada em .lastro/status.json.'], evidence: null };
  const col = U.parseDate(a.collectedAt);
  const exp = U.parseDate(a.expiresAt);
  if (exp === null || col === null || exp <= now.getTime()) return { state: 'unverified', findings: [], notes: ['Atestação expirada.'], evidence: null };
  if (col > now.getTime() + DAY_MS) return { state: 'unverified', findings: [], notes: ['Atestação com data de coleta no futuro.'], evidence: null };
  if ((exp - col) / DAY_MS > MAX_ATTESTATION_DAYS) return { state: 'unverified', findings: [], notes: [`Atestação com validade acima de ${MAX_ATTESTATION_DAYS} dias não é aceita.`], evidence: null };
  if (a.state === 'not_applicable') {
    return {
      state: 'not_applicable',
      findings: [],
      notes: [`Não se aplica, segundo ${a.attestedBy} (até ${a.expiresAt.slice(0, 10)}): ${a.note}`],
      evidence: { source: 'manual-attestation', attestedBy: a.attestedBy, collectedAt: a.collectedAt, expiresAt: a.expiresAt, ref: a.evidenceRef || null, decision: 'not_applicable' },
    };
  }
  // Validada por outra pessoa (o esquema garante que não é quem atestou). Validação com data no futuro não vale.
  const va = a.validatedBy ? U.parseDate(a.validatedAt) : null;
  const validated = va !== null && va <= now.getTime() + DAY_MS;
  const evidence = { source: 'manual-attestation', attestedBy: a.attestedBy, collectedAt: a.collectedAt, expiresAt: a.expiresAt, ref: a.evidenceRef || null };
  if (validated) Object.assign(evidence, { validatedBy: a.validatedBy, validatedAt: a.validatedAt, validationRef: a.validationRef || null });
  const notes = [validated
    ? `Atestado por ${a.attestedBy} e validado por ${a.validatedBy} em ${a.validatedAt.slice(0, 10)} (até ${a.expiresAt.slice(0, 10)}).`
    : `Atestado por ${a.attestedBy} (autodeclaração com prazo, até ${a.expiresAt.slice(0, 10)}).`];
  if (a.validatedBy && !validated) notes.push('A validação tem data no futuro: a atestação conta como autodeclarada até lá.');
  return { state: 'verified', findings: [], notes, evidence };
}

/**
 * Combina o resultado de um controle manual com o da sonda autenticada. A sonda que acha a falha vence a atestação
 * (prova de máquina contra autodeclaração). A que passa só acrescenta uma nota: o estado manual continua valendo.
 */
function overlayProbe(r, probe, now) {
  // Achado "soft" é ausência que a máquina não viu (hook, banco no CI), não falha medida: o mecanismo pode estar
  // fora do repositório. Ele não derruba a decisão de uma pessoa; vira aviso para ela conferir.
  const hard = probe.findings.filter((f) => !f.soft);
  if (!hard.length && probe.findings.length && r.state !== 'unverified') {
    return { ...r, notes: [...probe.findings.map((f) => `A máquina não confirmou o que foi atestado: ${f.message}`), ...probe.notes, ...r.notes] };
  }
  if (probe.findings.length) {
    return { state: 'failed', findings: probe.findings, notes: [...probe.notes, ...r.notes], evidence: { source: probe.source || 'verifier-http', collectedAt: now.toISOString() } };
  }
  // "Não se aplica" decidido por uma pessoa não ganha nota de prova parcial: a máquina não muda essa decisão.
  if (r.state === 'not_applicable') return r;
  // Prova parcial: a máquina testou e passou, mas o controle pede mais do que ela vê. O estado continua o mesmo
  // (sem prova, ou verificado por atestação); a marca só serve para a nota dar crédito parcial (score.js).
  const partial = r.state === 'unverified' && (probe.tested || 0) > 0 ? { source: probe.source || 'verifier-http', tested: probe.tested } : null;
  return { ...r, notes: [...probe.notes, ...r.notes], partial };
}

/** Junta o resultado da sonda autenticada e o da prova assistida do mesmo controle (qualquer um pode faltar). */
function mergeProbes(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  return { findings: [...a.findings, ...b.findings], notes: [...a.notes, ...b.notes], tested: (a.tested || 0) + (b.tested || 0), source: b.findings.length && !a.findings.length ? b.source : a.source || 'verifier-http' };
}

async function runCheck(opts = {}) {
  const root = path.resolve(opts.root || process.cwd());
  const now = opts.now || new Date();
  const catalog = loadCatalog(opts.catalogDir);
  const catErrors = validateCatalog(catalog, new Set(registry.keys()));
  if (catErrors.length) throw new ConfigError(`Catálogo inválido:\n- ${catErrors.slice(0, 15).join('\n- ')}`);
  // Perfil derivado (lastro app): o repositório não precisa de .lastro/profile.json. Vem validado pelo chamador.
  let profile;
  if (opts.profile) {
    const perrs = schema.validateProfile(opts.profile);
    if (perrs.length) throw new ConfigError(`perfil derivado inválido:\n- ${perrs.join('\n- ')}`);
    profile = opts.profile;
  } else profile = loadProfile(root);
  // Flag nova ausente em perfil antigo vale false; o aviso sai depois da descoberta (que diz se o código usa a tecnologia).
  const missingFlags = schema.FLAGS_ADDED.filter((f) => !(f in profile.flags));
  if (missingFlags.length) profile = { ...profile, flags: { ...profile.flags, ...Object.fromEntries(missingFlags.map((f) => [f, false])) } };
  const baselineFile = loadOptional(root, '.lastro/baseline.json', schema.validateBaseline, null);
  const baseline = new Set(baselineFile ? baselineFile.fingerprints : []);
  const status = loadOptional(root, '.lastro/status.json', schema.validateStatus, { schemaVersion: 1, attestations: {} });
  const risks = loadRisks(root);
  if (opts.url && !/^https?:\/\//.test(opts.url)) throw new ConfigError('--url deve começar com http:// ou https://');

  // Sondas ativas podem gerar carga, ruído em logs e alarmes. Só rodam com confirmação explícita e fora de produção.
  if (opts.active) {
    if (!opts.url) throw new ConfigError('--active exige --url.');
    if (!opts.confirmNonProduction) {
      throw new ConfigError('As sondas ativas (TRACE, OPTIONS com Origin falsa, JSON malformado) podem gerar carga e alarmes. Rode-as só em ambiente de staging ou homologação que você controla, e confirme com --confirm-non-production.');
    }
    const prod = profile.urls && profile.urls.production;
    if (prod && sameOrigin(prod, opts.url)) {
      throw new ConfigError(`A URL informada é a de produção do perfil (${prod}). Sondas ativas nunca rodam em produção: use a URL de staging.`);
    }
  }
  // Sondas autenticadas entram com contas de teste e mudam estado (login, logout, escrita). Mesma trava das ativas.
  let authAccounts = null;
  if (opts.auth) {
    if (!opts.url) throw new ConfigError('--auth exige --url.');
    if (!opts.confirmNonProduction) {
      throw new ConfigError('As sondas autenticadas entram com contas de teste e mudam estado (login, logout e requisições de escrita). Rode-as só em staging ou local que você controla, e confirme com --confirm-non-production.');
    }
    const prodUrl = profile.urls && profile.urls.production;
    if (prodUrl && sameOrigin(prodUrl, opts.url)) {
      throw new ConfigError(`A URL informada é a de produção do perfil (${prodUrl}). Sondas autenticadas nunca rodam em produção: use a URL de staging.`);
    }
    if (!profile.authProbes) throw new ConfigError('--auth exige o bloco "authProbes" no perfil (veja docs/SONDAS-AUTENTICADAS.md).');
    const read = readAccounts(profile.authProbes, opts.env || process.env);
    if (read.missing.length) throw new ConfigError(`Defina as variáveis de ambiente das contas de teste (só os nomes são mostrados): ${read.missing.join(', ')}.`);
    if (read.invalid.length) throw new ConfigError(`O segredo TOTP guardado em ${read.invalid.join(', ')} não é um Base32 válido (só os nomes das variáveis são mostrados).`);
    if (read.sameUser) throw new ConfigError('As duas contas de teste têm o mesmo usuário: a sonda de acesso por objeto precisa de duas contas diferentes.');
    authAccounts = read.accounts;
  }
  const delayMs = opts.delayMs === undefined ? DEFAULT_DELAY_MS : opts.delayMs;
  if (!Number.isInteger(delayMs) || delayMs < MIN_DELAY_MS) throw new ConfigError(`--delay deve ser um inteiro de pelo menos ${MIN_DELAY_MS} ms.`);

  // Sondas ativas e autenticadas fazem mais requisições (tentativas de login, duas contas): o teto padrão sobe.
  const maxRequests = opts.maxRequests || (opts.active || opts.auth ? ACTIVE_MAX_REQUESTS : DEFAULT_MAX_REQUESTS);
  const ctx = buildContext({ root, profile, catalog, url: opts.url || null, active: opts.active, now, delayMs, maxRequests });
  if (opts.retryWaitMs !== undefined) ctx.retryWaitMs = opts.retryWaitMs;
  if (opts.idleMarginMs !== undefined) ctx.idleMarginMs = opts.idleMarginMs;
  const only = opts.only ? new Set(opts.only) : null;
  const warnings = [];
  // As sondas rodam antes dos controles: o login e as respostas ficam no cache e alimentam a análise dos cookies (AUTH-003).
  const authProbe = authAccounts ? await runAuthProbes(ctx, profile.authProbes, authAccounts) : null;
  // Prova assistida dos controles manuais (assist.js): só os que se aplicam e foram pedidos.
  const wanted = new Set(catalog.controls.filter((c) => c.check.type === 'manual' && (!only || only.has(c.id)) && isApplicable(c, catalog.packs, profile.flags)).map((c) => c.id));
  const disc = discover(ctx);
  // O pacote llm não pode sumir em silêncio: perfil sem a flag, ou com false enquanto o código usa um SDK de LLM, é avisado.
  const llmDeps = (disc.llm || []).join(', ');
  if (missingFlags.includes('llmFeatures')) {
    warnings.push(llmDeps
      ? `O perfil não tem a flag llmFeatures (nova) e o código usa SDK de modelo de linguagem (${llmDeps}): o pacote llm não foi avaliado. Declare "llmFeatures": true em .lastro/profile.json.`
      : 'O perfil não tem a flag llmFeatures (nova) e ela vale false. Se a aplicação usa um modelo de linguagem, declare "llmFeatures": true em .lastro/profile.json.');
  } else if (!profile.flags.llmFeatures && llmDeps) {
    warnings.push(`O código usa SDK de modelo de linguagem (${llmDeps}), mas o perfil declara llmFeatures false: o pacote llm não foi avaliado. Confira o perfil.`);
  }
  const assists = opts.noAssist ? {} : await runAssists(ctx, profile, { active: !!opts.active, disc, want: (id) => wanted.has(id) });
  // Leitura da plataforma (GitHub), só com --github: proteção de branch, revisão dos PRs e prazos do Dependabot.
  const platform = opts.github ? await runGithubProbes({ root, repo: opts.githubRepo || null, env: opts.env || process.env, now, fetchImpl: opts.githubFetch }) : null;
  const validRisk = (rk) => U.parseDate(rk.expires) > now.getTime();

  // Teste como prova (testproof.js): resultado JUnit do CI, testes marcados com o ID do controle manual.
  let testProof = null;
  let github = null;
  if (opts.github) {
    const slug = opts.githubRepo || repoFromGit(root);
    if (slug && GITHUB_SLUG.test(slug)) github = { slug, client: githubClient({ token: (opts.env || process.env)[GITHUB_TOKEN_ENV] || null, fetchImpl: opts.githubFetch }) };
  }
  // Playbook executável (scenarios.js): roda só com as travas das sondas (--auth ou --active, já conferidas acima).
  let scenarioProof = null;
  if (ctx.url && (opts.auth || opts.active) && opts.scenarios !== false) {
    scenarioProof = await SC.runScenarios({ ctx, root, cfg: profile.authProbes || null, accounts: authAccounts, manualIds: wanted, github });
    warnings.push(...scenarioProof.warnings);
  }
  if (opts.testResults) {
    const t = await TP.runTestProof({ root, file: opts.testResults, ctx, manualIds: wanted, github });
    if (!t.ok) throw new ConfigError(`--test-results: ${t.error}`);
    testProof = t.value;
    warnings.push(...testProof.warnings);
    if (!testProof.tagged.length) warnings.push(`--test-results: ${testProof.cases} caso(s) de teste lidos, nenhum marcado com [LASTRO <ID>] de um controle manual. Veja docs/TESTE-COMO-PROVA.md.`);
  }

  // A última prova das sondas HTTP (probestore.js): volta para o que esta execução não mediu, com a data à vista.
  const runMode = { url: !!opts.url, active: !!opts.active, auth: !!authProbe };
  const stored = opts.reuseProbes === false ? { record: null, warning: null } : PS.loadRecord(root, { catalogVersion: catalog.version });
  if (stored.warning) warnings.push(stored.warning);
  const allowedOrigins = new Set(Object.values(profile.urls || {}).map((u) => { try { return new URL(u).origin; } catch { return null; } }).filter(Boolean));
  if (opts.url) allowedOrigins.add(new URL(opts.url).origin);
  const runOrigin = opts.url ? new URL(opts.url).origin : null;
  const measured = {};
  const reused = [];
  const reuseEvidence = (e) => ({ source: 'verifier-http', collectedAt: e.collectedAt, expiresAt: PS.expiresAt(e), reused: true });

  // Cenários: a rodada que os executa grava a prova; a que não executa reaproveita a guardada (30 dias, mesmo alvo),
  // só se nenhum arquivo do cenário mudou. A revisão no PR é conferida de novo nesta execução (--github).
  const measuredScenarios = scenarioProof && runOrigin ? SC.toStored(scenarioProof.byControl, { now, origin: runOrigin }) : {};
  const reusedScenarios = new Map();
  if (!scenarioProof && stored.record && stored.record.scenarios) {
    const entries = [...wanted].map((id) => [id, PS.reusableScenario(stored.record, id, { now, allowedOrigins })]).filter(([, e]) => e);
    const files = [...new Set(entries.flatMap(([, e]) => e.files.map((f) => f.file)))];
    const reviews = files.length ? await TP.reviewsOf(root, files, github && github.client, github && github.slug) : new Map();
    let changed = 0;
    for (const [id, e] of entries) {
      const p = SC.fromStored(e, ctx, reviews);
      if (p) reusedScenarios.set(id, { p, e }); else changed += 1;
    }
    if (changed) warnings.push(`${changed} controle(s) têm prova de cenário guardada em ${PS.FILE}, mas o arquivo do cenário mudou desde a rodada: a prova antiga não vale. Rode com --url e --auth para provar o cenário novo.`);
  }

  const controls = [];
  let notApplicable = 0;
  for (const c of catalog.controls) {
    if (only && !only.has(c.id)) continue;
    if (!isApplicable(c, catalog.packs, profile.flags)) {
      notApplicable += 1;
      continue;
    }
    let r;
    if (c.check.type === 'automated') {
      if (status.attestations[c.id]) warnings.push(`${c.id}: atestação ignorada (controle automático não aceita autodeclaração).`);
      const chk = registry.get(c.check.id);
      try {
        r = await chk.run(ctx);
      } catch (e) {
        r = { state: 'unverified', findings: [], notes: [`Erro interno na verificação: ${e.message}`] };
      }
      if (!r || !STATES.has(r.state)) r = { state: 'unverified', findings: [], notes: ['A verificação devolveu um resultado inválido.'] };
      r.evidence = { source: chk.kind === 'http' ? 'verifier-http' : 'verifier-repo', collectedAt: now.toISOString() };
      if (chk.kind === 'http') {
        if (runOrigin && r.state !== 'unverified') {
          measured[c.id] = PS.entryOf({ kind: 'automated', check: c.check.id, mode: PS.NEEDS_ACTIVE.has(c.check.id) ? 'active' : 'passive', state: r.state, findings: r.findings, notes: r.notes, tested: 1, now, origin: runOrigin });
        } else if (r.state === 'unverified') {
          const e = PS.reusable(stored.record, c.id, { kind: 'automated', check: c.check.id, run: runMode, now, allowedOrigins });
          if (e) {
            r = { state: e.state, findings: e.findings.map(({ soft, ...f }) => f), notes: [PS.reuseNote(e), ...e.notes], evidence: reuseEvidence(e) };
            reused.push({ id: c.id, mode: e.mode, at: e.collectedAt });
          }
        }
      }
    } else {
      r = evaluateManual(c, status, now);
      const live = authProbe && authProbe.results[c.id];
      const probe = mergeProbes(mergeProbes(live, assists[c.id]), platform && platform.results[c.id]);
      if (probe) r = overlayProbe(r, probe, now);
      if (live && runOrigin && (live.tested > 0 || live.findings.length)) {
        measured[c.id] = PS.entryOf({ kind: 'manual', mode: 'auth', state: live.findings.some((f) => !f.soft) ? 'failed' : 'unverified', findings: live.findings, notes: live.notes, tested: live.tested, now, origin: runOrigin });
      } else if (!live || !(live.tested > 0 || live.findings.length)) {
        const e = PS.reusable(stored.record, c.id, { kind: 'manual', run: runMode, now, allowedOrigins });
        if (e && r.state !== 'not_applicable' && !(r.state === 'failed' && !e.findings.length)) {
          const before = r;
          r = overlayProbe(r, { findings: e.findings, notes: [PS.reuseNote(e), ...e.notes], tested: e.tested, source: 'verifier-http' }, now);
          if (r.state === 'failed' && before.state !== 'failed') r.evidence = reuseEvidence(e);
          if (r.partial) r.partial = { ...r.partial, reusedAt: e.collectedAt };
          if (r !== before) reused.push({ id: c.id, mode: e.mode, at: e.collectedAt });
        }
      }
      if (testProof) r = TP.applyTestProof(r, testProof.byControl.get(c.id), c, now);
      if (scenarioProof) r = TP.applyTestProof(r, scenarioProof.byControl.get(c.id), c, now, SC.SCENARIO_KIND);
      else if (reusedScenarios.has(c.id)) {
        const { p, e } = reusedScenarios.get(c.id);
        r = TP.applyTestProof(r, p, c, new Date(e.collectedAt), SC.SCENARIO_KIND);
        r = { ...r, notes: [PS.scenarioReuseNote(e), ...(r.notes || [])] };
        if (r.evidence && r.evidence.source === 'verifier-scenario') r.evidence = { ...r.evidence, reused: true, expiresAt: PS.expiresAt(e) };
        reused.push({ id: c.id, mode: 'auth', at: e.collectedAt });
      }
    }

    const controlRisk = risks.find((rk) => rk.control === c.id && rk.scope === 'control' && validRisk(rk)) || null;
    const findings = (r.findings || []).map((f) => {
      const fp = U.fingerprint(c.id, f.key || f.message);
      const severity = f.severity || c.severity;
      const risk = risks.find((rk) => rk.control === c.id && rk.scope === 'findings' && rk.fingerprints.includes(fp) && validRisk(rk)) || null;
      const accepted = !!risk || !!controlRisk;
      const inBaseline = baseline.has(fp);
      const blocking = r.state === 'failed' && BLOCKING_SEVERITIES.has(severity) && !accepted && !inBaseline;
      return {
        fingerprint: fp, severity, message: f.message, location: f.location || null,
        accepted, riskId: risk ? risk.id : controlRisk ? controlRisk.id : null, inBaseline, blocking,
      };
    });
    controls.push({
      id: c.id, title: c.title, pack: c.pack, tier: c.tier, severity: c.severity, enforcement: c.enforcement, phase: c.phase, remediation: c.remediation, checkType: c.check.type,
      state: r.state, notes: r.notes || [], evidence: r.evidence || null, findings, partial: r.partial || null, ...(c.specTopic ? { specTopic: c.specTopic } : {}),
      controlRiskAccepted: r.state === 'unverified' && !!controlRisk ? controlRisk.id : null,
    });
  }

  // Grava o que as sondas mediram agora, junto do que estava guardado e ainda vale. Erro ao gravar vira aviso.
  let probesSaved = null;
  if (runOrigin && opts.saveProbes !== false && (Object.keys(measured).length || Object.keys(measuredScenarios).length)) {
    try { probesSaved = PS.saveRecord(root, PS.mergeRecord(stored.record, measured, { now, catalogVersion: catalog.version, scenarios: measuredScenarios })); } catch (e) { warnings.push(`Não foi possível gravar ${PS.FILE} (${String(e.message).slice(0, 120)}): a próxima execução sem --url não terá a prova destas sondas.`); }
  }
  if (reused.length) {
    const oldest = reused.map((x) => x.at).sort()[0];
    warnings.push(`${reused.length} controle(s) usam a prova das sondas HTTP guardada em ${PS.FILE} (a mais antiga de ${oldest.slice(0, 10)}, vale ${PS.TTL_DAYS} dias). Rode com --url para renovar.`);
  }

  // Irmão automático (siblings.js): o automático que passou dá prova parcial da máquina ao manual do mesmo requisito.
  const siblingsCredited = applySiblings(controls);

  // Decisões de arquitetura (adr.js): a aceita vira prova parcial autodeclarada dos controles manuais de desenho que
  // lista, só enquanto eles estão sem prova. Falha e verificação não mudam; a nota é só da Nota SSDLC (ssdlc.js).
  const decisions = ADR.loadAdrs(root, { catalogIds: new Set(catalog.controls.map((c) => c.id)), now });
  const credit = ADR.designCredit(decisions.items, controls);
  warnings.push(...decisions.warnings, ...credit.warnings);
  for (const c of controls) {
    const a = credit.byControl.get(c.id);
    if (!a || c.state !== 'unverified') continue;
    c.adr = a;
    c.notes = [`Decisão de arquitetura registrada: ${a.map((x) => `${x.id} (aceita por ${x.decidedBy} em ${x.date})`).join(', ')}. Conta como prova parcial autodeclarada; falta conferir que o código segue a decisão.`, ...c.notes];
  }

  // Políticas estruturadas (policy.js): válida, coerente com o código, no prazo e aprovada num PR por outra pessoa vira
  // prova parcial do controle manual que ela cobre, só enquanto ele está sem prova. Nunca verifica nem esconde falha.
  const policies = POL.loadPolicies(root, { repo: { files: ctx.files, has: ctx.has, read: ctx.read, routes: (disc.routes && disc.routes.authEvents) || [] }, now });
  warnings.push(...policies.warnings);
  const polFiles = policies.items.filter((p) => p.valid && controls.some((c) => c.id === p.control && c.state === 'unverified')).map((p) => p.file);
  const polReviews = polFiles.length ? await TP.reviewsOf(root, polFiles, github && github.client, github && github.slug) : new Map();
  const polCredit = POL.policyCredit(policies.items, controls, polReviews);
  for (const c of controls) {
    if (c.state !== 'unverified') continue;
    const pc = polCredit.byControl.get(c.id);
    if (pc) {
      c.policy = pc;
      c.notes = [`Política estruturada em ${pc.file} (${pc.owner}, atualizada em ${pc.updatedAt}), coerente com o código e aprovada no PR #${pc.pr}. Conta como prova parcial; falta uma pessoa conferir na prática que a aplicação faz o que a política diz.`, ...c.notes];
    } else if (polCredit.pending.has(c.id)) {
      c.notes = [`Política estruturada válida e coerente com o código, mas ainda não conta: ${polCredit.pending.get(c.id)}.`, ...c.notes];
    }
  }

  const count = (s) => controls.filter((x) => x.state === s).length;
  const allFindings = controls.flatMap((x) => x.findings);
  const blocking = allFindings.filter((f) => f.blocking).length;
  const summary = {
    applicable: controls.length,
    verified: count('verified'),
    failed: count('failed'),
    unverified: count('unverified'),
    notApplicable: notApplicable + count('not_applicable'),
    blocking,
    debt: allFindings.filter((f) => f.inBaseline && !f.accepted).length,
    accepted: allFindings.filter((f) => f.accepted).length,
  };
  const incomplete = controls.some((x) => x.state === 'unverified' && BLOCKING_SEVERITIES.has(x.severity) && !x.controlRiskAccepted);
  const verdict = blocking > 0 ? 'fail' : incomplete ? 'incomplete' : 'pass';

  const packTitles = Object.fromEntries(Object.entries(catalog.packs).map(([k, v]) => [k, v.title]));
  const score = computeScore({ controls, summary }, { packTitles });
  // Contexto: o risco inerente da aplicação define a meta de maturidade razoável para ela.
  const context = deriveContext(profile);
  context.gap = Math.max(0, Math.round((context.targetGrade - score.grade) * 10) / 10);
  context.meetsTarget = score.grade >= context.targetGrade;
  // Se a dívida atual fosse registrada como baseline, o portão só bloquearia achados novos.
  const blockingCauses = new Set(controls.filter((x) => x.findings.some((f) => f.blocking)).map((x) => x.id)).size;
  let audit = null;
  if (opts.auditFile) {
    const a = loadAuditFile(path.resolve(String(opts.auditFile)), directDeps(ctx.read('package.json')));
    if (!a.ok) throw new ConfigError(`--audit-file: ${a.error}`);
    audit = a.value;
  }
  // Modelo de ameaças: rascunho gerado agora, combinado com as decisões já gravadas (se houver).
  let tmPersisted = null;
  const tmFile = TM.loadFile(root);
  if (tmFile) {
    if (!tmFile.ok) warnings.push(`${TM.FILE} ilegível (${tmFile.error}): ignorado na análise.`);
    else {
      const tmErrs = TM.validateModel(tmFile.value);
      if (tmErrs.length) warnings.push(`${TM.FILE} inválido (${tmErrs[0]}): ignorado na análise.`);
      else tmPersisted = tmFile.value;
    }
  }
  const threatModel = TM.buildThreatModel({ ctx, controls, riskMap: catalog.riskMap, profile, persisted: tmPersisted, now });
  threatModel.architecture = buildArchitecture({ model: threatModel, profile, controls });

  // Sistema com mais de um componente ou repositório, descrito em .lastro/system.json.
  const sys = opts.noSystem ? null : loadSystem(root);
  if (sys && !sys.ok) warnings.push(`${SYSTEM_FILE} inválido (${sys.error}): usado o desenho automático.`);
  if (sys && sys.ok) {
    const repos = resolveRepos(root, sys.value, { allowExternal: !!opts.allowExternalRepos });
    const primary = { model: threatModel, controls, disc: threatModel.discovery, flags: profile.flags, name: path.basename(root), dir: root };
    const perRepo = new Map();
    for (const [key, r] of repos) {
      if (r.status !== 'ok') continue;
      if (r.same) { perRepo.set(key, primary); continue; }
      let hasProfile = false;
      try { hasProfile = fs.existsSync(path.join(r.dir, '.lastro', 'profile.json')); } catch (e) { hasProfile = false; }
      if (hasProfile) {
        try {
          const sub = await runCheck({ root: r.dir, now, noSystem: true, catalogDir: opts.catalogDir });
          perRepo.set(key, { model: sub.threatModel, controls: sub.controls, disc: sub.threatModel.discovery, flags: sub.profile.flags, name: path.basename(r.dir), dir: r.dir });
          continue;
        } catch (e) {
          warnings.push(`Repositório "${key}": a verificação falhou (${String(e.message).split('\n')[0].slice(0, 120)}). Usada só a descoberta.`);
        }
      } else warnings.push(`Repositório "${key}" não tem .lastro/profile.json: o kit leu o código, mas as ameaças e os controles vêm do repositório principal. Rode "lastro init" nele para um modelo próprio.`);
      const subCtx = buildContext({ root: r.dir, profile, catalog, url: null, active: false, now });
      perRepo.set(key, { model: threatModel, controls, disc: discover(subCtx), flags: profile.flags, name: path.basename(r.dir), dir: r.dir });
    }
    threatModel.architecture = buildSystemArchitecture({ system: sys.value, repos, perRepo, primary });
  }
  const risk = analyzeRisk({ controls }, { riskMap: catalog.riskMap, catalog, profile, audit, threatLikelihood: TM.likelihoodOverrides(threatModel) });
  const baselineView = blocking > 0 ? { findings: blocking, causes: blockingCauses, verdictIfAdopted: incomplete ? 'incomplete' : 'pass' } : null;
  // Nota SSDLC da aplicação (docs/SCORE.md): o ciclo seguro, fase por fase, no que foi comprovado.
  const processInfo = SSDLC.processSignals({ root, files: ctx.files, read: (rel) => ctx.read(rel), isGit: ctx.isGit, isInstructionFile, now, declaredAi: !!(profile.flags && profile.flags.aiCodingAgents), process: profile.process || null });
  const ssdlc = SSDLC.computeSsdlc({ controls, riskMap: catalog.riskMap, risk, disc: threatModel.discovery, process: processInfo });
  return {
    tool: { name: 'lastro', version: kitVersion() },
    catalogVersion: catalog.version,
    generatedAt: now.toISOString(),
    target: {
      root: path.basename(root), url: opts.url || null, active: !!opts.active, authProbes: !!authProbe, requestsSent: ctx.requestCount(), delayMs,
      // Prova das sondas guardada e usada nesta execução (o que esta não mediu), e o arquivo gravado agora.
      reusedProbes: reused.length ? { count: reused.length, oldest: reused.map((x) => x.at).sort()[0], modes: [...new Set(reused.map((x) => x.mode))].sort() } : null,
      probesSaved,
      // Leitura do GitHub (--github): o repositório lido, quantas requisições e se ficou inconclusiva. Nunca o token.
      github: platform ? { repo: platform.repo, requests: platform.requests, inconclusive: platform.inconclusive } : null,
    },
    authProbe: authProbe ? { ran: true, inconclusive: authProbe.inconclusive } : null,
    testProof: testProof ? { cases: testProof.cases, controls: testProof.tagged } : null,
    scenarios: scenarioProof ? { ran: scenarioProof.ran, files: scenarioProof.files, controls: [...scenarioProof.byControl.keys()] } : null,
    profile: { name: profile.name, flags: profile.flags, derived: !!opts.profile },
    verdict,
    summary,
    score,
    ssdlc,
    context,
    scope: describeScope(catalog.packs, profile.flags),
    baselineView,
    // O baseline lido (.lastro/baseline.json): só a contagem e a data, para dizer "o que é novo desde o baseline".
    baseline: baselineFile ? { count: baselineFile.fingerprints.length, generatedAt: baselineFile.generatedAt || null } : null,
    // Decisões de arquitetura lidas de .lastro/decisions, e os controles que elas atendem nesta execução.
    decisions: {
      items: decisions.items.map((a) => ({ id: a.id, title: a.title, status: a.status, date: a.date, decidedBy: a.decidedBy, controls: a.controls, threats: a.threats, supersedes: a.supersedes, supersededBy: a.supersededBy || null, valid: a.valid, file: a.file })),
      credited: [...credit.byControl.keys()].sort(),
    },
    // Controles manuais com prova parcial vinda de um irmão automático que passou nesta execução.
    siblings: { credited: siblingsCredited },
    // Políticas estruturadas lidas de .lastro/policies, e os controles em que elas contam nesta execução.
    policies: {
      items: policies.items.map((p) => ({ file: p.file, control: p.control, title: p.title, owner: p.owner, updatedAt: p.updatedAt, reviewBy: p.reviewBy, valid: p.valid, expired: p.expired, errors: p.errors.slice(0, 10), incoherent: p.incoherent.slice(0, 10) })),
      credited: [...polCredit.byControl.keys()].sort(),
      pending: [...polCredit.pending.keys()].sort(),
    },
    legend: { packs: packLegend(catalog) },
    risk,
    threatModel,
    dependencyVulns: audit,
    engineering: engineeringFacts(ctx),
    controls,
    warnings,
  };
}

module.exports = { DEFAULT_DELAY_MS, MIN_DELAY_MS, DEFAULT_MAX_REQUESTS, runCheck, buildContext, loadProfile, loadRisks, isApplicable, ConfigError, DEFAULT_THRESHOLDS, MAX_ATTESTATION_DAYS };
