'use strict';

// Portal estático (lastro site): poucas páginas HTML autocontidas, sem script e sem servidor, para o dev e para o
// time de segurança verem a evolução, o relatório atual, o playbook e o histórico. Os links entre páginas só
// apontam para os arquivos do próprio portal (lista fechada); os demais, só para fontes oficiais.

const fs = require('node:fs');
const path = require('node:path');
const { formatHtml, ui } = require('./html');
const { formatPlaybookHtml } = require('./playbook');
const { diff } = require('./history');
const { gradeText } = require('./score');
const ST = require('./story');
const R = require('./risk');
const PM = require('./proofmap');
const { PHASES, CROSS, byN } = require('./phases');
const { FIXABLE } = require('./fix/plan');
const DIM = require('./dimensions');
const LIM = require('./limits');
const { loadCatalog } = require('./catalog');
const L = require('./links');

const { h, num, table, htmlShell, pctText, sevBadge } = ui;

// Uma aba por fase do ciclo (1 a 8), com a Apresentação (a fase 0, a landing page do LASTRO) antes e as Referências
// depois. O portal abre na Apresentação, que leva à interface da aplicação pelo Dashboard.
// [arquivo, rótulo, fase ou null, balão do link]
const TABS = [
  ['index.html', 'Apresentação', null, 'O que é o LASTRO, e o link para a interface desta aplicação'],
  ['dashboard.html', 'Dashboard', null, 'A Nota SSDLC, o comprovado, as fases, os escopos, o que fazer por risco e a evolução'],
  ['desenho.html', 'Desenho', 1, 'Fase 1: quem usa, as áreas, os dados e o modelo de ameaças'],
  ['construcao.html', 'Construção', 2, 'Fase 2: os requisitos de cada escopo, para fazer certo desde o início'],
  ['diagnostico.html', 'Diagnóstico', 3, 'Fase 3: o que a aplicação faz bem, o que falha e o que falta provar'],
  ['priorizacao.html', 'Priorização', 4, 'Fase 4: o que fazer primeiro, e por quê'],
  ['correcao.html', 'Correção', 5, 'Fase 5: o que a máquina corrige numa branch, para alguém aceitar no PR'],
  ['validacao.html', 'Validação', 6, 'Fase 6: o que uma pessoa precisa conferir, e as decisões registradas'],
  ['limites.html', 'Limites', 7, 'Fase 7: o que o LASTRO não cobriu nesta aplicação, e o alcance do kit'],
  ['referencias.html', 'Referências', null, 'Glossário, legenda, as fases e as fontes oficiais'],
];
// Documentos completos, abertos a partir das abas (ficam à direita na faixa do topo).
const DOCS = [
  ['relatorio.html', 'Relatório técnico', 'O relatório completo: risco, achados, ASVS e legenda'],
  ['playbook.html', 'Playbook', 'O roteiro de cada teste manual e a atestação pronta'],
];
const PAGES = [...TABS.map(([f, t, , tip]) => [f, t, tip]), ...DOCS];
const PAGE_NAMES = new Set(PAGES.map(([f]) => f));
// Arquivos de exportação gravados junto com as páginas (fase 8): planilhas, sem HTML.
const EXPORTS = new Set(['controles.csv', 'notas.csv']);
// Páginas de versões anteriores do portal: numa pasta que já é portal (tem o marcador), são apagadas ao gravar.
// painel.html virou o Dashboard (dashboard.html), logo depois da Apresentação.
const LEGACY = ['fases.html', 'mapa.html', 'analise.html', 'escopos.html', 'decisoes.html', 'historico.html', 'glossario.html', 'painel.html'];
// A fase 8 do ciclo (a nota e a evolução) é o Dashboard, que fica logo depois da Apresentação, sem número na faixa.
const tabOfPhase = (n) => (n === 8 ? 'dashboard.html' : (TABS.find(([, , x]) => x === n) || ['index.html'])[0]);
const MARKER = '.lastro-site';
const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRING_DAYS = 30;
const STATE_PT = { verified: 'verificado', failed: 'falhando', unverified: 'sem prova', not_applicable: 'não se aplica' };
const VERDICT_PT = { pass: 'aprovado', fail: 'falha', incomplete: 'incompleto' };

// Faixa da marca no topo de todas as páginas: as abas, numeradas pela fase, e os documentos completos.
function siteNav(current) {
  const link = (f, inner, tip) => (f === current ? `<strong aria-current="page" title="${h(tip)}">${inner}</strong>` : `<a href="${h(f)}" title="${h(tip)}">${inner}</a>`); // lastro-ignore xss-sinks: inner montado com h() e num() pelos chamadores
  const tabs = TABS.map(([f, t, n, tip]) => link(f, `${n === null ? '' : `<span class="tab-n">${num(n)}</span>`}${h(t)}`, tip));
  const docs = DOCS.map(([f, t, tip]) => link(f, h(t), tip));
  return `<div class="topbar"><div class="wrap"><span class="brand">LASTRO</span><nav aria-label="Abas do portal">${tabs.join('')}</nav><nav class="docs" aria-label="Documentos completos">${docs.join('')}</nav></div></div>`; // lastro-ignore xss-sinks: links montados acima com h()
}

/** Links para a aba anterior e a próxima, na ordem das fases. */
function pager(file) {
  const i = TABS.findIndex(([f]) => f === file);
  const prev = i > 0 ? TABS[i - 1] : null;
  const next = i >= 0 && i < TABS.length - 1 ? TABS[i + 1] : null;
  const label = ([, t, n]) => (n === null ? t : `Fase ${n}: ${t}`);
  return `<nav class="pager" aria-label="Fase anterior e próxima">${prev ? `<a class="prev" href="${h(prev[0])}">← ${h(label(prev))}</a>` : ''}${next ? `<a class="next" href="${h(next[0])}">${h(label(next))} →</a>` : ''}</nav>`; // lastro-ignore xss-sinks: arquivos e rótulos da lista fixa TABS, escapados com h()
}

/**
 * Página de uma aba. Nas abas de fase, o cabeçalho traz a fase, a pergunta que ela responde e o número desta
 * aplicação, e o fim da página traz o que o kit faz na fase, os comandos e o que ainda falta construir.
 */
function tabPage(file, { report, theme, sections, nav = [], now, title = null, docTitle = null, eyebrow = null, meta = null, filters = true }) {
  const [, label, n] = TABS.find(([f]) => f === file);
  const p = n === null ? null : byN(n);
  const body = [...sections];
  const fullNav = [...nav];
  if (p) {
    body.push(`<section id="nesta-fase" aria-labelledby="t-nf"><h2 id="t-nf">${h(`O LASTRO na fase ${p.n}`)}</h2><div class="cols" style="margin-top:0">`);
    body.push(`<div class="panel"><h3 style="margin-top:0">O que o kit faz</h3><ul>${p.does.map((x) => `<li>${h(x)}</li>`).join('')}</ul>${p.commands.length ? `<h3>No terminal</h3><ul>${p.commands.map((c) => `<li><code>${h(c)}</code></li>`).join('')}</ul>` : ''}</div>`); // lastro-ignore xss-sinks: textos de phases.js escapados com h()
    body.push(`<div class="panel"><h3 style="margin-top:0">O que ainda falta no LASTRO</h3>${p.missing.length ? `<ul>${p.missing.map((x) => `<li>${h(x)}</li>`).join('')}</ul>` : '<p class="empty">Nada listado.</p>'}<p class="why">${h(`Situação da fase: ${p.status}.`)}</p></div>`); // lastro-ignore xss-sinks: textos de phases.js escapados com h()
    body.push('</div></section>');
    fullNav.push(['nesta-fase', 'O LASTRO nesta fase']);
  }
  body.push(pager(file));
  return htmlShell({
    title: title || (p ? p.title : label),
    docTitle: docTitle || `${file === 'index.html' ? 'Portal LASTRO' : title || (p ? p.title : label)}: ${report.profile.name}`,
    eyebrow: eyebrow || (p ? `Fase ${p.n} de 8 · ${report.profile.name}` : `Portal LASTRO · ${report.profile.name}`),
    meta: meta || (p ? [`${p.question}.`, phaseFacts(report, now)[p.n]] : []),
    filters: filters ? filtersOf(report) : [],
    nav: fullNav, sections: body, theme, siteNav: siteNav(file),
  });
}

// ---- Peças visuais do portal (texto do projeto sempre passa por h(); números por num()) ----

const shortTitle = (t) => String(t).split(':')[0];
const clamp10 = (v) => Math.min(10, Math.max(0, num(v)));
/** Cor da barra pela faixa da nota: Forte ou mais, Bom, Em evolução, Inicial. */
const toneOf = (g) => (!Number.isFinite(g) ? 'info' : g >= 8 ? 'ok' : g >= 6 ? 'info' : g >= 4 ? 'warn' : 'bad');

/** Lista de barras horizontais (nota de 0 a 10). `nameHtml` já vem escapado pelo chamador. */
function rankList(items, label) {
  const li = items.map((i) => `<li><span class="rank-name">${i.nameHtml}${i.sub ? `<small>${h(i.sub)}</small>` : ''}</span><span class="rank-track" role="img" aria-label="${h(`${i.name}: ${i.text}`)}"><span class="f-${toneOf(i.value)}" style="width:${num(Math.round(clamp10(i.value) * 10))}%"></span></span><span class="rank-val">${h(i.text)}</span></li>`); // lastro-ignore xss-sinks: nameHtml escapado pelo chamador; o resto com h() e num()
  return `<ul class="rank" aria-label="${h(label)}">${li.join('')}</ul>`; // lastro-ignore xss-sinks: itens montados acima
}

/** Cartão de indicador: rótulo, valor grande, nota e a cor da borda superior. `value` já vem escapado. */
const kpi = (label, value, note, tone) => `<div class="card kpi k-${tone}"><p class="card-label">${h(label)}</p><p class="card-value">${value}</p>${note ? `<p class="card-note">${h(note)}</p>` : ''}</div>`; // lastro-ignore xss-sinks: tone vem de toneOf (lista fixa) e value é escapado pelo chamador

/** "17/11/2026, 12:00 UTC" a partir do ISO gravado no relatório. */
function fmtDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(iso));
  return m ? `${m[3]}/${m[2]}/${m[1]}, ${m[4]}:${m[5]} UTC` : String(iso).slice(0, 10);
}

/** Que tipo de execução gerou o relatório: só o repositório, ou com as sondas HTTP (e quais). */
function runKind(report) {
  const t = report.target || {};
  const rp = t.reusedProbes;
  const kept = rp ? `; prova guardada das sondas de ${fmtDate(rp.oldest).split(',')[0]} em ${rp.count} controle(s)` : '';
  if (!t.url) return `estática (só o repositório)${kept}`;
  const extra = [t.active ? 'ativas' : null, t.authProbes ? 'autenticadas' : null].filter(Boolean);
  return `com sondas HTTP${extra.length ? ` ${extra.join(' e ')}` : ' passivas'}${kept}`;
}

// ---- Nota SSDLC: o número da aplicação (docs/SCORE.md). Vale sempre junto do comprovado. ----

const PROC_PT = { 'ai-dlc': 'Ciclo com spec (AI-DLC)', assistido: 'Assistido por IA', 'sem-sinais': 'Sem sinais de IA' };
/** A nota só aparece como número quando há prova suficiente (30% ou mais comprovado). */
const ssEvaluable = (S) => !!S && S.grade !== null && S.band !== 'nao-avaliavel';
/** "7,2 de 10 (preliminar), 33% comprovado" ou "não avaliável ainda, 21,5% comprovado". */
function ssdlcSummary(report) {
  const S = report.ssdlc;
  if (!S) return 'sem dados';
  return ssEvaluable(S) ? `${gradeText(S.grade)} de 10 (${S.bandText}), ${pctText(S.provenPct)} comprovado` : `não avaliável ainda, ${pctText(S.provenPct)} comprovado`;
}
const ssTone = (S) => (ssEvaluable(S) ? toneOf(S.grade) : 'info');
const packTitleOf = (report) => {
  const m = new Map(((report.score && report.score.byPack) || []).map((p) => [p.pack, shortTitle(p.title)]));
  return (pack) => m.get(pack) || pack;
};

// Selo de risco de cada item da fila: a classe de risco da aplicação quando há, senão a gravidade do controle.
const RISK_PILL = { critical: ['p-bad', 'crítico'], high: ['p-warn', 'alto'], medium: ['p-info', 'médio'], low: ['', 'baixo'] };
const riskPill = (level) => { const [cls, text] = RISK_PILL[level] || ['', String(level)]; return `<span class="pill ${cls}">${h(text)}</span>`; }; // lastro-ignore xss-sinks: cls vem da tabela fixa RISK_PILL

/** Itens da fila de ação, uma linha cada: o risco, o controle, o porquê, o que fazer, o que muda e o que não muda. */
function todoList(items, { limit = 8, more = null } = {}) {
  const li = items.slice(0, limit).map((i) => {
    const name = `${i.id.startsWith('PROCESSO-') ? 'Processo' : i.id} ${i.title}`;
    return `<li>${riskPill(i.riskClass || i.severity)}<div><p><strong>${h(name)}</strong>${h(`: ${i.why}. Ação: ${i.action}.`)}</p><p class="why">${h(`O que muda: ${i.changes}. O que não muda: ${i.keeps}.`)}</p></div></li>`; // lastro-ignore xss-sinks: textos escapados com h(); o selo vem da tabela fixa
  });
  const rest = items.length > limit ? `<p class="why">${h(`E mais ${items.length - limit}.`)}${more ? ` <a href="${h(more[0])}">${h(more[1])} →</a>` : ''}</p>` : ''; // lastro-ignore xss-sinks: links fixos do portal, escapados
  return `<ol class="todo">${li.join('')}</ol>${rest}`; // lastro-ignore xss-sinks: itens montados acima
}

/** Barra de filtros comum às páginas: o recorte que o leitor está vendo. A Nota SSDLC aparece em todas. */
function filtersOf(report) {
  const packs = ((report.score && report.score.byPack) || []).map((p) => shortTitle(p.title));
  return [
    ['Nota SSDLC', ssdlcSummary(report)],
    ['Escopo', packs.length ? packs.join(', ') : 'nenhum escopo aplicável'],
    ['Execução', runKind(report)],
    ['Gerado em', fmtDate(report.generatedAt)],
    ['Catálogo', report.catalogVersion],
  ];
}

let CATALOG = null;
const catalogOf = (c) => c || (CATALOG = CATALOG || loadCatalog());

/** Acrescenta a navegação do portal num documento já pronto (relatório). */
function withNav(html, current) {
  const at = html.indexOf('<a class="skip"');
  if (at < 0) return html;
  const end = html.indexOf('</a>', at) + 4;
  return `${html.slice(0, end)}\n${siteNav(current)}${html.slice(end)}`;
}

