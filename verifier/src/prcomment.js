'use strict';

// Comentário no PR (`lastro check --pr-comment ARQ.md`): o que mudou desde o baseline, em Markdown, para a pessoa que
// revisa o PR. E o envio do comentário pela API do GitHub (`postPrComment`), usado pela Action.
// Regras:
//  - o comentário só informa; o portão continua sendo o código de saída do check;
//  - tudo que vem do repositório analisado (mensagem, local) é neutralizado: sem menção (@), sem HTML, sem quebrar tabela;
//  - o comentário tem um marcador fixo e o envio atualiza o comentário anterior do LASTRO, em vez de empilhar novos;
//  - o envio só fala com https://api.github.com, sem seguir redirecionamento, com tempo limite, e o token nunca
//    aparece em mensagem ou erro.

const MARKER = '<!-- lastro-pr-comment -->';
const API = 'https://api.github.com';
const MAX_ROWS = 30;
const MAX_BODY = 60000; // o GitHub aceita até 65536 caracteres
const TIMEOUT_MS = 15000;
const SEV_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };
const SEV_PT = { critical: 'crítica', high: 'alta', medium: 'média', low: 'baixa' };
const VERDICT_PT = { pass: 'APROVADO', fail: 'FALHA', incomplete: 'INCOMPLETO' };
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/**
 * Texto vindo do repositório, seguro dentro de uma célula de tabela Markdown: uma linha só, sem HTML, sem menção,
 * sem referência a issue (#123) e sem quebrar a tabela.
 */
