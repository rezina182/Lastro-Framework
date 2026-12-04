'use strict';

// Prova assistida no código para três controles manuais: UP-002 (upload sem limite), WEB-015 (redirecionamento
// aberto) e CORE-036 (SSRF). Achou: o controle falha com prova de máquina. Não achou: só nota, nunca verificado.

const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/assist');
const { runCheck } = require('../src/engine');
const { makeProject, profileJson, cleanup } = require('./helpers');

const ctxOf = (files) => ({ files: Object.keys(files), read: (f) => files[f] });
const NOW = new Date('2026-12-04T12:00:00Z');

test('WEB-015: redirecionamento com destino da requisição, direto ou por variável, é achado médio', () => {
  const r = A.openRedirect(ctxOf({
    'src/auth.js': [
      "app.get('/sair', (req, res) => res.redirect(req.query.next));",
      "app.post('/entrar', (req, res) => {",
      '  const { returnTo } = req.body;',
      '  res.redirect(returnTo);',
      '});',
    ].join('\n'),
    'public/app.js': "const p = new URLSearchParams(location.search);\nwindow.location.href = p.get('url');\nlocation.assign(searchParams.get('next'));\n",
  }));
  assert.equal(r.findings.length, 2);
  const auth = r.findings.find((f) => f.location.startsWith('src/auth.js'));
  assert.equal(auth.severity, 'medium');
  assert.equal(auth.location, 'src/auth.js:1');
  assert.match(auth.message, /linha\(s\) 1, 4/);
  assert.ok(r.findings.some((f) => f.location === 'public/app.js:3'), 'no navegador, searchParams.get também conta');
});

test('WEB-015: destino fixo, conferido ou justificado não é achado; a conferência vira só nota', () => {
  const clean = A.openRedirect(ctxOf({
    'src/a.js': "res.redirect('/painel');\nres.redirect(`/pedidos/${req.params.id}`);\nres.redirect(301, '/novo');\n",
  }));
  assert.equal(clean.findings.length, 0);
  assert.match(clean.notes[0], /nenhum dado da requisição levado direto ao destino/);
  const checked = A.openRedirect(ctxOf({
    'src/b.js': "const next = req.query.next;\nif (!next.startsWith('/') || next.startsWith('//')) return res.redirect('/');\nres.redirect(next);\n",
    'src/c.js': "const alvo = req.query.alvo;\nres.redirect(destinoSeguro(alvo));\nres.redirect(req.query.x); // lastro-ignore open-redirect: só aceita ids conferidos no middleware\n",
  }));
  assert.equal(checked.findings.length, 0);
  assert.ok(checked.notes.some((n) => /src\/b\.js .*conferência/.test(n)));
});

test('CORE-036: o servidor busca URL da requisição (fetch, axios, requests) é achado alto; caminho com id não é', () => {
  const r = A.ssrf(ctxOf({
    'src/preview.js': "app.post('/preview', async (req, res) => {\n  const url = req.body.url;\n  const page = await fetch(url);\n  res.send(await page.text());\n});\n",
    'src/hook.js': "const r = await axios.get(req.query.callback);\n",
    'api/importar.py': "import requests\ndef importar():\n    alvo = request.args.get('alvo')\n    return requests.get(alvo).text\n",
    'app/api/proxy/route.ts': "export async function GET(req) {\n  const u = req.nextUrl.searchParams.get('u');\n  return fetch(u);\n}\n",
    'src/ok.js': "const r = await fetch(`https://api.exemplo.test/pedidos/${req.params.id}`);\nconst s = await fetch(process.env.API_URL);\n",
    'components/Busca.jsx': "const q = searchParams.get('q');\nfetch(q);\n",
  }));
  const where = r.findings.map((f) => f.location).sort();
  assert.deepEqual(where, ['api/importar.py:4', 'app/api/proxy/route.ts:3', 'src/hook.js:1', 'src/preview.js:3']);
  assert.ok(r.findings.every((f) => f.severity === 'high' && /169\.254\.169\.254/.test(f.message)));
});

test('CORE-036: URL conferida contra lista permitida vira nota, não achado', () => {
  const r = A.ssrf(ctxOf({
    'src/preview.js': "const url = req.body.url;\nconst host = new URL(url).hostname;\nif (!PERMITIDOS.has(host)) throw new Error('destino');\nawait fetch(url);\n",
  }));
  assert.equal(r.findings.length, 0);
  assert.match(r.notes[0], /conferência/);
});

