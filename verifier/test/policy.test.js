'use strict';

// Políticas estruturadas (.lastro/policies): formato, coerência com o código, prazo, revisão no PR e o comando
// lastro politica. A política aprovada vira prova parcial, nunca verificação.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const POL = require('../src/policy');
const { runCheck } = require('../src/engine');
const { makeProject, profileJson, cleanup } = require('./helpers');

const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');
const cli = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
const NOW = new Date('2026-12-04T12:00:00Z');

const CODE = {
  'src/log.js': "const pino = require('pino');\nmodule.exports = pino();\n",
  'src/rotas.js': "app.post('/pedidos', (req, res) => { if (req.user.role !== 'gerente') return res.sendStatus(403); });\n",
  'src/cofre.js': 'const chave = process.env.CHAVE_PEDIDOS;\n',
  'src/upload.js': "const multer = require('multer');\nconst up = multer({ limits: { fileSize: 5 * 1024 * 1024 } });\n",
  'src/conta.js': 'async function apagar(id) { await db.query("DELETE FROM contas WHERE id = $1", [id]); }\nconst email = req.body.email;\n',
  'src/fila.js': "const { Queue } = require('bullmq');\nconst exportacoes = new Queue('exportacoes');\n",
  'src/entrar.js': "router.post('/api/login', entrar);\nrouter.post('/api/login/mfa', conferirTotp);\n",
  'public/entrada.html': '<p>Olá! Para jogar, guardamos só o seu apelido por 30 dias.</p>\n',
  'src/sala.js': 'const MAX_POR_IP = 40;\nconst MAX_POR_SALA = 35;\nconst MSG_POR_SEGUNDO = 5;\n',
};
const repoOf = (files) => ({ files: Object.keys(files), has: (r) => r in files, read: (r) => (r in files ? files[r] : null) });
const REPO = repoOf(CODE);

const envelope = (controle, conteudo, over = {}) => ({ controle, responsavel: 'Time do App A', atualizadaEm: '2026-11-01', revisarAte: '2027-11-01', conteudo, ...over });
const GOOD = {
  'CORE-023': { destinos: [{ nome: 'saída do contêiner', tipo: 'saida-padrao', retencaoDias: 90, arquivos: ['src/log.js'] }] },
  'CORE-040': { regras: [{ campo: 'role', regra: 'só gerente cria pedido', arquivo: 'src/rotas.js' }] },
  'CORE-043': { chaves: [{ nome: 'chave dos pedidos', uso: 'cifra o pedido', algoritmo: 'AES-256-GCM', segredo: 'CHAVE_PEDIDOS', rotacaoDias: 365, arquivo: 'src/cofre.js' }] },
  'CORE-050': { niveis: [{ nome: 'restrito', protecao: 'cifrado e só leitura pelo dono' }], dados: [{ nome: 'documento', nivel: 'Restrito' }] },
  'PII-001': { dados: [{ nome: 'email', finalidade: 'login e aviso de pedido', arquivo: 'src/conta.js' }] },
  'PII-002': { dados: [{ nome: 'conta', retencaoDias: 730, exclusao: 'src/conta.js' }] },
  'UP-004': { uploads: [{ arquivo: 'src/upload.js', tipos: ['image/png'], extensoes: ['.png'], tamanhoMaxBytes: 5242880, arquivoMalicioso: 'recusado e apagado' }] },
  'AUTH-026': { funcoes: [{ nome: 'gerente', pode: ['criar pedido'] }], arquivos: ['src/rotas.js'] },
  'CORE-054': { funcoes: [{ nome: 'exportação de relatório', defesa: 'fila', detalhe: 'vai para a fila e roda fora da requisição', arquivos: ['src/fila.js'] }] },
  'AUTH-015': { caminhos: [
    { nome: 'login', tipo: 'senha', rota: '/api/login', fatores: ['senha', 'totp'], arquivo: 'src/entrar.js' },
    { nome: 'segundo fator', tipo: 'segundo-fator', rota: '/api/login/mfa', fatores: ['totp'], arquivo: 'src/entrar.js' },
  ] },
  'PII-004': { aviso: { arquivo: 'public/entrada.html', texto: 'Olá! Para jogar, guardamos só o seu apelido por 30 dias.' }, dados: ['apelido'], finalidade: 'mostrar o nome no placar', prazoDias: 30 },
  'RT-002': { conexoesPorOrigem: 40, participantesPorSala: 35, mensagensPorSegundo: 5, arquivos: ['src/sala.js'] },
};
const check = (p, repo = REPO, file = `${p.controle}.json`) => POL.validatePolicy(p, { file, repo, now: NOW, raw: JSON.stringify(p) });

