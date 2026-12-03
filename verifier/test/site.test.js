'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const H = require('../src/history');
const { buildSite, writeSite, evolutionSvg, attestationAlerts, PAGE_NAMES, EXPORTS, MARKER } = require('../src/site');
const { runCheck } = require('../src/engine');
const { buildPlaybook } = require('../src/playbook');
const { loadCatalog } = require('../src/catalog');
const { makeProject, profileJson, cleanup, badHrefs } = require('./helpers');

const CLI = path.join(__dirname, '..', 'bin', 'lastro.js');
const cli = (root, ...args) => spawnSync(process.execPath, [CLI, ...args, '--root', root], { encoding: 'utf8' });
const NOW = new Date('2026-11-17T12:00:00Z');
const project = (files = {}) => makeProject({ '.lastro/profile.json': profileJson({}), 'src/a.js': 'const o = { rejectUnauthorized: false };\n', ...files });

test('história: o registro guarda só números, IDs e estados (nada de caminho, mensagem nem URL)', async () => {
  const root = project();
  try {
    const rep = await runCheck({ root, now: NOW });
    const s = H.snapshot(rep);
    assert.deepEqual(H.validateSnapshot(s), []);
    assert.equal(s.controls['CORE-007'], 'failed');
    const text = JSON.stringify(s);
    assert.doesNotMatch(text, /rejectUnauthorized|src\/a\.js|https?:|lastro-test-/);
    assert.ok(Buffer.byteLength(text) < 8000, 'registro compacto');
  } finally { cleanup(root); }
});

test('história: grava sem sobrescrever, lê em ordem, ignora registro inválido com aviso e calcula o que mudou', async () => {
  const root = project();
  try {
    const s1 = H.snapshot(await runCheck({ root, now: NOW }));
    const f1 = H.writeSnapshot(root, s1);
    const f2 = H.writeSnapshot(root, s1);
    assert.notEqual(f1, f2, 'mesmo horário: segundo nome ganha sufixo');
    fs.writeFileSync(path.join(root, 'src', 'a.js'), 'const x = 1;\n');
    const s2 = H.snapshot(await runCheck({ root, now: new Date('2026-11-18T12:00:00Z') }));
    H.writeSnapshot(root, s2);
    fs.writeFileSync(path.join(root, H.DIR, '20260101T000000Z.json'), '{"schemaVersion":1}');
    fs.writeFileSync(path.join(root, H.DIR, 'nome-qualquer.json'), '{}');
    const { items, warnings } = H.loadHistory(root);
    assert.equal(items.length, 3);
    assert.equal(items[2].generatedAt, s2.generatedAt);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /20260101T000000Z\.json ignorado/);
    const d = H.diff(items[0], items[2]);
    assert.deepEqual(d.improved.map((x) => `${x.id}:${x.from}->${x.to}`), ['CORE-007:failed->verified']);
    assert.deepEqual(d.worsened, []);
    assert.deepEqual(H.diff(null, s2), { improved: [], worsened: [], added: [], removed: [] });
    assert.throws(() => H.writeSnapshot(root, { ...s2, level: 9 }), /registro inválido/);
  } finally { cleanup(root); }
});