function cell(s, max = 300) {
  let t = String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (t.length > max) t = `${t.slice(0, max - 1)}…`;
  return t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/#(?=\d)/g, '&#35;') // antes do @: a entidade &#64; também tem "#" seguido de dígito
    .replace(/@/g, '&#64;')
    .replace(/\|/g, '\\|')
    .replace(/[`*_[\]~]/g, (c) => `\\${c}`);
}

const pct = (v) => `${String(v).replace('.', ',')}%`;
const gradePt = (g) => (g === null || g === undefined ? '-' : String(Math.round(g * 10) / 10).replace('.', ','));

/** Os achados que importam para o PR, separados: novos (fora do baseline e sem risco aceito), dívida e aceitos. */
function classify(report) {
  const fresh = [];
  let debt = 0;
  let accepted = 0;
  for (const c of report.controls || []) {
    if (c.state !== 'failed') continue;
    for (const f of c.findings || []) {
      if (f.accepted) { accepted += 1; continue; }
      if (f.inBaseline) { debt += 1; continue; }
      fresh.push({ control: c.id, title: c.title, severity: f.severity || c.severity, blocking: !!f.blocking, message: f.message, location: f.location });
    }
  }
  fresh.sort((a, b) => (b.blocking - a.blocking) || (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9) || a.control.localeCompare(b.control));
  const missing = (report.controls || []).filter((c) => c.state === 'unverified' && ['critical', 'high'].includes(c.severity) && !c.controlRiskAccepted).map((c) => c.id);
  return { fresh, debt, accepted, missing };
}

/** O Markdown do comentário. Não lê nem grava arquivo. */
function formatPrComment(report) {
  if (!report || !Array.isArray(report.controls)) throw new Error('relatório inválido para o comentário do PR: falta a lista de controles');
  const { fresh, debt, accepted, missing } = classify(report);
  const blocking = fresh.filter((f) => f.blocking).length;
  const verdict = VERDICT_PT[report.verdict] || 'ERRO';
  const out = [MARKER, `## LASTRO: ${verdict}`, ''];
  if (report.verdict === 'fail') out.push(`**${blocking} achado(s) novo(s) de gravidade alta ou crítica bloqueiam o portão.** Corrija, ou registre um risco aceito com dono e validade se a decisão for conviver com ele.`);
  else if (report.verdict === 'incomplete') out.push('**Nenhum achado novo bloqueia, mas há controle alto ou crítico sem prova.** O portão fica "incompleto" até a prova existir (teste, sonda ou atestação).');
  else if (report.verdict === 'pass') out.push('**Nenhum achado novo bloqueia e os controles altos e críticos têm prova.**');
  else out.push('**O check não terminou.** Veja o log do job.');
  out.push('');

  const base = report.baseline
    ? `Comparado com o baseline de ${report.baseline.count} achado(s)${report.baseline.generatedAt ? `, gravado em ${String(report.baseline.generatedAt).slice(0, 10)}` : ''}.`
    : 'Sem baseline (`.lastro/baseline.json`): todo achado conta como novo. Para registrar a dívida atual, rode `lastro baseline --write` e revise antes do commit.';
  out.push(base, '');

  out.push(`### Novos desde o baseline (${fresh.length})`, '');
  if (!fresh.length) out.push('Nenhum achado novo.', '');
  else {
    out.push('| | Gravidade | Controle | Onde | O que |', '|---|---|---|---|---|');
    for (const f of fresh.slice(0, MAX_ROWS)) {
      out.push(`| ${f.blocking ? 'bloqueia' : ''} | ${SEV_PT[f.severity] || cell(f.severity, 20)} | ${cell(f.control, 20)} | ${f.location ? cell(f.location, 120) : '-'} | ${cell(f.message)} |`);
    }
    if (fresh.length > MAX_ROWS) out.push('', `E mais ${fresh.length - MAX_ROWS} achado(s). A lista completa está no SARIF (aba Security) e no \`lastro check\`.`);
    out.push('');
  }

  out.push('### O resto', '');
  out.push(`- Dívida conhecida (no baseline, não bloqueia): ${debt} achado(s).`);
  out.push(`- Com risco aceito vigente: ${accepted} achado(s).`);
  if (missing.length) out.push(`- Controles altos ou críticos sem prova: ${missing.length} (${missing.slice(0, 12).map((id) => cell(id, 20)).join(', ')}${missing.length > 12 ? ', ...' : ''}). Roteiro de prova: \`lastro playbook\`.`);
  const S = report.ssdlc;
  if (S) {
    const ok = S.grade !== null && S.band !== 'nao-avaliavel';
    out.push(`- Nota SSDLC: ${ok ? `${gradePt(S.grade)} de 10 (${cell(S.bandText, 40)})` : 'não avaliável ainda'}, com ${pct(S.provenPct)} comprovado.`);
  }
  out.push('');
  out.push('<sub>Este comentário só informa: confirmar, aceitar risco ou atestar continua sendo decisão de uma pessoa, registrada no repositório. O portão é o resultado do job.</sub>');

  let body = out.join('\n');
  if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY)}\n\n(comentário cortado no limite de tamanho)`;
  return `${body}\n`;
}

/**
 * Cria ou atualiza o comentário do LASTRO no PR. `fetchImpl` permite teste sem rede.
 * Devolve { action: 'created'|'updated', id }. Erro de rede ou de permissão lança Error sem o token.
 */
async function postPrComment({ repo, pr, body, token, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS }) {
  if (!SLUG.test(String(repo || ''))) throw new Error('repositório inválido (esperado dono/nome)');
  if (!/^[1-9]\d{0,9}$/.test(String(pr || ''))) throw new Error('número do PR inválido');
  if (!token) throw new Error('sem token: defina GITHUB_TOKEN com permissão pull-requests: write');
  if (typeof body !== 'string' || !body.includes(MARKER)) throw new Error('corpo do comentário sem o marcador do LASTRO');
  const call = async (method, p, payload) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(`${API}${p}`, {
        method,
        redirect: 'manual',
        signal: ctrl.signal,
        headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'lastro', 'x-github-api-version': '2022-11-28', ...(payload ? { 'content-type': 'application/json' } : {}) },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
      });
    } catch (e) {
      throw new Error(`falha de rede ao falar com a API do GitHub (${method} ${p.split('?')[0]})`);
    } finally { clearTimeout(timer); }
    if (res.status < 200 || res.status > 299) throw new Error(`API do GitHub respondeu ${res.status} em ${method} ${p.split('?')[0]}${res.status === 403 || res.status === 404 ? ' (o token não tem pull-requests: write, ou o PR vem de um fork)' : ''}`);
    return res.json();
  };
  // Procura o comentário anterior do LASTRO nas primeiras páginas (até 300 comentários).
  let existing = null;
  for (let page = 1; page <= 3 && !existing; page++) {
    const list = await call('GET', `/repos/${repo}/issues/${pr}/comments?per_page=100&page=${page}`);
    if (!Array.isArray(list)) break;
    existing = list.find((c) => typeof c.body === 'string' && c.body.startsWith(MARKER) && c.user && c.user.type === 'Bot') || null;
    if (list.length < 100) break;
  }
  if (existing) {
    const r = await call('PATCH', `/repos/${repo}/issues/comments/${Number(existing.id)}`, { body });
    return { action: 'updated', id: r.id };
  }
  const r = await call('POST', `/repos/${repo}/issues/${pr}/comments`, { body });
  return { action: 'created', id: r.id };
}

module.exports = { formatPrComment, postPrComment, classify, cell, MARKER };