test('UP-002: multer, busboy e express-fileupload sem limits.fileSize são achado; com limite, só nota', () => {
  const bad = A.uploadLimits(ctxOf({
    'src/upload.js': "const multer = require('multer');\nconst upload = multer({ dest: 'uploads/' });\nconst mem = multer();\n",
    'src/bb.js': "import busboy from 'busboy';\nconst bb = busboy({ headers: req.headers });\n",
    'app.py': "from flask import request\nf = request.files['arquivo']\n",
  }));
  assert.deepEqual(bad.findings.map((f) => f.location).sort(), ['app.py:2', 'src/bb.js:2', 'src/upload.js:2']);
  assert.match(bad.findings.find((f) => f.location === 'src/upload.js:2').message, /linha\(s\) 2, 3/);
  const good = A.uploadLimits(ctxOf({
    'src/upload.js': "const multer = require('multer');\nconst upload = multer({\n  dest: 'uploads/',\n  limits: { fileSize: 5 * 1024 * 1024, files: 1 },\n});\n",
    'app.py': "app.config['MAX_CONTENT_LENGTH'] = 5 * 1024 * 1024\nf = request.files['arquivo']\n",
  }));
  assert.equal(good.findings.length, 0);
  assert.match(good.notes[0], /dimensão máxima das imagens/);
  // Sem biblioteca de upload, nada a testar.
  assert.equal(A.uploadLimits(ctxOf({ 'src/x.js': 'const a = 1;\n' })).tested, 0);
});

test('arquivos de teste ficam fora das três provas', () => {
  const files = { 'tests/e2e.test.js': "res.redirect(req.query.next);\nfetch(req.query.u);\nconst multer = require('multer'); multer();\n" };
  for (const fn of [A.openRedirect, A.ssrf, A.uploadLimits]) assert.equal(fn(ctxOf(files)).findings.length, 0);
});

test('motor: a prova assistida reprova o controle manual com prova de máquina; sem achado, fica sem prova com a nota', async () => {
  const root = makeProject({
    '.lastro/profile.json': profileJson({ webApp: true, uploads: true }),
    'src/app.js': "const multer = require('multer');\nconst up = multer({ dest: 'u/' });\napp.get('/sair', (req, res) => res.redirect(req.query.next));\napp.post('/p', async (req, res) => res.send(await fetch(req.body.url)));\n",
  });
  try {
    const r = await runCheck({ root, now: NOW, only: ['UP-002', 'WEB-015', 'CORE-036'] });
    for (const id of ['UP-002', 'WEB-015', 'CORE-036']) {
      const c = r.controls.find((x) => x.id === id);
      assert.equal(c.state, 'failed', id);
      assert.equal(c.findings[0].location.split(':')[0], 'src/app.js', id);
    }
  } finally { cleanup(root); }
  const ok = makeProject({
    '.lastro/profile.json': profileJson({ webApp: true, uploads: true }),
    'src/app.js': "const multer = require('multer');\nconst up = multer({ limits: { fileSize: 1000000 } });\napp.get('/sair', (req, res) => res.redirect('/'));\napp.post('/p', async (req, res) => res.send(await fetch(process.env.API)));\n",
  });
  try {
    const r = await runCheck({ root: ok, now: NOW, only: ['UP-002', 'WEB-015', 'CORE-036'] });
    for (const id of ['UP-002', 'WEB-015', 'CORE-036']) {
      const c = r.controls.find((x) => x.id === id);
      assert.equal(c.state, 'unverified', `${id}: passar não verifica o controle manual`);
      assert.ok(c.notes.some((n) => n.startsWith(A.NOTE)), id);
    }
  } finally { cleanup(ok); }
});

// --- WEB-015 em execução: só GET, sem seguir o redirecionamento -----------------------------------------

/** Aplicação simulada: guarda as requisições e responde pela função dada. */
const fakeHttp = (respond) => {
  const calls = [];
  return { calls, ctx: { url: 'http://127.0.0.1:1', files: [], read: () => null, fetch: async (p, o = {}) => { calls.push({ p, o }); return { ok: true, ...respond(new URL(p, 'http://app.local/')) }; } } };
};
const PROFILE = { redirectProbes: [{ path: '/entrar', param: 'next' }] };

