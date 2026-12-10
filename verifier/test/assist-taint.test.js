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

// --- Antiautomação em rotas sensíveis (WEB-017) ------------------------------------------------------------------

const sens = (...list) => ({ routes: { sensitive: list.map(([method, p, file, line]) => ({ method, path: p, file, line })) } });

test('WEB-017: rota sensível sem limitador nem captcha é achado médio; com limitador ao lado, no handler ou justificada, não', () => {
  const bad = A.rateLimits(ctxOf({
    'src/conta.js': [
      "router.post('/cadastro', async (req, res) => {",
      '  await criarConta(req.body);',
      '  res.sendStatus(201);',
      '});',
      "router.post('/esqueci-senha', enviarCodigo);",
    ].join('\n'),
  }), sens(['POST', '/cadastro', 'src/conta.js', 1], ['POST', '/esqueci-senha', 'src/conta.js', 5]));
  assert.equal(bad.findings.length, 1, 'um achado por arquivo');
  assert.equal(bad.findings[0].severity, 'medium');
  assert.equal(bad.findings[0].location, 'src/conta.js:1');
  assert.match(bad.findings[0].message, /2 rota\(s\) sensível\(is\) .*POST \/cadastro \(linha 1\); POST \/esqueci-senha \(linha 5\)/);
  assert.match(bad.findings[0].message, /lastro-ignore rate-limit: motivo/);

  const good = A.rateLimits(ctxOf({
    'src/conta.js': [
      "router.post('/cadastro', limiteCadastro, async (req, res) => res.sendStatus(201));",
      "router.post('/contato', async (req, res) => {",
      '  await rateLimiter.consume(req.ip);',
      '  res.sendStatus(202);',
      '});',
      "router.post('/convite', async (req, res) => { await conferirTurnstile(req.body.token); res.sendStatus(202); });",
      '// lastro-ignore rate-limit: limitado no gateway da API (regra de 10/min por IP)',
      "router.post('/exportar', exportar);",
    ].join('\n'),
    'app.py': '@app.post("/password/reset")\n@limiter.limit("5/minute")\ndef reset():\n    return ""\n',
  }), sens(['POST', '/contato', 'src/conta.js', 2], ['POST', '/convite', 'src/conta.js', 6], ['POST', '/exportar', 'src/conta.js', 8], ['POST', '/password/reset', 'app.py', 1]));
  assert.equal(good.findings.length, 0, JSON.stringify(good.findings));
  assert.match(good.notes[0], /visto junto de 4 rota\(s\).*WEB-011/);

  // Comentário que cita o limitador não conta como limitador.
  const commented = A.rateLimits(ctxOf({ 'src/c.js': "router.post('/cadastro', criar);\n// TODO: pôr rateLimit aqui\n" }), sens(['POST', '/cadastro', 'src/c.js', 1]));
  assert.equal(commented.findings.length, 1);
  // Sem rota sensível, nada a dizer.
  assert.equal(A.rateLimits(ctxOf({ 'src/x.js': 'const a = 1;\n' }), { routes: { sensitive: [] } }).tested, 0);
});

test('WEB-017: limitador global (app.use, register, default_limits, middleware do Next, nginx) vale para todas as rotas', () => {
  const route = sens(['POST', '/cadastro', 'src/conta.js', 1]);
  const conta = { 'src/conta.js': "router.post('/cadastro', criar);\n" };
  for (const extra of [
    { 'src/app.js': "const rateLimit = require('express-rate-limit');\napp.use(rateLimit({ windowMs: 60000, max: 100 }));\n" },
    { 'src/app.js': "app.use('/api/', limiter);\n" },
    { 'src/app.js': "await fastify.register(require('@fastify/rate-limit'), { max: 100 });\n" },
    { 'app.py': 'limiter = Limiter(get_remote_address, app=app, default_limits=["200 per day"])\n' },
    { 'middleware.ts': "import { Ratelimit } from '@upstash/ratelimit';\nexport async function middleware(req) { await ratelimit.limit(ip); }\n" },
    { 'deploy/nginx.conf': 'limit_req_zone $binary_remote_addr zone=api:10m rate=10r/s;\n' },
  ]) {
    const r = A.rateLimits(ctxOf({ ...conta, ...extra }), route);
    assert.equal(r.findings.length, 0, `${Object.keys(extra)[0]}: ${JSON.stringify(r.findings)}`);
    assert.match(r.notes[0], /limitador global em /);
  }
  // Global só em comentário não vale.
  const r = A.rateLimits(ctxOf({ ...conta, 'src/app.js': '// app.use(rateLimit())\n' }), route);
  assert.equal(r.findings.length, 1);
});

