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
const CONTROLS = ['CORE-014', 'CORE-018', 'CORE-053', 'AG-009'];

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

/** Lê a proteção da branch uma vez (regras ativas e, com permissão de administração, a proteção clássica). */
async function readProtection(client, slug, branch) {
  const enc = encodeURIComponent(branch);
  const b = await client.get(`/repos/${slug}/branches/${enc}`);
  const rules = await client.get(`/repos/${slug}/rules/branches/${enc}`);
  if (!b.ok || !rules.ok || !Array.isArray(rules.body)) return { ok: false, res: !b.ok ? b : rules };
  // Proteção clássica: só com permissão de administração. Sem ela, valem as regras (rulesets) ativas.
  const classic = await client.get(`/repos/${slug}/branches/${enc}/protection`);
  const c = classic.ok && classic.body ? classic.body : null;
  const pr = rules.body.find((r) => r && r.type === 'pull_request');
  return {
    ok: true, b, rules, classic, c, pr,
    approvals: Math.max(Number((pr && pr.parameters && pr.parameters.required_approving_review_count) || 0), Number((c && c.required_pull_request_reviews && c.required_pull_request_reviews.required_approving_review_count) || 0)),
    requiresPr: !!pr || !!(c && c.required_pull_request_reviews),
    forceBlocked: rules.body.some((r) => r && r.type === 'non_fast_forward') || !!(c && c.allow_force_pushes && c.allow_force_pushes.enabled === false),
  };
}

async function branchProtection(client, slug, branch, prot, out) {
  if (!prot.ok) {
    out.notes.push(`${NOTE} proteção da branch ${branch} inconclusiva: ${why(prot.res)}. O token precisa de leitura de metadados e de administração (Administration: read).`);
    return;
  }
  const { b, rules, classic, c, pr, approvals, requiresPr, forceBlocked } = prot;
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

/**
 * AG-009: com o token informado (que deve ser o do agente), a plataforma impede que essa credencial chegue à branch
 * principal sem aprovação humana? Lê a permissão da credencial, a proteção e, nas regras (rulesets), se ela pode
 * passar por cima (current_user_can_bypass). Nada é escrito: o kit nunca tenta o push.
 */
async function agentPushGate(client, slug, branch, meta, prot, hasToken, out) {
  if (!hasToken) { out.notes.push(`${NOTE} portão do agente inconclusivo: sem ${TOKEN_ENV}, não há credencial para conferir. Use o token que o agente usa.`); return; }
  const perms = meta.permissions;
  if (!perms || typeof perms.push !== 'boolean') { out.notes.push(`${NOTE} portão do agente inconclusivo: o GitHub não informou a permissão da credencial neste repositório.`); return; }
  const where = `github:${slug}#${branch}`;
  if (!perms.push) {
    out.tested += 1;
    out.notes.push(`${NOTE} a credencial do token não tem escrita no repositório: ela não faz push nem merge. Falta confirmar que é a mesma credencial que o agente usa.`);
    return;
  }
  if (!prot.ok) { out.notes.push(`${NOTE} portão do agente inconclusivo: a credencial tem escrita e a proteção da branch ${branch} não pôde ser lida (${why(prot.res)}).`); return; }
  out.tested += 1;
  if (!prot.requiresPr) {
    out.findings.push({ severity: 'high', key: `agent-direct-push:${branch}`, location: where, message: `A credencial do token tem escrita e a branch ${branch} não exige PR: um agente com essa credencial faz push direto, sem aprovação de ninguém.` });
    return;
  }
  if (prot.approvals < 1) out.findings.push({ severity: 'high', key: `agent-self-merge:${branch}`, location: where, message: `A branch ${branch} exige PR, mas nenhuma aprovação: um agente com escrita abre o PR e mescla sozinho.` });
  // Proteção clássica: administrador passa por cima, a não ser que "Do not allow bypassing" (enforce_admins) esteja ligado.
  if (perms.admin && prot.c && !(prot.c.enforce_admins && prot.c.enforce_admins.enabled)) {
    out.findings.push({ severity: 'medium', key: `agent-admin-bypass:${branch}`, location: where, message: `A credencial do token é de administrador e a proteção clássica da branch ${branch} deixa administrador passar por cima: um agente com ela faz push direto. Ligue "Do not allow bypassing the above settings" ou use uma credencial sem administração.` });
  } else if (perms.admin && !prot.c && prot.b.body && prot.b.body.protected) {
    out.notes.push(`${NOTE} a credencial é de administrador e a proteção clássica não pôde ser lida: confirme se administradores podem passar por cima.`);
  }
  // Regras (rulesets): o próprio GitHub diz se a credencial do token pode ignorar a regra.
  const ids = [...new Set(prot.rules.body.filter((r) => r && r.type === 'pull_request' && Number.isInteger(r.ruleset_id)).map((r) => r.ruleset_id))].slice(0, 5);
  for (const id of ids) {
    const rs = await client.get(`/repos/${slug}/rulesets/${id}`);
    if (!rs.ok || !rs.body) { out.notes.push(`${NOTE} a regra ${id} não pôde ser lida (${why(rs)}): confirme se a credencial do agente está na lista de quem pode ignorá-la.`); continue; }
    const by = rs.body.current_user_can_bypass;
    if (by === 'always' || by === 'pull_requests_only') {
      out.findings.push({ severity: 'medium', key: `agent-ruleset-bypass:${id}`, location: where, message: `A credencial do token pode ignorar a regra "${String(rs.body.name || id).slice(0, 80)}" da branch ${branch} (${by === 'always' ? 'sempre' : 'ao mesclar um PR'}): um agente com ela chega à branch sem a aprovação exigida. Tire essa credencial da lista de quem pode ignorar a regra.` });
    }
  }
  if (!out.findings.length) out.notes.push(`${NOTE} a credencial do token tem escrita, mas a branch ${branch} exige PR com ${prot.approvals} aprovação(ões) e a credencial não passa por cima da proteção. Falta confirmar que é a mesma credencial que o agente usa.`);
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
  const branch = meta.body.default_branch;
  const prot = await readProtection(client, slug, branch);
  await branchProtection(client, slug, branch, prot, results['CORE-014']);
  await agentPushGate(client, slug, branch, meta.body, prot, !!env[TOKEN_ENV], results['AG-009']);
  await independentReview(client, slug, results['CORE-018']);
  await dependabotDeadlines(client, slug, now, results['CORE-053']);
  return { ran: true, repo: slug, inconclusive: null, requests: client.sent(), results };
}

module.exports = { runGithubProbes, repoFromGit, makeClient, CONTROLS, TOKEN_ENV, NOTE, SLUG };
