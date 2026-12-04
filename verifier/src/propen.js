'use strict';

// Abre o PR de uma branch de trabalho pela API do GitHub (lastro pr-open), sem precisar do gh. O agente chama
// depois que a pessoa aprovou no Kiro (o hook lastro-publish pergunta); quem aceita o PR é a pessoa, no GitHub.
// Nunca abre PR a partir da branch principal, nunca faz merge, e o token nunca aparece em mensagem.

const API = 'https://api.github.com';
const SLUG = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const BRANCH = /^[A-Za-z0-9][\w./-]{0,120}$/;
const PROTECTED = /^(?:HEAD|main|master|develop|development|trunk|prod|production|producao|produção|release(?:[/-].*)?|stable|gh-pages)$/i;
const TIMEOUT_MS = 15000;
const MAX_BODY = 60000;

/** Confere os dados do PR antes de qualquer requisição. Devolve a lista de erros. */
function validatePr({ repo, head, base, title, body }) {
  const errs = [];
  if (!SLUG.test(String(repo || ''))) errs.push('repositório inválido (esperado dono/nome)');
  for (const [k, v] of [['head', head], ['base', base]]) if (!BRANCH.test(String(v || '')) || String(v).includes('..')) errs.push(`branch ${k} inválida`);
  if (head && PROTECTED.test(head)) errs.push(`a branch ${head} é a principal ou de entrega: o PR sai de uma branch de trabalho`);
  if (head && base && head === base) errs.push('a branch do PR é igual à de destino');
  if (typeof title !== 'string' || !title.trim() || title.length > 200) errs.push('título de 1 a 200 caracteres');
  if (typeof body !== 'string' || !body.trim() || body.length > MAX_BODY) errs.push(`descrição de 1 a ${MAX_BODY} caracteres`);
  return errs;
}

/**
 * Abre o PR. Devolve { number, url, existed }. Se já há PR aberto da mesma branch, devolve o existente (existed: true)
 * em vez de abrir outro. Erro de rede ou de permissão lança Error sem o token.
 */
async function openPr({ repo, head, base = 'main', title, body, token, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS }) {
  const errs = validatePr({ repo, head, base, title, body });
  if (errs.length) throw new Error(errs.join('; '));
  if (!token) throw new Error('sem token: defina LASTRO_GITHUB_TOKEN (ou GITHUB_TOKEN) com Pull requests: write neste repositório');
  const call = async (method, p, payload) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchImpl(`${API}${p}`, {
        method, redirect: 'manual', signal: ctrl.signal,
        headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${token}`, 'user-agent': 'lastro', 'x-github-api-version': '2022-11-28', ...(payload ? { 'content-type': 'application/json' } : {}) },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
      });
    } catch (e) {
      throw new Error(`falha de rede ao falar com a API do GitHub (${method} ${p.split('?')[0]})`);
    } finally { clearTimeout(timer); }
    let j = null;
    try { j = await res.json(); } catch (e) { j = null; }
    return { status: res.status, body: j };
  };
  const owner = repo.split('/')[0];
  const open = await call('GET', `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${owner}:${head}`)}&per_page=5`);
  if (open.status === 200 && Array.isArray(open.body) && open.body.length) {
    const pr = open.body[0];
    return { number: Number(pr.number), url: String(pr.html_url || ''), existed: true };
  }
  const r = await call('POST', `/repos/${repo}/pulls`, { title, head, base, body, maintainer_can_modify: false });
  if (r.status === 201 && r.body && Number.isInteger(r.body.number)) return { number: r.body.number, url: String(r.body.html_url || ''), existed: false };
  const hint = r.status === 422 ? ' (a branch não foi enviada ao GitHub, não tem diferença com a de destino, ou já há PR)' : r.status === 403 || r.status === 404 ? ' (o token não tem Pull requests: write neste repositório)' : '';
  throw new Error(`a API do GitHub respondeu ${r.status} ao abrir o PR${hint}`);
}

module.exports = { openPr, validatePr, PROTECTED };