test('motor: WEB-017 falha com prova de máquina na rota de cadastro sem limitador; o login fica com AUTH-016', async () => {
  const app = [
    "const express = require('express');",
    'const app = express();',
    "app.post('/login', entrar);",
    "app.post('/api/cadastro', async (req, res) => { await criar(req.body); res.sendStatus(201); });",
  ].join('\n');
  for (const [code, state] of [[app, 'failed'], [`${app}\napp.use(rateLimit({ max: 100 }));\n`, 'unverified']]) {
    const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }), 'src/app.js': code });
    try {
      const r = await runCheck({ root, now: NOW });
      const c = r.controls.find((x) => x.id === 'WEB-017');
      assert.equal(c.state, state, c.notes.join(' | '));
      if (state === 'failed') {
        assert.equal(c.evidence.source, 'verifier-repo');
        assert.match(c.findings[0].message, /POST \/api\/cadastro/);
        assert.ok(!/\/login/.test(c.findings[0].message), 'login não entra no WEB-017');
      } else assert.match(c.notes[0], /limitador global/);
    } finally { cleanup(root); }
  }
});

test('WEB-017: limitador com nome próprio (módulo, função local que responde 429, constante) conta; rota com sessão não é acusada', () => {
  const rotas = [
    "const freio = require('../seguranca/limite');",
    "const { conferirDesafio } = require('../seguranca/captcha');",
    "const limiteEnvio = rateLimit({ windowMs: 60000, limit: 3 });",
    'async function travado(res, chave) {',
    '  if (await freio.msBloqueado(chave)) { res.status(429).end(); return true; }',
    '  return false;',
    '}',
    'async function portao(req, res) {',
    '  if (await travado(res, req.ip)) return null;',
    '  return req.ip;',
    '}',
    ...Array.from({ length: 30 }, () => '// ...'),
    "router.post('/cadastro', async (req, res) => {",
    '  const ok = await portao(req, res);',
    '  if (!ok) return;',
    '  res.sendStatus(201);',
    '});',
    ...Array.from({ length: 30 }, () => '// ...'),
    "router.post('/esqueci', async (req, res) => {",
    '  await freio.registrarFalha(req.ip);',
    '  res.sendStatus(202);',
    '});',
    ...Array.from({ length: 30 }, () => '// ...'),
    "router.post('/contato', async (req, res) => { if (!(await conferirDesafio(req.body.desafio))) return res.sendStatus(400); res.sendStatus(202); });",
    ...Array.from({ length: 30 }, () => '// ...'),
    "router.post('/convite/enviar', limiteEnvio, enviar);",
  ];
  const text = rotas.join('\n');
  const at = (p) => rotas.findIndex((l) => l.includes(`'${p}'`)) + 1;
  const ok = A.rateLimits(ctxOf({ 'src/rotas.js': text }), sens(...['/cadastro', '/esqueci', '/contato', '/convite/enviar'].map((p) => ['POST', p, 'src/rotas.js', at(p)])));
  assert.equal(ok.findings.length, 0, JSON.stringify(ok.findings));
  // Sem as ajudas, as mesmas rotas são achado.
  const plain = text.replace(/^const freio.*$|^const \{ conferirDesafio \}.*$|^const limiteEnvio.*$/gm, '').replace(/res\.status\(429\)\.end\(\); /, '');
  const bad = A.rateLimits(ctxOf({ 'src/rotas.js': plain }), sens(...['/cadastro', '/esqueci', '/contato', '/convite/enviar'].map((p) => ['POST', p, 'src/rotas.js', at(p)])));
  assert.equal(bad.findings.length, 1);
  assert.match(bad.findings[0].message, /^4 rota\(s\)/);

  // Rota que só quem já entrou alcança: não é acusada, e a nota diz que não foi conferida.
  const logged = A.rateLimits(ctxOf({ 'src/rotas.js': "router.post('/senha', sessao, trocarSenha);\nrouter.post('/cadastro', criar);\n" }),
    { routes: { sensitive: [{ method: 'POST', path: '/senha', file: 'src/rotas.js', line: 1, auth: 'visivel' }, { method: 'POST', path: '/cadastro', file: 'src/rotas.js', line: 2, auth: 'publica-esperada' }] } });
  assert.equal(logged.findings.length, 1);
  assert.match(logged.findings[0].message, /POST \/cadastro/);
  assert.ok(!/\/senha/.test(logged.findings[0].message));
  const onlyLogged = A.rateLimits(ctxOf({ 'src/rotas.js': "router.post('/senha', sessao, trocarSenha);\n" }), { routes: { sensitive: [{ method: 'POST', path: '/senha', file: 'src/rotas.js', line: 1, auth: 'montagem' }] } });
  assert.equal(onlyLogged.findings.length, 0);
  assert.match(onlyLogged.notes[0], /1 rota\(s\) sensível\(is\) com sessão ou de administração não foram conferidas/);
});