test('cada modelo aceita a política bem preenchida e coerente com o código', () => {
  assert.deepEqual(Object.keys(GOOD).sort(), Object.keys(POL.TEMPLATES).sort(), 'todo modelo tem caso bom aqui');
  for (const [id, c] of Object.entries(GOOD)) assert.deepEqual(check(envelope(id, c)), { errors: [], incoherent: [] }, id);
});

test('formato: campo desconhecido, controle sem modelo, nome do arquivo, datas, marcador e caminho fora do repositório são recusados', () => {
  const e = (p, file) => check(p, REPO, file).errors;
  const g = GOOD['CORE-023'];
  const cases = [
    [envelope('CORE-023', g, { extra: 1 }), /campo desconhecido "extra"/],
    [envelope('AUTH-003', g), /controle: um de/],
    [envelope('CORE-023', g), /nome do arquivo deve ser CORE-023\.json/, 'outro.json'],
    [envelope('CORE-023', g, { responsavel: '' }), /responsavel/],
    [envelope('CORE-023', g, { atualizadaEm: '2026-13-01' }), /atualizadaEm: AAAA-MM-DD/],
    [envelope('CORE-023', g, { atualizadaEm: '2027-01-01', revisarAte: '2027-06-01' }), /atualizadaEm: no futuro/],
    [envelope('CORE-023', g, { revisarAte: '2028-06-01' }), /revisarAte: depois de atualizadaEm e em até 400 dias/],
    [envelope('CORE-023', g, { revisarAte: '2026-10-01' }), /revisarAte: depois de atualizadaEm/],
    [envelope('CORE-023', { destinos: [] }), /lista com pelo menos 1/],
    [envelope('CORE-023', { destinos: [{ ...g.destinos[0], tipo: 'nuvem' }] }), /tipo: arquivo \| saida-padrao \| servico/],
    [envelope('CORE-023', { destinos: [{ ...g.destinos[0], retencaoDias: 0 }] }), /retencaoDias: número inteiro de 1 a 3650/],
    [envelope('CORE-023', { destinos: [{ ...g.destinos[0], arquivos: ['../segredo.js'] }] }), /não é caminho relativo dentro do repositório/],
    [envelope('CORE-023', { destinos: [{ ...g.destinos[0], arquivos: ['C:\\app\\log.js'] }] }), /não é caminho relativo/],
    [envelope('CORE-023', { destinos: [{ ...g.destinos[0], arquivos: ['.lastro/status.json'] }] }), /não é caminho relativo/],
    [envelope('CORE-023', { destinos: [{ ...g.destinos[0], arquivos: ['src/nao-existe.js'] }] }), /src\/nao-existe\.js não existe no repositório/],
    [envelope('CORE-023', { destinos: [{ ...g.destinos[0], cor: 'azul' }] }), /campo desconhecido "cor"/],
    [envelope('CORE-043', { chaves: [{ ...GOOD['CORE-043'].chaves[0], segredo: 'sk_live_123' }] }), /nome da variável de ambiente/],
    [envelope('CORE-023', g, { responsavel: 'LASTRO-PREENCHER: time' }), /ainda tem LASTRO-PREENCHER/],
  ];
  for (const [p, re, file] of cases) assert.ok(e(p, file).some((x) => re.test(x)), `${re}: ${e(p, file).join(' | ')}`);
  assert.deepEqual(check([]).errors, ['o arquivo deve ser um objeto JSON']);
});

