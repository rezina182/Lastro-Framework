'use strict';

// Leitura da plataforma (GitHub), com token SOMENTE DE LEITURA: a prova dos controles que dependem da configuração do
// repositório, não do código. Só roda com --github. Regras:
//  - só GET, só em https://api.github.com, sem seguir redirecionamento, com tempo limite e teto de requisições;
//  - o token vem da variável de ambiente LASTRO_GITHUB_TOKEN e nunca aparece em nota, achado, relatório ou erro;
//  - erro de rede, de permissão (401, 403, 404) ou de limite vira "inconclusiva", nunca "passou" nem "falhou";
//  - passar vira prova parcial (a pessoa ainda confere na prática); o que a configuração mostra de errado é achado.
// Controles: CORE-014 (proteção de branch e revisão), CORE-018 (aprovação de outra pessoa nos PRs mesclados) e
// CORE-053 (alertas do Dependabot críticos e altos abertos além do prazo).

const fs = require('node:fs');
const path = require('node:path');

const API = 'https://api.github.com';
const TOKEN_ENV = 'LASTRO_GITHUB_TOKEN';
const MAX_REQUESTS = 40;
const TIMEOUT_MS = 15000;
const PR_SAMPLE = 20;
const MIN_INDEPENDENT = 0.8;
const OVERDUE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const NOTE = 'Leitura do GitHub:';
const CONTROLS = ['CORE-014', 'CORE-018', 'CORE-053'];

/** "dono/repositório" do remoto origin em .git/config (https ou ssh do github.com), ou null. */
function repoFromGit(root) {
  let text = '';
  try { text = fs.readFileSync(path.join(root, '.git', 'config'), 'utf8'); } catch { return null; }
  const block = /\[remote "origin"\]([\s\S]*?)(?:\n\[|$)/.exec(text);
  const url = block && /^\s*url\s*=\s*(\S+)/m.exec(block[1]);
  if (!url) return null;
  const m = /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url[1]);
  return m && SLUG.test(m[1]) ? m[1] : null;
}

/** Cliente GET mínimo para a API do GitHub. `fetchImpl` permite teste sem rede. */
function makeClient({ token, fetchImpl = globalThis.fetch, maxRequests = MAX_REQUESTS }) {
  let sent = 0;
  return {
    sent: () => sent,
    async get(p) {
      if (!/^\/[A-Za-z0-9/_.\-?=&%]+$/.test(p)) return { ok: false, status: 0, error: 'caminho inválido' };
      if (sent >= maxRequests) return { ok: false, status: 0, error: `teto de ${maxRequests} requisições ao GitHub atingido` };
      sent += 1;
      const headers = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'lastro-verifier' };
      if (token) headers.authorization = `Bearer ${token}`;
      try {
        const r = await fetchImpl(`${API}${p}`, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
        let body = null;
        try { body = await r.json(); } catch { body = null; }
        return { ok: r.status >= 200 && r.status < 300, status: r.status, body };
      } catch (e) {
        // A mensagem de erro de rede não leva o token, mas cortamos por segurança e tamanho.
        return { ok: false, status: 0, error: String((e && e.name) || 'erro de rede').slice(0, 60) };
      }
    },
  };
}

const empty = () => Object.fromEntries(CONTROLS.map((id) => [id, { findings: [], notes: [], tested: 0, source: 'verifier-platform' }]));
// O texto do GitHub não é mostrado: só a causa reconhecida (alertas desligados) vira uma frase do kit.
const why = (res) => (res.status === 403 && res.body && /disabled/i.test(String(res.body.message || '')) ? 'o recurso está desligado neste repositório (403)' : res.status === 401 ? 'o token foi recusado (401)' : res.status === 403 ? 'sem permissão ou limite de requisições (403)' : res.status === 404 ? 'não encontrado ou sem acesso (404)' : res.status ? `HTTP ${res.status}` : res.error || 'sem resposta');