test('WEB-017: rota "pública" pelo nome num roteador montado com autenticação fica com as vizinhas (não é acusada)', () => {
  const r = A.rateLimits(ctxOf({ 'src/acesso.js': "router.post('/pessoas/:id/resetar-mfa', resetar);\n" }),
    { routes: { sensitive: [{ method: 'POST', path: '/pessoas/:id/resetar-mfa', file: 'src/acesso.js', line: 1, auth: 'publica-esperada', mounted: true }] } });
  assert.equal(r.findings.length, 0);
  assert.match(r.notes[0], /não foram conferidas/);
});

// --- Eventos de segurança registrados (CORE-025) -----------------------------------------------------------------

const ev = (...list) => ({ routes: { authEvents: list.map(([method, p, file, line]) => ({ method, path: p, file, line })) } });

test('CORE-025: login e troca de senha sem registro de evento são achado médio; console.error(err) no catch não conta como registro', () => {
  const code = [
    "router.post('/login', async (req, res) => {",
    '  try {',
    '    const u = await buscar(req.body.email);',
    '    if (!u) return res.status(401).json({ erro: "inválido" });',
    '    res.json({ ok: true });',
    '  } catch (err) {',
    "    console.error('falha no login', err);",
    '    res.sendStatus(500);',
    '  }',
    '});',
    ...Array.from({ length: 45 }, () => '// ...'),
    "router.post('/senha', sessao, trocarSenha);",
  ];
  const r = A.securityEvents(ctxOf({ 'src/auth.js': code.join('\n') }), ev(['POST', '/login', 'src/auth.js', 1], ['POST', '/senha', 'src/auth.js', 56]));
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].severity, 'medium');
  assert.match(r.findings[0].message, /^2 rota\(s\) de login ou de senha sem registro de evento de segurança à vista em src\/auth\.js: POST \/login \(linha 1\); POST \/senha \(linha 56\)/);
  assert.match(r.findings[0].message, /lastro-ignore security-event: motivo/);
});

test('CORE-025: logger no handler, módulo de auditoria, função local que registra, historico.create e justificativa contam como registro', () => {
  const code = [
    "const { registrar } = require('../auditoria');",
    "const logger = require('pino')();",
    'async function falhou(req, motivo) {',
    "  logger.warn({ evento: 'login_falhou', email: req.body.email, motivo });",
    '}',
    ...Array.from({ length: 45 }, () => '// ...'),
    "router.post('/login', async (req, res) => { if (!ok) { await falhou(req, 'senha'); return res.sendStatus(401); } res.json({}); });",
    ...Array.from({ length: 45 }, () => '// ...'),
    "router.post('/esqueci', async (req, res) => { await registrar('recuperacao_pedida', req.body.email); res.sendStatus(202); });",
    ...Array.from({ length: 45 }, () => '// ...'),
    "router.post('/mfa/verificar', async (req, res) => { logger.info({ evento: 'mfa', ok }); res.json({}); });",
    ...Array.from({ length: 45 }, () => '// ...'),
    '// lastro-ignore security-event: registrado no middleware central de auditoria (src/auditoria.js)',
    "router.post('/redefinir', redefinir);",
  ];
  const at = (p) => code.findIndex((l) => l.includes(`'${p}'`)) + 1;
  const r = A.securityEvents(ctxOf({ 'src/auth.js': code.join('\n'),
    'app/api/auth/esqueci-senha/route.ts': 'export async function POST(req) {\n  await prisma.historico.create({ data: { acao: "esqueci_senha" } });\n  return Response.json({ ok: true });\n}\n' }),
  ev(...['/login', '/esqueci', '/mfa/verificar', '/redefinir'].map((p) => ['POST', p, 'src/auth.js', at(p)]), ['POST', '/api/auth/esqueci-senha', 'app/api/auth/esqueci-senha/route.ts', 1]));
  assert.equal(r.findings.length, 0, JSON.stringify(r.findings));
  assert.match(r.notes[0], /registro de evento de segurança visto junto de 5 rota\(s\)/);
  // Log de acesso não é evento de segurança: o achado continua e a mensagem diz por quê.
  const access = A.securityEvents(ctxOf({ 'src/app.js': "const morgan = require('morgan');\napp.use(morgan('combined'));\n", 'src/auth.js': "router.post('/login', entrar);\n" }), ev(['POST', '/login', 'src/auth.js', 1]));
  assert.equal(access.findings.length, 1);
  assert.match(access.findings[0].message, /Há log de acesso \(src\/app\.js\): ele mostra o status da resposta, mas não quem tentou/);
  assert.equal(A.securityEvents(ctxOf({ 'src/x.js': '' }), ev()).tested, 0);
});