test('portal: páginas sem script, com CSP, links só para as próprias páginas ou fontes oficiais, e texto escapado', async () => {
  const root = project({ '.lastro/profile.json': profileJson({}, { name: 'App <b>x</b>' }) });
  try {
    const report = await runCheck({ root, now: NOW });
    const current = H.snapshot(report);
    // Registro antigo em que o CORE-007 estava verificado: a página de histórico precisa mostrar que ele piorou.
    const older = { ...current, generatedAt: '2026-11-10T12:00:00.000Z', provenPct: 1, failedPct: 50, controls: { ...current.controls, 'CORE-007': 'verified' } };
    const pages = buildSite({ report, history: [older], current, playbook: buildPlaybook(report, loadCatalog(), {}), now: NOW });
    assert.deepEqual(Object.keys(pages).sort(), [...PAGE_NAMES, ...EXPORTS].sort());
    // A Apresentação (index.html) é a landing page do LASTRO, com regras próprias logo abaixo.
    for (const [name, html] of Object.entries(pages).filter(([n]) => PAGE_NAMES.has(n) && n !== 'index.html')) {
      // Tag <script>, atributo de evento (onclick=...) dentro de uma tag, ou javascript: num href/src. O catálogo cita
      // "javascript:alert(1)" como texto de teste, e esse texto sai escapado: não é link.
      assert.doesNotMatch(html, /<script|<[^>]*\son[a-z]+\s*=|<[^>]*\b(?:href|src)\s*=\s*["']?\s*javascript:/i, name);
      assert.match(html, /Content-Security-Policy" content="default-src 'none'/, name);
      // Entre páginas, só as do portal, com ou sem âncora (priorizacao.html#acao, playbook.html#pb-AUTH-001).
      const bad = badHrefs(html).filter((u) => !((PAGE_NAMES.has(u.split('#')[0]) && /^[a-z]+\.html(#[A-Za-z0-9-]+)?$/.test(u)) || EXPORTS.has(u)));
      assert.deepEqual(bad, [], `${name}: link fora da lista`);
      assert.ok(!html.includes('<b>x</b>'), `${name}: nome do perfil escapado`);
      for (const other of PAGE_NAMES) if (other !== name) assert.ok(html.includes(`href="${other}"`), `${name}: navega para ${other}`);
      assert.match(html, new RegExp(`<strong aria-current="page" title="[^"]+">(<span class="tab-n">\\d</span>)?[^<]+</strong>`), `${name}: aba atual marcada`);
    }
    // Apresentação: a landing page do LASTRO é a porta de entrada, e o botão abre a interface da aplicação no Dashboard.
    const lp = pages['index.html'];
    assert.doesNotMatch(lp, /<script|<[^>]*\son[a-z]+\s*=|javascript:/i);
    assert.match(lp, /Content-Security-Policy" content="default-src 'none'/);
    assert.match(lp, /Segurança com <em>prova<\/em>/, 'é a landing page do LASTRO');
    assert.match(lp, /<div class="cta app-cta"><a class="btn primary" href="dashboard\.html">Abrir a interface de App &lt;b&gt;x&lt;\/b&gt; →<\/a><span>Nota SSDLC: [^<]+comprovado · gerado em [^<]+<\/span><\/div>/);
    assert.match(lp, /<a href="dashboard\.html">Dashboard<\/a>/, 'o topo da landing também leva ao Dashboard');
    assert.match(lp, /<title>Portal LASTRO: App &lt;b&gt;x&lt;\/b&gt;<\/title>/);
    assert.match(lp, /<a class="btn ghost" href="#comecar">/, 'no portal, o botão principal é o da interface');
    assert.ok(!lp.includes('<!--lastro:') && !lp.includes('<b>x</b>'), 'marcadores trocados e nome escapado');
    for (const u of badHrefs(lp)) assert.ok(PAGE_NAMES.has(u) || /^https:\/\/(github\.com\/rezina182\/Lastro-Framework|kiro\.dev)(\/|$)/.test(u), `landing: link fora da lista: ${u}`);
    // Sem a landing no kit, sai uma página simples no visual do portal, com o mesmo link.
    const fb = buildSite({ report, history: [], current, playbook: buildPlaybook(report, loadCatalog(), {}), now: NOW, landing: '' })['index.html'];
    assert.match(fb, /<a href="dashboard\.html">Abrir a interface de App &lt;b&gt;x&lt;\/b&gt; →<\/a>/);
    assert.match(fb, /<strong aria-current="page" title="[^"]+">Apresentação<\/strong>/);
    // Abas: Apresentação, Dashboard (a fase 8, logo depois e sem número), as fases 1 a 7 numeradas, Referências.
    const dsh = pages['dashboard.html'];
    for (let n = 1; n <= 7; n += 1) assert.match(dsh, new RegExp(`<span class="tab-n">${n}</span>`));
    assert.doesNotMatch(dsh, /<span class="tab-n">8<\/span>/);
    assert.ok(dsh.indexOf('href="index.html"') < dsh.indexOf('<strong aria-current="page" title="A Nota SSDLC') && dsh.indexOf('<strong aria-current="page" title="A Nota SSDLC') < dsh.indexOf('href="desenho.html"'), 'o Dashboard vem logo depois da Apresentação');
    // A Nota SSDLC aparece no topo de todas as páginas da interface, junto do comprovado.
    for (const f of [...PAGE_NAMES].filter((n) => !['index.html', 'relatorio.html', 'playbook.html', 'referencias.html'].includes(n))) assert.match(pages[f], /<dt>Nota SSDLC:<\/dt><dd>[^<]*comprovado<\/dd>/, `${f}: Nota SSDLC no topo`);
    assert.match(pages['diagnostico.html'], /<a class="prev" href="construcao\.html">← Fase 2: Construção<\/a><a class="next" href="priorizacao\.html">Fase 4: Priorização →<\/a>/);
    assert.match(pages['diagnostico.html'], /<p class="eyebrow">Fase 3 de 8 · App &lt;b&gt;x&lt;\/b&gt;<\/p>\s*<h1>Diagnóstico<\/h1>/);
    for (const f of ['desenho.html', 'construcao.html', 'diagnostico.html', 'priorizacao.html', 'correcao.html', 'validacao.html', 'limites.html']) {
      assert.match(pages[f], /<section id="nesta-fase"[^>]*><h2 id="t-nf">O LASTRO na fase \d<\/h2>/, `${f}: o que o kit faz e o que falta na fase`);
    }
    // Dashboard: um cartão por fase, que leva à aba da fase, com o número desta aplicação.
    assert.match(dsh, /<section id="fases"[^>]*><h2 id="t-fases">O ciclo, fase por fase<\/h2>/);
    assert.match(dsh, /<li class="ph-(pronta|parcial)"><a href="dashboard\.html"><span>Fase 8<\/span><b>Dashboard<\/b>/, 'o cartão da fase 8 leva ao Dashboard');
    assert.match(dsh, /<li class="ph-(pronta|parcial)"><a href="diagnostico\.html"><span>Fase 3<\/span><b>Diagnóstico<\/b><span>[^<]+<\/span><small>Nota SSDLC [^<.]+ comprovado\. \d+ controle\(s\) provado\(s\), \d+ falhando e \d+ sem prova/);
    assert.doesNotMatch(dsh, /Nota geral|Peso provado/, 'a nota é a Nota SSDLC; o alcance do LASTRO fica na aba Limites');
    // Diagnóstico: sumário executivo, rankings e cada controle por escopo.
    const dg = pages['diagnostico.html'];
    for (const re of [/Sumário executivo/, /Foram avaliados <strong>\d+ controles<\/strong>/, /Nota por escopo/, /Maturidade por fase do ciclo/, /Como foi provado/, /Próximo passo/, /href="#esc-core"/, /id="esc-core"/]) assert.match(dg, re);
    assert.match(dg, /class="rank-track" role="img" aria-label="[^"]+"><span class="f-(ok|info|warn|bad)" style="width:\d+%"><\/span>/);
    // Priorização: lista de ação, "por que importam", em resumo e os papéis.
    const pr = pages['priorizacao.html'];
    for (const re of [/Controles que exigem ação/, /por que importam/, /Risco para o negócio/, /id="em-resumo"/, /Já foi feito/, /Precisa de atenção/, /O que alguém precisa decidir/, /Pioraram desde o registro anterior: CORE-007/, /Para quem desenvolve/, /Para o time de segurança/, /Atestações que vencem/]) assert.match(pr, re);
    assert.match(pr, /<article class="why-card w-bad"><h3>CORE-007 ·/);
    assert.match(pr, /<li class="decide d-bad"><p class="decide-who">Quem desenvolve<\/p><h3>Corrigir \d+ controle\(s\) que bloqueiam o portão<\/h3><p>[^<]+<\/p><p class="why">O que muda: o portão volta a aprovar[^<]+ O que não muda: [^<]+<\/p>/);
    const decisions = (pr.match(/<li class="decide d-[a-z]+">/g) || []).length;
    assert.ok(decisions > 0 && decisions <= (pr.match(/<p class="why">O que muda: /g) || []).length, 'toda decisão diz o que muda e o que não muda');
    // Dashboard: a Nota SSDLC com o comprovado, as fases, os escopos, a fila por risco, a evolução e as exportações.
    const pn = pages['dashboard.html'];
    for (const re of [/A nota do ciclo de desenvolvimento seguro/, /Nota SSDLC/, /Comprovado pelo LASTRO/, /Por fase do ciclo/, /Por escopo/, /O que fazer agora, do maior risco para o menor/, /1\. Vulnerabilidades e falhas confirmadas/, /2\. O que falta comprovar/, /3\. Práticas que faltam no ciclo/, /<li><span class="pill [^"]*">(crítico|alto|médio|baixo)<\/span><div><p><strong>[^<]+<\/strong>[^<]*Ação: /, /class="ss-num"|class="ss-num ss-na"/, /Barra cheia = nota da fase/, /<ul class="ss-scopes">/, /O que muda: [^<]+ O que não muda:/, /href="limites\.html#alcance"/, /<svg role="img"/, /ponto\(s\) desde o último registro/, /Para exportar/, /As notas, por dimensão/, /Segurança/, /Qualidade \(QA\)/, /Boas práticas/, /Maturidade do SSDLC/, /Conformidade com o catálogo/, /href="controles\.csv"/, /href="notas\.csv"/]) assert.match(pn, re);
    assert.match(pn, /<p class="eyebrow">Dashboard · App &lt;b&gt;x&lt;\/b&gt;<\/p>/);
    // Governança do ciclo: transversal, com nota própria, fora das barras por fase.
    assert.match(pn, /<div class="panel" id="governanca"[^>]*><p class="ss-label">Governança do ciclo<\/p>/);
    assert.match(pn, /Começa no desenho \(fase 1\) e acompanha todas as fases/);
    assert.doesNotMatch(pn.slice(pn.indexOf('id="fases-ssdlc"'), pn.indexOf('id="escopos-ssdlc"')), /<span class="rank-name">Governança/, 'não é uma barra de fase');
    // Limites: o alcance do LASTRO (a nota antiga) mora aqui, com o nome certo.
    assert.match(pages['limites.html'], /<section id="alcance"[^>]*><h2 id="t-alc">Alcance do LASTRO nesta aplicação<\/h2>/);
    assert.match(pages['controles.csv'], /^controle;titulo;escopo;natureza;gravidade;verificacao;estado;bloqueia_portao;prova;achado\r\n/);
    assert.match(pages['controles.csv'], /\r\nCORE-007;[^\r\n]*;falhando;sim;/, 'o controle que bloqueia aparece como falhando e bloqueante');
    assert.match(pages['notas.csv'], /^dimensao;nota_0_a_10;detalhe\r\nSegurança;/);
    assert.match(pn, /<td>piorou<\/td><td>CORE-007<\/td><td>verificado<\/td><td>falhando<\/td>/);
    // Construção: os requisitos de cada escopo, com o que fazer e como é provado.
    for (const re of [/Antes de escrever o código/, /id="req-core"/, /lastro scope core/, /Como fazer certo/, /pela máquina, a cada execução/, /por uma pessoa \(playbook\)/]) assert.match(pages['construcao.html'], re);
    // Correção: a falha que pede código aparece com o que o kit viu; o kit nunca faz push.
    for (const re of [/lastro\/fix-/, /nunca faz push/, /Falhas que pedem código e revisão/, /<strong>CORE-007<\/strong>/]) assert.match(pages['correcao.html'], re);
    // Validação: testes manuais ligados ao playbook e as decisões.
    for (const re of [/O que uma pessoa precisa testar/, /href="playbook\.html#pb-[A-Z]+-\d{3}"/, /Registro de decisões/, /Decisões pendentes/, /Provavelmente não se aplicam/]) assert.match(pages['validacao.html'], re);
    // Limites (fase 7): sem --url, as sondas HTTP aparecem como algo a resolver hoje, nunca como aprovadas.
    for (const re of [/O que não foi medido, e quem resolve/, /1\. O que você resolve hoje/, /2\. O que o kit precisa evoluir/, /3\. O que fica com uma pessoa/, /4\. Limites de leitura/]) assert.match(pages['limites.html'], re);
    // Referências: as fases, as partes transversais, o glossário e as fontes oficiais.
    for (const re of [/<strong>Sonda<\/strong>/, /<strong>CODEOWNERS<\/strong>/, /<strong>Prova parcial da máquina<\/strong>/, /Pacotes do catálogo/, /<strong>7\. Limites do LASTRO<\/strong>/, /Valem para todas as fases/, /Fontes oficiais/]) assert.match(pages['referencias.html'], re);
    // O projeto de teste não tem rotas: o desenho diz isso em vez de desenhar um mapa vazio, e traz o modelo de ameaças.
    for (const re of [/Como a aplicação funciona/, /não encontrou rotas/, /id="ameacas"/]) assert.match(pages['desenho.html'], re);
  } finally { cleanup(root); }
});

test('portal: mapa da aplicação em faixas, com balão das rotas, destaque sem script e clique para o detalhe', async () => {
  const root = makeProject({
    '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }),
    'package.json': JSON.stringify({ name: 'n', version: '1.0.0', dependencies: { next: '15.0.0' } }),
    'app/api/contas/route.ts': "import { requireAuth } from '@/lib/auth';\nexport async function GET() { await requireAuth(); return prisma.conta.findMany() }\n",
    'app/api/admin/limpar/route.ts': 'export async function POST() { await prisma.conta.deleteMany() }\n',
    'prisma/schema.prisma': 'model Conta {\n  id String @id\n  email String\n}\n',
  });
  try {
    const report = await runCheck({ root, now: NOW });
    const pages = buildSite({ report, history: [], current: H.snapshot(report), playbook: buildPlaybook(report, loadCatalog(), {}), now: NOW });
    const mapa = pages['desenho.html'];
    assert.match(mapa, /<rect class="lane lane-publico"/, 'o visitante aparece porque há ação sem autenticação vista');
    assert.match(mapa, /<g class="grp"><path class="me"[^>]*\/>.*<a href="#area-api-admin"><title>Admin \(\/api\/admin\): 1 rota\(s\)\nPOST \/api\/admin\/limpar \(sem autenticação vista\)/s);
    assert.match(mapa, /<article id="area-api-admin" class="why-card area-card w-bad">/);
    assert.match(mapa, /<details class="routes"><summary>As 1 rota\(s\) da área<\/summary><ul><li class="r-nao-vista"><code>POST \/api\/admin\/limpar<\/code>/);
    assert.match(mapa, /<g class="grp grp-data"><path class="me me-data me-hl"/);
  } finally { cleanup(root); }
});

test('portal: gráfico pede dois pontos, e alerta de atestação que vence em 30 dias', () => {
  assert.match(evolutionSvg([{ generatedAt: '2026-11-17T00:00:00Z', provenPct: 10, failedPct: 5 }]), /a partir de dois registros/);
  const svg = evolutionSvg([{ generatedAt: '2026-11-10T00:00:00Z', provenPct: 10, failedPct: 5 }, { generatedAt: '2026-11-17T00:00:00Z', provenPct: 999, failedPct: -3 }]);
  assert.match(svg, /<polyline class="l-ok"/);
  assert.doesNotMatch(svg, /NaN|999/);
  const rep = { controls: [
    { id: 'AUTH-027', title: 't', state: 'verified', evidence: { source: 'manual-attestation', attestedBy: 'Fulana', expiresAt: '2026-12-01' }, notes: [] },
    { id: 'AUTH-028', title: 't', state: 'verified', evidence: { source: 'manual-attestation', attestedBy: 'Fulana', expiresAt: '2027-06-01' }, notes: [] },
    { id: 'WEB-013', title: 't', state: 'unverified', evidence: null, notes: ['Atestação expirada.'] },
  ] };
  const al = attestationAlerts(rep, NOW);
  assert.deepEqual(al.soon.map((a) => a.id), ['AUTH-027']);
  assert.deepEqual(al.expired.map((a) => a.id), ['WEB-013']);
});

test('portal: só grava em pasta nova, vazia ou que já seja portal; nunca mistura com outros arquivos', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'lastro-site-'));
  try {
    const pages = { 'index.html': '<p>x</p>' };
    const nova = path.join(base, 'nova');
    writeSite(nova, pages);
    assert.ok(fs.existsSync(path.join(nova, MARKER)));
    writeSite(nova, pages);
    const alheia = path.join(base, 'alheia');
    fs.mkdirSync(alheia);
    fs.writeFileSync(path.join(alheia, 'meu.txt'), 'meu');
    assert.throws(() => writeSite(alheia, pages), /não está vazia e não é um portal/);
    fs.writeFileSync(path.join(nova, 'extra.txt'), 'x');
    assert.throws(() => writeSite(nova, pages), /arquivos que não são do portal/);
    assert.throws(() => writeSite(path.join(base, 'p2'), { 'outra.html': 'x' }), /página desconhecida/);
    assert.ok(!fs.existsSync(path.join(base, 'p2')), 'página desconhecida: nada é gravado');
    assert.equal(fs.readFileSync(path.join(alheia, 'meu.txt'), 'utf8'), 'meu');
    // Portal de uma versão anterior: as páginas antigas saem; numa pasta sem o marcador, nada é apagado.
    const velho = path.join(base, 'velho');
    writeSite(velho, pages);
    fs.writeFileSync(path.join(velho, 'analise.html'), 'antigo');
    writeSite(velho, pages);
    assert.ok(!fs.existsSync(path.join(velho, 'analise.html')), 'página antiga removida');
    const semMarca = path.join(base, 'sem-marca');
    fs.mkdirSync(semMarca);
    fs.writeFileSync(path.join(semMarca, 'analise.html'), 'meu');
    assert.throws(() => writeSite(semMarca, pages), /não está vazia e não é um portal/);
    assert.equal(fs.readFileSync(path.join(semMarca, 'analise.html'), 'utf8'), 'meu');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('CLI: history sem --write não grava; com --write grava; site exige --out e respeita --redact', () => {
  const root = project({ '.lastro/profile.json': profileJson({}, { name: 'Empresa Secreta' }) });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'lastro-site-cli-'));
  fs.rmSync(out, { recursive: true, force: true });
  try {
    let r = cli(root, 'history');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Rode com --write/);
    assert.ok(!fs.existsSync(path.join(root, H.DIR)));
    r = cli(root, 'history', '--write');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readdirSync(path.join(root, H.DIR)).length, 1);
    assert.equal(cli(root, 'site').status, 3);
    r = cli(root, 'site', '--out', out, '--redact', 'Secreta');
    assert.equal(r.status, 0, r.stderr);
    for (const p of [...PAGE_NAMES, ...EXPORTS]) {
      const html = fs.readFileSync(path.join(out, p), 'utf8');
      assert.ok(!/Secreta/.test(html), `${p}: termo redigido`);
    }
  } finally { cleanup(root); fs.rmSync(out, { recursive: true, force: true }); }
});