async function branchProtection(client, slug, branch, out) {
  const enc = encodeURIComponent(branch);
  const b = await client.get(`/repos/${slug}/branches/${enc}`);
  const rules = await client.get(`/repos/${slug}/rules/branches/${enc}`);
  if (!b.ok || !rules.ok || !Array.isArray(rules.body)) {
    out.notes.push(`${NOTE} proteção da branch ${branch} inconclusiva: ${why(!b.ok ? b : rules)}. O token precisa de leitura de metadados e de administração (Administration: read).`);
    return;
  }
  // Proteção clássica: só com permissão de administração. Sem ela, valem as regras (rulesets) ativas.
  const classic = await client.get(`/repos/${slug}/branches/${enc}/protection`);
  const c = classic.ok && classic.body ? classic.body : null;
  const pr = rules.body.find((r) => r && r.type === 'pull_request');
  const approvals = Math.max(Number((pr && pr.parameters && pr.parameters.required_approving_review_count) || 0), Number((c && c.required_pull_request_reviews && c.required_pull_request_reviews.required_approving_review_count) || 0));
  const requiresPr = !!pr || !!(c && c.required_pull_request_reviews);
  const forceBlocked = rules.body.some((r) => r && r.type === 'non_fast_forward') || !!(c && c.allow_force_pushes && c.allow_force_pushes.enabled === false);
  // Protegida pela regra clássica, mas sem permissão para ler o detalhe: não dá para saber se exige PR.
  if (b.body.protected && !c && !pr) {
    out.notes.push(`${NOTE} a branch ${branch} está protegida, mas o detalhe da proteção não pôde ser lido (${why(classic)}): confirme se exige PR e aprovação. Com leitura de administração no token, o kit confere sozinho.`);
    return;
  }
  out.tested += 1;
  if (!b.body.protected && !requiresPr) {
    out.findings.push({ severity: 'high', key: `branch-unprotected:${branch}`, location: `github:${slug}#${branch}`, message: `A branch ${branch} aceita push direto: o GitHub não mostra proteção ativa nem regra que exija PR.` });
    return;
  }
  if (!requiresPr) out.findings.push({ severity: 'medium', key: `branch-no-pr:${branch}`, location: `github:${slug}#${branch}`, message: `A branch ${branch} está protegida, mas não exige PR: um push direto ainda pode chegar à produção.` });
  else if (approvals < 1) out.findings.push({ severity: 'medium', key: `branch-no-approval:${branch}`, location: `github:${slug}#${branch}`, message: `A branch ${branch} exige PR, mas nenhuma aprovação: quem escreveu pode mesclar sozinho.` });
  if (!forceBlocked && (c || rules.body.length)) out.findings.push({ severity: 'medium', key: `branch-force-push:${branch}`, location: `github:${slug}#${branch}`, message: `A branch ${branch} não bloqueia force push: o histórico revisado pode ser reescrito.` });
  if (!out.findings.length) out.notes.push(`${NOTE} a branch ${branch} exige PR com ${approvals} aprovação(ões)${forceBlocked ? ' e bloqueia force push' : ''}, pela configuração ativa no GitHub. Falta uma pessoa confirmar na prática que um push direto é recusado.`);
}

async function independentReview(client, slug, out) {
  const list = await client.get(`/repos/${slug}/pulls?state=closed&per_page=50&sort=updated&direction=desc`);
  if (!list.ok || !Array.isArray(list.body)) { out.notes.push(`${NOTE} revisão dos PRs inconclusiva: ${why(list)}. O token precisa de leitura de pull requests.`); return; }
  const merged = list.body.filter((p) => p && p.merged_at && p.user).slice(0, PR_SAMPLE);
  if (!merged.length) { out.notes.push(`${NOTE} nenhum PR mesclado recente: não há revisão para medir.`); return; }
  let independent = 0;
  let read = 0;
  for (const p of merged) {
    const r = await client.get(`/repos/${slug}/pulls/${Number(p.number)}/reviews?per_page=100`);
    if (!r.ok || !Array.isArray(r.body)) continue;
    read += 1;
    if (r.body.some((x) => x && x.state === 'APPROVED' && x.user && x.user.login && x.user.login !== p.user.login)) independent += 1;
  }
  if (!read) { out.notes.push(`${NOTE} revisão dos PRs inconclusiva: as revisões não puderam ser lidas.`); return; }
  const ratio = independent / read;
  const text = `${independent} de ${read} PR(s) mesclado(s) recentes tiveram aprovação de outra pessoa`;
  if (ratio >= MIN_INDEPENDENT) {
    out.tested += read;
    out.notes.push(`${NOTE} ${text}. Falta conferir que a evidência dos controles aponta para teste ou revisão independente.`);
  } else {
    out.notes.push(`${NOTE} ${text} (abaixo de ${Math.round(MIN_INDEPENDENT * 100)}%): a revisão independente não aparece no GitHub. Teste automático no CI também vale como evidência; registre qual.`);
  }
}