test('motor: CORE-025 falha com prova de máquina no login sem registro e fica sem prova (com nota) quando o login registra', async () => {
  const bare = "const express = require('express');\nconst app = express();\napp.post('/api/login', async (req, res) => {\n  if (!(await conferir(req.body))) return res.status(401).json({ erro: 'inválido' });\n  res.json({ ok: true });\n});\n";
  const logged = "const express = require('express');\nconst logger = require('pino')();\nconst app = express();\napp.post('/api/login', async (req, res) => {\n  const ok = await conferir(req.body);\n  logger.warn({ evento: ok ? 'login_ok' : 'login_falhou', email: req.body.email });\n  if (!ok) return res.status(401).json({ erro: 'inválido' });\n  res.json({ ok: true });\n});\n";
  for (const [code, state] of [[bare, 'failed'], [logged, 'unverified']]) {
    const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }), 'src/app.js': code });
    try {
      const r = await runCheck({ root, now: NOW });
      const c = r.controls.find((x) => x.id === 'CORE-025');
      assert.equal(c.state, state, c.notes.join(' | '));
      if (state === 'failed') { assert.equal(c.evidence.source, 'verifier-repo'); assert.match(c.findings[0].message, /POST \/api\/login/); }
      else assert.match(c.notes[0], /registro de evento de segurança visto/);
    } finally { cleanup(root); }
  }
});

test('rota: o detector lê o handler inteiro (mesmo longo) e o handler passado pelo nome; texto entre aspas não engana a contagem', () => {
  const long = [
    "const audit = require('../audit');",
    "router.post('/mfa', async (req, res) => {",
    "  const motivo = 'parênteses ( soltos ) no texto (';",
    ...Array.from({ length: 70 }, (_, k) => `  passo${k}();`),
    "  if (!ok) { await audit.registrar({ acao: 'mfa_falhou' }); return res.sendStatus(401); }",
    '  res.json({});',
    '});',
    "router.post('/senha', sessao, trocarSenha);",
    "router.post('/esqueci', pedir);",
    'async function trocarSenha(req, res) {',
    "  await audit.registrar({ acao: 'troca_senha' });",
    '  res.sendStatus(204);',
    '}',
    'function pedir(req, res) {',
    '  res.sendStatus(202);',
    '}',
  ];
  const at = (p) => long.findIndex((l) => l.includes(`'${p}'`)) + 1;
  const r = A.securityEvents(ctxOf({ 'src/auth.js': long.join('\n') }), ev(...['/mfa', '/senha', '/esqueci'].map((p) => ['POST', p, 'src/auth.js', at(p)])));
  assert.equal(r.findings.length, 1, JSON.stringify(r.findings));
  assert.match(r.findings[0].message, /^1 rota\(s\) .*POST \/esqueci/, 'só o handler que não registra');
  // O limite de antiautomação usa a mesma leitura.
  const rl = A.rateLimits(ctxOf({ 'src/c.js': "router.post('/cadastro', criar);\nfunction criar(req, res) {\n  if (bloqueado(req.ip)) return res.status(429).end();\n  res.sendStatus(201);\n}\n" }), sens(['POST', '/cadastro', 'src/c.js', 1]));
  assert.equal(rl.findings.length, 0, JSON.stringify(rl.findings));
});

// --- Sonda em volume das rotas sensíveis (WEB-017) ---------------------------------------------------------------

