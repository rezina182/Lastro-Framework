'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { formatPrComment, postPrComment, cell, MARKER } = require('../src/prcomment');
const { makeProject, profileJson, cleanup } = require('./helpers');

const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');
const cli = (args, cwd, env = {}) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } });

const f = (over = {}) => ({ fingerprint: 'fp', severity: 'high', message: 'Achado.', location: null, accepted: false, riskId: null, inBaseline: false, blocking: true, ...over });
const report = (controls, over = {}) => ({ verdict: 'fail', baseline: { count: 2, generatedAt: '2026-11-01T00:00:00Z' }, controls, ...over });

test('comentário: separa novo, dívida do baseline e risco aceito; bloqueante primeiro', () => {
  const md = formatPrComment(report([
    { id: 'CORE-009', title: 'XSS', severity: 'medium', state: 'failed', findings: [f({ severity: 'medium', blocking: false, message: 'innerHTML', location: 'src/a.js:3' })] },
    { id: 'CORE-006', title: 'SHA', severity: 'high', state: 'failed', findings: [f({ message: 'Action por tag', location: '.github/workflows/ci.yml:7' }), f({ inBaseline: true, blocking: false }), f({ accepted: true, riskId: 'RISK-0001', blocking: false })] },
    { id: 'AUTH-027', title: 'Objeto', severity: 'critical', state: 'unverified', findings: [] },
    { id: 'CORE-011', title: 'SECURITY.md', severity: 'medium', state: 'verified', findings: [] },
  ]));
  assert.ok(md.startsWith(MARKER));
  assert.match(md, /## LASTRO: FALHA/);
  assert.match(md, /1 achado\(s\) novo\(s\) de gravidade alta ou crítica bloqueiam/);
  assert.match(md, /baseline de 2 achado\(s\), gravado em 2026-11-01/);
  assert.match(md, /### Novos desde o baseline \(2\)/);
  const rows = md.split('\n').filter((l) => /^\| (bloqueia)? \|/.test(l));
  assert.equal(rows.length, 2);
  assert.match(rows[0], /^\| bloqueia \| alta \| CORE-006 \|/, 'o bloqueante vem primeiro');
  assert.match(rows[1], /\| média \| CORE-009 \| src\/a\.js:3 \|/);
  assert.match(md, /Dívida conhecida \(no baseline, não bloqueia\): 1/);
  assert.match(md, /Com risco aceito vigente: 1/);
  assert.match(md, /sem prova: 1 \(AUTH-027\)/);
});

test('comentário: sem baseline diz que tudo é novo; aprovado e incompleto têm a frase certa', () => {
  const none = formatPrComment(report([], { verdict: 'pass', baseline: null }));
  assert.match(none, /## LASTRO: APROVADO/);
  assert.match(none, /Sem baseline/);
  assert.match(none, /Nenhum achado novo\./);
  assert.match(formatPrComment(report([], { verdict: 'incomplete' })), /há controle alto ou crítico sem prova/);
  assert.throws(() => formatPrComment({}), /relatório inválido/);
});

test('comentário: texto do repositório não vira menção, HTML, link de issue nem quebra a tabela', () => {
  const evil = '@time-seguranca veja #12 <img src=x onerror=alert(1)> | coluna `code` [link](https://x.test)\nlinha';
  const md = formatPrComment(report([{ id: 'CORE-009', title: 'x', severity: 'high', state: 'failed', findings: [f({ message: evil, location: 'a|b.js' })] }]));
  const row = md.split('\n').find((l) => l.includes('CORE-009'));
  assert.ok(!/@time/.test(row) && row.includes('&#64;time'));
  assert.ok(!row.includes('<img') && row.includes('&lt;img'));
  assert.ok(!/#12/.test(row) && row.includes('&#35;12'));
  assert.ok(row.includes('\\[link\\]') && !/(?<!\\)\[link/.test(row), 'link vira texto');
  assert.equal(row.split(/(?<!\\)\|/).length, 7, 'barra vertical escapada não cria coluna');
  assert.ok(!md.includes('\nlinha'), 'a quebra de linha do texto não sai da célula');
  assert.equal(cell('x'.repeat(400)).length, 300);
});

test('comentário: lista longa é cortada com aviso', () => {
  const many = Array.from({ length: 45 }, (_, i) => f({ fingerprint: `fp${i}`, message: `m${i}`, blocking: false, severity: 'low' }));
  const md = formatPrComment(report([{ id: 'CORE-009', title: 'x', severity: 'low', state: 'failed', findings: many }], { verdict: 'pass' }));
  assert.match(md, /E mais 15 achado\(s\)/);
});

/** API simulada que guarda as chamadas. */
function fakeApi(comments = [], status = {}) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, method: init.method, auth: init.headers.authorization, redirect: init.redirect, body: init.body ? JSON.parse(init.body) : null });
    const key = `${init.method} ${url.replace('https://api.github.com', '').split('?')[0]}`;
    const code = status[key] || 200;
    const json = init.method === 'GET' ? comments : { id: 99 };
    return { status: code, json: async () => json };
  };
  return { impl, calls };
}

test('envio: cria o comentário quando não há um do LASTRO, e atualiza o que já existe', async () => {
  const body = `${MARKER}\n## LASTRO: APROVADO\n`;
  const token = ['tok', 'falso', 'pr'].join('-');
  const a = fakeApi([{ id: 1, body: 'outro comentário', user: { type: 'User' } }, { id: 2, body: `${MARKER}\nde uma pessoa`, user: { type: 'User' } }]);
  assert.deepEqual(await postPrComment({ repo: 'dono-x/app-x', pr: 7, body, token, fetchImpl: a.impl }), { action: 'created', id: 99 });
  assert.equal(a.calls[1].method, 'POST');
  assert.match(a.calls[1].url, /\/repos\/dono-x\/app-x\/issues\/7\/comments$/);
  assert.ok(a.calls.every((c) => c.url.startsWith('https://api.github.com/') && c.redirect === 'manual' && c.auth === `Bearer ${token}`));

  const b = fakeApi([{ id: 55, body: `${MARKER}\nantigo`, user: { type: 'Bot' } }]);
  assert.deepEqual(await postPrComment({ repo: 'dono-x/app-x', pr: '7', body, token, fetchImpl: b.impl }), { action: 'updated', id: 99 });
  assert.equal(b.calls[1].method, 'PATCH');
  assert.match(b.calls[1].url, /\/issues\/comments\/55$/);
  assert.equal(b.calls[1].body.body, body);
});

test('envio: entradas inválidas são recusadas antes da rede; erro da API não leva o token', async () => {
  const body = `${MARKER}\nx`;
  const token = ['tok', 'falso', 'pr'].join('-');
  const a = fakeApi();
  for (const bad of [{ repo: 'x', pr: 1 }, { repo: 'a/b', pr: '0' }, { repo: 'a/b', pr: '1; rm' }, { repo: '../a/b', pr: 1 }]) {
    await assert.rejects(postPrComment({ ...bad, body, token, fetchImpl: a.impl }));
  }
  await assert.rejects(postPrComment({ repo: 'a/b', pr: 1, body, token: '', fetchImpl: a.impl }), /sem token/);
  await assert.rejects(postPrComment({ repo: 'a/b', pr: 1, body: 'sem marcador', token, fetchImpl: a.impl }), /marcador/);
  assert.equal(a.calls.length, 0, 'nenhuma chamada com entrada inválida');

  const denied = fakeApi([], { 'GET /repos/a/b/issues/1/comments': 403 });
  await assert.rejects(postPrComment({ repo: 'a/b', pr: 1, body, token, fetchImpl: denied.impl }), (e) => /403/.test(e.message) && /fork/.test(e.message) && !e.message.includes(token));
  await assert.rejects(postPrComment({ repo: 'a/b', pr: 1, body, token, fetchImpl: async () => { throw new Error(`rede caiu ${token}`); } }), (e) => /falha de rede/.test(e.message) && !e.message.includes(token));
});

test('CLI: check --pr-comment grava o Markdown; pr-comment sem argumentos ou sem token dá 3', () => {
  const root = makeProject({ '.lastro/profile.json': profileJson({ aiCodingAgents: true }) });
  try {
    const out = path.join(root, 'saida', 'c.md');
    const r = cli(['check', '--allow-incomplete', '--pr-comment', out], root);
    assert.ok([0, 1].includes(r.status), r.stderr);
    const md = fs.readFileSync(out, 'utf8');
    assert.ok(md.startsWith(MARKER));
    assert.match(md, /## LASTRO: /);
    assert.equal(cli(['check', '--pr-comment'], root).status, 3);
    assert.equal(cli(['pr-comment'], root).status, 3);
    const noTok = cli(['pr-comment', '--file', out, '--repo', 'dono-x/app-x', '--pr', '3'], root, { GITHUB_TOKEN: '' });
    assert.equal(noTok.status, 3);
    assert.match(noTok.stderr, /sem token/);
  } finally { cleanup(root); }
});