test('coerência com o código: cada modelo recusa a política que não bate com o que o código faz', () => {
  const inc = (id, c, repo = REPO) => check(envelope(id, c), repo).incoherent;
  const cases = [
    ['CORE-023', { destinos: [{ ...GOOD['CORE-023'].destinos[0], arquivos: ['src/cofre.js'] }] }, /src\/cofre\.js não tem chamada de log/],
    ['CORE-040', { regras: [{ campo: 'cpf', regra: 'onze dígitos', arquivo: 'src/rotas.js' }] }, /"cpf" não aparece em src\/rotas\.js/],
    ['CORE-043', { chaves: [{ ...GOOD['CORE-043'].chaves[0], algoritmo: 'AES-128-ECB' }] }, /algoritmo fraco/],
    ['CORE-043', { chaves: [{ ...GOOD['CORE-043'].chaves[0], algoritmo: 'SHA1' }] }, /algoritmo fraco/],
    ['CORE-043', { chaves: [{ ...GOOD['CORE-043'].chaves[0], segredo: 'OUTRA_CHAVE' }] }, /OUTRA_CHAVE não aparece em src\/cofre\.js/],
    ['CORE-050', { ...GOOD['CORE-050'], dados: [{ nome: 'documento', nivel: 'secreto' }] }, /nível "secreto", que não está em niveis/],
    ['PII-001', { dados: [{ nome: 'telefone', finalidade: 'contato por SMS', arquivo: 'src/conta.js' }] }, /"telefone" não aparece/],
    ['PII-002', { dados: [{ nome: 'conta', retencaoDias: 730, exclusao: 'src/cofre.js' }] }, /não tem chamada de exclusão/],
    ['UP-004', { uploads: [{ ...GOOD['UP-004'].uploads[0], tamanhoMaxBytes: 1048576 }] }, /aceita até 5242880 bytes no código, e a política diz 1048576/],
    ['UP-004', { uploads: [{ ...GOOD['UP-004'].uploads[0], arquivo: 'src/cofre.js' }] }, /não trata upload/],
    ['AUTH-026', { funcoes: [{ nome: 'auditor', pode: ['ler relatório'] }], arquivos: ['src/rotas.js'] }, /"auditor" não aparece/],
  ];
  for (const [id, c, re] of cases) assert.ok(inc(id, c).some((x) => re.test(x)), `${id} ${re}: ${inc(id, c).join(' | ')}`);
  const more = [
    ['CORE-054', { funcoes: [{ ...GOOD['CORE-054'].funcoes[0], defesa: 'limite-paralelo' }] }, /diz "limite-paralelo", mas src\/fila\.js não mostra essa defesa/],
    ['AUTH-015', { caminhos: [{ ...GOOD['AUTH-015'].caminhos[0], rota: '/api/entrar' }] }, /a rota \/api\/entrar não aparece em src\/entrar\.js/],
    ['AUTH-015', { caminhos: [GOOD['AUTH-015'].caminhos[0], { nome: 'token da API', tipo: 'token-api', rota: '/api/login/mfa', fatores: ['chave de API'], arquivo: 'src/entrar.js' }] }, /"token da API" \(token-api\) não pede o segundo fator .*a força não é a mesma/],
    ['PII-004', { ...GOOD['PII-004'], aviso: { arquivo: 'public/entrada.html', texto: 'Seus dados são usados para melhorar o serviço.' } }, /o texto do aviso não aparece em public\/entrada\.html/],
    ['RT-002', { ...GOOD['RT-002'], conexoesPorOrigem: 30 }, /conexoesPorOrigem: 30 é menor que participantesPorSala \(35\)/],
    ['RT-002', { ...GOOD['RT-002'], mensagensPorSegundo: 9 }, /mensagensPorSegundo: o limite 9 não aparece em src\/sala\.js/],
  ];
  for (const [id, c, re] of more) assert.ok(inc(id, c).some((x) => re.test(x)), `${id} ${re}: ${inc(id, c).join(' | ')}`);
  // AUTH-015: rota de entrada achada no código e fora da política tira a política da conta.
  const withRoutes = { ...REPO, routes: [{ method: 'POST', path: '/api/login', file: 'src/entrar.js', line: 1 }, { method: 'POST', path: '/api/auth/token', file: 'src/token.js', line: 3 }] };
  assert.ok(inc('AUTH-015', GOOD['AUTH-015'], withRoutes).some((x) => /POST \/api\/auth\/token \(src\/token\.js:3\) concede acesso e não está na política/.test(x)));
  assert.deepEqual(inc('AUTH-015', GOOD['AUTH-015'], { ...REPO, routes: withRoutes.routes.slice(0, 1) }), []);
  // Acento e espaço não importam na comparação do aviso.
  assert.deepEqual(inc('PII-004', { ...GOOD['PII-004'], aviso: { arquivo: 'public/entrada.html', texto: 'Ola!  Para jogar, guardamos so o seu apelido por 30 dias.' } }), []);
  // Nome parecido não conta como menção: "gerente" não casa com "subgerente".
  assert.ok(inc('AUTH-026', GOOD['AUTH-026'], repoOf({ 'src/rotas.js': "if (role === 'subgerente') ok();" })).length);
  // Limite no código menor que o da política é coerente (a política é o teto).
  assert.deepEqual(inc('UP-004', { uploads: [{ ...GOOD['UP-004'].uploads[0], tamanhoMaxBytes: 10485760 }] }), []);
});