const RATE_PROFILE = { rateProbes: [{ path: '/api/cadastro', body: { email: 'lastro+{rand}@invalid.test', nome: 'Teste {n}' } }] };

test('WEB-017 em volume: rota sem limite em 30 requisições é achado; o corpo muda a cada tentativa com {n} e {rand}', async () => {
  const { ctx, calls } = fakeHttp(() => ({ status: 201, body: '{"ok":true}' }));
  const r = await A.rateProbe(ctx, RATE_PROFILE);
  assert.equal(calls.length, A.RATE_ATTEMPTS);
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].severity, 'medium');
  assert.match(r.findings[0].message, /^30 requisições seguidas a POST \/api\/cadastro, do mesmo endereço, sem nenhum limite/);
  const bodies = calls.map((c) => JSON.parse(c.o.body));
  assert.equal(new Set(bodies.map((b) => b.email)).size, A.RATE_ATTEMPTS, 'um e-mail de teste novo por tentativa');
  assert.ok(bodies.every((b) => /^lastro\+[0-9a-f]{8}@invalid\.test$/.test(b.email)));
  assert.deepEqual([bodies[0].nome, bodies[29].nome], ['Teste 1', 'Teste 30']);
  assert.equal(calls[0].o.method, 'POST');
});

test('WEB-017 em volume: o limite que corta a sonda vira nota; 404, recusa antes de processar, falta de resposta e só 5xx são inconclusivos', async () => {
  let n = 0;
  const limited = fakeHttp(() => { n += 1; return n >= 6 ? { status: 429, body: 'Too Many Requests' } : { status: 201, body: '' }; });
  const r = await A.rateProbe(limited.ctx, RATE_PROFILE);
  assert.equal(limited.calls.length, 6, 'para no primeiro limite');
  assert.equal(r.findings.length, 0);
  assert.match(r.notes[0], /POST \/api\/cadastro passou a limitar depois de 6 requisição\(ões\)/);
  // Mensagem de bloqueio no corpo também conta como limite.
  const msg = await A.rateProbe(fakeHttp(() => ({ status: 200, body: 'Muitas tentativas. Aguarde.' })).ctx, RATE_PROFILE);
  assert.match(msg.notes[0], /depois de 1 requisição/);
  for (const [respond, why] of [
    [() => ({ status: 404, body: '' }), /respondeu 404: confira o caminho/],
    // Anti-robô ou corpo recusado: a função não rodou, e o limitador que só conta o pedido processado nunca seria testado.
    [() => ({ status: 400, body: '{"erro":"anti-robô"}' }), /recusou o pedido antes de processar \(HTTP 400\)/],
    [() => ({ status: 401, body: '' }), /recusou o pedido antes de processar \(HTTP 401\).*exige sessão/],
    [() => ({ status: 500, body: '' }), /as 30 respostas foram erro do servidor/],
  ]) {
    const x = await A.rateProbe(fakeHttp(respond).ctx, RATE_PROFILE);
    assert.equal(x.findings.length, 0);
    assert.equal(x.tested, 0);
    assert.match(x.notes[0], why);
  }
  let tries = 0;
  const down = { url: 'http://127.0.0.1:1', files: [], read: () => null, retryWaitMs: 0, fetch: async () => { tries += 1; return { ok: false, error: 'tempo esgotado' }; } };
  const d = await A.rateProbe(down, RATE_PROFILE);
  assert.equal(tries, 3, 'a primeira requisição ganha duas novas tentativas (staging que dorme)');
  assert.match(d.notes[0], /parou de responder na tentativa 1, também depois de 2 novas tentativas para acordar o servidor \(tempo esgotado\)/);
  // Staging que acorda na segunda tentativa: a série segue normalmente.
  let wake = 0;
  const sleepy = { url: 'http://127.0.0.1:1', files: [], read: () => null, retryWaitMs: 0, fetch: async () => { wake += 1; return wake === 1 ? { ok: false, error: 'tempo esgotado' } : wake >= 4 ? { ok: true, status: 429, body: '' } : { ok: true, status: 202, body: '' }; } };
  const s = await A.rateProbe(sleepy, RATE_PROFILE);
  assert.match(s.notes[0], /passou a limitar depois de 3 requisição/);
  // Falta de resposta no meio da série não ganha nova tentativa.
  let mid = 0;
  const midDown = { url: 'http://127.0.0.1:1', files: [], read: () => null, retryWaitMs: 0, fetch: async () => { mid += 1; return mid === 2 ? { ok: false, error: 'tempo esgotado' } : { ok: true, status: 202, body: '' }; } };
  const m = await A.rateProbe(midDown, RATE_PROFILE);
  assert.equal(mid, 2);
  assert.match(m.notes[0], /parou de responder na tentativa 2 \(tempo esgotado\)/);
  // GET vai sem corpo.
  const get = fakeHttp(() => ({ status: 429, body: '' }));
  await A.rateProbe(get.ctx, { rateProbes: [{ path: '/api/exportar', method: 'GET' }] });
  assert.equal(get.calls[0].o.method, 'GET');
  assert.equal(get.calls[0].o.body, undefined);
});