/** Gráfico de linhas em SVG estático: % provado e % falhando ao longo do tempo. */
function evolutionSvg(points) {
  if (points.length < 2) return '<p>O gráfico aparece a partir de dois registros no histórico (<code>lastro history --write</code>).</p>';
  const W = 720;
  const H = 240;
  const L = 44;
  const B = 34;
  // Coordenadas sempre numéricas (num) e formatadas; os textos vindos do histórico passam por h().
  const x = (i) => (L + (i * (W - L - 16)) / (points.length - 1)).toFixed(1);
  const y = (v) => (12 + ((100 - Math.min(100, Math.max(0, num(v)))) * (H - B - 12)) / 100).toFixed(1);
  const coords = (key) => points.map((p, i) => `${x(i)},${y(p[key])}`).join(' ');
  const line = (key, cls) => `<polyline class="${h(cls)}" fill="none" stroke-width="2.5" points="${h(coords(key))}"/>`;
  const grid = [0, 25, 50, 75, 100].map((v) => `<line x1="${num(L)}" x2="${num(W - 16)}" y1="${h(y(v))}" y2="${h(y(v))}" stroke="currentColor" stroke-opacity=".15"/><text x="${num(L - 6)}" y="${h((Number(y(v)) + 4).toFixed(1))}" text-anchor="end" font-size="11">${num(v)}%</text>`);
  const step = Math.max(1, Math.ceil(points.length / 8));
  const labels = points.map((p, i) => (i % step === 0 || i === points.length - 1 ? `<text x="${h(x(i))}" y="${num(H - 10)}" text-anchor="middle" font-size="11">${h(p.generatedAt.slice(5, 10))}</text>` : '')).join('');
  return [
    `<svg role="img" aria-labelledby="g-t g-d" viewBox="0 0 ${num(W)} ${num(H)}" width="100%" style="max-width:${num(W)}px;color:var(--text)">`,
    '<title id="g-t">Evolução da evidência</title>',
    `<desc id="g-d">Percentual do peso provado e percentual falhando em ${num(points.length)} execuções, da mais antiga à mais recente.</desc>`,
    '<style>.l-ok{stroke:var(--ok)}.l-bad{stroke:var(--bad)}</style>',
    ...grid, line('provenPct', 'l-ok'), line('failedPct', 'l-bad'), labels, '</svg>',
    '<p><span style="color:var(--ok)">━</span> provado (máquina e atestado) &nbsp; <span style="color:var(--bad)">━</span> falhando</p>',
  ].join('');
}

function attestationAlerts(report, now) {
  const soon = [];
  const expired = [];
  for (const c of report.controls) {
    if (c.evidence && c.evidence.source === 'manual-attestation') {
      const left = Math.floor((Date.parse(c.evidence.expiresAt) - now.getTime()) / DAY_MS);
      if (left <= EXPIRING_DAYS) soon.push({ id: c.id, title: c.title, by: c.evidence.attestedBy, left });
    }
    if (c.state === 'unverified' && (c.notes || []).some((x) => /Atestação expirada/.test(x))) expired.push({ id: c.id, title: c.title });
  }
  return { soon: soon.sort((a, b) => a.left - b.left), expired };
}

const STATE_CLS = { verified: 'ok', failed: 'bad', unverified: 'warn' };

/** Uma seção por escopo: o que já está implementado (provado), como foi provado e o próximo passo. */
function scopeSections(report, now) {
  const list = ST.scopes(report, { now });
  const sections = [];
  for (const s of list) {
    sections.push(`<section id="esc-${h(s.pack)}" aria-labelledby="t-esc-${h(s.pack)}"><h2 id="t-esc-${h(s.pack)}">${h(shortTitle(s.title))}: nota ${h(gradeText(s.grade))} de 10</h2>`);
    sections.push('<div class="cards">',
      kpi('Nota do escopo', `${h(gradeText(s.grade))}<small> /10</small>`, '', toneOf(s.grade)),
      kpi('Peso provado', h(pctText(s.provenPct)), `máquina ${pctText(s.machinePct)}, atestado ${pctText(s.attestedPct)}`, 'info'),
      kpi('Falhando', String(num(s.failing.length)), `${pctText(s.failedPct)} do peso`, s.failing.length ? 'bad' : 'ok'),
      kpi('Falta provar', String(num(s.missing.length)), 'teste manual, sonda ou "não se aplica"', s.missing.length ? 'warn' : 'ok'),
      '</div>');
    const rows = [...s.done, ...s.failing, ...s.missing].map((c) => [
      `<strong>${h(c.id)}</strong> ${h(c.title)}`, h(c.severityName),
      `<span class="badge ${STATE_CLS[c.state] || 'info'}">${h(c.state === 'verified' ? 'implementado' : c.state === 'failed' ? 'falhando' : 'falta provar')}</span>`,
      h(c.proof), h(c.next),
    ]);
    sections.push(rows.length ? table(`Controles de ${s.title.split(':')[0]}`, ['Controle', 'Gravidade', 'Situação', 'Como foi provado', 'Próximo passo'], rows) : '<p class="empty">Nenhum controle aplicável.</p>');
    sections.push('</section>');
  }
  return { sections, nav: list.map((s) => [`esc-${s.pack}`, shortTitle(s.title)]) };
}

/** Registro de decisões e decisões pendentes. */
function decisionSections(report, now) {
  const list = ST.decisions(report, { now });
  const sections = ['<section id="registro" aria-labelledby="t-dec"><h2 id="t-dec">Registro de decisões</h2>'];
  sections.push('<p>O que uma pessoa decidiu e assinou: atestações (teste manual com prazo), riscos aceitos, a revisão do modelo de ameaças e a decisão sobre cada ameaça. O kit nunca cria nem muda essas decisões; ele só as lê dos arquivos em <code>.lastro/</code>.</p>');
  sections.push(list.length
    ? table('Decisões registradas', ['Tipo', 'Referência', 'O quê', 'Quem', 'Quando', 'Vale até'],
      list.map((d) => [h(d.kind), h(d.ref), h(d.what), h(d.who), h(d.when), d.expiring ? `<span class="warn">${h(d.until)} (vence logo)</span>` : h(d.until)]))
    : '<p class="empty">Nenhuma decisão registrada ainda. As decisões aparecem aqui quando alguém atesta um controle, aceita um risco ou revisa o modelo de ameaças.</p>');
  sections.push('</section>');
  const story = ST.buildStory(report, { now });
  sections.push('<section id="pendentes" aria-labelledby="t-pend"><h2 id="t-pend">Decisões pendentes</h2>');
  sections.push(story.decide.length ? `<ul>${story.decide.map((x) => `<li>${h(x)}</li>`).join('')}</ul>` : '<p class="empty">Nenhuma.</p>');
  sections.push('</section>');
  return sections;
}

function riskCell(t) {
  return `${num(t.critical)} crítico, ${num(t.high)} alto, ${num(t.medium)} médio, ${num(t.low)} baixo`;
}

/** Sumário executivo em prosa: os números que importam e onde agir, no formato de um relatório de maturidade. */
function executiveSummary(report, list) {
  const s = report.score;
  const g = s.grades || {};
  const ctl = report.controls.filter((c) => c.state !== 'not_applicable');
  const blockers = ctl.filter((c) => (c.findings || []).some((f) => f.blocking));
  const b = (x) => `<strong>${h(x)}</strong>`;
  const S = report.ssdlc;
  const out = [];
  out.push(`Foram avaliados ${b(`${num(s.applicableControls)} controles`)} em ${b(`${num(list.length)} escopo(s)`)}. Nota SSDLC: ${b(ssdlcSummary(report))}.`);
  if (S) out.push(`O comprovado vem ${h(pctText(S.composition.machinePct))} da máquina, ${h(pctText(S.composition.validatedPct))} de atestação validada por outra pessoa e ${h(pctText(S.composition.selfPct))} de atestação autodeclarada. ${h(`${S.counts.outOfReach} controle(s) técnicos ficam fora da conta porque o LASTRO ainda não os testa, e ${S.counts.practiceGaps} prática(s) do time estão sem evidência.`)}`);
  const ctx = report.context || {};
  if (Number.isFinite(ctx.targetGrade) && ssEvaluable(S)) {
    out.push(S.grade >= ctx.targetGrade
      ? `A meta para o risco desta aplicação (${h(gradeText(ctx.targetGrade))}) foi atingida.`
      : `A meta para o risco desta aplicação é ${b(gradeText(ctx.targetGrade))}: faltam ${h(gradeText(Math.round((ctx.targetGrade - S.grade) * 10) / 10))} ponto(s).`);
  }
  out.push(blockers.length
    ? `${b(`${blockers.length} controle(s)`)} bloqueiam o portão de CI${S && S.capReason ? ` e deixam a nota ${h(S.capReason)}` : ''}.`
    : 'Nada bloqueia o portão de CI.');
  const weak = priorityControls(report).filter((c) => c.state === 'failed').slice(0, 3);
  if (weak.length) out.push(`Os pontos mais frágeis no momento são ${weak.map((c) => b(`${c.id} ${c.title}`)).join(', ')}: prioridades para o próximo ciclo.`);
  const title = packTitleOf(report);
  const graded = S ? S.scopes.filter((x) => x.grade !== null && x.band !== 'nao-avaliavel') : [];
  if (graded.length > 1) {
    const sorted = [...graded].sort((x, y) => y.grade - x.grade);
    const best = sorted[0];
    const worst = sorted[sorted.length - 1];
    if (best.grade !== worst.grade) out.push(`Por escopo, o destaque positivo é ${b(`${title(best.pack)} (${gradeText(best.grade)})`)} e o maior ponto de atenção é ${b(`${title(worst.pack)} (${gradeText(worst.grade)})`)}.`);
  }
  void g;
  return `<p class="lead">${out.join(' ')}</p>`; // lastro-ignore xss-sinks: frases montadas acima com h()
}

const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
const blockingOf = (c) => (c.findings || []).some((f) => f.blocking);
/** Ordem de prioridade: bloqueante, falhando, alto ou crítico sem prova; dentro de cada grupo, pela gravidade. */
function priorityControls(report) {
  const ctl = report.controls.filter((c) => c.state !== 'not_applicable');
  const group = (c) => (blockingOf(c) ? 0 : c.state === 'failed' ? 1 : 2);
  return ctl
    .filter((c) => c.state === 'failed' || (c.state === 'unverified' && (c.severity === 'critical' || c.severity === 'high') && !c.controlRiskAccepted))
    .sort((a, b) => group(a) - group(b) || SEV_RANK[a.severity] - SEV_RANK[b.severity] || a.id.localeCompare(b.id));
}

const STATE_BADGE = (c) => (blockingOf(c) ? ['bad', 'bloqueia o portão'] : c.state === 'failed' ? ['bad', 'falhando'] : ['warn', 'sem prova']);
const badge = ([cls, text]) => `<span class="badge ${cls}">${h(text)}</span>`; // lastro-ignore xss-sinks: cls vem de STATE_BADGE (lista fixa)
// A tabela de ação mostra só a primeira frase do "como corrigir"; o texto inteiro fica no cartão e no escopo.
const firstSentence = (s) => { const m = /^[\s\S]*?[.!?](?=\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ]|$)/.exec(String(s)); return m ? m[0] : String(s); };
const clip = (s, n) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

/** Cartões "por que importam": risco, o que o kit viu, pilares afetados e como corrigir, para os prioritários. */
function whyCards(report, catalog, now) {
  const disc = (report.threatModel && report.threatModel.discovery) || null;
  const list = priorityControls(report).slice(0, 6);
  if (!list.length) return '<p class="empty">Nenhum controle falhando nem controle alto ou crítico sem prova.</p>';
  const cards = list.map((c) => {
    const def = catalog.byId.get(c.id) || {};
    const pillars = String((catalog.riskMap[c.id] || {}).pillars || '').split('').filter((p) => R.PILLARS[p]).map((p) => R.PILLARS[p]);
    const finding = (c.findings || []).find((f) => f.blocking) || (c.findings || [])[0];
    const seen = finding ? clip(finding.message, 320) : ST.proofOf({ ...c, findings: c.findings || [], notes: c.notes || [] }, now, disc);
    return [
      `<article class="why-card ${c.state === 'failed' ? 'w-bad' : 'w-warn'}">`,
      `<h3>${h(c.id)} · ${h(c.title)}</h3>`,
      `<p>${sevBadge(c.severity)} · ${badge(STATE_BADGE(c))}</p>`,
      def.rationale ? `<span class="label">Risco para o negócio</span><p>${h(def.rationale)}</p>` : '',
      `<span class="label">${finding ? 'O que o kit encontrou' : 'Situação da prova'}</span><p>${h(seen)}</p>`,
      pillars.length ? `<span class="label">Impacto potencial</span><ul class="tags">${pillars.map((p) => `<li>${h(p)}</li>`).join('')}</ul>` : '',
      `<span class="label">Como corrigir</span><p>${h(c.state === 'failed' ? (c.remediation || def.remediation || '-') : ST.nextOf({ ...c, findings: [], notes: c.notes || [] }, disc))}</p>`,
      '</article>',
    ].join('');
  });
  return `<div class="why-grid">${cards.join('')}</div>`; // lastro-ignore xss-sinks: cartões montados acima com h()
}

