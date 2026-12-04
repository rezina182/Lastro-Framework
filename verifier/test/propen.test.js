'use strict';

// lastro pr-open: abre o PR da branch de trabalho pela API do GitHub. Nunca a partir da branch principal, nunca faz
// merge, devolve o PR existente em vez de abrir outro, e o token nunca aparece em mensagem. Sem rede: API simulada.

const test = require('node:test');
const assert = require('node:assert/strict');
const { openPr, validatePr } = require('../src/propen');

const TOKEN = ['valor', 'falso', 'pr', 'open'].join('-');
const OK = { repo: 'dono-x/app-x', head: 'lastro/detectores', base: 'main', title: 'Detectores', body: '## O que muda\n\nTexto.' };

function fakeApi(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.authorization, body: init.body ? JSON.parse(init.body) : null, redirect: init.redirect });
    const key = `${init.method} ${url.replace('https://api.github.com', '')}`;
    const [status, body] = routes[key] || [404, { message: 'Not Found' }];
    return { status, json: async () => body };
  };
  return { impl, calls };
}
const LIST = 'GET /repos/dono-x/app-x/pulls?state=open&head=dono-x%3Alastro%2Fdetectores&per_page=5';

test('pr-open: abre o PR com título, branch e descrição, sem permitir edição por terceiros, e só com POST em /pulls', async () => {
  const api = fakeApi({ [LIST]: [200, []], 'POST /repos/dono-x/app-x/pulls': [201, { number: 31, html_url: 'https://github.com/dono-x/app-x/pull/31' }] });
  const pr = await openPr({ ...OK, token: TOKEN, fetchImpl: api.impl });
  assert.deepEqual(pr, { number: 31, url: 'https://github.com/dono-x/app-x/pull/31', existed: false });
  const post = api.calls.find((c) => c.method === 'POST');
  assert.deepEqual(post.body, { title: 'Detectores', head: 'lastro/detectores', base: 'main', body: OK.body, maintainer_can_modify: false });
  assert.ok(api.calls.every((c) => c.auth === `Bearer ${TOKEN}` && c.redirect === 'manual'));
  assert.ok(!api.calls.some((c) => /merge|reviews/.test(c.url)), 'nunca mescla nem aprova');
});

test('pr-open: PR já aberto da mesma branch é devolvido, sem abrir outro', async () => {
  const api = fakeApi({ [LIST]: [200, [{ number: 30, html_url: 'https://github.com/dono-x/app-x/pull/30' }]] });
  const pr = await openPr({ ...OK, token: TOKEN, fetchImpl: api.impl });
  assert.equal(pr.existed, true);
  assert.equal(pr.number, 30);
  assert.ok(!api.calls.some((c) => c.method === 'POST'));
});

test('pr-open: branch principal, mesma branch, dados inválidos, sem token e erro da API são recusados sem vazar o token', async () => {
  for (const bad of [{ head: 'main' }, { head: 'release/2' }, { head: 'lastro/x', base: 'lastro/x' }, { head: '../x' }, { title: '' }, { body: '' }, { repo: 'sem-barra' }]) {
    assert.ok(validatePr({ ...OK, ...bad }).length > 0, JSON.stringify(bad));
    await assert.rejects(openPr({ ...OK, ...bad, token: TOKEN, fetchImpl: async () => { throw new Error('não devia chamar'); } }));
  }
  await assert.rejects(openPr({ ...OK, token: null }), /sem token/);
  const api = fakeApi({ [LIST]: [200, []], 'POST /repos/dono-x/app-x/pulls': [422, { message: 'Validation Failed' }] });
  await assert.rejects(openPr({ ...OK, token: TOKEN, fetchImpl: api.impl }), (e) => /respondeu 422/.test(e.message) && !e.message.includes(TOKEN));
  await assert.rejects(openPr({ ...OK, token: TOKEN, fetchImpl: async () => { throw new Error(`rede com ${TOKEN}`); } }), (e) => /falha de rede/.test(e.message) && !e.message.includes(TOKEN));
});