test('WEB-017 em volume: só roda com --active e com rotas declaradas; o perfil valida as rotas e o corpo', async () => {
  const { ctx, calls } = fakeHttp(() => ({ status: 201, body: '' }));
  await A.runAssists(ctx, RATE_PROFILE, { active: false, disc: { routes: { sensitive: [] } }, want: (id) => id === 'WEB-017' });
  assert.equal(calls.length, 0, 'sem --active, nenhuma requisição');
  await A.runAssists(ctx, { rateProbes: [] }, { active: true, disc: { routes: { sensitive: [] } }, want: (id) => id === 'WEB-017' });
  assert.equal(calls.length, 0, 'sem rota declarada, nenhuma requisição');
  const out = await A.runAssists(ctx, RATE_PROFILE, { active: true, disc: { routes: { sensitive: [] } }, want: (id) => id === 'WEB-017' });
  assert.equal(calls.length, A.RATE_ATTEMPTS);
  assert.equal(out['WEB-017'].source, 'verifier-http', 'achado em execução vale como prova HTTP');

  const { validateProfile } = require('../src/schema');
  const base = { schemaVersion: 1, name: 'x', flags: {} };
  assert.deepEqual(validateProfile({ ...base, ...RATE_PROFILE }).filter((e) => /rateProbes/.test(e)), []);
  const bad = [
    [{ rateProbes: Array.from({ length: 6 }, () => ({ path: '/a' })) }, /lista de até 5 itens/],
    [{ rateProbes: [{ path: 'https://outro.exemplo/api' }] }, /\.path: caminho da aplicação/],
    [{ rateProbes: [{ path: '/../admin' }] }, /\.path: caminho da aplicação/],
    [{ rateProbes: [{ path: '/a', method: 'DELETE' }] }, /\.method/],
    [{ rateProbes: [{ path: '/a', body: { senha: { aninhado: true } } }] }, /body\.senha: texto/],
    [{ rateProbes: [{ path: '/a', extra: 1 }] }, /extra/],
  ];
  for (const [p, re] of bad) assert.ok(validateProfile({ ...base, ...p }).some((e) => re.test(e)), `${re}: ${validateProfile({ ...base, ...p }).join(' | ')}`);
});

test('WEB-017: a rota que limitou em execução não é acusada pelo código (o limite pode estar no gateway); as outras continuam', async () => {
  const code = "router.post('/esqueci', pedir);\nrouter.post('/cadastro', criar);\n";
  const disc = sens(['POST', '/esqueci', 'src/auth.js', 1], ['POST', '/cadastro', 'src/auth.js', 2]);
  let n = 0;
  const { ctx } = fakeHttp(() => { n += 1; return n >= 3 ? { status: 429, body: '' } : { status: 202, body: '' }; });
  ctx.files = ['src/auth.js'];
  ctx.read = () => code;
  const out = await A.runAssists(ctx, { rateProbes: [{ path: '/api/auth/esqueci', body: { email: 'lastro+{rand}@invalid.test' } }] }, { active: true, disc, want: (id) => id === 'WEB-017' });
  const r = out['WEB-017'];
  assert.equal(r.findings.length, 1, JSON.stringify(r.findings));
  assert.match(r.findings[0].message, /POST \/cadastro/);
  assert.ok(!/esqueci/.test(r.findings[0].message), 'a rota que limitou em execução sai do achado do código');
  assert.ok(r.notes.some((x) => /\/api\/auth\/esqueci passou a limitar depois de 3/.test(x)));
  // Sem a sonda, o código acusa as duas.
  assert.match(A.rateLimits(ctx, disc).findings[0].message, /^2 rota\(s\)/);
});
