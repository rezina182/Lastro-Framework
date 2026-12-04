'use strict';

// Decisões de arquitetura (.lastro/decisions): formato, validação, o comando lastro adr e a prova parcial na Nota SSDLC.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ADR = require('../src/adr');
const { runCheck } = require('../src/engine');
const { buildSite } = require('../src/site');
const H = require('../src/history');
const { buildPlaybook } = require('../src/playbook');
const { loadCatalog } = require('../src/catalog');
const { makeProject, profileJson, cleanup } = require('./helpers');

const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');
const cli = (args, cwd) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8' });
const NOW = new Date('2026-12-04T12:00:00Z');
const IDS = new Set(['AUTH-026', 'AUTH-003', 'CORE-023']);

const adr = (over = {}, body = '## Contexto\n\nX.\n\n## Decisão\n\nSessão no servidor, cookie __Host-.\n') => {
  const f = { id: 'ADR-0001', titulo: 'Sessão no servidor', status: 'aceita', data: '2026-12-01', decidiuPor: 'Ana Souza', controles: 'AUTH-026, CORE-023', ...over };
  const head = Object.entries(f).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`).join('\n');
  return `---\n${head}\n---\n\n${body}`;
};
const errs = (text, file = 'ADR-0001-sessao.md') => ADR.validateAdr(ADR.parseAdr(text), { file, catalogIds: IDS, now: NOW });

test('formato: cabeçalho com chave: valor (comentário com # ignorado) e corpo livre', () => {
  const p = ADR.parseAdr(`${adr({ status: 'aceita            # proposta | aceita' })}`);
  assert.deepEqual(p.errors, []);
  assert.equal(p.fields.status, 'aceita');
  assert.match(p.body, /## Decisão/);
  assert.deepEqual(errs(adr()), []);
  // CRLF e BOM do Windows.
  assert.deepEqual(errs(`\ufeff${adr().replace(/\n/g, '\r\n')}`), []);
});

test('validação recusa id, status, data, controle, ameaça e corpo fora do formato', () => {
  const cases = [
    [adr({ id: 'ADR-1' }), /id: formato ADR-0001/],
    [adr(), /nome do arquivo deve começar com ADR-0001/, 'ADR-0002-x.md'],
    [adr({ status: 'aprovada' }), /status:/],
    [adr({ data: '2026-13-40' }), /data: AAAA-MM-DD/],
    [adr({ data: '2027-01-01' }), /data: no futuro/],
    [adr({ decidiuPor: '' }), /decidiuPor: obrigatório/],
    [adr({ decidiuPor: 'LASTRO-PREENCHER' }), /ainda a preencher/],
    [adr({ controles: '' }), /controles: pelo menos um/],
    [adr({ controles: 'AUTH-999' }), /AUTH-999 não existe no catálogo/],
    [adr({ controles: 'auth' }), /não é ID de controle/],
    [adr({ ameacas: 'T-1' }), /fora do formato TM-S-web/],
    [adr({ substitui: 'ADR-0001' }), /substitui:/],
    [adr({}, '## Contexto\n\nSó contexto.\n'), /seção "## Decisão"/],
    [adr({}, '## Decisão\n\nLASTRO-PREENCHER: o que foi decidido.\n'), /ainda tem LASTRO-PREENCHER/],
    [`${adr()}`.replace('titulo:', 'extra: 1\ntitulo:'), /campo desconhecido "extra"/],
    ['sem cabeçalho', /deve começar com o cabeçalho/],
  ];
  for (const [text, re, file] of cases) assert.ok(errs(text, file).some((e) => re.test(e)), `${re}: ${errs(text, file).join(' | ')}`);
  // Proposta pode ficar sem quem decidiu e com o marcador: é rascunho.
  assert.deepEqual(errs(adr({ status: 'proposta', decidiuPor: '' }, '## Decisão\n\nLASTRO-PREENCHER: a decidir.\n')), []);
});

test('rascunho do kit é "proposta", válido, sem quem decidiu, e o nome do arquivo é seguro', () => {
  const t = ADR.draftAdr({ id: 'ADR-0003', title: 'Sessão no servidor\n* @intruso', controls: ['AUTH-026'], today: '2026-12-04' });
  const p = ADR.parseAdr(t);
  assert.equal(p.fields.status, 'proposta');
  assert.equal(p.fields.decidiuPor, '');
  assert.ok(!/\n\* @intruso/.test(t), 'quebra de linha do título não entra no cabeçalho');
  assert.deepEqual(errs(t, 'ADR-0003-x.md'), []);
  assert.equal(ADR.slug('Sessão no servidor: cookie __Host- / JWT?'), 'sessao-no-servidor-cookie-host-jwt');
  assert.equal(ADR.slug('../../etc'), 'etc');
  assert.equal(ADR.nextId([{ id: 'ADR-0001' }, { id: 'ADR-0007' }, { id: null }]), 'ADR-0008');
});

function project(files = {}) {
  return makeProject({ '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }), ...files });
}

test('carga: id repetido invalida as duas; substituída sai da conta; inválida vira aviso', () => {
  const root = project({
    '.lastro/decisions/ADR-0001-a.md': adr(),
    '.lastro/decisions/ADR-0001-b.md': adr({ titulo: 'Outra' }),
    '.lastro/decisions/ADR-0002-c.md': adr({ id: 'ADR-0002', substitui: 'ADR-0003' }),
    '.lastro/decisions/ADR-0003-d.md': adr({ id: 'ADR-0003' }),
    '.lastro/decisions/ADR-0004-e.md': adr({ id: 'ADR-0004', substitui: 'ADR-0099' }),
    '.lastro/decisions/notas.txt': 'não é ADR',
  });
  try {
    const { items, warnings } = ADR.loadAdrs(root, { catalogIds: IDS, now: NOW });
    assert.equal(items.length, 5);
    assert.ok(items.filter((a) => a.id === 'ADR-0001').every((a) => !a.valid));
    assert.equal(items.find((a) => a.id === 'ADR-0003').supersededBy, 'ADR-0002');
    assert.ok(warnings.some((w) => /ADR-0003 foi substituída por ADR-0002/.test(w)));
    assert.ok(warnings.some((w) => /substitui ADR-0099, que não existe/.test(w)));
    assert.ok(warnings.some((w) => /ADR-0001-a\.md inválida/.test(w)));
    const ctl = [{ id: 'AUTH-026', checkType: 'manual', phase: ['design'] }, { id: 'CORE-023', checkType: 'manual', phase: ['design'] }];
    const c = ADR.designCredit(items, ctl);
    assert.deepEqual([...c.byControl.get('AUTH-026')].map((x) => x.id), ['ADR-0002', 'ADR-0004'], 'substituída e inválidas não contam');
  } finally { cleanup(root); }
});

test('motor e Nota SSDLC: decisão aceita vale metade, autodeclarada, só para controle manual de desenho sem prova', async () => {
  const body = '## Decisão\n\nMatriz de permissões por papel, revisada a cada release.\n';
  const root = project({ '.lastro/decisions/ADR-0001-matriz.md': adr({ controles: 'AUTH-026, AUTH-003', titulo: 'Matriz de permissões' }, body) });
  try {
    const r = await runCheck({ root, now: NOW });
    const c = r.controls.find((x) => x.id === 'AUTH-026');
    assert.equal(c.state, 'unverified', 'a decisão não verifica o controle');
    assert.match(c.notes[0], /Decisão de arquitetura registrada: ADR-0001 \(aceita por Ana Souza em 2026-12-01\)/);
    assert.deepEqual(r.decisions.credited, ['AUTH-026']);
    assert.ok(r.warnings.some((w) => /ADR-0001 cita AUTH-003, que não é controle manual de desenho/.test(w)), 'automático ou fora do desenho não conta');
    // Sem a decisão, o mesmo controle não tem prova nenhuma.
    fs.rmSync(path.join(root, '.lastro', 'decisions'), { recursive: true });
    const r2 = await runCheck({ root, now: NOW });
    assert.ok(r.ssdlc.provenPct > r2.ssdlc.provenPct, `comprovado sobe com a decisão aceita (${r.ssdlc.provenPct} > ${r2.ssdlc.provenPct})`);
    // A parte que subiu é a autodeclarada, não a da máquina.
    assert.ok(r.ssdlc.composition.selfPct > r2.ssdlc.composition.selfPct, 'conta como autodeclarado');
    assert.equal(r.ssdlc.composition.machinePct, r2.ssdlc.composition.machinePct, 'a parte da máquina não muda');
    assert.ok(!r2.controls.find((x) => x.id === 'AUTH-026').notes.some((n) => /Decisão de arquitetura/.test(n)));
  } finally { cleanup(root); }
});

test('decisão só proposta não conta', async () => {
  const root = project({ '.lastro/decisions/ADR-0001-p.md': adr({ status: 'proposta', controles: 'AUTH-026' }) });
  try {
    const r = await runCheck({ root, now: NOW });
    assert.deepEqual(r.decisions.credited, []);
    assert.ok(!r.controls.find((x) => x.id === 'AUTH-026').adr);
  } finally { cleanup(root); }
});

test('portal: a aba Desenho lista as decisões, com o que conta, e escapa o texto', async () => {
  const root = project({ '.lastro/decisions/ADR-0001-x.md': adr({ titulo: 'Sessão <script>alert(1)</script>', controles: 'AUTH-026' }) });
  try {
    const report = await runCheck({ root, now: NOW });
    const pages = buildSite({ report, history: [], current: H.snapshot(report), playbook: buildPlaybook(report, loadCatalog(), {}), now: NOW });
    const html = pages['desenho.html'];
    assert.match(html, /id="decisoes-arq"/);
    assert.match(html, /ADR-0001/);
    assert.match(html, /<span class="badge ok">conta<\/span>/);
    assert.match(html, /O que não muda:/);
    assert.ok(!html.includes('<script>alert(1)'), 'título escapado');
  } finally { cleanup(root); }
});

test('CLI adr: lista, mostra o rascunho sem gravar, grava com --write sem sobrescrever e recusa controle inexistente', () => {
  const root = project();
  try {
    let r = cli(['adr'], root);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /Nenhuma decisão/);
    r = cli(['adr', 'novo', 'Sessão no servidor', '--controls', 'AUTH-026'], root);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /status: proposta/);
    assert.ok(!fs.existsSync(path.join(root, '.lastro', 'decisions')), 'sem --write nada é gravado');
    r = cli(['adr', 'novo', 'Sessão no servidor', '--controls', 'AUTH-026', '--write'], root);
    assert.equal(r.status, 0, r.stderr);
    const file = path.join(root, '.lastro', 'decisions', 'ADR-0001-sessao-no-servidor.md');
    assert.ok(fs.existsSync(file));
    r = cli(['adr', 'novo', 'Outra decisão', '--controls', 'AUTH-026', '--write'], root);
    assert.ok(fs.existsSync(path.join(root, '.lastro', 'decisions', 'ADR-0002-outra-decisao.md')), 'o próximo id é ADR-0002');
    r = cli(['adr'], root);
    assert.match(r.stdout, /ADR-0001 \[proposta\] Sessão no servidor/);
    assert.equal(cli(['adr', 'novo', 'X', '--controls', 'AUTH-026'], root).status, 3, 'título curto');
    assert.equal(cli(['adr', 'novo', 'Título bom', '--controls', 'AUTH-999'], root).status, 3);
    assert.equal(cli(['adr', 'novo', 'Título bom'], root).status, 3);
    assert.equal(cli(['adr', 'apagar'], root).status, 3);
  } finally { cleanup(root); }
});