test('limite de upload no código: só número e multiplicação são lidos', () => {
  assert.equal(POL.codeFileSize('limits: { fileSize: 5 * 1024 * 1024 }'), 5242880);
  assert.equal(POL.codeFileSize('fileSize: 1_000_000,'), 1000000);
  assert.equal(POL.codeFileSize('fileSize: MAX'), null);
  assert.equal(POL.codeFileSize('sem limite'), null);
});

test('rascunho: tira do código o que dá, marca o resto com LASTRO-PREENCHER e nunca é válido antes de preencher', () => {
  const r43 = POL.draftPolicy('CORE-043', REPO, '2026-12-04');
  assert.equal(r43.conteudo.chaves[0].segredo, 'CHAVE_PEDIDOS');
  assert.equal(r43.conteudo.chaves[0].arquivo, 'src/cofre.js');
  assert.equal(r43.revisarAte, '2027-12-04');
  const up = POL.draftPolicy('UP-004', REPO, '2026-12-04');
  assert.deepEqual([up.conteudo.uploads[0].arquivo, up.conteudo.uploads[0].tamanhoMaxBytes], ['src/upload.js', 5242880]);
  assert.deepEqual(POL.draftPolicy('CORE-023', REPO, '2026-12-04').conteudo.destinos[0].arquivos, ['src/log.js']);
  const c54 = POL.draftPolicy('CORE-054', REPO, '2026-12-04').conteudo.funcoes;
  assert.ok(c54.some((f) => f.defesa === 'fila' && f.arquivos[0] === 'src/fila.js'), JSON.stringify(c54));
  const a15 = POL.draftPolicy('AUTH-015', { ...REPO, routes: [{ method: 'POST', path: '/api/auth/redefinir', file: 'src/entrar.js', line: 9 }, { method: 'POST', path: '/api/login', file: 'src/entrar.js', line: 1 }] }, '2026-12-04').conteudo.caminhos;
  assert.deepEqual(a15.map((x) => [x.tipo, x.rota]), [['recuperacao', '/api/auth/redefinir'], ['senha', '/api/login']]);
  // O palpite do tipo não se engana com pedaço de palavra ("professores" não é SSO) e põe a recuperação antes do fator.
  const guess = POL.draftPolicy('AUTH-015', { ...REPO, routes: ['/professores/:id/redefinicao', '/pessoas/:id/resetar-mfa', '/auth/sso/callback', '/mfa/confirmar'].map((p, k) => ({ method: 'POST', path: p, file: 'src/entrar.js', line: k + 1 })) }, '2026-12-04');
  assert.deepEqual(guess.conteudo.caminhos.map((x) => x.tipo), ['recuperacao', 'recuperacao', 'sso', 'segundo-fator']);
  // Código do navegador e configuração do agente não entram como defesa do servidor.
  const front = POL.draftPolicy('CORE-054', repoOf({ 'public/js/app.js': 'setTimeout(f, 10);\n', '.kiro/hooks/x.js': "require('child_process');\n", 'scripts/carga.js': 'setTimeout(f, 10);\n', 'src/w.js': "const { Worker } = require('worker_threads');\n" }), '2026-12-04');
  assert.deepEqual(front.conteudo.funcoes.map((f) => f.arquivos[0]), ['src/w.js']);
  for (const id of Object.keys(POL.TEMPLATES)) {
    const d = POL.draftPolicy(id, REPO, '2026-12-04');
    assert.ok(check(d).errors.some((x) => /LASTRO-PREENCHER/.test(x)), `${id}: o rascunho não conta`);
  }
});

