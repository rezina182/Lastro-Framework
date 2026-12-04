'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runAuthProbes, readAccounts, NOTE } = require('../src/authprobe');
const { ctxFor, makeProject, cleanup } = require('./helpers');
const { app, ACCOUNTS } = require('./authapp');

const CFG = {
  login: { path: '/login' },
  accounts: { a: { userEnv: 'T_A_USER', passwordEnv: 'T_A_PASS' }, b: { userEnv: 'T_B_USER', passwordEnv: 'T_B_PASS' } },
  protected: '/api/me',
  logout: { path: '/logout', method: 'POST' },
  objects: [{ path: '/api/orders/{id}', ids: { a: '1', b: '2' } }],
  csrf: [{ path: '/api/profile', method: 'POST', body: { nome: 'teste' } }],
};

async function probe(opt, cfg = CFG, accounts = ACCOUNTS) {
  const srv = await app(opt);
  const root = makeProject({});
  try {
    const ctx = ctxFor(root, { url: srv.url });
    ctx.retryWaitMs = 20;
    return await runAuthProbes(ctx, cfg, accounts);
  } finally {
    await srv.close();
    cleanup(root);
  }
}

const keysOf = (r, id) => r.results[id].findings.map((f) => f.key);

test('authprobe: aplicação correta passa, mas passar só vira nota (não verifica o controle)', async () => {
  const r = await probe({});
  assert.equal(r.inconclusive, null);
  for (const id of ['AUTH-027', 'WEB-013', 'AUTH-023']) {
    assert.deepEqual(r.results[id].findings, [], id);
    assert.match(r.results[id].notes[0], new RegExp(`^${NOTE} passou em \\d+ teste`), id);
    assert.match(r.results[id].notes[0], /não verifica o controle/, id);
  }
  assert.equal(r.results['AUTH-027'].tested, 3);
});

test('authprobe: acesso por objeto quebrado entre contas é crítico, nos dois sentidos', async () => {
  const r = await probe({ bola: true });
  assert.deepEqual(keysOf(r, 'AUTH-027'), ['bola:a->b:/api/orders/{id}', 'bola:b->a:/api/orders/{id}']);
  assert.ok(r.results['AUTH-027'].findings.every((f) => f.severity === 'critical'));
  assert.match(r.results['AUTH-027'].findings[0].message, /a conta a leu o objeto da conta b/);
});

test('authprobe: objeto privado legível sem login é achado alto', async () => {
  const r = await probe({ anonRead: true });
  assert.ok(keysOf(r, 'AUTH-027').includes('anon:/api/orders/{id}'));
  assert.equal(r.results['AUTH-027'].findings.find((f) => f.key.startsWith('anon:')).severity, 'high');
});

test('authprobe: CSRF só é achado quando a requisição legítima passa e a forjada também', async () => {
  const r = await probe({ csrf: true });
  assert.deepEqual(keysOf(r, 'WEB-013'), ['csrf:POST:/api/profile']);
  const bad = await probe({}, { ...CFG, csrf: [{ path: '/api/inexistente', method: 'POST', body: {} }] });
  assert.deepEqual(bad.results['WEB-013'].findings, []);
  assert.match(bad.results['WEB-013'].notes.join(' '), /inconclusiva em POST \/api\/inexistente/);
});

test('authprobe: logout que só apaga o cookie é achado (replay do cookie antigo)', async () => {
  const r = await probe({ logoutBug: true });
  assert.deepEqual(keysOf(r, 'AUTH-023'), ['logout-replay']);
  assert.match(r.results['AUTH-023'].findings[0].message, /não é encerrada no servidor/);
});