async function dependabotDeadlines(client, slug, now, out) {
  const r = await client.get(`/repos/${slug}/dependabot/alerts?state=open&per_page=100`);
  if (!r.ok || !Array.isArray(r.body)) {
    const off = r.status === 403 && r.body && /disabled/i.test(String(r.body.message || ''));
    out.notes.push(off
      ? `${NOTE} os alertas do Dependabot estão desligados neste repositório: ligue em Settings, Advanced Security (ou Code security), Dependabot alerts. Sem eles, ninguém fica sabendo de dependência vulnerável.`
      : `${NOTE} alertas do Dependabot inconclusivos: ${why(r)}. O token precisa de leitura de alertas do Dependabot (Dependabot alerts: Read-only), e os alertas precisam estar ligados no repositório.`);
    return;
  }
  out.tested += 1;
  const sev = (a) => String((a.security_advisory && a.security_advisory.severity) || (a.security_vulnerability && a.security_vulnerability.severity) || '').toLowerCase();
  const old = r.body.filter((a) => a && ['critical', 'high'].includes(sev(a)) && Date.parse(a.created_at) < now.getTime() - OVERDUE_DAYS * DAY_MS);
  if (old.length) {
    const ids = old.slice(0, 6).map((a) => `${(a.security_advisory && a.security_advisory.ghsa_id) || 'alerta'} em ${(a.dependency && a.dependency.package && a.dependency.package.name) || 'pacote'}`).join('; ');
    out.findings.push({ severity: 'high', key: `dependabot-overdue:${old.map((a) => a.number).sort().join(',')}`, location: `github:${slug}`, message: `${old.length} alerta(s) do Dependabot crítico(s) ou alto(s) aberto(s) há mais de ${OVERDUE_DAYS} dias: ${ids}${old.length > 6 ? ' ...' : ''}. Corrija ou registre o risco aceito com prazo.` });
  } else {
    out.notes.push(`${NOTE} nenhum alerta do Dependabot crítico ou alto aberto há mais de ${OVERDUE_DAYS} dias (${r.body.length} alerta(s) aberto(s) no total). Falta a política de prazos documentada e o inventário (SBOM).`);
  }
}

/**
 * Roda as leituras do GitHub. `opts`: { root, repo, env, now, fetchImpl }. Devolve { ran, repo, inconclusive, requests,
 * results: { ID: { findings, notes, tested, source } } }.
 */
async function runGithubProbes({ root, repo = null, env = process.env, now = new Date(), fetchImpl } = {}) {
  const results = empty();
  const slug = repo || repoFromGit(root);
  const stop = (reason) => {
    for (const id of CONTROLS) results[id].notes.push(`${NOTE} inconclusiva: ${reason}.`);
    return { ran: true, repo: slug, inconclusive: reason, requests: 0, results };
  };
  if (!slug || !SLUG.test(slug)) return stop('não foi possível saber o repositório no GitHub (remoto origin do Git); informe com --github-repo dono/nome');
  const client = makeClient({ token: env[TOKEN_ENV] || null, fetchImpl });
  const meta = await client.get(`/repos/${slug}`);
  if (!meta.ok || !meta.body || typeof meta.body.default_branch !== 'string') {
    const r = stop(`o repositório ${slug} não respondeu (${why(meta)})${env[TOKEN_ENV] ? '' : `; sem ${TOKEN_ENV}, só repositório público é lido`}`);
    r.requests = client.sent();
    return r;
  }
  await branchProtection(client, slug, meta.body.default_branch, results['CORE-014']);
  await independentReview(client, slug, results['CORE-018']);
  await dependabotDeadlines(client, slug, now, results['CORE-053']);
  return { ran: true, repo: slug, inconclusive: null, requests: client.sent(), results };
}

module.exports = { runGithubProbes, repoFromGit, makeClient, CONTROLS, TOKEN_ENV, NOTE, SLUG };
