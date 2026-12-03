'use strict';

// Leitura do GitHub (--github): proteção de branch (CORE-014), revisão independente nos PRs (CORE-018) e prazos do
// Dependabot (CORE-053). Sem rede: a API é simulada. Passar é prova parcial; configuração errada é achado; erro de
// permissão ou de rede é inconclusivo. O token nunca aparece no resultado.

const test = require('node:test');
const assert = require('node:assert/strict');
const { runCheck } = require('../src/engine');
const G = require('../src/github');
const { makeProject, profileJson, cleanup } = require('./helpers');

const NOW = new Date('2026-12-01T12:00:00Z');
// Valor falso, montado em tempo de execução e sem formato de token real, para a varredura de segredos não confundir.
const TOKEN = ['valor', 'falso', 'do', 'teste', 'github'].join('-');
const REPO = 'dono-x/app-x';
const IDS = ['CORE-014', 'CORE-018', 'CORE-053'];
const old = (days) => new Date(NOW.getTime() - days * 86400000).toISOString();

/** API simulada: caminho (sem a origem) -> [status, corpo]. Guarda cada chamada para conferir método, origem e token. */
function fakeApi(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.authorization || null, redirect: init.redirect });
    const p = url.replace('https://api.github.com', '');
    const [status, body] = routes[p] || [404, { message: 'Not Found' }];
    return { status, json: async () => body };
  };
  return { impl, calls };
}

const PR = (n, author) => ({ number: n, merged_at: old(3), user: { login: author } });
const goodRoutes = {
  [`/repos/${REPO}`]: [200, { default_branch: 'main' }],
  [`/repos/${REPO}/branches/main`]: [200, { protected: true }],
  [`/repos/${REPO}/rules/branches/main`]: [200, [{ type: 'pull_request', parameters: { required_approving_review_count: 1 } }, { type: 'non_fast_forward' }]],
  [`/repos/${REPO}/branches/main/protection`]: [403, { message: 'Resource not accessible' }],
  [`/repos/${REPO}/pulls?state=closed&per_page=50&sort=updated&direction=desc`]: [200, [PR(1, 'ana'), PR(2, 'ana'), { number: 3, merged_at: null, user: { login: 'ana' } }]],
  [`/repos/${REPO}/pulls/1/reviews?per_page=100`]: [200, [{ state: 'APPROVED', user: { login: 'bruno' } }]],
  [`/repos/${REPO}/pulls/2/reviews?per_page=100`]: [200, [{ state: 'COMMENTED', user: { login: 'bruno' } }, { state: 'APPROVED', user: { login: 'carla' } }]],
  [`/repos/${REPO}/dependabot/alerts?state=open&per_page=100`]: [200, [{ number: 7, created_at: old(90), security_advisory: { severity: 'medium', ghsa_id: 'GHSA-aaaa-bbbb-cccc' } }, { number: 8, created_at: old(5), security_advisory: { severity: 'critical', ghsa_id: 'GHSA-dddd-eeee-ffff' } }]],
};

const run = async (routes, extra = {}) => {
  const root = makeProject({ '.lastro/profile.json': profileJson({}) });
  const api = fakeApi(routes);
  try {
    const r = await runCheck({ root, now: NOW, only: IDS, github: true, githubRepo: REPO, githubFetch: api.impl, env: { LASTRO_GITHUB_TOKEN: TOKEN }, ...extra });
    return { r, calls: api.calls, byId: (id) => r.controls.find((c) => c.id === id) };
  } finally { cleanup(root); }
};

test('GitHub bem configurado: as três leituras passam e viram prova parcial, só com GET na API e o token fora do resultado', async () => {
  const { r, calls, byId } = await run(goodRoutes);
  for (const id of IDS) {
    const c = byId(id);
    assert.equal(c.state, 'unverified', `${id}: passar não verifica o controle`);
    assert.ok(c.partial && c.partial.tested > 0, `${id}: prova parcial`);
    assert.match(c.notes[0], /^Leitura do GitHub:/);
  }
  assert.match(byId('CORE-014').notes[0], /exige PR com 1 aprovação\(ões\) e bloqueia force push/);
  assert.match(byId('CORE-018').notes[0], /2 de 2 PR\(s\) mesclado\(s\)/);
  assert.match(byId('CORE-053').notes[0], /nenhum alerta do Dependabot crítico ou alto aberto há mais de 30 dias/);
  assert.deepEqual(r.target.github, { repo: REPO, requests: calls.length, inconclusive: null });
  assert.ok(calls.every((c) => c.method === 'GET' && c.url.startsWith('https://api.github.com/') && c.redirect === 'manual'));
  assert.ok(calls.every((c) => c.auth === `Bearer ${TOKEN}`));
  assert.ok(!JSON.stringify(r).includes(TOKEN), 'o token nunca aparece no relatório');
});