test('authprobe: rota protegida aberta ou login recusado deixam tudo inconclusivo, sem achado', async () => {
  const open = await probe({ openProtected: true, bola: true });
  assert.match(open.inconclusive, /respondeu 2xx sem login/);
  for (const id of ['AUTH-027', 'WEB-013', 'AUTH-023']) {
    assert.deepEqual(open.results[id].findings, [], id);
    assert.match(open.results[id].notes[0], /inconclusiva/, id);
  }
  const wrong = await probe({}, CFG, { a: { user: 'alice', password: 'errada-123' }, b: ACCOUNTS.b });
  assert.match(wrong.inconclusive, /login da conta a recusado/);
  assert.doesNotMatch(JSON.stringify(wrong), /errada-123/);
});

test('authprobe: a rota protegida que cai na primeira chamada ganha uma nova tentativa; caindo duas vezes, fica inconclusiva', async () => {
  const once = await probe({ flakyProtected: 1 });
  assert.equal(once.inconclusive, null, 'na segunda tentativa respondeu, e a rodada segue');
  assert.match(once.results['AUTH-027'].notes[0], /passou em/);
  const twice = await probe({ flakyProtected: 2, bola: true });
  assert.match(twice.inconclusive, /sem resposta em 2 tentativas/);
  assert.deepEqual(twice.results['AUTH-027'].findings, [], 'inconclusiva nunca vira achado nem aprovação');
});

test('authprobe: login bloqueado pelo limitador do app (429) é inconclusivo e diz para esperar antes da próxima rodada', async () => {
  const r = await probe({ limited: true });
  assert.match(r.inconclusive, /bloqueado pelo limitador de requisições do app \(HTTP 429\): espere/);
  for (const id of ['AUTH-027', 'WEB-013']) assert.deepEqual(r.results[id].findings, [], id);
});

test('authprobe: só testa o que o perfil declara', async () => {
  const r = await probe({}, { login: CFG.login, accounts: CFG.accounts, protected: CFG.protected });
  for (const id of ['AUTH-027', 'WEB-013', 'AUTH-023']) assert.match(r.results[id].notes[0], /nada a testar/, id);
});

test('authprobe: nenhum resultado carrega cookie, senha ou usuário', async () => {
  const r = await probe({ bola: true, csrf: true, logoutBug: true });
  assert.doesNotMatch(JSON.stringify(r), /sid=|"pa"|"pb"|alice|bob/);
});

test('authprobe: as contas vêm do ambiente e só os NOMES que faltam são apontados', () => {
  const env = { T_A_USER: 'u1', T_A_PASS: 'segredo-a', T_B_USER: 'u1' };
  const r = readAccounts(CFG, env);
  assert.deepEqual(r.missing, ['T_B_PASS']);
  assert.equal(r.sameUser, true);
  assert.doesNotMatch(JSON.stringify(r.missing), /segredo-a/);
  assert.deepEqual(readAccounts(CFG, { T_A_USER: 'a', T_A_PASS: 'x', T_B_USER: 'b', T_B_PASS: 'y' }).missing, []);
});

test('authprobe: aplicação com token anti-CSRF no cabeçalho passa quando o perfil declara o token', async () => {
  const cfg = { ...CFG, csrfToken: { field: 'csrfToken', header: 'X-CSRF-Token' } };
  const r = await probe({ token: true }, cfg);
  assert.equal(r.inconclusive, null);
  for (const id of ['WEB-013', 'AUTH-023']) {
    assert.deepEqual(r.results[id].findings, [], id);
    assert.match(r.results[id].notes[0], /passou em/, id);
  }
  // Com token e o servidor aceitando origem estranha sem token, o CSRF é achado.
  const bad = await probe({ token: true, csrf: true }, cfg);
  assert.deepEqual(keysOf(bad, 'WEB-013'), ['csrf:POST:/api/profile']);
});

