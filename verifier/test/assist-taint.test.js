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