test('GitHub mal configurado: push direto aceito, PR sem aprovação de outra pessoa e alerta crítico vencido', async () => {
  const routes = {
    ...goodRoutes,
    [`/repos/${REPO}/branches/main`]: [200, { protected: false }],
    [`/repos/${REPO}/rules/branches/main`]: [200, []],
    [`/repos/${REPO}/pulls/1/reviews?per_page=100`]: [200, [{ state: 'APPROVED', user: { login: 'ana' } }]],
    [`/repos/${REPO}/pulls/2/reviews?per_page=100`]: [200, []],
    [`/repos/${REPO}/dependabot/alerts?state=open&per_page=100`]: [200, [{ number: 9, created_at: old(45), security_advisory: { severity: 'critical', ghsa_id: 'GHSA-gggg-hhhh-jjjj' }, dependency: { package: { name: 'pacote-x' } } }]],
  };
  const { byId } = await run(routes);
  const b = byId('CORE-014');
  assert.equal(b.state, 'failed');
  assert.match(b.findings[0].message, /aceita push direto/);
  assert.equal(b.findings[0].blocking, true, 'alto: bloqueia o portão');
  const rev = byId('CORE-018');
  assert.equal(rev.state, 'unverified');
  assert.equal(rev.partial, null, 'aprovação da própria autora não conta como revisão independente');
  assert.match(rev.notes[0], /0 de 2 PR\(s\).*abaixo de 80%/);
  const dep = byId('CORE-053');
  assert.equal(dep.state, 'failed');
  assert.match(dep.findings[0].message, /1 alerta\(s\) do Dependabot.*há mais de 30 dias: GHSA-gggg-hhhh-jjjj em pacote-x/);
});

test('GitHub sem permissão ou fora do ar: tudo inconclusivo, sem achado e sem prova parcial', async () => {
  const denied = Object.fromEntries(Object.keys(goodRoutes).map((k) => [k, [403, { message: 'Forbidden' }]]));
  const { r, byId } = await run(denied);
  for (const id of IDS) {
    const c = byId(id);
    assert.equal(c.state, 'unverified', id);
    assert.equal(c.partial, null, id);
    assert.equal(c.findings.length, 0, id);
    assert.match(c.notes[0], /inconclusiva/);
  }
  assert.match(r.target.github.inconclusive, /não respondeu \(sem permissão ou limite de requisições \(403\)\)/);

  // Alertas do Dependabot desligados no repositório: inconclusivo, com o caminho para ligar (sem repetir o texto do GitHub).
  const off = (await run({ ...goodRoutes, [`/repos/${REPO}/dependabot/alerts?state=open&per_page=100`]: [403, { message: 'Dependabot alerts are disabled for this repository.' }] })).byId('CORE-053');
  assert.equal(off.state, 'unverified');
  assert.equal(off.partial, null);
  assert.match(off.notes[0], /estão desligados neste repositório: ligue em Settings/);
  assert.doesNotMatch(off.notes[0], /are disabled/);

  // Protegida pela regra clássica, mas sem leitura do detalhe: não dá para afirmar que falta PR.
  const classicOnly = { ...goodRoutes, [`/repos/${REPO}/rules/branches/main`]: [200, []] };
  const c = (await run(classicOnly)).byId('CORE-014');
  assert.equal(c.state, 'unverified');
  assert.equal(c.findings.length, 0);
  assert.match(c.notes[0], /detalhe da proteção não pôde ser lido/);

  // Erro de rede: inconclusivo, e a mensagem não leva o token.
  const root = makeProject({ '.lastro/profile.json': profileJson({}) });
  try {
    const boom = await runCheck({ root, now: NOW, only: IDS, github: true, githubRepo: REPO, env: { LASTRO_GITHUB_TOKEN: TOKEN }, githubFetch: async () => { throw new Error(`falhou com ${TOKEN}`); } });
    assert.ok(!JSON.stringify(boom).includes(TOKEN));
    assert.match(boom.controls[0].notes[0], /inconclusiva/);
  } finally { cleanup(root); }
});

test('repositório pelo remoto origin do Git (https e ssh); nome inválido ou outro host não vale', () => {
  const mk = (url) => makeProject({ '.git/config': `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n` });
  for (const [url, want] of [['https://github.com/dono-x/app-x.git', 'dono-x/app-x'], ['git@github.com:dono-x/app.x.git', 'dono-x/app.x'], ['https://gitlab.com/dono-x/app-x.git', null], ['https://github.com/dono x/app', null]]) {
    const root = mk(url);
    try { assert.equal(G.repoFromGit(root), want, url); } finally { cleanup(root); }
  }
});