test('authprobe: sem declarar o token, a escrita legítima recusada fica inconclusiva e o logout recusado não vira falso positivo', async () => {
  const r = await probe({ token: true });
  assert.deepEqual(r.results['WEB-013'].findings, []);
  assert.match(r.results['WEB-013'].notes.join(' '), /declare "csrfToken"/);
  // O logout foi recusado (403), então a sessão continuar valendo é o esperado: nada de "logout-replay".
  assert.deepEqual(r.results['AUTH-023'].findings, []);
  assert.match(r.results['AUTH-023'].notes.join(' '), /inconclusiva no logout: \/logout recusou o pedido \(HTTP 403\)/);
});

test('authprobe: login que não devolve o token declarado é inconclusivo', async () => {
  const r = await probe({}, { ...CFG, csrfToken: { field: 'csrfToken', header: 'X-CSRF-Token' } });
  assert.match(r.inconclusive, /não devolveu o token anti-CSRF no campo "csrfToken"/);
});

test('authprobe: sessão sadia passa no cookie adulterado, na renovação no login e no Cache-Control', async () => {
  const r = await probe({});
  for (const id of ['AUTH-022', 'WEB-010']) {
    assert.deepEqual(r.results[id].findings, [], id);
    assert.match(r.results[id].notes[0], /passou em/, id);
  }
  assert.equal(r.results['AUTH-022'].tested, 2);
});

test('authprobe: cookie adulterado aceito é crítico; login que reaproveita o id é fixação de sessão', async () => {
  const t = await probe({ tamperBug: true });
  assert.ok(keysOf(t, 'AUTH-022').includes('session-tamper:sid'));
  assert.equal(t.results['AUTH-022'].findings[0].severity, 'critical');
  const f = await probe({ fixation: true });
  assert.deepEqual(keysOf(f, 'AUTH-022'), ['session-fixation:sid']);
  assert.match(f.results['AUTH-022'].findings[0].message, /não é renovado a cada autenticação/);
});

test('authprobe: rota autenticada sem Cache-Control: no-store é achado do WEB-010', async () => {
  const r = await probe({ cacheBug: true });
  assert.deepEqual(keysOf(r, 'WEB-010'), ['auth-cache:/api/me']);
});

test('authprobe: hash de senha na resposta autenticada é achado do CORE-056, sem configuração extra', async () => {
  const r = await probe({ leak: true });
  assert.deepEqual(keysOf(r, 'CORE-056'), ['field-leak:/api/me:senha_hash']);
  const ok = await probe({});
  assert.deepEqual(ok.results['CORE-056'].findings, []);
  assert.match(ok.results['CORE-056'].notes[0], /passou em/);
});

test('authprobe: atribuição em massa gravada reprova AUTH-028 e CORE-056; rota que filtra os campos passa', async () => {
  const cfg = { ...CFG, massAssignment: [{ path: '/api/conta', method: 'PATCH', body: { nome: 'Teste' }, read: '/api/conta' }] };
  const bad = await probe({ mass: true }, cfg);
  assert.equal(keysOf(bad, 'AUTH-028').length, 1);
  assert.match(bad.results['AUTH-028'].findings[0].message, /gravou campo\(s\) que o usuário não devia controlar: .*role/);
  assert.ok(keysOf(bad, 'CORE-056').some((k) => k.startsWith('mass-assign:')));
  const good = await probe({}, cfg);
  assert.deepEqual(good.results['AUTH-028'].findings, []);
  assert.match(good.results['AUTH-028'].notes[0], /passou em 1 teste/);
});

test('authschema: massAssignment valida método, caminho e corpo', () => {
  const { validateAuthProbes } = require('../src/authschema');
  const base = { login: CFG.login, accounts: CFG.accounts, protected: CFG.protected };
  assert.deepEqual(validateAuthProbes({ ...base, massAssignment: [{ path: '/api/conta', method: 'PATCH', body: { nome: 'x' } }] }), []);
  const errs = validateAuthProbes({ ...base, massAssignment: [{ path: 'api', method: 'GET', body: {} }] }).join(' ');
  for (const re of [/massAssignment\[0\]\.path/, /massAssignment\[0\]\.method/, /massAssignment\[0\]\.body/]) assert.match(errs, re);
});