const bySevId = (a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || a.id.localeCompare(b.id);
const idList = (list, n = 3) => `${list.slice(0, n).map((c) => c.id).join(', ')}${list.length > n ? ` e mais ${list.length - n}` : ''}`;

/**
 * As decisões para agora, em ordem: cada uma com quem decide, o que fazer, por quê e o link para o detalhe.
 * Só organiza o que o relatório já tem; não decide nada.
 */
function decisionsNow(report) {
  const s = report.score;
  const ctl = report.controls.filter((c) => c.state !== 'not_applicable').map((c) => ({ ...c, findings: c.findings || [], notes: c.notes || [] }));
  const out = [];
  const blockers = ctl.filter(blockingOf).sort(bySevId);
  if (blockers.length) {
    out.push({
      tone: 'bad', who: 'Quem desenvolve', title: `Corrigir ${blockers.length} controle(s) que bloqueiam o portão`,
      why: `${idList(blockers)}. Enquanto existirem, a nota fica limitada a ${s.grades ? s.grades.cap : 6}. O que não der para corrigir agora vira risco aceito, com dono e validade.`,
      href: 'priorizacao.html#acao', link: 'Ver o que corrigir',
      changes: 'o portão volta a aprovar e a nota sai do teto', keeps: 'nada chega à produção sem o PR revisado; um risco aceito continua visível, com dono e prazo',
    });
  }
  const openHigh = ctl.filter((c) => c.state === 'unverified' && (c.severity === 'critical' || c.severity === 'high') && !c.controlRiskAccepted).sort(bySevId);
  if (openHigh.length) {
    out.push({
      tone: 'warn', who: 'Quem testa (QA ou segurança)', title: `Provar ${openHigh.length} controle(s) alto(s) ou crítico(s) sem prova`,
      why: `Começando por ${idList(openHigh)}. O playbook traz o passo a passo e a atestação pronta para registrar.`,
      href: 'validacao.html#manuais', link: 'Ver o que testar',
      changes: 'o comprovado sobe, e validada por outra pessoa a atestação vale inteira na Nota SSDLC', keeps: 'o código não muda; uma sonda que acha a falha continua vencendo a atestação',
    });
  }
  const gaps = PM.analyzeGaps({ ...report, controls: ctl });
  if (gaps.likelyNA.length) {
    out.push({
      tone: 'info', who: 'Segurança', title: `Confirmar ${gaps.likelyNA.length} controle(s) que provavelmente não se aplicam`,
      why: `${idList(gaps.likelyNA, 4)}. Registrar "não se aplica", com a justificativa, tira o controle da conta (o trecho pronto sai em lastro gaps).`,
      href: 'validacao.html#nao-se-aplica', link: 'Ver os controles',
      changes: 'o controle sai da conta, com a justificativa à vista', keeps: 'a decisão vence em até 366 dias, e outra pessoa pode discordar no PR',
    });
  }
  const tm = report.threatModel;
  if (tm && (!tm.reviewed || tm.counts.pending)) {
    out.push({
      tone: 'info', who: 'Segurança', title: tm.reviewed ? `Decidir ${tm.counts.pending} ameaça(s) pendente(s)` : 'Revisar o modelo de ameaças',
      why: tm.persisted ? `${tm.counts.pending} ameaça(s) sem decisão. Cada uma é mitigar, aceitar com prazo ou não se aplica; a revisão registrada libera o CORE-012.` : 'Gravar o rascunho (lastro threat-model --write), decidir cada ameaça e registrar quem revisou.',
      href: 'desenho.html#ameacas', link: 'Ver o modelo de ameaças',
      changes: 'cada ameaça ganha uma decisão registrada; mitigar é o compromisso de tratar', keeps: 'a ameaça só fica mitigada quando os controles dela tiverem prova; aceitar exige motivo, dono e prazo',
    });
  }
  const ctx = report.context || {};
  if (Number.isFinite(ctx.targetGrade) && !ctx.meetsTarget) {
    out.push({
      tone: 'info', who: 'Liderança', title: `Confirmar a meta: nota ${gradeText(ctx.targetGrade)} (hoje ${gradeText(s.grade)})`,
      why: blockers.length
        ? 'A meta vem do risco desta aplicação. As decisões acima são o caminho até ela: confirme a meta e defina o prazo.'
        : `${s.nextStep} Confirme a meta e defina o prazo.`,
      href: 'diagnostico.html#sumario', link: 'Ver o diagnóstico',
      changes: 'a meta e o prazo ficam combinados com quem desenvolve', keeps: 'a nota só muda com prova, não com a meta',
    });
  }
  return out;
}

// A landing page do LASTRO (docs/index.html) é a porta de entrada do portal: a aba Apresentação. Ela leva à interface
// da aplicação, que abre no Dashboard. Os marcadores do arquivo recebem o link e a linha com a nota da aplicação.
const LANDING_FILE = path.join(__dirname, '..', '..', 'docs', 'index.html');
const LANDING_CTA = '<!--lastro:app-cta-->';
const LANDING_NAV = '<!--lastro:app-nav-->';

/**
 * Apresentação (fase 0): a landing page do LASTRO com o botão que abre a interface desta aplicação no Dashboard.
 * Sem a landing no kit (ou sem os marcadores), monta uma página simples no visual do portal, com o mesmo link.
 */
function landingPage({ report, now, theme, landing = null }) {
  const name = report.profile.name;
  const line = `Nota SSDLC: ${ssdlcSummary(report)} · gerado em ${fmtDate(report.generatedAt)}`;
  let src = landing;
  if (src === null) {
    try { src = fs.readFileSync(LANDING_FILE, 'utf8'); } catch { src = ''; }
  }
  if (src.includes(LANDING_CTA) && src.includes(LANDING_NAV)) {
    const cta = `<div class="cta app-cta"><a class="btn primary" href="dashboard.html">${h(`Abrir a interface de ${name}`)} →</a><span>${h(line)}</span></div>`; // lastro-ignore xss-sinks: textos escapados com h()
    // split/join em vez de replace: o nome da aplicação pode ter "$", que o replace leria como padrão.
    return src
      .split(LANDING_CTA).join(cta)
      .split(LANDING_NAV).join('<a href="dashboard.html">Dashboard</a>')
      .split('<a class="btn primary" href="#comecar">').join('<a class="btn ghost" href="#comecar">')
      .replace(/<title>[^<]*<\/title>/, () => `<title>${h(`Portal LASTRO: ${name}`)}</title>`); // lastro-ignore xss-sinks: nome escapado com h()
  }
  const sections = [
    '<section id="entrar" aria-labelledby="t-entrar"><h2 id="t-entrar">A interface desta aplicação</h2>',
    '<p>O LASTRO acompanha a aplicação do primeiro requisito até a produção e mostra, com evidência, o que está provado, o que falha e o que ninguém conferiu.</p>',
    `<p class="decide-link"><a href="dashboard.html">${h(`Abrir a interface de ${name}`)} →</a></p><p class="why">${h(line)}</p></section>`,
  ];
  return tabPage('index.html', { report, theme, now, sections, title: name, meta: [`${line}.`] });
}

/** O ciclo: um cartão por fase, com o número desta aplicação, que leva à aba da fase. */
function phaseStripSection(report, now) {
  const facts = phaseFacts(report, now);
  const out = ['<section id="fases" aria-labelledby="t-fases"><h2 id="t-fases">O ciclo, fase por fase</h2>'];
  out.push('<p>Cada aba do portal é uma fase do desenvolvimento seguro. Comece pelo desenho e siga até o dashboard; a cada versão, o ciclo recomeça.</p><ol class="phase-strip">');
  for (const p of PHASES.filter((x) => x.n >= 1)) {
    out.push(`<li class="ph-${h(p.status)}"><a href="${h(tabOfPhase(p.n))}"><span>${h(`Fase ${p.n}`)}</span><b>${h(p.title)}</b><span>${h(p.question)}</span><small>${h(facts[p.n] || '')}</small></a></li>`); // lastro-ignore xss-sinks: tudo escapado com h(); o link é uma aba do portal
  }
  out.push('</ol></section>');
  return out;
}

// ---- As fases do ciclo: onde cada parte do LASTRO entra, e como está esta aplicação em cada uma ----

const PROBE_GAP = /nada a testar|inconclusiva/i;

/** Uma frase por fase com os números desta aplicação. Só lê o relatório; não decide nada. */
function phaseFacts(report, now) {
  const s = report.score;
  const ctl = report.controls.filter((c) => c.state !== 'not_applicable').map((c) => ({ ...c, findings: c.findings || [], notes: c.notes || [] }));
  const d = (report.threatModel && report.threatModel.discovery) || {};
  const tm = report.threatModel;
  const map = d.map || { areas: [], tables: [] };
  const failing = ctl.filter((c) => c.state === 'failed');
  const unproven = ctl.filter((c) => c.state === 'unverified');
  const blockers = ctl.filter(blockingOf);
  const fixable = failing.filter((c) => FIXABLE.includes(c.id));
  const manualOpen = unproven.filter((c) => c.checkType === 'manual');
  const partial = manualOpen.filter((c) => c.partial);
  const gaps = PM.analyzeGaps({ ...report, controls: ctl });
  const probeGaps = ctl.filter((c) => c.notes.some((n) => PROBE_GAP.test(n)));
  const packs = ((s && s.byPack) || []).map((p) => shortTitle(p.title));
  const ctx = report.context || {};
  return {
    0: 'Comece por aqui: a página de apresentação explica o LASTRO e os passos.',
    1: `${((d.journey && d.journey.pages) || []).length} página(s), ${map.areas.length} área(s) da API, ${map.tables.length} conjunto(s) de dados e ${(d.externalHosts || []).length} serviço(s) externo(s) lidos do código; ${tm ? `${tm.counts.threats} ameaça(s) no ${tm.persisted ? 'modelo' : 'rascunho'}, ${tm.counts.pending} sem decisão` : 'sem modelo de ameaças'}.`,
    2: `${packs.length} escopo(s) valem para esta aplicação${packs.length ? `: ${packs.join(', ')}` : ''}.`,
    3: `Nota SSDLC ${ssdlcSummary(report)}. ${ctl.filter((c) => c.state === 'verified').length} controle(s) provado(s), ${failing.length} falhando e ${unproven.length} sem prova, de ${ctl.length}.`,
    4: `${priorityControls(report).length} controle(s) na lista de ação; ${blockers.length} bloqueiam o portão de CI.`,
    5: fixable.length ? `${fixable.length} falha(s) com correção previsível (${fixable.map((c) => c.id).join(', ')}): lastro fix gera a branch para o PR.` : 'Nenhuma falha com correção previsível hoje; as demais pedem código e revisão.',
    6: `${manualOpen.length} controle(s) manual(is) sem prova${partial.length ? `, ${partial.length} com prova parcial da máquina` : ''}; ${ST.decisions(report, { now }).length} decisão(ões) registrada(s).`,
    7: `${gaps.automatedNotRun.length} verificação(ões) automática(s) não rodaram, ${probeGaps.length} sonda(s) sem o que testar e ${gaps.items.filter((i) => !i.runsToday && !i.likelyNA).length} controle(s) manual(is) que a máquina ainda não testa.`,
    8: `Nota SSDLC ${ssdlcSummary(report)}${Number.isFinite(ctx.targetGrade) && ssEvaluable(report.ssdlc) ? `; meta pelo risco ${gradeText(ctx.targetGrade)}` : ''}.`,
  };
}

/** Fase 7: o que o kit não mediu nesta aplicação, o que você resolve hoje e o que o kit precisa evoluir. */
function limitsPage({ report, now, theme }) {
  const L = LIM.buildLimits(report);
  const pt = (n) => pctText(n);
  const idsText = (list, n = 16) => `${list.slice(0, n).join(', ')}${list.length > n ? ` e mais ${list.length - n}` : ''}`;
  const sections = [];
  const s = report.score;
  const g = s.grades || {};
  const S = report.ssdlc;
  sections.push('<section id="alcance" aria-labelledby="t-alc"><h2 id="t-alc">Alcance do LASTRO nesta aplicação</h2>');
  sections.push('<p class="lead">Quanto do catálogo inteiro o kit conseguiu provar aqui. Este número serve para o <strong>LASTRO evoluir</strong>, não para julgar a aplicação: o que o kit ainda não testa conta zero nele. A nota da aplicação é a <a href="dashboard.html">Nota SSDLC</a>.</p><div class="cards">');
  sections.push(kpi('Alcance do LASTRO', `${h(gradeText(s.grade))}<small> /10</small>`, `postura ${gradeText(g.posture)}, cobertura ${gradeText(g.coverage)}${g.capReason ? `; ${g.capReason}` : ''}`, 'info'));
  sections.push(kpi('Peso do catálogo provado', h(pctText(s.provenPct)), `máquina ${pctText(s.machinePct)}, atestado ${pctText(s.attestedPct)}${s.partialPct ? `; mais ${pctText(s.partialPct)} com prova parcial` : ''}`, 'info'));
  if (S) sections.push(kpi('Fora do alcance hoje', String(num(S.counts.outOfReach)), 'controle(s) técnicos que o kit ainda não testa: ficam fora da Nota SSDLC e reduzem o comprovado', S.counts.outOfReach ? 'warn' : 'ok'));
  sections.push('</div></section>');
  sections.push('<section id="resumo-limites" aria-labelledby="t-rl"><h2 id="t-rl">O que não foi medido, e quem resolve</h2>');
  sections.push('<p class="lead">Nada aqui conta como aprovado. Parte do que não foi medido você resolve hoje, rodando o kit no ambiente certo. Parte depende de o kit evoluir: é a fila de evolução do LASTRO. O resto fica com uma pessoa.</p><div class="cards">');
  sections.push(kpi('Você resolve hoje', h(pt(L.todayWeightPct)), `do peso, em ${num(L.today.reduce((s, a) => s + a.controls.length, 0))} controle(s): rodar no ambiente certo ou declarar rotas`, L.today.length ? 'warn' : 'ok'));
  sections.push(kpi('O kit precisa evoluir', h(pt(L.kitWeightPct)), `do peso poderia ser provado pela máquina, em ${num(L.evolutions.length)} caminho(s) de evolução`, 'info'));
  sections.push(kpi('Fica com uma pessoa', h(pt(L.human.weightPct)), `do peso, em ${num(L.human.controls.length)} controle(s) de processo ou documento`, 'info'));
  sections.push('</div></section>');

  sections.push('<section id="hoje" aria-labelledby="t-hoje"><h2 id="t-hoje">1. O que você resolve hoje, sem mudar o kit</h2>');
  if (!L.today.length) sections.push('<p class="empty">Nada: toda verificação automática rodou e nenhuma sonda ficou sem o que testar.</p>');
  else {
    sections.push('<ol class="decide-grid">');
    for (const a of L.today) sections.push(`<li class="decide d-warn"><p class="decide-who">${h(`${a.controls.length} controle(s) · ${pt(a.weightPct)} do peso`)}</p><h3>${h(a.title)}</h3><p>${h(a.how)}</p><p class="why">${h(idsText(a.controls))}</p></li>`); // lastro-ignore xss-sinks: textos escapados com h()
    sections.push('</ol><p class="why">Sondas ativas e autenticadas só em local ou staging, nunca em produção, e sempre com aviso a quem cuida do ambiente.</p>');
  }
  sections.push('</section>');

  sections.push('<section id="evolucoes" aria-labelledby="t-evo2"><h2 id="t-evo2">2. O que o kit precisa evoluir</h2>');
  if (!L.evolutions.length) sections.push('<p class="empty">Nenhum controle manual aberto que uma evolução do kit provaria.</p>');
  else {
    sections.push(`<p>${h(`Controles manuais sem prova que a máquina ainda não testa, agrupados pela evolução que os provaria. Juntas, elas destravariam até ${pt(L.kitWeightPct)} do peso desta aplicação.`)}</p>`);
    sections.push('<div class="panel">', rankList(L.evolutions.map((e) => ({ name: e.title, nameHtml: h(e.title), value: Math.min(10, e.weightPct / 5), text: pt(e.weightPct), sub: `${e.controls.length} controle(s)${e.high.length ? `, ${e.high.length} alto(s) ou crítico(s)` : ''}` })), 'Peso que cada evolução do kit destravaria'), '</div>');
    sections.push('<div class="why-grid" style="margin-top:16px">');
    for (const e of L.evolutions) sections.push(`<article class="why-card"><h3>${h(e.title)}</h3><p>${h(e.what)}</p><span class="label">Controles</span><p>${h(idsText(e.controls))}</p></article>`); // lastro-ignore xss-sinks: textos escapados com h()
    sections.push('</div><p class="why">A barra é a parte do peso que a evolução destravaria (escala até 50%). Uma sonda nova só entra no kit com teste de caso bom e de caso ruim, e com a lição da aplicação que mostrou a lacuna.</p>');
  }
  sections.push('</section>');

  sections.push('<section id="pessoa" aria-labelledby="t-pes"><h2 id="t-pes">3. O que fica com uma pessoa</h2>');
  sections.push(L.human.controls.length ? `<p>${h(`${L.human.controls.length} controle(s), ${pt(L.human.weightPct)} do peso, dependem de processo, documento ou teste de uma pessoa: ${idsText(L.human.controls, 30)}.`)} O roteiro de cada um está na aba <a href="validacao.html#manuais">Validação</a>.</p>` : '<p class="empty">Nenhum.</p>');
  if (L.partial.controls.length) sections.push(`<p>${h(`Em parte já testados pela máquina (a sonda que passa ajuda a atestação, mas não prova o controle inteiro): ${idsText(L.partial.controls)}.`)}</p>`);
  if (L.likelyNA.length) sections.push(`<p>${h(`Provavelmente não se aplicam, para uma pessoa confirmar: ${idsText(L.likelyNA)}.`)}</p>`);
  sections.push('</section>');

  sections.push('<section id="leitura" aria-labelledby="t-lei"><h2 id="t-lei">4. Limites de leitura nesta aplicação</h2>');
  sections.push(L.reading.length
    ? table('O que a descoberta não enxerga aqui', ['Limite', 'Por quê', 'Evolução que resolveria'], L.reading.map((x) => [`<strong>${h(x.title)}</strong>`, h(x.text), h(x.evolution)]))
    : '<p class="empty">Nenhum limite de leitura apareceu nesta execução.</p>');
  sections.push('<p class="why">No terminal, o mesmo relatório: <code>lastro limites</code> (ou <code>--out limites.md</code>).</p></section>');
  return tabPage('limites.html', { report, theme, now, sections, nav: [['alcance', 'Alcance do LASTRO'], ['resumo-limites', 'Resumo'], ['hoje', 'Você resolve hoje'], ['evolucoes', 'O kit precisa evoluir'], ['pessoa', 'Com uma pessoa'], ['leitura', 'Limites de leitura']] });
}

/** Referências: as fases, as partes transversais, a legenda (glossário) e as fontes oficiais. */
function referencesPage({ report, now, theme }) {
  const tabOf = tabOfPhase;
  const sections = [];
  sections.push('<section id="fases-resumo" aria-labelledby="t-fr"><h2 id="t-fr">As fases</h2>');
  sections.push('<p>O LASTRO organiza o desenvolvimento seguro em fases. Cada fase responde uma pergunta e tem uma aba no portal.</p>');
  sections.push(table('As fases do LASTRO', ['Fase', 'Pergunta que responde', 'Situação', 'Aba'], PHASES.map((p) => [
    `<strong>${num(p.n)}. ${h(p.title)}</strong>`, h(p.question), h(p.status), `<a href="${h(tabOf(p.n))}">${h(p.n === 0 ? 'Apresentação' : p.title)}</a>`, // lastro-ignore xss-sinks: tabOf devolve uma aba da lista fixa
  ])));
  sections.push('</section>');
  sections.push('<section id="transversais" aria-labelledby="t-tr"><h2 id="t-tr">Valem para todas as fases</h2>');
  sections.push(table('Partes transversais do LASTRO', ['Parte', 'O que já existe', 'O que falta'], CROSS.map((c) => [`<strong>${h(c.title)}</strong>`, h(c.does), h(c.missing || '-')])));
  sections.push('</section>');
  if (report.legend) sections.push(...ui.legendHtml(report).map((x) => x.replace('<details><summary>', '<details open><summary>')));
  sections.push('<section id="fontes" aria-labelledby="t-fontes"><h2 id="t-fontes">Fontes oficiais</h2><ul class="link-list">');
  for (const [url, name, what] of [
    [L.ASVS_URL, 'OWASP ASVS', 'Os requisitos de verificação de segurança de aplicações. Cada controle do catálogo cita os requisitos que cobre, pelo ID.'],
    ['https://cwe.mitre.org/', 'CWE', 'O catálogo de tipos de fraqueza. Cada CWE citado no relatório leva à página oficial.'],
    ['https://nvd.nist.gov/', 'NVD (CVE)', 'A base de vulnerabilidades conhecidas, para as dependências.'],
    [L.LGPD_URL, 'LGPD', 'A Lei Geral de Proteção de Dados (Lei 13.709/2018).'],
  ]) sections.push(`<li>${ui.ext(url, name)}<span>${h(what)}</span></li>`); // lastro-ignore xss-sinks: endereços fixos da lista permitida (links.js); texto com h()
  sections.push('</ul></section>');
  return tabPage('referencias.html', {
    report, theme, now, sections, filters: false, title: 'Referências', eyebrow: 'Portal LASTRO · vale para todas as fases',
    meta: ['As fases, o glossário (siglas, termos, estados, classes de risco e identificadores) e as fontes oficiais citadas no portal e nos relatórios.'],
    nav: [['fases-resumo', 'As fases'], ['transversais', 'Transversais'], ...(report.legend ? [['legenda', 'Glossário e legenda']] : []), ['fontes', 'Fontes oficiais']],
  });
}

// ---- Mapa da aplicação: para produto, negócio e quem não é técnico ----

const PERSONAL = new Set(['identificacao', 'contato', 'credencial', 'financeiro', 'nascimento', 'sensivel']);
const CAT_NAME = { identificacao: 'identificação', contato: 'contato', credencial: 'credenciais', financeiro: 'financeiro', nascimento: 'nascimento', sensivel: 'sensível' };
/** "/api/contas-correntes" vira "Contas correntes"; a raiz vira "Páginas e início". */
function areaName(key) {
  const seg = String(key).split('/').filter(Boolean).pop();
  if (!seg || key === '/') return 'Páginas e início';
  if (seg === '*') return 'Rotas com parâmetro na raiz';
  const s = seg.replace(/[-_]+/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const toneArea = (a) => (a.access.naoVista > 0 ? 'bad' : a.access.protegida === 0 ? 'info' : 'ok');
const WHO = { publico: 'Visitante (sem conta)', logado: 'Pessoa logada', admin: 'Administração' };

const slug = (key) => `area-${String(key).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'raiz'}`;
const AUTH_PT = { protegida: 'exige login', publica: 'pública', 'nao-vista': 'sem autenticação vista' };
const routeLine = (r) => `${r.method} ${r.path} (${AUTH_PT[r.auth] || r.auth})`;

/**
 * Mapa conceitual em SVG estático, organizado em faixas por quem usa (visitante, pessoa logada, administração).
 * As áreas ficam na faixa de quem as usa e os dados à direita, na ordem que cruza menos linhas (baricentro).
 * Sem script: passar o mouse (ou o foco do teclado) numa área ou num dado destaca só as ligações dele, o balão nativo
 * (<title>) lista as rotas, e o clique leva ao detalhe da área (âncora). Texto com h(); coordenadas com num().
 */
function mapSvg(map, external, { hrefBase = '' } = {}) {
  const LANES = [['publico', 'Visitante (sem conta)', 'qualquer pessoa na internet'], ['logado', 'Pessoa logada', 'quem tem conta'], ['admin', 'Administração', 'quem administra o sistema']];
  const used = new Map();
  for (const a of map.areas) for (const t of a.tables) used.set(t, (used.get(t) || 0) + 1);
  let tables = map.tables.filter((t) => used.has(t.name)).sort((x, y) => used.get(y.name) - used.get(x.name) || x.name.localeCompare(y.name)).slice(0, 16);
  // O visitante aparece mesmo sem área pública quando alguma área tem ação sem autenticação vista: é ele quem entra.
  const exposed = map.areas.some((a) => a.access.naoVista > 0);
  const lanes = LANES.map(([id, title, sub]) => ({ id, title, sub, areas: map.areas.filter((a) => a.who === id) })).filter((l) => l.areas.length || (l.id === 'publico' && exposed));
  // Ordem que cruza menos linhas: dados pela média da posição das áreas que os usam, e as áreas (dentro da faixa)
  // pela média da posição dos seus dados. Duas passadas bastam para um desenho legível.
  const order = () => lanes.flatMap((l) => l.areas);
  for (let pass = 0; pass < 2; pass += 1) {
    const pos = new Map(order().map((a, i) => [a.key, i]));
    const bary = (t) => { const xs = map.areas.filter((a) => a.tables.includes(t.name) && pos.has(a.key)).map((a) => pos.get(a.key)); return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 1e9; };
    tables = [...tables].sort((x, y) => bary(x) - bary(y) || x.name.localeCompare(y.name));
    const tpos = new Map(tables.map((t, i) => [t.name, i]));
    const abary = (a) => { const xs = a.tables.filter((t) => tpos.has(t)).map((t) => tpos.get(t)); return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 1e9; };
    for (const l of lanes) l.areas = [...l.areas].sort((x, y) => abary(x) - abary(y) || x.key.localeCompare(y.key));
  }
  const ROW = 50;
  const GAP = 26;
  const TOP = 56;
  const W = 1120;
  const X = { lane: 10, actor: 26, area: 330, data: 800 };
  const BW = { actor: 210, area: 300, data: 290 };
  // Faixas: altura pelo número de áreas; cada área numa linha. Os dados ocupam a altura toda, espaçados por igual.
  const yA = new Map();
  let y = TOP;
  for (const l of lanes) { l.y = y; l.h = Math.max(l.areas.length * ROW, ROW) + 16; l.areas.forEach((a, i) => yA.set(a.key, y + 8 + i * ROW)); y += l.h + GAP; }
  const areasH = y - GAP - TOP;
  const dataRows = tables.length + (external.length ? 1 : 0);
  const H = Math.max(TOP + areasH, TOP + dataRows * ROW) + 24;
  const step = dataRows ? Math.max(ROW, (H - TOP - 24) / dataRows) : ROW;
  const ty = new Map(tables.map((t, i) => [t.name, TOP + i * step]));
  const N = (v) => num(Number(v).toFixed(0));
  const curve = (x1, y1, x2, y2, cls) => `<path class="${cls}" d="M${N(x1)},${N(y1)} C${N((x1 + x2) / 2)},${N(y1)} ${N((x1 + x2) / 2)},${N(y2)} ${N(x2)},${N(y2)}"/>`; // lastro-ignore xss-sinks: cls de constantes; números com num()
  const node = (x, yy, w, title, sub, cls, tip, href) => {
    const inner = `<title>${h(tip)}</title><rect x="${N(x)}" y="${N(yy)}" width="${N(w)}" height="38" rx="9"/><text x="${N(x + 12)}" y="${N(yy + 16)}" class="mt">${h(clip(title, 34))}</text><text x="${N(x + 12)}" y="${N(yy + 31)}" class="ms">${h(clip(sub, 46))}</text>`; // lastro-ignore xss-sinks: textos com h(), números com num()
    return `<g class="${cls}">${href ? `<a href="${h(href)}">${inner}</a>` : inner}</g>`; // lastro-ignore xss-sinks: cls de constantes; href montado pelo gerador (âncora do portal) e escapado com h()
  };
  const visitor = lanes.find((l) => l.id === 'publico');
  const actorY = (l) => l.y + l.h / 2 - 19;
  const out = [];
  for (const l of lanes) out.push(`<rect class="lane lane-${h(l.id)}" x="${N(X.lane)}" y="${N(l.y)}" width="${N(X.area + BW.area + 14 - X.lane)}" height="${N(l.h)}" rx="12"/>`); // lastro-ignore xss-sinks: id de lista fixa, escapado com h()
  out.push(...[['Quem usa', X.actor], ['Áreas da aplicação', X.area], ['Dados guardados', X.data]].map(([t, x]) => `<text x="${N(x)}" y="30" class="mh">${h(t)}</text>`)); // lastro-ignore xss-sinks: rótulos fixos com h()
  // Cada área é um grupo com as suas ligações: o destaque no hover vale para o grupo inteiro.
  for (const l of lanes) {
    for (const a of l.areas) {
      const ya = yA.get(a.key) + 19;
      const edges = [curve(X.actor + BW.actor, actorY(l) + 19, X.area, ya, 'me')];
      if (a.access.naoVista > 0 && l.id !== 'publico') edges.push(curve(X.actor + BW.actor, (visitor ? actorY(visitor) : TOP) + 19, X.area, ya, 'me me-bad'));
      for (const t of a.tables) if (ty.has(t)) edges.push(curve(X.area + BW.area, ya, X.data, ty.get(t) + 19, 'me me-data'));
      const tip = [`${areaName(a.key)} (${a.key}): ${a.routes} rota(s)`, ...a.list.slice(0, 14).map(routeLine), ...(a.list.length > 14 ? [`e mais ${a.list.length - 14}`] : []), a.tables.length ? `Dados: ${a.tables.join(', ')}` : '', 'Clique para ver o detalhe.'].filter(Boolean).join('\n');
      out.push(`<g class="grp">${edges.join('')}${node(X.area, yA.get(a.key), BW.area, areaName(a.key), `${a.routes} rota(s) · ${a.key}`, `mn mn-${toneArea(a)}`, tip, `${hrefBase}#${slug(a.key)}`)}</g>`); // lastro-ignore xss-sinks: partes montadas acima com h() e num()
    }
  }
  // Atores: o grupo traz as ligações para as áreas da faixa (e, no visitante, as tracejadas das áreas sem autenticação vista).
  for (const l of lanes) {
    const reach = l.id === 'publico' ? map.areas.filter((a) => a.who === 'publico' || a.access.naoVista > 0) : l.areas;
    const edges = reach.map((a) => curve(X.actor + BW.actor, actorY(l) + 19, X.area, yA.get(a.key) + 19, a.who === l.id ? 'me me-hl' : 'me me-bad me-hl'));
    const tip = `${l.title}: ${reach.map((a) => areaName(a.key)).join(', ')}`;
    out.push(`<g class="grp grp-actor">${edges.join('')}${node(X.actor, actorY(l), BW.actor, l.title, `${l.sub} · ${l.areas.length} área(s)`, 'mn mn-actor', tip, null)}</g>`); // lastro-ignore xss-sinks: partes montadas com h() e num()
  }
  // Dados: o grupo repete as ligações das áreas que os usam, visíveis só no destaque.
  for (const t of tables) {
    const users = map.areas.filter((a) => a.tables.includes(t.name));
    const edges = users.map((a) => curve(X.area + BW.area, yA.get(a.key) + 19, X.data, ty.get(t.name) + 19, 'me me-data me-hl'));
    const personal = t.categories.filter((c) => PERSONAL.has(c)).map((c) => CAT_NAME[c]);
    const tip = `${t.name}${personal.length ? ` (dado pessoal: ${personal.join(', ')})` : ''}\nUsado por: ${users.map((a) => areaName(a.key)).join(', ')}`;
    out.push(`<g class="grp grp-data">${edges.join('')}${node(X.data, ty.get(t.name), BW.data, t.name, personal.join(', ') || `usado por ${users.length} área(s)`, `mn ${personal.length ? 'mn-personal' : 'mn-data'}`, tip, null)}</g>`); // lastro-ignore xss-sinks: partes montadas com h() e num()
  }
  if (external.length) out.push(`<g class="grp">${node(X.data, TOP + tables.length * step, BW.data, 'Serviços externos', external.slice(0, 3).join(', '), 'mn mn-ext', `Serviços externos que o código chama: ${external.join(', ')}`, null)}</g>`); // lastro-ignore xss-sinks: montado com h()
  return [
    `<svg role="img" aria-labelledby="map-t map-d" viewBox="0 0 ${N(W)} ${N(H)}" class="appmap">`,
    '<title id="map-t">Mapa da aplicação</title>',
    `<desc id="map-d">${h(`${lanes.length} tipo(s) de pessoa, ${map.areas.length} área(s) e ${tables.length} conjunto(s) de dados, ligados pelo que o código mostra.`)}</desc>`,
    ...out, '</svg>',
  ].join('');
}

// ---- Jornada do usuário e visão em camadas (fase 1) ----

const PAGE_WHO = { publico: ['visitante', 'mn-info', 'info'], logado: ['pessoa logada', 'mn-ok', 'ok'], admin: ['administração', 'mn-admin', 'info'], 'nao-visto': ['não visto', 'mn-unk', 'warn'] };
const MAX_COL_ROWS = 12;

/**
 * A jornada em SVG estático: colunas pela quantidade de cliques a partir de uma entrada (0, 1, 2, 3 ou mais) e uma
 * coluna para as páginas que nenhum caminho alcança. Cada página leva às da direita por uma linha; passar o mouse
 * destaca só as ligações dela (o mesmo CSS do mapa). Texto com h(); coordenadas com num().
 */
function journeySvg(journey) {
  const cols = [[], [], [], [], []];
  for (const p of journey.pages) cols[p.depth === null ? 4 : Math.min(p.depth, 3)].push(p);
  const titles = ['Entrada', '1 clique', '2 cliques', '3 ou mais', 'Sem caminho até ela'];
  const used = cols.map((c, i) => ({ i, list: c.sort((a, b) => a.path.localeCompare(b.path)) })).filter((c) => c.list.length);
  const W = 1120;
  const ROW = 48;
  const TOP = 50;
  const BW = Math.min(230, Math.floor((W - 20) / used.length) - 30);
  const gap = used.length > 1 ? (W - 20 - BW * used.length) / (used.length - 1) : 0;
  const N = (v) => num(Number(v).toFixed(0));
  const pos = new Map();
  used.forEach((c, ci) => c.list.slice(0, MAX_COL_ROWS).forEach((p, ri) => pos.set(p.path, { x: 10 + ci * (BW + gap), y: TOP + ri * ROW, ci })));
  const rows = Math.max(...used.map((c) => Math.min(c.list.length, MAX_COL_ROWS) + (c.list.length > MAX_COL_ROWS ? 1 : 0)));
  const H = TOP + rows * ROW + 16;
  const curve = (a, b, cls) => `<path class="${cls}" d="M${N(a.x + BW)},${N(a.y + 19)} C${N((a.x + BW + b.x) / 2)},${N(a.y + 19)} ${N((a.x + BW + b.x) / 2)},${N(b.y + 19)} ${N(b.x)},${N(b.y + 19)}"/>`; // lastro-ignore xss-sinks: cls de constantes; números com num()
  const box = (x, y, title, sub, cls, tip) => `<g class="${cls}"><title>${h(tip)}</title><rect x="${N(x)}" y="${N(y)}" width="${N(BW)}" height="38" rx="9"/><text x="${N(x + 10)}" y="${N(y + 16)}" class="mt">${h(clip(title, 30))}</text><text x="${N(x + 10)}" y="${N(y + 31)}" class="ms">${h(clip(sub, 36))}</text></g>`; // lastro-ignore xss-sinks: textos com h(), números com num(), cls de constantes
  const out = [];
  used.forEach((c, ci) => {
    const x = 10 + ci * (BW + gap);
    out.push(`<rect class="lane-col" x="${N(x - 6)}" y="${N(TOP - 12)}" width="${N(BW + 12)}" height="${N(H - TOP + 4)}" rx="10"/>`, `<text x="${N(x)}" y="28" class="mh">${h(titles[c.i])}</text>`); // lastro-ignore xss-sinks: rótulos fixos com h(); números com num()
  });
  for (const c of used) {
    for (const p of c.list.slice(0, MAX_COL_ROWS)) {
      const a = pos.get(p.path);
      const edges = p.links.map((l) => pos.get(l)).filter((b) => b && b.ci > a.ci).map((b) => curve(a, b, 'me'));
      const [whoTxt, cls] = PAGE_WHO[p.who] || PAGE_WHO['nao-visto'];
      const tip = [`${p.path} (${whoTxt})`, (p.aliases || []).length ? `Também em: ${p.aliases.join(', ')}` : '', `Arquivo: ${p.file}`, p.links.length ? `Leva a: ${p.links.join(', ')}` : 'Não leva a outra página lida', p.areas.length ? `Chama da API: ${p.areas.join(', ')}` : ''].filter(Boolean).join('\n');
      out.push(`<g class="grp">${edges.join('')}${box(a.x, a.y, p.path, `${whoTxt} · ${p.links.length} saída(s)`, `mn ${cls}`, tip)}</g>`); // lastro-ignore xss-sinks: partes montadas com h() e num()
    }
    if (c.list.length > MAX_COL_ROWS) {
      const x = 10 + used.indexOf(c) * (BW + gap);
      out.push(box(x, TOP + MAX_COL_ROWS * ROW, `e mais ${c.list.length - MAX_COL_ROWS}`, 'veja a tabela abaixo', 'mn mn-more', c.list.slice(MAX_COL_ROWS).map((p) => p.path).join('\n')));
    }
  }
  return [
    `<svg role="img" aria-labelledby="jr-t jr-d" viewBox="0 0 ${N(W)} ${N(H)}" class="appmap">`,
    '<title id="jr-t">Jornada do usuário</title>',
    `<desc id="jr-d">${h(`${journey.pages.length} página(s) e ${journey.edges} ligação(ões) entre elas, em colunas pela quantidade de cliques a partir de uma entrada.`)}</desc>`,
    ...out, '</svg>',
  ].join('');
}

function journeySections(d) {
  const j = d.journey;
  const out = ['<section id="jornada" aria-labelledby="t-jor"><h2 id="t-jor">A jornada do usuário</h2>'];
  if (!j || !j.pages.length) {
    out.push('<p class="empty">O kit não encontrou páginas de interface neste repositório. Ele lê páginas do Next.js (App e Pages Router), HTML estático em public/, static/ ou na raiz, e as rotas do React Router e do Vue Router. Uma API sem interface, ou uma interface em outro repositório, não tem jornada aqui.</p></section>');
    return out;
  }
  const by = (w) => j.pages.filter((p) => p.who === w).length;
  const unreached = j.pages.filter((p) => p.depth === null);
  out.push('<p class="lead">Por quais páginas a pessoa passa, para onde cada uma leva e o que cada uma pede à API, lido do código. Serve para desenhar uma funcionalidade nova: onde ela entra na jornada, de qual página se chega a ela e que área da API ela usa.</p>');
  out.push('<div class="cards">',
    kpi('Páginas', `${num(j.pages.length)}${j.more ? '<small>+</small>' : ''}`, j.kinds.join(', '), 'info'),
    kpi('Ligações', String(num(j.edges)), `${num(j.globalNav.length)} destino(s) na navegação global`, 'info'),
    kpi('Entradas', String(num(j.pages.filter((p) => p.entry).length)), 'a raiz, o acesso e as que nenhuma página aponta', 'info'),
    kpi('Quem vê', `${num(by('publico'))}<small> visitante · ${num(by('logado'))} logada · ${num(by('admin'))} admin</small>`, `${by('nao-visto')} página(s) sem checagem de sessão vista`, by('nao-visto') ? 'warn' : 'ok'),
    '</div>');
  out.push('<ul class="legend"><li><i class="seg-info"></i>visitante (página pública)</li><li><i class="seg-ok"></i>pessoa logada (a página confere a sessão)</li><li><i style="background:var(--brand)"></i>administração</li><li><i class="seg-none"></i>sem checagem de sessão vista</li></ul>');
  out.push(`<div class="panel map-wrap">${journeySvg(j)}</div>`);
  out.push('<p class="why">Passe o mouse numa página para ver só para onde ela leva; o balão mostra o arquivo, os destinos e as áreas da API que ela chama. Ligações para uma página da mesma coluna ou de uma coluna anterior aparecem só na tabela.</p>');
  if (j.globalNav.length) out.push(`<p>${h(`Navegação global (menus, cabeçalhos e layouts em ${j.navFiles.join(', ')}): ${j.globalNav.join(', ')}.`)}</p>`);
  if (unreached.length) out.push(`<p class="note">${h(`${unreached.length} página(s) sem caminho a partir de uma entrada: ${unreached.slice(0, 10).map((p) => p.path).join(', ')}${unreached.length > 10 ? '...' : ''}. Pode ser navegação que o kit não lê (um menu montado por dados, por exemplo), ou página esquecida.`)}</p>`);
  out.push(table('As páginas, por ordem de cliques', ['Página', 'Quem vê', 'Leva a', 'Chama da API'], [...j.pages].sort((a, b) => (a.depth === null ? 99 : a.depth) - (b.depth === null ? 99 : b.depth) || a.path.localeCompare(b.path)).map((p) => {
    const [whoTxt, , tone] = PAGE_WHO[p.who] || PAGE_WHO['nao-visto'];
    return [
      `<strong><code>${h(p.path)}</code></strong><p class="why">${h(`${p.file} · ${p.kind}${p.entry ? ' · entrada' : ''}${(p.aliases || []).length ? ` · também em ${p.aliases.join(', ')}` : ''}`)}</p>`,
      `<span class="badge ${tone}">${h(whoTxt)}</span>`,
      h(p.links.join(', ') || '-'),
      h(p.areas.map(areaName).join(', ') || '-'),
    ];
  })));
  if (j.more) out.push(`<p class="empty">${h(`E mais ${j.more} página(s), fora da lista.`)}</p>`);
  out.push('<p class="why">"Quem vê" é um indício: a página confere a sessão (um getServerSession, um redirecionamento para o login, um guarda de rota) ou está coberta pelo middleware. "Sem checagem vista" não quer dizer pública: quer dizer que o kit não viu, e alguém precisa olhar. A proteção que vale é a da API, no servidor.</p></section>');
  return out;
}

function layerSections(d) {
  const layers = d.layers || [];
  const out = ['<section id="camadas" aria-labelledby="t-cam"><h2 id="t-cam">A aplicação em camadas</h2>'];
  if (!layers.length) { out.push('<p class="empty">Sem dados para a visão em camadas.</p></section>'); return out; }
  out.push('<p class="lead">Da tela até os serviços de fora: o que o kit viu em cada camada e onde. Uma mudança costuma tocar mais de uma camada; olhar todas evita surpresa na revisão.</p><ol class="layers">');
  const more = { api: ['#areas', 'ver as áreas da API'], dados: ['#impacto', 'ver o que cada dado afeta'], interface: ['#jornada', 'ver a jornada'] };
  for (const l of layers) {
    const extra = more[l.id] && l.count ? ` <a href="${h(more[l.id][0])}">${h(more[l.id][1])} →</a>` : '';
    out.push(`<li class="layer l-${h(l.id)}${l.items.length ? '' : ' l-empty'}"><div><h3>${h(l.name)}</h3><p class="layer-q">${h(l.question)}</p></div>`);
    out.push(l.items.length ? `<ul class="tags">${l.items.map((x) => `<li>${h(x)}</li>`).join('')}</ul>` : '<p class="empty">nada visto no repositório</p>'); // lastro-ignore xss-sinks: itens escapados com h()
    out.push(`${l.evidence.length || extra ? `<p class="why">${l.evidence.length ? `Onde: ${l.evidence.map((e) => `<code>${h(e)}</code>`).join(', ')}` : ''}${extra}</p>` : ''}</li>`); // lastro-ignore xss-sinks: caminhos escapados com h(); o link é âncora fixa desta página
  }
  out.push('</ol><p class="why">Camada vazia não é falha: uma aplicação pode não ter serviços separados nem infraestrutura no repositório. Mas infraestrutura e entrega que vivem fora do repositório também ficam fora do que o kit verifica.</p></section>');
  return out;
}

/** As decisões de arquitetura (.lastro/decisions): o que foi decidido, por quem, e o que conta na nota. */
function decisionSections(report) {
  const dec = report.decisions || { items: [], credited: [] };
  const credited = new Set(dec.credited || []);
  const out = ['<section id="decisoes-arq" aria-labelledby="t-adr"><h2 id="t-adr">Decisões de arquitetura</h2>'];
  out.push('<p class="lead">Cada decisão de desenho tomada antes do código, registrada em <code>.lastro/decisions/</code>: o que foi decidido, quem decidiu e quais controles ela atende.</p>');
  out.push('<p class="why"><strong>O que muda:</strong> uma decisão "aceita", com quem decidiu, vale como prova parcial (metade do peso, autodeclarada) dos controles manuais de desenho que ela lista, na Nota SSDLC. <strong>O que não muda:</strong> ela não verifica nenhum controle por inteiro, não vale para controle automático e não esconde uma falha que o código mostre. Proposta, rejeitada ou substituída não conta.</p>');
  if (!dec.items.length) {
    out.push('<p class="empty">Nenhuma decisão registrada. Para criar um rascunho: <code>lastro adr novo "Título" --controls AUTH-026,CORE-023 --write</code>. Quem decidir muda o status para "aceita" e põe o nome, no PR.</p></section>');
    return out;
  }
  const STATUS = { proposta: ['info', 'proposta'], aceita: ['ok', 'aceita'], substituida: ['none', 'substituída'], rejeitada: ['none', 'rejeitada'] };
  out.push(table('Decisões registradas', ['Decisão', 'Situação', 'Quem decidiu e quando', 'Controles que atende'], dec.items.map((a) => {
    const [tone, label] = !a.valid ? ['bad', 'inválida'] : a.supersededBy ? ['warn', `substituída por ${a.supersededBy}`] : (STATUS[a.status] || ['none', a.status || '-']);
    const ctls = (a.controls || []).map((id) => `<code>${h(id)}</code>${credited.has(id) && a.valid && a.status === 'aceita' && !a.supersededBy ? ' <span class="badge ok">conta</span>' : ''}`).join(', ');
    return [`<strong>${h(a.id || '-')}</strong> ${h(a.title)}<br><small><code>${h(a.file)}</code></small>`, `<span class="badge ${tone}">${h(label)}</span>`, h(a.decidedBy ? `${a.decidedBy}, ${a.date}` : a.date || '-'), ctls || '-'];
  })));
  if (dec.items.some((a) => !a.valid)) out.push('<p class="empty">Uma decisão inválida não conta. Rode <code>lastro adr</code> para ver o motivo.</p>');
  out.push('</section>');
  return out;
}

/** Fase 1, desenho: o mapa da aplicação, cada área, o impacto de uma mudança e o modelo de ameaças. */
function designPage({ report, now, theme }) {
  const d = (report.threatModel && report.threatModel.discovery) || {};
  const map = d.map || { areas: [], tables: [], more: 0 };
  const external = d.externalHosts || [];
  const sections = [];
  sections.push('<section id="como-ler" aria-labelledby="t-ler"><h2 id="t-ler">Como a aplicação funciona</h2>');
  sections.push('<p class="lead">Quem usa a aplicação, por quais áreas entra e que dados cada área toca. Serve para conversar sobre uma funcionalidade nova: olhando o mapa, dá para ver onde ela entra e o que pode ser afetado.</p>');
  sections.push('<ul class="legend"><li><i class="seg-ok"></i>área que exige login</li><li><i class="seg-info"></i>área pública</li><li><i class="seg-bad"></i>área com ação sem autenticação vista no código</li><li><i class="seg-warn"></i>dado pessoal</li><li><i class="seg-none"></i>outro dado</li></ul>');
  if (!map.areas.length) sections.push('<p class="empty">O kit não encontrou rotas no código desta aplicação, então não há mapa. Rotas declaradas de um jeito que o kit ainda não lê (outro framework, por exemplo) não aparecem.</p>');
  else {
    sections.push(`<div class="panel map-wrap">${mapSvg(map, external)}</div>`);
    sections.push('<p class="why">Passe o mouse numa área, num dado ou em quem usa para ver só as ligações dele; o balão lista as rotas. Clique numa área para abrir o detalhe dela logo abaixo.</p>');
  }
  sections.push('<p class="why">A ligação entre área e dado é um indício: o nome da tabela ou do modelo aparece no código das rotas daquela área. Uma área que chama outra camada (um serviço, por exemplo) pode tocar dados que o mapa não mostra.</p></section>');

  if (map.areas.length) {
    sections.push('<section id="areas" aria-labelledby="t-areas"><h2 id="t-areas">As áreas, uma a uma</h2><div class="why-grid">');
    for (const a of map.areas) {
      const acts = Object.entries(a.actions).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} (${v})`).join(', ');
      const access = a.who === 'publico' ? 'qualquer pessoa, sem conta' : a.who === 'admin' ? 'administração' : 'pessoas logadas';
      sections.push(`<article id="${h(slug(a.key))}" class="why-card area-card ${toneArea(a) === 'bad' ? 'w-bad' : ''}"><h3>${h(areaName(a.key))} <small><code>${h(a.key)}</code></small></h3>`);
      sections.push(`<span class="label">O que dá para fazer</span><p>${h(`${a.routes} ação(ões): ${acts}.`)}</p>`);
      sections.push(`<span class="label">Quem usa</span><p>${h(access)}${a.access.naoVista ? ` <span class="badge bad">${h(`${a.access.naoVista} sem autenticação vista`)}</span>` : ''}</p>`);
      sections.push(`<span class="label">Dados que toca</span>${a.tables.length ? `<ul class="tags">${a.tables.map((t) => `<li>${h(t)}</li>`).join('')}</ul>` : '<p class="empty">nenhum visto direto no código da área</p>'}`); // lastro-ignore xss-sinks: nomes escapados com h()
      const list = a.list || [];
      if (list.length) sections.push(`<details class="routes"><summary>As ${num(list.length)} rota(s) da área</summary><ul>${list.map((r) => `<li class="r-${h(r.auth)}"><code>${h(r.method)} ${h(r.path)}</code> <span>${h(AUTH_PT[r.auth] || r.auth)}</span></li>`).join('')}</ul></details>`); // lastro-ignore xss-sinks: tudo escapado com h()
      sections.push('</article>');
    }
    sections.push('</div>');
    if (map.more) sections.push(`<p class="empty">${h(`E mais ${map.more} área(s) menor(es), fora do mapa.`)}</p>`);
    sections.push('</section>');

    const touched = map.tables.filter((t) => t.areas.length).sort((x, y) => y.areas.length - x.areas.length || x.name.localeCompare(y.name));
    sections.push('<section id="impacto" aria-labelledby="t-imp"><h2 id="t-imp">Se eu mudar um dado, o que é afetado</h2>');
    sections.push('<p>Antes de mudar como um dado é guardado ou criar uma função que mexe nele, confira as áreas que já o usam: são elas que precisam de teste e de revisão.</p>');
    sections.push(touched.length
      ? table('Dados e as áreas que os usam', ['Dado', 'Tipo de informação', 'Áreas que usam', 'Impacto'], touched.map((t) => [
        `<strong>${h(t.name)}</strong>`, h(t.categories.map((c) => CAT_NAME[c] || c).join(', ') || 'dado da aplicação'),
        h(t.areas.map(areaName).join(', ')), t.areas.length >= 3 ? '<span class="badge warn">amplo</span>' : t.areas.length === 2 ? '<span class="badge info">médio</span>' : '<span class="badge ok">local</span>',
      ]))
      : '<p class="empty">O kit não ligou nenhum dado a uma área.</p>');
    const loose = map.tables.filter((t) => !t.areas.length).map((t) => t.name);
    if (loose.length) sections.push(`<p class="empty">${h(`Dados sem área ligada no código das rotas (podem ser usados por serviços ou tarefas): ${loose.slice(0, 20).join(', ')}${loose.length > 20 ? '...' : ''}.`)}</p>`);
    sections.push('</section>');
  }
  sections.push(...decisionSections(report));
  sections.push(...journeySections(d), ...layerSections(d));
  if (report.threatModel) sections.push(...ui.threatHtml(report));
  return tabPage('desenho.html', {
    report, theme, now, sections,
    nav: [['como-ler', 'O mapa'], ...(map.areas.length ? [['areas', 'As áreas'], ['impacto', 'Impacto de uma mudança']] : []), ['decisoes-arq', 'Decisões de arquitetura'], ['jornada', 'A jornada'], ['camadas', 'As camadas'], ...(report.threatModel ? [['ameacas', 'Modelo de ameaças']] : [])],
  });
}

/** Fase 2, construção: os requisitos de cada escopo aplicável, para fazer certo desde o início. */
function buildPage({ report, now, theme, catalog }) {
  const sections = [];
  const list = ST.scopes(report, { now });
  sections.push('<section id="como-construir" aria-labelledby="t-cc"><h2 id="t-cc">Antes de escrever o código</h2>');
  sections.push('<p class="lead">Cada escopo é um pacote de controles do catálogo. Ao criar ou refazer uma funcionalidade, leia os requisitos do escopo dela: o que fazer, por que importa e como a prova vai ser feita. Feito assim desde o início, o diagnóstico vira confirmação.</p>');
  sections.push('<div class="cards">',
    kpi('Escopos que valem aqui', String(num(list.length)), list.map((s) => shortTitle(s.title)).join(', '), 'info'),
    kpi('No terminal', '<small>lastro scope &lt;escopo&gt;</small>', 'os requisitos de um assunto, com o estado de cada um', 'info'),
    kpi('No Kiro', '<small>skill lastro-requisitos</small>', 'decisões, ameaças e testes antes do código; o steering orienta o agente', 'info'),
    '</div></section>');
  for (const s of list) {
    const ctl = report.controls.filter((c) => c.pack === s.pack && c.state !== 'not_applicable').sort(bySevId);
    sections.push(`<section id="req-${h(s.pack)}" aria-labelledby="t-req-${h(s.pack)}"><h2 id="t-req-${h(s.pack)}">${h(shortTitle(s.title))}</h2>`);
    sections.push(`<p>${h(s.title)}. No terminal: <code>${h(`lastro scope ${s.pack}`)}</code>.</p>`);
    sections.push(ctl.length ? table(`Requisitos de ${shortTitle(s.title)}`, ['Requisito', 'Gravidade', 'Como fazer certo', 'Como é provado', 'Hoje'], ctl.map((c) => {
      const def = catalog.byId.get(c.id) || {};
      return [
        `<strong>${h(c.id)}</strong> ${h(c.title)}${def.summary ? `<p class="why">${h(clip(def.summary, 220))}</p>` : ''}`,
        sevBadge(c.severity), h(clip(def.remediation || c.remediation || '-', 260)),
        h(c.checkType === 'manual' ? 'por uma pessoa (playbook)' : 'pela máquina, a cada execução'),
        `<span class="badge ${STATE_CLS[c.state] || 'info'}">${h(STATE_PT[c.state] || c.state)}</span>`,
      ];
    })) : '<p class="empty">Nenhum requisito aplicável.</p>');
    sections.push('</section>');
  }
  return tabPage('construcao.html', { report, theme, now, sections, nav: [['como-construir', 'Antes do código'], ...list.map((s) => [`req-${s.pack}`, shortTitle(s.title)])] });
}

/** Fase 5, correção automática: o que o kit corrige numa branch, e o que pede código e revisão. */
function fixPage({ report, now, theme, catalog }) {
  const ctl = report.controls.filter((c) => c.state === 'failed').map((c) => ({ ...c, findings: c.findings || [] })).sort(bySevId);
  const auto = ctl.filter((c) => FIXABLE.includes(c.id));
  const manual = ctl.filter((c) => !FIXABLE.includes(c.id));
  const sections = [];
  sections.push('<section id="como-funciona" aria-labelledby="t-cf"><h2 id="t-cf">Como funciona</h2><ol class="decide-grid">');
  for (const [who, title, text] of [
    ['O kit', 'Gera a correção numa branch própria', 'lastro fix --write cria a branch lastro/fix-... e aplica só as correções previsíveis. Na dúvida, não corrige e explica.'],
    ['O kit', 'Roda os testes do projeto', 'Com --run-tests, roda os testes depois da mudança e desfaz tudo se algum falhar.'],
    ['Quem desenvolve', 'Abre o PR', 'O kit prepara a descrição (--pr-body) e entrega os comandos. Ele nunca faz push nem abre o PR sozinho.'],
    ['Responsável (CODEOWNERS)', 'Revisa e aceita', 'Quem é dono do código revisa o PR. A correção só vale depois de aceita e de uma nova verificação.'],
  ]) sections.push(`<li class="decide"><p class="decide-who">${h(who)}</p><h3>${h(title)}</h3><p>${h(text)}</p></li>`); // lastro-ignore xss-sinks: textos fixos escapados com h()
  sections.push('</ol></section>');
  sections.push('<section id="previsiveis" aria-labelledby="t-prev"><h2 id="t-prev">Falhas que o kit corrige sozinho</h2>');
  sections.push(auto.length
    ? table('Correções previsíveis para esta aplicação', ['Controle', 'Gravidade', 'O que o kit viu', 'O que a correção faz'], auto.map((c) => [
      `<strong>${h(c.id)}</strong> ${h(c.title)}`, sevBadge(c.severity), h(clip((c.findings[0] || {}).message || '-', 200)), h(clip(c.remediation || (catalog.byId.get(c.id) || {}).remediation || '-', 240)),
    ]))
    : `<p class="empty">${h(`Nenhuma falha com correção previsível hoje. O kit corrige sozinho: ${FIXABLE.join(', ')}.`)}</p>`);
  sections.push('</section>');
  sections.push('<section id="pedem-codigo" aria-labelledby="t-pc"><h2 id="t-pc">Falhas que pedem código e revisão</h2>');
  sections.push('<p>Estas a máquina não corrige sozinha: a mudança depende do código e do contexto. Cada uma vira uma tarefa para quem desenvolve, com um teste que falha se o controle sumir.</p>');
  sections.push(manual.length
    ? table('Falhas em ordem de gravidade', ['Controle', 'Gravidade', 'O que o kit viu', 'Como corrigir'], manual.map((c) => [
      `<strong>${h(c.id)}</strong> ${h(c.title)}${blockingOf(c) ? ' <span class="badge bad">bloqueia o portão</span>' : ''}`, sevBadge(c.severity),
      h(clip((c.findings.find((f) => f.blocking) || c.findings[0] || {}).message || '-', 200)), h(clip(c.remediation || (catalog.byId.get(c.id) || {}).remediation || '-', 260)),
    ]))
    : '<p class="empty">Nenhuma outra falha.</p>');
  sections.push('</section>');
  sections.push('<section id="testes" aria-labelledby="t-tes"><h2 id="t-tes">Testes que provam a correção</h2>');
  sections.push('<p>O que dá para automatizar vira teste no próprio projeto (testes integrados e os demais); o que ainda não dá fica no playbook, com uma pessoa, e com o tempo vai sendo automatizado. No Kiro, a skill <code>lastro-testes</code> transforma controles do playbook em testes, e um teste só vale se falhar quando o controle some.</p></section>');
  return tabPage('correcao.html', { report, theme, now, sections, nav: [['como-funciona', 'Como funciona'], ['previsiveis', 'O kit corrige'], ['pedem-codigo', 'Pedem código'], ['testes', 'Testes']] });
}

/** Fase 6, validação humana: os testes manuais sem prova, o que provavelmente não se aplica e as decisões. */
function validationPage({ report, now, theme, catalog, playbook }) {
  const inPlaybook = new Set(((playbook && playbook.items) || []).map((i) => i.id));
  const ctl = report.controls.filter((c) => c.state !== 'not_applicable').map((c) => ({ ...c, findings: c.findings || [], notes: c.notes || [] }));
  const gaps = PM.analyzeGaps({ ...report, controls: ctl });
  const na = new Set(gaps.likelyNA.map((x) => x.id));
  const open = ctl.filter((c) => c.state === 'unverified' && c.checkType === 'manual' && !na.has(c.id)).sort(bySevId);
  const sections = [];
  sections.push('<section id="manuais" aria-labelledby="t-man"><h2 id="t-man">O que uma pessoa precisa testar</h2>');
  sections.push(`<p class="lead">${h(`${open.length} controle(s) manual(is) sem prova, do mais grave ao menos grave.`)} Cada um tem o roteiro no playbook, com o que a máquina já testou e a atestação pronta. Quem testa registra a atestação, com prazo; quem escreveu o código não deve ser a única pessoa a atestar um controle de nível alto.</p>`);
  sections.push(open.length
    ? table('Testes manuais pendentes', ['Controle', 'Gravidade', 'Como verificar', 'Roteiro'], open.map((c) => [
      `<strong>${h(c.id)}</strong> ${h(c.title)}${c.partial ? ' <span class="badge info">prova parcial da máquina</span>' : ''}`, sevBadge(c.severity),
      h(clip((catalog.byId.get(c.id) || {}).howToVerify || '-', 240)),
      inPlaybook.has(c.id) ? `<a href="playbook.html#pb-${h(c.id)}">abrir no playbook</a>` : '<span class="empty">-</span>',
    ]))
    : '<p class="empty">Nenhum teste manual pendente.</p>');
  sections.push('</section>');
  sections.push('<section id="nao-se-aplica" aria-labelledby="t-nsa"><h2 id="t-nsa">Provavelmente não se aplicam</h2>');
  sections.push('<p>O kit não viu nesta aplicação o que estes controles protegem. Uma pessoa confirma e registra "não se aplica" com a justificativa (o trecho pronto sai em <code>lastro gaps</code>). Até lá, eles continuam sem prova.</p>');
  sections.push(gaps.likelyNA.length
    ? table('Para confirmar', ['Controle', 'Por que o kit acha que não se aplica'], gaps.likelyNA.map((x) => [`<strong>${h(x.id)}</strong> ${h(x.title || '')}`, h(clip(x.why || x.reason || '-', 220))]))
    : '<p class="empty">Nenhum.</p>');
  sections.push('</section>');
  sections.push(...decisionSections(report, now));
  return tabPage('validacao.html', { report, theme, now, sections, nav: [['manuais', 'Testes manuais'], ['nao-se-aplica', 'Não se aplica?'], ['registro', 'Decisões registradas'], ['pendentes', 'Decisões pendentes']] });
}

const deltaText = (a, b) => (b === null || b === undefined ? '' : ` (${a - b >= 0 ? '+' : ''}${String(Math.round((a - b) * 10) / 10).replace('.', ',')} ponto(s) desde o último registro)`);
const prevOf = (history, current) => {
  const prev = history.length ? history[history.length - 1] : null;
  return prev && prev.generatedAt !== current.generatedAt ? prev : null;
};

/** Fase 3, diagnóstico: o sumário executivo, a nota por escopo e por fase, e cada controle por escopo. */
function diagnosticPage({ report, now, theme }) {
  const s = report.score;
  const story = ST.buildStory(report, { now });
  const list = ST.scopes(report, { now });
  const sections = [];
  sections.push('<section id="sumario" aria-labelledby="t-sum"><h2 id="t-sum">Sumário executivo</h2><div class="panel">');
  sections.push(executiveSummary(report, list));
  if (story.why.length) sections.push('<h3>Por que a nota está assim</h3>', `<ul>${story.why.map((x) => `<li>${h(x)}</li>`).join('')}</ul>`);
  sections.push('<p class="why">A Nota SSDLC mede o ciclo seguro no que foi comprovado. Verificado vale 1, prova parcial e atestação autodeclarada valem metade, falhando e prática sem evidência valem zero, e o que o LASTRO ainda não testa fica fora da conta. "Já implementado" quer dizer provado: pela máquina a cada execução, ou por uma pessoa com atestação que tem prazo.</p>');
  sections.push('</div></section>');
  const S = report.ssdlc;
  const counts = new Map(list.map((x) => [x.pack, x]));
  const title = packTitleOf(report);
  const scopesSs = S ? [...S.scopes].sort((a, b) => num(b.grade) - num(a.grade) || a.pack.localeCompare(b.pack)) : [];
  sections.push('<div class="cols" id="ranking">');
  sections.push('<section aria-labelledby="t-rank"><h2 id="t-rank">Nota por escopo</h2><div class="panel">', scopesSs.length ? rankList(scopesSs.map((x) => {
    const c = counts.get(x.pack) || { done: [], failing: [], missing: [] };
    const ok = x.grade !== null && x.band !== 'nao-avaliavel';
    return {
      name: title(x.pack), nameHtml: `<a href="#esc-${h(x.pack)}">${h(title(x.pack))}</a>`, value: ok ? x.grade : NaN, text: ok ? gradeText(x.grade) : 'não avaliável',
      sub: `${pctText(x.provenPct)} comprovado · ${c.done.length} implementado(s) · ${c.failing.length} falhando · ${c.missing.length} falta provar`,
    };
  }), 'Nota SSDLC de cada escopo, de 0 a 10') : '<p class="empty">Sem dados por escopo.</p>', '</div></section>');
  sections.push('<section aria-labelledby="t-fase"><h2 id="t-fase">Maturidade por fase do ciclo</h2><div class="panel">', S && S.phases.length ? rankList(S.phases.map((p) => ({
    name: p.name, nameHtml: h(p.name), value: p.grade === null ? NaN : p.grade, text: p.grade === null ? 'sem dado' : gradeText(p.grade), sub: `${p.bandText} · ${pctText(p.provenPct)} comprovado · ${num(p.counted)} de ${num(p.total)} controle(s) na conta`,
  })), 'Nota SSDLC de cada fase do ciclo de desenvolvimento, de 0 a 10') : '<p class="empty">Sem dados por fase.</p>', '</div></section>');
  sections.push('</div>');
  const sc = scopeSections(report, now);
  sections.push(...sc.sections);
  return tabPage('diagnostico.html', { report, theme, now, sections, nav: [['sumario', 'Sumário executivo'], ['ranking', 'Escopos e fases'], ...sc.nav] });
}

/** Fase 4, priorização: as decisões para agora, a lista de ação, por que importam e o que cabe a cada papel. */
function priorityPage({ report, history, current, tickets, now, theme, catalog }) {
  const s = report.score;
  const disc = (report.threatModel && report.threatModel.discovery) || null;
  const sections = [];
  const list = decisionsNow(report);
  sections.push('<section id="decisoes-agora" aria-labelledby="t-dec-agora"><h2 id="t-dec-agora">Decisões para agora</h2>');
  sections.push(list.length
    ? ['<ol class="decide-grid">', ...list.map((d) => `<li class="decide d-${d.tone}"><p class="decide-who">${h(d.who)}</p><h3>${h(d.title)}</h3><p>${h(d.why)}</p>${d.changes ? `<p class="why">${h(`O que muda: ${d.changes}. O que não muda: ${d.keeps}.`)}</p>` : ''}<p class="decide-link"><a href="${h(d.href)}">${h(d.link)} →</a></p></li>`), '</ol>'].join('') // lastro-ignore xss-sinks: tone vem de lista fixa; textos e links escapados com h()
    : '<p class="empty">Nenhuma decisão pendente.</p>');
  sections.push('</section>');

  const prio = priorityControls(report);
  sections.push('<section id="acao" aria-labelledby="t-acao"><h2 id="t-acao">Controles que exigem ação</h2>');
  sections.push('<p>A ordem: primeiro o que bloqueia o portão de CI, depois o que falha, depois o que é alto ou crítico e está sem prova. Dentro de cada grupo, pela gravidade.</p>');
  sections.push(prio.length
    ? table(`Em ordem de prioridade${prio.length > 15 ? ` (15 de ${prio.length}; a lista completa está no Diagnóstico)` : ''}`, ['Controle', 'Escopo', 'Gravidade', 'Situação', 'Próximo passo'],
      prio.slice(0, 15).map((c) => [`<strong>${h(c.id)}</strong> ${h(c.title)}`, h(c.pack), sevBadge(c.severity), badge(STATE_BADGE(c)), h(firstSentence(ST.nextOf({ ...c, findings: c.findings || [], notes: c.notes || [] }, disc)))]))
    : '<p class="empty">Nenhum controle falhando nem controle alto ou crítico sem prova.</p>');
  sections.push('</section>');
  sections.push('<section id="por-que-importam" aria-labelledby="t-pqi"><h2 id="t-pqi">Controles prioritários: por que importam</h2>', whyCards(report, catalog, now), '</section>');
  const story = ST.buildStory(report, { history, current, now });
  sections.push(...ui.storySectionHtml({ ...story, headline: null, why: [] }));

  const blockers = report.controls.filter((c) => (c.findings || []).some((f) => f.blocking));
  const al = attestationAlerts(report, now);
  const open = tickets.filter((t) => t.status === 'open' || t.status === 'in_progress');
  const byPri = ['P0', 'P1', 'P2', 'P3'].map((p) => `${p}: ${open.filter((t) => t.priority === p).length}`).join(', ');
  sections.push('<div class="cols" id="papeis">');
  sections.push('<section class="panel" id="dev" aria-labelledby="t-dev"><h2 id="t-dev">Para quem desenvolve: o que fazer agora</h2>');
  sections.push(blockers.length
    ? table('Bloqueiam o portão', ['Controle', 'Achados', 'Como corrigir'], blockers.map((c) => [`<strong>${h(c.id)}</strong> ${h(c.title)}`, String(c.findings.filter((f) => f.blocking).length), h(c.remediation || '-')]))
    : '<p>Nenhum achado novo bloqueia o portão.</p>');
  sections.push(`<p>Próximo passo para a maturidade: ${h(s.nextStep)}</p>`);
  sections.push('<p>Correções previsíveis: aba <a href="correcao.html">Correção</a> (<code>lastro fix</code>). Requisitos de uma funcionalidade nova: aba <a href="construcao.html">Construção</a>. Caminho de prova de cada controle: <code>lastro gaps</code>.</p></section>');
  sections.push('<section class="panel" id="appsec" aria-labelledby="t-appsec"><h2 id="t-appsec">Para o time de segurança: decisões e prazos</h2>');
  sections.push(table('Pendências de governança e risco', ['Item', 'Situação'], [
    ['Atestações que vencem em até 30 dias', al.soon.length ? h(al.soon.map((a) => `${a.id} (${a.left < 0 ? 'vencida' : `${a.left} dia(s)`}, ${a.by})`).join('; ')) : 'nenhuma'],
    ['Atestações vencidas', al.expired.length ? h(al.expired.map((a) => a.id).join(', ')) : 'nenhuma'],
    ['Riscos aceitos em vigor', String(num(report.summary.accepted))],
    ['Dívida registrada no baseline', `${num(report.summary.debt)} achado(s)`],
    ['Risco confirmado', h(riskCell(report.risk.summary.confirmed))],
    ['Risco potencial (sem prova)', h(riskCell(report.risk.summary.potential))],
    ['Modelo de ameaças', h(`${num(current.threats.total)} ameaça(s): ${num(current.threats.exposed)} exposta(s), ${num(current.threats.mitigated)} mitigada(s), ${num(current.threats.pending)} sem decisão`)],
    ['Verificações automáticas', h(`${num(s.automated.verified)} passaram, ${num(s.automated.failed)} falharam, ${num(s.automated.notRun)} não rodaram`)],
    ['Tickets abertos (.lastro/backlog)', open.length ? h(`${open.length} (${byPri})`) : 'nenhum'],
  ]));
  sections.push('</section></div>');
  return tabPage('priorizacao.html', {
    report, theme, now, sections,
    nav: [['decisoes-agora', 'Decisões para agora'], ['acao', 'Exigem ação'], ['por-que-importam', 'Por que importam'], ['em-resumo', 'Em resumo'], ['papeis', 'Dev e segurança']],
  });
}

/** As notas por dimensão: um cartão por público, com a barra de 0 a 10 e o que entra na conta. */
function dimensionsSection(dims) {
  const out = ['<section id="dimensoes" aria-labelledby="t-dim"><h2 id="t-dim">As notas, por dimensão</h2>'];
  out.push('<p class="lead">Separada, cada público lê a sua: segurança, qualidade, boas práticas, a maturidade do processo (a Nota SSDLC) e a conformidade com o catálogo. Todas vêm dos mesmos estados dos controles. Segurança, qualidade e boas práticas usam a conta do alcance do LASTRO, em que controle sem prova conta zero.</p>');
  out.push('<div class="cards">');
  for (const d of dims) {
    const value = Number.isFinite(d.grade) ? `${h(gradeText(d.grade))}<small> /10</small>` : 'n/d';
    out.push(kpi(d.name, value, `${d.note}${d.capReason ? `; ${d.capReason}` : ''}`, toneOf(Number.isFinite(d.grade) ? d.grade : NaN)));
  }
  out.push('</div><div class="panel">');
  out.push(rankList(dims.filter((d) => Number.isFinite(d.grade)).map((d) => ({ name: d.name, nameHtml: h(d.name), value: d.grade, text: gradeText(d.grade), sub: `para ${d.who}` })), 'Nota de cada dimensão, de 0 a 10'));
  out.push('</div>');
  out.push('<p class="why">Segurança, qualidade e boas práticas usam a mesma conta da nota geral (postura e cobertura, pelo peso da gravidade), só com os controles daquela natureza, e o mesmo teto quando há achado bloqueante. A maturidade do SSDLC é a Nota SSDLC: média das fases do ciclo no que foi comprovado, para uma fase fraca não se esconder. A conformidade conta controles verificados sobre os aplicáveis, sem peso. Os fatos de engenharia (testes, lint, CI) aparecem no relatório técnico e não entram em nota.</p></section>');
  return out;
}

/**
 * Dashboard (fase 8 do ciclo, a primeira página da interface da aplicação, aberta pela Apresentação): a Nota SSDLC com o comprovado, as fases, os escopos, o que fazer
 * por risco, a evolução, as notas por dimensão, o histórico e o que exportar.
 */
function dashboardPage({ report, history, current, now, theme, catalog, coverage }) {
  const s = report.score;
  const S = report.ssdlc;
  const prev = prevOf(history, current);
  const lostProbes = prev ? ST.probesLost(prev, current) : [];
  const dims = DIM.computeDimensions(report, { riskMap: catalog.riskMap, coverage });
  const title = packTitleOf(report);
  const sections = [];
  const ok = ssEvaluable(S);

  const weak = S ? S.phases.filter((p) => p.band === 'nao-avaliavel').map((p) => p.name) : [];
  const clampPct = (v) => Math.min(100, Math.max(0, Math.round(num(v))));

  // A nota e o comprovado, lado a lado, com o número grande (o layout aprovado do dashboard).
  sections.push('<section id="nota" aria-labelledby="t-nota"><h2 id="t-nota" class="vh">A nota do ciclo de desenvolvimento seguro</h2>');
  if (S) {
    const c = S.composition;
    const target = report.context && Number.isFinite(report.context.targetGrade) ? report.context.targetGrade : null;
    const left = ['<div class="panel"><p class="ss-label">Nota SSDLC</p>'];
    if (ok) {
      left.push(`<div class="ss-big"><span class="ss-num">${h(gradeText(S.grade))}</span><span class="ss-of">/ 10</span><span class="pill ${S.band === 'consistente' ? 'p-ok' : 'p-warn'}">${h(S.bandText)}</span></div>`); // lastro-ignore xss-sinks: classe de lista fixa; textos com h()
      if (target !== null) left.push(`<p>${h(`Meta pelo risco da aplicação: ${gradeText(target)}${S.grade >= target ? ' (atingida)' : ` (faltam ${gradeText(Math.round((target - S.grade) * 10) / 10)})`}.`)}</p>`);
    } else {
      left.push('<div class="ss-big"><span class="ss-num ss-na">não avaliável ainda</span></div>');
      left.push(`<p>${h(`A nota só aparece a partir de 30% comprovado. Hoje são ${pctText(S.provenPct)}.`)}</p>`);
    }
    left.push('<p>O quanto a aplicação segue o ciclo seguro, no que foi comprovado.</p>');
    if (ok && S.band === 'preliminar') left.push(`<p class="ss-small">${h(weak.length ? `Preliminar: ${weak.length === 1 ? 'uma fase tem' : `${weak.length} fases têm`} menos de 30% comprovado (${weak.join(', ')}).` : 'Preliminar: menos de 70% comprovado.')}</p>`);
    if (weak.length) left.push('<p class="ss-small">Entram na média mesmo assim: uma fase fraca não se esconde atrás de uma forte.</p>');
    left.push(`<p class="ss-small">${h(S.capReason ? `Teto por vulnerabilidade confirmada: ${S.capReason}.` : 'Teto por vulnerabilidade confirmada: não aplicado (nenhuma confirmada).')}</p>`);
    const gd = prev && ok && Number.isFinite(prev.ssdlcGrade) ? deltaText(S.grade, prev.ssdlcGrade) : '';
    if (gd) left.push(`<p class="ss-small">${h(`Nota${gd}.`)}</p>`);
    left.push('</div>');

    const right = ['<div class="panel"><p class="ss-label">Comprovado pelo LASTRO</p>'];
    right.push(`<div class="ss-big"><span class="ss-num ss-pct">${h(pctText(S.provenPct))}</span><span>do que se aplica a esta aplicação</span></div>`);
    right.push(ui.bar([{ cls: 'seg-ok', label: 'Máquina', value: c.machinePct }, { cls: 'seg-info', label: 'Validado por outra pessoa', value: c.validatedPct }, { cls: 'seg-warn', label: 'Autodeclarado', value: c.selfPct }]));
    right.push(`<ul class="ss-legend"><li><i class="seg-ok"></i>${h(`máquina ${pctText(c.machinePct)}`)}</li><li><i class="seg-info"></i>${h(`validado por outra pessoa ${pctText(c.validatedPct)}`)}</li><li><i class="seg-warn"></i>${h(`autodeclarado ${pctText(c.selfPct)}`)}</li></ul>`);
    const pd = prev && Number.isFinite(prev.ssdlcProvenPct) ? deltaText(S.provenPct, prev.ssdlcProvenPct) : '';
    if (pd) right.push(`<p class="ss-small">${h(`Comprovado${pd}.`)}</p>`);
    right.push('<p class="ss-small">Abaixo de 30%: "não avaliável". De 30% a 69%: preliminar. 70% ou mais: consistente.</p>');
    const next = !ok ? `Para a nota aparecer: chegar a 30% comprovado${weak.length ? `, começando por ${weak.join(' e ')}` : ''}.`
      : S.band === 'preliminar' ? `Para sair de "preliminar": chegar a 70% comprovado${weak.length ? `, começando por ${weak.join(' e ')}` : ''}.` : null;
    if (next) right.push(`<p><strong>${h(next)}</strong></p>`);
    right.push(`<p><a href="limites.html#alcance">${h(`Alcance do LASTRO nesta aplicação: ${gradeText(s.grade)} de 10 → ver na aba Limites`)}</a></p></div>`);
    sections.push('<div class="ss-top">', ...left, ...right, '</div>');
    // Governança do ciclo: transversal. Começa no desenho (fase 1) e acompanha todas as fases; nota própria.
    const G = S.governance;
    if (G) {
      const gok = G.grade !== null && G.band !== 'nao-avaliavel';
      sections.push(`<div class="panel" id="governanca" style="margin-top:18px"><p class="ss-label">Governança do ciclo</p><div class="ss-big"><span class="ss-num${gok ? '' : ' ss-na'}">${h(gok ? gradeText(G.grade) : 'pouca prova')}</span>${gok ? '<span class="ss-of">/ 10</span>' : ''}<span>${h(`${pctText(G.provenPct)} comprovado · ${G.counted} de ${G.total} controle(s) na conta`)}</span></div><p>Começa no desenho (fase 1) e acompanha todas as fases: política, papéis, critérios de risco e prazos (SAMM Governance e o grupo PO do NIST SSDF). Sem ela, os processos das outras fases não se sustentam.</p><p class="ss-small">Não entra na média das fases: a Nota SSDLC é a média do ciclo, e a governança tem nota própria. Os controles dela também contam nas fases em que atuam.</p></div>`); // lastro-ignore xss-sinks: textos e números escapados com h() e pctText()
    }
  }
  const gate = `Portão de CI: ${VERDICT_PT[report.verdict]} (${num(report.summary.blocking)} achado(s) bloqueante(s)).`;
  const pr = S && S.process;
  const confirm = pr ? (pr.confirmed ? ` Confirmado por ${pr.declared.by} em ${pr.declared.at}.` : pr.declared ? '' : ' Detectado no repositório; confirme com lastro processo.') : '';
  sections.push(`<p class="why">${h(`${gate}${pr ? ` Processo: ${pr.label}.${confirm}` : ''}`)}</p>`);
  if (S && S.process && S.process.contradiction) sections.push(`<p class="note">${h(S.process.contradiction)}</p>`);
  if (lostProbes.length) sections.push(`<p class="note">A execução anterior rodou ${h(lostProbes.join(' e '))} e esta não: a variação desde o último registro mistura medidas diferentes. Compare execuções do mesmo tipo.</p>`);
  sections.push('</section>');

  if (S) {
    // Por fase: barra cheia é a nota; a faixa clara por trás é quanto da fase foi comprovado.
    sections.push('<section id="fases-ssdlc" aria-labelledby="t-fs"><div class="panel"><h2 id="t-fs">Por fase do ciclo</h2>');
    sections.push('<p class="ss-small">Barra cheia = nota da fase. Faixa clara = quanto da fase foi comprovado.</p><ul class="ss-phases" aria-label="Nota SSDLC de cada fase do ciclo, de 0 a 10">');
    for (const p of S.phases) {
      const tone = p.band === 'consistente' ? 'ok' : p.band === 'nao-avaliavel' ? 'warn' : '';
      const val = p.grade === null ? 'sem dado' : gradeText(p.grade);
      const st = `${p.band === 'preliminar' ? '' : `${p.bandText} · `}${pctText(p.provenPct)} comprovado`;
      sections.push(`<li><span class="rank-name">${h(p.name)}<small>${h(`${p.counted} de ${p.total} controle(s) na conta`)}</small></span><span class="ss-track" role="img" aria-label="${h(`${p.name}: nota ${val}, ${st}`)}"><span class="ss-proven" style="width:${num(clampPct(p.provenPct))}%"></span><span class="ss-fill${tone ? ` f-${tone}` : ''}" style="width:${num(p.grade === null ? 0 : Math.round(clamp10(p.grade) * 10))}%"></span></span><span class="ss-val">${h(val)}</span><span class="ss-st ${tone}">${h(st)}</span></li>`); // lastro-ignore xss-sinks: tom de lista fixa; textos com h() e números com num()
    }
    sections.push('</ul><p class="why">A governança do ciclo (SECURITY.md, riscos aceitos, proteção de branch, chaves, classificação de dados, prazos de correção, CODEOWNERS do agente, integridade do kit e o processo com spec) aparece acima, com nota própria: ela acompanha todas as fases.</p></div></section>');

    // Por escopo: um bloco por escopo, do mais alto para o mais baixo; sem prova suficiente, tracejado.
    const sc = [...S.scopes].map((x) => ({ ...x, okx: x.grade !== null && x.band !== 'nao-avaliavel' }))
      .sort((a, b) => (b.okx - a.okx) || num(b.grade) - num(a.grade) || a.pack.localeCompare(b.pack));
    sections.push('<section id="escopos-ssdlc" aria-labelledby="t-es"><div class="panel"><h2 id="t-es">Por escopo</h2><ul class="ss-scopes">');
    for (const x of sc) {
      const cls = !x.okx ? 's-na' : x.grade < 5 ? 's-bad' : '';
      sections.push(`<li class="${cls}"><a href="diagnostico.html#esc-${h(x.pack)}" title="${h(`${pctText(x.provenPct)} comprovado`)}"><span>${h(title(x.pack))}</span><b>${h(x.okx ? gradeText(x.grade) : 'não avaliável')}</b></a></li>`); // lastro-ignore xss-sinks: classe de lista fixa; textos e o id do escopo com h()
    }
    sections.push('</ul><p class="why">Cada bloco leva ao escopo no Diagnóstico. Abaixo de 30% comprovado, o escopo aparece como não avaliável.</p></div></section>');

    // A fila, do maior risco para o menor.
    const q = S.queue;
    sections.push('<section id="fila" aria-labelledby="t-fila"><div class="panel"><h2 id="t-fila">O que fazer agora, do maior risco para o menor</h2>');
    if (q.fix.length) sections.push(`<h3>${h(`1. Vulnerabilidades e falhas confirmadas (${q.fix.length})`)}</h3>`, todoList(q.fix, { more: ['priorizacao.html#acao', 'Ver a lista completa'] }));
    else sections.push('<div class="ss-clear"><p><strong>1. Vulnerabilidades e falhas confirmadas: nenhuma.</strong></p><p class="why">Nada falha no código de produção. O que muda: nada a corrigir agora. O que não muda: o código.</p></div>');
    sections.push(`<h3>${h(`2. O que falta comprovar (${q.prove.length})`)}</h3>`, q.prove.length ? todoList(q.prove, { more: ['validacao.html#manuais', 'Ver o que testar e o playbook'] }) : '<p class="empty">Nada a comprovar.</p>');
    sections.push(`<h3>${h(`3. Práticas que faltam no ciclo (${q.practices.length})`)}</h3>`, q.practices.length ? todoList(q.practices, { more: ['validacao.html#manuais', 'Ver o roteiro de cada uma'] }) : '<p class="empty">Nenhuma prática do ciclo sem evidência.</p>');
    sections.push('</div></section>');
  }

  // A evolução: com um registro só, uma frase; a partir de dois, o gráfico.
  const points = [...history];
  const last = history[history.length - 1];
  if (!last || last.generatedAt !== current.generatedAt) points.push(current);
  sections.push('<section id="evolucao" aria-labelledby="t-evo"><div class="panel"><h2 id="t-evo">Evolução</h2>');
  if (points.length < 2) sections.push(`<p>${h(`Nota SSDLC: primeiro registro (${ok ? gradeText(S.grade) : 'não avaliável'}). Comprovado: ${pctText(S ? S.provenPct : 0)}. As próximas rodadas aparecem aqui, com o que mudou e por quê.`)}</p><p class="why">Grave um registro a cada versão com <code>lastro history --write</code>.</p>`);
  else sections.push(evolutionSvg(points));
  sections.push('</div></section>');
  sections.push(...phaseStripSection(report, now));
  sections.push(...dimensionsSection(dims));
  sections.push(...historySections(history, current));
  sections.push('<section id="exportar" aria-labelledby="t-exp"><h2 id="t-exp">Para exportar e compartilhar</h2><ul class="link-list">');
  sections.push('<li><a href="relatorio.html"><strong>Relatório técnico</strong></a><span>O relatório completo desta execução: risco, achados, ASVS, limites e legenda. Imprime bem em PDF pelo navegador.</span></li>');
  sections.push('<li><a href="playbook.html"><strong>Playbook</strong></a><span>O roteiro de cada teste manual, para quem vai testar.</span></li>');
  sections.push('<li><a href="controles.csv"><strong>Controles (CSV)</strong></a><span>Um controle por linha: escopo, natureza, gravidade, estado, se bloqueia, como foi provado e o achado. Separado por ponto e vírgula, abre direto na planilha.</span></li>');
  sections.push('<li><a href="notas.csv"><strong>Notas por dimensão (CSV)</strong></a><span>As cinco notas desta página, com o que entra em cada uma.</span></li>');
  sections.push('<li><strong>Em PDF</strong><span>Abra o relatório técnico ou esta página e use "Imprimir" no navegador, com "Salvar como PDF". A versão impressa tira a navegação e mantém as cores do cabeçalho em preto.</span></li>');
  sections.push('<li><strong>No terminal</strong><span><code>lastro report --out relatorio.html</code>, <code>lastro report --format csv --out controles.csv</code>, <code>lastro check --out resultado.json</code> e <code>lastro history --write</code> (a cada versão ou no CI).</span></li>');
  sections.push('</ul></section>');
  return tabPage('dashboard.html', {
    report, theme, now, sections, title: `${report.profile.name}: dashboard do ciclo de desenvolvimento seguro`, docTitle: `Dashboard: ${report.profile.name}`, eyebrow: `Dashboard · ${report.profile.name}`,
    meta: [[`Rodada de ${fmtDate(report.generatedAt).split(',')[0]}`, runKind(report), S && S.process ? `processo: ${S.process.label}` : null].filter(Boolean).join(' · ')],
    nav: [['nota', 'A nota'], ...(S && S.governance ? [['governanca', 'Governança']] : []), ...(S ? [['fases-ssdlc', 'Por fase'], ['escopos-ssdlc', 'Por escopo'], ['fila', 'O que fazer agora']] : []), ['fases', 'As fases'], ['dimensoes', 'Por dimensão'], ['evolucao', 'Evolução'], ['registros', 'Registros'], ['mudancas', 'O que mudou'], ['exportar', 'Exportar']],
  });
}

/** Os registros do histórico e o que mudou desde o anterior. */
function historySections(history, current) {
  const all = [...history];
  if (!all.length || all[all.length - 1].generatedAt !== current.generatedAt) all.push({ ...current, _current: true });
  const sections = ['<section id="registros" aria-labelledby="t-reg"><h2 id="t-reg">Registros</h2>'];
  if (!history.length) sections.push('<p>Ainda não há histórico gravado. Rode <code>lastro history --write</code> a cada versão (ou no CI) para acompanhar a evolução.</p>');
  sections.push(table('Execuções, da mais recente à mais antiga', ['Data', 'Portão', 'Nota SSDLC', 'Comprovado', 'Alcance', 'Provado (catálogo)', 'Falhando', 'Bloqueantes', 'Risco confirmado', 'Ameaças expostas'],
    [...all].reverse().map((s) => [h(`${s.generatedAt.slice(0, 16).replace('T', ' ')}${s._current ? ' (agora, não gravado)' : ''}`), h(VERDICT_PT[s.verdict]), h(Number.isFinite(s.ssdlcGrade) ? gradeText(s.ssdlcGrade) : '-'), h(Number.isFinite(s.ssdlcProvenPct) ? pctText(s.ssdlcProvenPct) : '-'), h(gradeText(s.grade)), h(pctText(s.provenPct)), h(pctText(s.failedPct)), String(num(s.summary.blocking)), h(riskCell(s.risk.confirmed)), String(num(s.threats.exposed))])));
  sections.push('</section>');
  const prev = all.length > 1 ? all[all.length - 2] : null;
  const d = diff(prev, all[all.length - 1]);
  sections.push('<section id="mudancas" aria-labelledby="t-mud"><h2 id="t-mud">O que mudou desde o registro anterior</h2>');
  if (!prev) sections.push('<p>É preciso ao menos um registro anterior para comparar.</p>');
  else {
    const row = (x) => [h(x.id), h(x.from ? STATE_PT[x.from] : '-'), h(x.to ? STATE_PT[x.to] : '-')];
    const rows = [...d.worsened.map((x) => ['piorou', ...row(x)]), ...d.improved.map((x) => ['melhorou', ...row(x)]), ...d.added.map((x) => ['entrou', ...row(x)]), ...d.removed.map((x) => ['saiu', ...row(x)])];
    sections.push(rows.length ? table('Controles com estado diferente', ['Mudança', 'Controle', 'Antes', 'Agora'], rows.map((r) => [h(r[0]), r[1], r[2], r[3]])) : '<p>Nenhum controle mudou de estado.</p>');
    if (prev.catalog !== all[all.length - 1].catalog) sections.push('<p>Atenção: a versão do catálogo mudou entre os dois registros. Controles novos podem mudar os números sem que nada mude na aplicação.</p>');
  }
  sections.push('</section>');
  return sections;
}

/** Monta as páginas. Devolve { 'index.html': ..., ... }. */
function buildSite({ report, history, current, playbook, tickets = [], coverage = null, now = new Date(), theme = null, catalog = null, landing = null }) {
  const cat = catalogOf(catalog);
  return {
    'index.html': landingPage({ report, now, theme, landing }),
    'desenho.html': designPage({ report, now, theme }),
    'construcao.html': buildPage({ report, now, theme, catalog: cat }),
    'diagnostico.html': diagnosticPage({ report, now, theme }),
    'priorizacao.html': priorityPage({ report, history, current, tickets, now, theme, catalog: cat }),
    'correcao.html': fixPage({ report, now, theme, catalog: cat }),
    'validacao.html': validationPage({ report, now, theme, catalog: cat, playbook }),
    'limites.html': limitsPage({ report, now, theme }),
    'dashboard.html': dashboardPage({ report, history, current, now, theme, catalog: cat, coverage }),
    'referencias.html': referencesPage({ report, now, theme }),
    'relatorio.html': withNav(formatHtml(report, { coverage, theme }), 'relatorio.html'),
    'playbook.html': withNav(formatPlaybookHtml(playbook, { theme }), 'playbook.html'),
    'controles.csv': DIM.controlsCsv(report, { riskMap: cat.riskMap }),
    'notas.csv': DIM.dimensionsCsv(DIM.computeDimensions(report, { riskMap: cat.riskMap, coverage })),
  };
}

/**
 * Grava o portal numa pasta. Só escreve numa pasta vazia, nova, ou que já seja um portal do LASTRO (tem o marcador):
 * assim o comando nunca apaga nem sobrescreve arquivos de outra coisa.
 */
function writeSite(dir, pages) {
  const target = path.resolve(dir);
  if (fs.existsSync(target)) {
    if (!fs.statSync(target).isDirectory()) throw new Error(`${target} existe e não é uma pasta.`);
    const entries = fs.readdirSync(target);
    if (entries.length && !entries.includes(MARKER)) throw new Error(`${target} não está vazia e não é um portal do LASTRO: escolha uma pasta nova.`);
    const foreign = entries.filter((e) => e !== MARKER && !PAGE_NAMES.has(e) && !EXPORTS.has(e) && !LEGACY.includes(e));
    if (foreign.length) throw new Error(`${target} tem arquivos que não são do portal (${foreign.slice(0, 3).join(', ')}): escolha uma pasta nova.`);
  }
  for (const name of Object.keys(pages)) if (!PAGE_NAMES.has(name) && !EXPORTS.has(name)) throw new Error(`página desconhecida: ${name}`);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, MARKER), 'Pasta gerada por "lastro site". Pode ser apagada e gerada de novo.\n');
  for (const [name, html] of Object.entries(pages)) fs.writeFileSync(path.join(target, name), html);
  // Páginas de uma versão anterior do portal: só chegam aqui numa pasta que já é portal (tem o marcador).
  for (const old of LEGACY) {
    const f = path.join(target, old);
    if (fs.existsSync(f) && fs.lstatSync(f).isFile()) fs.unlinkSync(f);
  }
  return target;
}

module.exports = { buildSite, writeSite, evolutionSvg, attestationAlerts, PAGES, PAGE_NAMES, EXPORTS, LEGACY, MARKER };