function gitRepo(files) {
  const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }), ...CODE, ...files });
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root, stdio: 'ignore' });
  git('init', '-q');
  git('remote', 'add', 'origin', 'https://github.com/exemplo/app.git');
  git('add', '-A');
  git('commit', '-q', '-m', 'políticas');
  return root;
}
// GitHub falso: o commit veio do PR #9, mesclado, aprovado por "revisora" (o autor é "dev").
function fakeGithub({ approvedBy = 'revisora' } = {}) {
  return async (url) => {
    const p = new URL(url).pathname;
    const json = (status, body) => ({ status, json: async () => body });
    if (/\/commits\/[0-9a-f]{40}\/pulls$/.test(p)) return json(200, [{ number: 9, merged_at: '2026-12-01T00:00:00Z', user: { login: 'dev' } }]);
    if (/\/pulls\/9\/reviews$/.test(p)) return json(200, approvedBy ? [{ state: 'APPROVED', user: { login: approvedBy } }] : []);
    return json(404, { message: 'Not Found' });
  };
}
const file = (id, over) => `${JSON.stringify(envelope(id, GOOD[id], over), null, 2)}\n`;

test('motor e Nota SSDLC: política aprovada no PR por outra pessoa vale metade, nunca verifica', async () => {
  const root = gitRepo({ '.lastro/policies/CORE-023.json': file('CORE-023'), '.lastro/policies/AUTH-026.json': file('AUTH-026') });
  try {
    const r = await runCheck({ root, now: NOW, github: true, githubFetch: fakeGithub() });
    const c = r.controls.find((x) => x.id === 'CORE-023');
    assert.equal(c.state, 'unverified', 'a política não verifica o controle');
    assert.match(c.notes[0], /Política estruturada em \.lastro\/policies\/CORE-023\.json .*aprovada no PR #9/);
    assert.deepEqual(r.policies.credited, ['AUTH-026', 'CORE-023']);
    fs.rmSync(path.join(root, '.lastro', 'policies'), { recursive: true });
    const r2 = await runCheck({ root, now: NOW, github: true, githubFetch: fakeGithub() });
    assert.ok(r.ssdlc.provenPct > r2.ssdlc.provenPct, `comprovado sobe (${r.ssdlc.provenPct} > ${r2.ssdlc.provenPct})`);
    assert.ok(r.ssdlc.composition.validatedPct > r2.ssdlc.composition.validatedPct, 'conta como revisado por outra pessoa');
    assert.equal(r.ssdlc.composition.machinePct, r2.ssdlc.composition.machinePct, 'a parte da máquina não muda');
  } finally { cleanup(root); }
});

test('sem a revisão de outra pessoa, sem --github, vencida ou incoerente, a política não conta', async () => {
  const root = gitRepo({ '.lastro/policies/CORE-023.json': file('CORE-023') });
  try {
    for (const [opts, why] of [[{}, /sem --github/], [{ github: true, githubFetch: fakeGithub({ approvedBy: 'dev' }) }, /não tem aprovação de outra pessoa/]]) {
      const r = await runCheck({ root, now: NOW, ...opts });
      const c = r.controls.find((x) => x.id === 'CORE-023');
      assert.ok(!c.policy);
      assert.deepEqual(r.policies.credited, []);
      assert.match(c.notes[0], /ainda não conta/);
      assert.match(c.notes[0], why);
    }
    // Vencida: a mesma política, lida um ano e meio depois.
    const late = await runCheck({ root, now: new Date('2028-06-01T12:00:00Z'), github: true, githubFetch: fakeGithub() });
    assert.deepEqual(late.policies.credited, []);
    assert.ok(late.warnings.some((w) => /CORE-023\.json venceu em 2027-11-01/.test(w)));
  } finally { cleanup(root); }
  const bad = gitRepo({ '.lastro/policies/CORE-023.json': `${JSON.stringify(envelope('CORE-023', { destinos: [{ ...GOOD['CORE-023'].destinos[0], arquivos: ['src/cofre.js'] }] }))}\n`, '.lastro/policies/AUTH-026.json': '{ não é json' });
  try {
    const r = await runCheck({ root: bad, now: NOW, github: true, githubFetch: fakeGithub() });
    assert.deepEqual(r.policies.credited, []);
    assert.ok(r.warnings.some((w) => /CORE-023\.json não bate com o código, não conta: .*não tem chamada de log/.test(w)));
    assert.ok(r.warnings.some((w) => /AUTH-026\.json inválida, não conta: JSON ilegível/.test(w)));
  } finally { cleanup(bad); }
});

test('política não esconde falha nem desfaz verificação: só conta para controle sem prova', () => {
  const items = [{ file: '.lastro/policies/CORE-023.json', control: 'CORE-023', valid: true, owner: 'x', updatedAt: '2026-11-01' }];
  const reviews = new Map([['.lastro/policies/CORE-023.json', { reviewed: true, pr: 9 }]]);
  const auto = POL.policyCredit(items, [{ id: 'CORE-023', checkType: 'automated' }], reviews);
  assert.equal(auto.byControl.size, 0, 'controle automático não recebe crédito de documento');
  assert.equal(POL.policyCredit(items, [], reviews).byControl.size, 0, 'fora do perfil');
  assert.equal(POL.policyCredit(items, [{ id: 'CORE-023', checkType: 'manual' }], reviews).byControl.get('CORE-023').pr, 9);
});

test('CLI politica: lista os modelos, mostra o rascunho sem gravar, grava com --write sem sobrescrever e recusa controle sem modelo', () => {
  const root = makeProject({ '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }), ...CODE });
  try {
    let r = cli(['politica'], root);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /UP-004 Documentação de cada upload/);
    r = cli(['politica', 'novo', 'core-043'], root);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /"segredo": "CHAVE_PEDIDOS"/);
    assert.ok(!fs.existsSync(path.join(root, '.lastro', 'policies')), 'sem --write nada é gravado');
    assert.equal(cli(['politica', 'novo', 'CORE-043', '--write'], root).status, 0);
    assert.ok(fs.existsSync(path.join(root, '.lastro', 'policies', 'CORE-043.json')));
    assert.equal(cli(['politica', 'novo', 'CORE-043', '--write'], root).status, 3, 'não sobrescreve');
    r = cli(['politica'], root);
    assert.match(r.stdout, /CORE-043 \[INVÁLIDA\]/);
    assert.equal(cli(['politica', 'novo', 'AUTH-003'], root).status, 3);
    assert.equal(cli(['politica', 'novo', '../../x'], root).status, 3);
    assert.equal(cli(['politica', 'apagar'], root).status, 3);
  } finally { cleanup(root); }
});