test('authprobe: rota que recusa campos extras (validação estrita) passa; edição legítima recusada é inconclusiva', async () => {
  const cfg = { ...CFG, massAssignment: [{ path: '/api/conta', method: 'PATCH', body: { nome: 'Teste' }, read: '/api/conta' }] };
  const strict = await probe({ strict: true }, cfg);
  assert.deepEqual(strict.results['AUTH-028'].findings, []);
  assert.match(strict.results['AUTH-028'].notes.join(' '), /recusou \(HTTP 400\) a edição com campos extras/);
  const wrong = await probe({ strict: true }, { ...cfg, massAssignment: [{ ...cfg.massAssignment[0], body: { apelido: 'x' } }] });
  assert.match(wrong.results['AUTH-028'].notes.join(' '), /edição legítima foi recusada/);
});

test('authprobe: CSRF aceito com cookie SameSite=Strict é médio (defesa em profundidade); sem SameSite continua alto', async () => {
  const strict = await probe({ csrf: true, sameSite: 'Strict' });
  assert.equal(strict.results['WEB-013'].findings[0].severity, 'medium');
  assert.match(strict.results['WEB-013'].findings[0].message, /SameSite=Strict, o que já barra o envio/);
  const sem = await probe({ csrf: true });
  assert.equal(sem.results['WEB-013'].findings[0].severity, 'high');
  assert.match(sem.results['WEB-013'].findings[0].message, /não tem SameSite=Strict nem Lax/);
});

// --- Escrita entre contas (AUTH-027, BOLA na escrita) ---

const WRITES = { path: '/api/orders/{id}', ids: { a: '1', b: '2' }, writes: [{ method: 'PUT', body: { nota: 'teste-lastro' } }, { method: 'DELETE', allowDelete: true }] };
const WCFG = { ...CFG, objects: [WRITES] };

test('authprobe (escrita): aplicação que isola as contas passa em PUT e DELETE nos dois sentidos, sem achado', async () => {
  const r = await probe({}, WCFG);
  assert.deepEqual(keysOf(r, 'AUTH-027'), []);
  // GET (a->b, b->a, anônimo) + PUT (a->b, b->a) + DELETE (a->b, b->a).
  assert.equal(r.results['AUTH-027'].tested, 7);
  assert.match(r.results['AUTH-027'].notes[0], /leituras e escritas entre contas/);
  assert.match(r.results['AUTH-027'].notes[0], /não verifica o controle/);
});

test('authprobe (escrita): conta que altera ou apaga o objeto da outra é achado crítico, nos dois sentidos', async () => {
  const r = await probe({ bolaWrite: true }, WCFG);
  assert.deepEqual(keysOf(r, 'AUTH-027'), [
    'bola-write:PUT:a->b:/api/orders/{id}', 'bola-write:PUT:b->a:/api/orders/{id}',
    'bola-write:DELETE:a->b:/api/orders/{id}', 'bola-write:DELETE:b->a:/api/orders/{id}',
  ]);
  assert.ok(r.results['AUTH-027'].findings.every((f) => f.severity === 'critical'));
  // A releitura confirma o valor gravado quando a escrita chegou ao objeto.
  assert.match(r.results['AUTH-027'].findings[0].message, /a releitura mostra o valor gravado/);
});

test('authprobe (escrita): se a dona não consegue editar o próprio objeto, fica inconclusivo e a recusa entre contas não vira prova', async () => {
  const r = await probe({ writeBroken: true }, { ...WCFG, objects: [{ ...WRITES, writes: [WRITES.writes[0]] }] });
  assert.deepEqual(keysOf(r, 'AUTH-027'), []);
  assert.ok(r.results['AUTH-027'].notes.some((n) => /escrita entre contas inconclusiva em PUT .*edição legítima no próprio objeto foi recusada/.test(n)));
});