test('WEB-015 em execução: Location para o host de teste, com URL, "//" ou "/\\", é achado médio', async () => {
  for (const make of [(n) => n, (n) => n.replace(/^https:/, ''), (n) => n.replace(/^https:\/\//, '/\\')]) {
    const { ctx, calls } = fakeHttp((u) => ({ status: 302, headers: { location: make(u.searchParams.get('next')) }, body: '' }));
    const r = await A.redirectProbe(ctx, PROFILE);
    assert.equal(r.findings.length, 1);
    assert.equal(r.findings[0].severity, 'medium');
    assert.match(r.findings[0].message, /leva para fora da aplicação/);
    assert.ok(calls.every((c) => !c.o.method && !c.o.maxRedirects), 'só GET e sem seguir redirecionamento');
    assert.ok(calls.every((c) => c.p.startsWith('/entrar?next=')), 'nunca pede outro host');
  }
});

test('WEB-015 em execução: redirecionamento pelo corpo da página também conta', async () => {
  const { ctx } = fakeHttp((u) => ({ status: 200, headers: {}, body: `<meta http-equiv="refresh" content="0; url=${u.searchParams.get('next')}">` }));
  assert.equal((await A.redirectProbe(ctx, PROFILE)).findings.length, 1);
});

test('WEB-015 em execução: destino interno, 404 ou rota que ignora o parâmetro viram só nota', async () => {
  for (const respond of [() => ({ status: 302, headers: { location: '/' }, body: '' }), () => ({ status: 404, headers: {}, body: 'não' }), () => ({ status: 200, headers: {}, body: '<p>Entrar</p>' })]) {
    const { ctx, calls } = fakeHttp(respond);
    const r = await A.redirectProbe(ctx, PROFILE);
    assert.equal(r.findings.length, 0);
    assert.equal(calls.length, 3, 'três formatos de destino');
    assert.match(r.notes[0], /recusaram destino externo/);
  }
  // Sem rota declarada nem login no perfil: nada a testar, e a nota diz como declarar.
  const { ctx, calls } = fakeHttp(() => ({ status: 200, headers: {}, body: '' }));
  const none = await A.redirectProbe(ctx, {});
  assert.equal(calls.length, 0);
  assert.match(none.notes[0], /profile\.redirectProbes/);
  // Com só o login no perfil, testa os parâmetros mais comuns nele.
  const viaLogin = fakeHttp(() => ({ status: 200, headers: {}, body: '' }));
  await A.redirectProbe(viaLogin.ctx, { paths: { login: '/login' } });
  assert.deepEqual([...new Set(viaLogin.calls.map((c) => c.p.split('=')[0]))], ['/login?next', '/login?redirect', '/login?returnTo']);
});

test('perfil: redirectProbes valida caminho e parâmetro', () => {
  const { validateProfile } = require('../src/schema');
  const base = JSON.parse(profileJson({ webApp: true }));
  assert.deepEqual(validateProfile({ ...base, redirectProbes: [{ path: '/entrar', param: 'next' }] }), []);
  for (const bad of [[{ path: 'entrar', param: 'next' }], [{ path: '//x', param: 'next' }], [{ path: '/a/../b', param: 'next' }], [{ path: '/e', param: 'a b' }], [{ path: '/e' }], [{ path: '/e', param: 'n', extra: 1 }], 'x']) {
    assert.ok(validateProfile({ ...base, redirectProbes: bad }).length > 0, JSON.stringify(bad));
  }
});

// --- LLM-005: limite de tokens nas chamadas ao modelo ---------------------------------------------------------

test('LLM-005: chamada ao modelo sem limite de tokens em JS e Python é achado médio, com as linhas', () => {
  const bad = A.llmLimits(ctxOf({
    'src/chat.js': "const OpenAI = require('openai');\nconst client = new OpenAI();\nconst r = await client.chat.completions.create({ model: m, messages });\nconst s = await client.responses.create({ model: m, input });\n",
    'src/gen.ts': "import { generateText } from 'ai';\nconst { text } = await generateText({ model, prompt });\n",
    'app.py': "from openai import OpenAI\nclient = OpenAI()\nr = client.chat.completions.create(model=m, messages=msgs)\n",
  }));
  assert.equal(bad.tested, 3);
  assert.deepEqual(bad.findings.map((f) => f.location).sort(), ['app.py:3', 'src/chat.js:3', 'src/gen.ts:2']);
  assert.ok(bad.findings.every((f) => f.severity === 'medium'));
  assert.match(bad.findings.find((f) => f.location === 'src/chat.js:3').message, /linha\(s\) 3, 4/);
});

test('LLM-005: limite na chamada ou em opções do arquivo passa com nota; sem SDK ou com justificativa não é achado', () => {
  const good = A.llmLimits(ctxOf({
    'src/chat.js': "const OpenAI = require('openai');\nconst r = await client.chat.completions.create({ model: m, messages, max_tokens: 500 });\n",
    'src/claude.mjs': "import Anthropic from '@anthropic-ai/sdk';\nconst OPCOES = { maxTokens: 800 };\nconst r = await client.messages.create({ ...OPCOES, model });\n",
    'app.py': "import anthropic\nr = client.messages.create(model=m, max_tokens=1024, messages=msgs)\n",
  }));
  assert.equal(good.tested, 3);
  assert.equal(good.findings.length, 0, JSON.stringify(good.findings));
  assert.match(good.notes[0], /cota por usuário/);
  // Um método com o mesmo nome, sem SDK de modelo importado, não é chamada ao modelo.
  assert.equal(A.llmLimits(ctxOf({ 'src/x.js': "const db = require('./db');\ndb.messages.create({ texto });\n" })).tested, 0);
  const sup = A.llmLimits(ctxOf({ 'src/x.js': "const OpenAI = require('openai');\nawait c.chat.completions.create({ model }); // lastro-ignore llm-limit: resposta de uma palavra, modelo pequeno\n" }));
  assert.equal(sup.findings.length, 0);
});

test('pacote llm: só se aplica com llmFeatures; perfil antigo sem a flag é aceito, com aviso que cita o SDK achado', async () => {
  const { validateProfile } = require('../src/schema');
  const base = JSON.parse(profileJson({ webApp: true }));
  delete base.flags.llmFeatures;
  assert.deepEqual(validateProfile(base), [], 'perfil antigo, sem a flag nova, continua válido');
  assert.ok(validateProfile({ ...base, flags: { ...base.flags, llmFeatures: 'sim' } }).length > 0);
  const code = { 'package.json': '{"name":"x","dependencies":{"openai":"4.0.0"}}', 'src/chat.js': "const OpenAI = require('openai');\nawait c.chat.completions.create({ model, messages });\n" };
  let root = makeProject({ '.lastro/profile.json': JSON.stringify(base), ...code });
  try {
    const r = await runCheck({ root, now: NOW });
    assert.ok(r.warnings.some((w) => /não tem a flag llmFeatures.*openai/.test(w)), JSON.stringify(r.warnings));
    assert.ok(r.controls.filter((c) => c.pack === 'llm').every((c) => c.state === 'not_applicable'));
  } finally { cleanup(root); }
  root = makeProject({ '.lastro/profile.json': profileJson({ webApp: true, llmFeatures: true }), ...code });
  try {
    const r = await runCheck({ root, now: NOW });
    const c5 = r.controls.find((c) => c.id === 'LLM-005');
    assert.equal(c5.state, 'failed', 'achado da prova assistida é prova de máquina');
    assert.match(c5.findings[0].location, /^src\/chat\.js:2$/);
    assert.ok(r.controls.filter((c) => c.pack === 'llm' && c.id !== 'LLM-005').every((c) => c.state === 'unverified'));
    assert.ok(!r.warnings.some((w) => /llmFeatures/.test(w)));
  } finally { cleanup(root); }
});

// --- Detectores no código: cifra fraca (CORE-045), segredo no log (CORE-028, PII-003), TLS desligado (CORE-049) --

test('CORE-045: DES, RC4, ECB e createCipher são achado; AES-GCM, comentário e justificativa não', () => {
  const bad = A.weakCiphers(ctxOf({
    'src/cifra.js': "const crypto = require('crypto');\nconst c = crypto.createCipheriv('aes-128-ecb', key, null);\nconst d = crypto.createCipheriv('des-ede3-cbc', key, iv);\nconst e = crypto.createCipher('aes192', senha);\n",
    'app.py': 'from Crypto.Cipher import AES, ARC4\nc = AES.new(key, AES.MODE_ECB)\nr = ARC4.new(key)\n',
  }));
  assert.deepEqual(bad.findings.map((f) => f.location).sort(), ['app.py:2', 'src/cifra.js:2']);
  assert.match(bad.findings.find((f) => f.location === 'src/cifra.js:2').message, /linha\(s\) 2, 3, 4/);
  assert.ok(bad.findings.every((f) => f.severity === 'medium'));
  const good = A.weakCiphers(ctxOf({
    'src/cifra.js': "const crypto = require('crypto');\n// nunca use createCipheriv('des-cbc', ...)\nconst aviso = 'troque o createCipher (sem IV) por createCipheriv';\nconst c = crypto.createCipheriv('aes-256-gcm', key, iv);\nconst x = crypto.createCipheriv('bf-cbc', k, iv); // lastro-ignore weak-cipher: leitura de arquivo legado, só decifra\n",
  }));
  assert.equal(good.findings.length, 0, JSON.stringify(good.findings));
  assert.match(good.notes[0], /proteção de integridade/);
  assert.equal(A.weakCiphers(ctxOf({ 'src/x.js': 'const a = 1;\n' })).tested, 0);
});

test('CORE-028: senha, token, corpo ou cabeçalhos inteiros no log são achado; mensagem com a palavra, tamanho e máscara não', () => {
  const bad = A.sensitiveLogs(ctxOf({
    'src/login.js': "console.log('login', req.body);\nlogger.info({ email, senha });\nconsole.error('falhou', token);\n",
    'app.py': "import logging\nlogging.info('headers %s', request_token)\n",
  }));
  assert.deepEqual(bad.findings.map((f) => f.location).sort(), ['app.py:2', 'src/login.js:1']);
  assert.match(bad.findings.find((f) => f.location === 'src/login.js:1').message, /linha\(s\) 1, 2, 3/);
  const good = A.sensitiveLogs(ctxOf({
    'src/login.js': "console.log('senha incorreta para o usuário', userId);\nlogger.info('token renovado', { tamanho: token.length });\nconsole.log(mask(token));\nconsole.log('pedido', req.body.id);\n",
  }));
  assert.equal(good.findings.length, 0, JSON.stringify(good.findings));
  assert.match(good.notes[0], /escape de quebras de linha/);
});

test('CORE-049: sslmode=disable e ssl: false no cliente do banco são achado; TLS ligado e arquivo sem banco não', () => {
  const bad = A.plaintextServices(ctxOf({
    'src/db.js': "const { Pool } = require('pg');\nconst pool = new Pool({ connectionString: 'postgres://app@db:5432/app?sslmode=disable' });\nconst outro = new Pool({ host: 'db', ssl: false });\n",
  }));
  assert.equal(bad.findings.length, 1);
  assert.match(bad.findings[0].message, /linha\(s\) 2, 3/);
  const good = A.plaintextServices(ctxOf({
    'src/db.js': "const { Pool } = require('pg');\nconst pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { ca: process.env.DB_CA } });\n",
    'src/ui.js': "const opcoes = { tls: false };\n",
  }));
  assert.equal(good.findings.length, 0);
  assert.equal(good.tested, 1, 'só o arquivo que fala com o banco conta');
});

test('motor: os três detectores derrubam o controle manual com prova de máquina; PII-003 só com dado pessoal', async () => {
  const code = {
    'src/cifra.js': "const crypto = require('crypto');\nconst c = crypto.createCipheriv('aes-128-ecb', key, null);\n",
    'src/login.js': "console.log('login', req.body);\n",
    'src/db.js': "const { Pool } = require('pg');\nconst pool = new Pool({ ssl: false });\n",
  };
  for (const [flags, pii] of [[{ webApp: true }, false], [{ webApp: true, personalData: true }, true]]) {
    const root = makeProject({ '.lastro/profile.json': profileJson(flags), ...code });
    try {
      const r = await runCheck({ root, now: NOW });
      for (const id of ['CORE-045', 'CORE-028', 'CORE-049']) {
        const c = r.controls.find((x) => x.id === id);
        assert.equal(c.state, 'failed', id);
        assert.equal(c.evidence.source, 'verifier-repo', id);
      }
      const p = r.controls.find((x) => x.id === 'PII-003');
      assert.equal(!!p && p.state === 'failed', pii);
    } finally { cleanup(root); }
  }
});