test('authprobe (escrita): sem "writes" declarado, a sonda não escreve nada (só lê)', async () => {
  const r = await probe({ bolaWrite: true }, CFG);
  assert.deepEqual(keysOf(r, 'AUTH-027'), [], 'a leitura entre contas está correta neste servidor; a escrita não foi tentada');
  assert.equal(r.results['AUTH-027'].tested, 3);
});

test('authprobe (escrita): token anti-CSRF declarado vai nas escritas legítimas e a sonda continua válida', async () => {
  const cfg = { ...WCFG, csrfToken: { field: 'csrfToken', header: 'X-CSRF-Token' } };
  const ok = await probe({ token: true }, cfg);
  assert.deepEqual(keysOf(ok, 'AUTH-027'), []);
  const bad = await probe({ token: true, bolaWrite: true }, cfg);
  assert.ok(keysOf(bad, 'AUTH-027').includes('bola-write:PUT:a->b:/api/orders/{id}'));
});

test('authschema (escrita): DELETE exige allowDelete, PUT exige corpo, e o corpo não vai em DELETE', () => {
  const { validateAuthProbes } = require('../src/authschema');
  const base = { login: CFG.login, accounts: CFG.accounts, protected: CFG.protected };
  const withWrites = (writes) => validateAuthProbes({ ...base, objects: [{ path: '/api/orders/{id}', ids: { a: '1', b: '2' }, writes }] });
  assert.deepEqual(withWrites(WRITES.writes), []);
  assert.match(withWrites([{ method: 'DELETE' }]).join(' '), /allowDelete/);
  assert.match(withWrites([{ method: 'DELETE', allowDelete: true, body: { x: 1 } }]).join(' '), /DELETE não leva corpo/);
  assert.match(withWrites([{ method: 'PUT' }]).join(' '), /exige a edição legítima/);
  assert.match(withWrites([{ method: 'GET', body: { x: 1 } }]).join(' '), /writes\[0\]\.method/);
  assert.match(withWrites([{ method: 'PUT', body: { x: 1 }, allowDelete: true }]).join(' '), /só vale para DELETE/);
  assert.match(withWrites('PUT').join(' '), /lista de até/);
});

test('authprobe (escrita): nenhum resultado carrega cookie, senha, usuário nem o corpo enviado', async () => {
  const r = await probe({ bolaWrite: true }, WCFG);
  assert.doesNotMatch(JSON.stringify(r), /sid=|"pa"|"pb"|alice|bob|teste-lastro/);
});

// --- AUTH-024: validade do cookie (sempre) e sessão parada além do prazo (só com idleTimeout) --------------

async function probeIdle(opt, cfg) {
  const srv = await app(opt);
  const root = makeProject({});
  try {
    const ctx = ctxFor(root, { url: srv.url });
    ctx.retryWaitMs = 20;
    ctx.idleMarginMs = 300;
    return await runAuthProbes(ctx, cfg, ACCOUNTS);
  } finally {
    await srv.close();
    cleanup(root);
  }
}

test('AUTH-024: a validade do cookie sempre vira nota (prova parcial), nunca achado', async () => {
  const noAge = await probe({});
  const r1 = noAge.results['AUTH-024'];
  assert.deepEqual(r1.findings, []);
  assert.equal(r1.tested, 1);
  assert.ok(r1.notes.some((n) => /não tem Max-Age nem Expires/.test(n)));
  const long = (await probe({ maxAge: 90 * 24 * 3600 })).results['AUTH-024'];
  assert.deepEqual(long.findings, [], 'cookie longo não prova que o servidor não expira a sessão');
  assert.ok(long.notes.some((n) => /vale 90 dia\(s\) \(Max-Age\)\. É uma validade longa/.test(n)));
  const short = (await probe({ maxAge: 1800 })).results['AUTH-024'];
  assert.ok(short.notes.some((n) => /vale 30 minuto\(s\)/.test(n)) && !short.notes.some((n) => /validade longa/.test(n)));
});

test('AUTH-024: sessão que continua valendo depois do prazo de inatividade é achado médio', async () => {
  const r = (await probeIdle({}, { ...CFG, idleTimeout: { seconds: 1 } })).results['AUTH-024'];
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].severity, 'medium');
  assert.match(r.findings[0].message, /ficou parada por \d+ s, mais que o prazo de inatividade declarado \(1 s\)/);
});

test('AUTH-024: servidor que encerra a sessão parada passa, e passar só vira nota', async () => {
  // O servidor encerra depois de 2,8 s parada; a sonda espera 3 s mais a margem. As outras sondas usam a conta b
  // bem antes disso, então a sessão ainda vale quando a espera começa.
  const r = (await probeIdle({ idleMs: 2800 }, { ...CFG, idleTimeout: { seconds: 3 } })).results['AUTH-024'];
  assert.deepEqual(r.findings, []);
  assert.equal(r.tested, 2, 'cookie e espera');
  assert.match(r.notes[0], /não verifica o controle/);
  assert.ok(r.notes.some((n) => /foi recusada em \/api\/me/.test(n)));
  // Sem idleTimeout no perfil, não há espera: só a nota do cookie.
  const quick = (await probe({ idleMs: 500 })).results['AUTH-024'];
  assert.equal(quick.tested, 1);
  assert.ok(!quick.notes.some((n) => /parada/.test(n)));
});

test('AUTH-024: servidor que dormiu durante a espera é acordado e testado; sem acordar, fica inconclusivo', async () => {
  // Dorme depois de 2 s sem tráfego e derruba as 2 primeiras requisições: a sonda tenta de novo e mede a sessão.
  const woke = (await probeIdle({ idleMs: 2800, coldStart: { afterMs: 2000, drops: 2 } }, { ...CFG, idleTimeout: { seconds: 3 } })).results['AUTH-024'];
  assert.deepEqual(woke.findings, []);
  assert.ok(woke.notes.some((n) => /foi recusada em \/api\/me/.test(n)), woke.notes.join(' | '));
  // Sem expiração no servidor, o achado continua aparecendo depois de acordar (a tentativa nova não esconde a falha).
  const bad = (await probeIdle({ coldStart: { afterMs: 800, drops: 1 } }, { ...CFG, idleTimeout: { seconds: 1 } })).results['AUTH-024'];
  assert.equal(bad.findings.length, 1);
  // Nunca acorda: inconclusivo, com o número de tentativas, e nunca "passou".
  const dead = (await probeIdle({ idleMs: 2800, coldStart: { afterMs: 2000, drops: 99 } }, { ...CFG, idleTimeout: { seconds: 3 } })).results['AUTH-024'];
  assert.deepEqual(dead.findings, []);
  assert.ok(dead.notes.some((n) => /inatividade inconclusiva: .* em 3 tentativas/.test(n)), dead.notes.join(' | '));
  assert.equal(dead.tested, 1, 'só a validade do cookie foi testada');
});

test('AUTH-024: o esquema aceita idleTimeout de 1 a 1800 s e recusa o resto', () => {
  const { validateAuthProbes } = require('../src/authschema');
  const base = { login: { path: '/login' }, accounts: CFG.accounts, protected: '/api/me' };
  assert.deepEqual(validateAuthProbes({ ...base, idleTimeout: { seconds: 600 } }), []);
  // 30 minutos: o prazo de inatividade do App B (lição L-B19) cabe na sonda.
  assert.deepEqual(validateAuthProbes({ ...base, idleTimeout: { seconds: 1800 } }), []);
  for (const bad of [{ seconds: 0 }, { seconds: 1801 }, { seconds: 1.5 }, { seconds: '600' }, {}, { seconds: 60, extra: 1 }, 600]) {
    assert.ok(validateAuthProbes({ ...base, idleTimeout: bad }).length > 0, JSON.stringify(bad));
  }
});
