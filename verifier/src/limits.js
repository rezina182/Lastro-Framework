'use strict';

// Fase 7 (limites do LASTRO): o que o kit não mediu nesta aplicação, separado em três partes.
//
//  1. O que você resolve hoje, sem mudar o kit: rodar no ambiente certo (--url, --active, --auth) e declarar no
//     perfil as rotas que as sondas precisam.
//  2. O que o kit precisa evoluir: controles manuais que a máquina ainda não testa, agrupados pela evolução que
//     os provaria (sonda nova, sonda com duas contas, leitura do código, configuração da plataforma), com o peso
//     de nota que cada evolução destravaria. É a fila de evolução do LASTRO.
//  3. O que fica com uma pessoa (processo e documento), e os limites de leitura do próprio kit nesta aplicação.
//
// Nada aqui conta como aprovado e nada muda a nota: só organiza o que o relatório já tem.

const PM = require('./proofmap');
const { WEIGHT } = require('./score');

const PROBE_GAP = /nada a testar|inconclusiva/i;
const pct = (n, d) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);

// A evolução do kit que provaria cada grupo de controles manuais.
const EVOLUTION = {
  sonda: { title: 'Sondas HTTP novas', what: 'Sondas que testam pela aplicação rodando o que hoje uma pessoa confere (limites de requisição, respostas de erro, cabeçalhos de rotas específicas).' },
  'sonda-auth': { title: 'Sondas com duas contas de teste', what: 'Sondas autenticadas que entram com duas contas e testam permissão por função, isolamento entre inquilinos e outras regras de negócio. Hoje elas cobrem leitura e escrita por objeto, CSRF, logout, cookie de sessão e atribuição em massa, e entram também em login com segundo fator por TOTP e token anti-robô de teste.' },
  codigo: { title: 'Leituras novas do código', what: 'Verificações que leem o repositório e acham o padrão no código (configuração, uso de biblioteca, ausência de proteção), sempre com confirmação de uma pessoa quando é indício.' },
  plataforma: { title: 'Leitura da configuração da plataforma', what: 'Leitura das configurações do GitHub ou da nuvem pela API (proteção de branch, revisão obrigatória, segredos), com um token de leitura.' },
};

const PROFILE_ACTION = { id: 'perfil', title: 'Declarar no perfil o que as sondas devem testar', how: 'Declare em authProbes as rotas de login, de objeto, de escrita e de logout (docs/SONDAS-AUTENTICADAS.md). Sem rota declarada, a sonda não tem o que testar e o controle fica sem prova.' };

// Ação que resolve cada motivo de "não rodou", pela nota da verificação.
function actionFor(why) {
  const w = String(why || '');
  if (/--active/.test(w)) return { id: 'active', title: 'Rodar as sondas ativas', how: 'lastro check --url URL --active --confirm-non-production, em local ou staging (envia TRACE, OPTIONS com Origin falsa e JSON malformado).' };
  if (/--auth|autenticad|contas? de teste/i.test(w)) return { id: 'auth', title: 'Rodar as sondas autenticadas', how: 'lastro check --url URL --auth --confirm-non-production, com o bloco authProbes no perfil e duas contas de teste.' };
  if (/--url|URL/.test(w)) return { id: 'url', title: 'Rodar contra a aplicação no ar', how: 'lastro check --url http://localhost:PORTA, em local ou staging. Nunca em produção.' };
  // O perfil não diz onde está o login ou as rotas que a sonda precisa: é o que quem usa o kit declara.
  if (/authProbes|paths\.login|rota de login/i.test(w)) return PROFILE_ACTION;
  // A verificação leu o código e não achou a tecnologia: ou a aplicação faz isso de outro jeito (outro framework,
  // um serviço de fora como o Firebase), ou o controle não se aplica. Uma pessoa confirma.
  if (/nenhum[ao]?\b.*encontrad|nada a conferir/i.test(w)) return { id: 'nada', title: 'A verificação não achou o que testar no código', how: 'Confira se a aplicação faz isso de outro jeito (outro framework, ou um serviço de fora como o Firebase, que cuida de senha e sessão). Se o controle não se aplica, registre "não se aplica" com a justificativa.' };
  return { id: 'outro', title: 'Conferir o motivo da verificação', how: 'O motivo está na nota de cada controle.' };
}

const weightOf = (list) => list.reduce((s, c) => s + (WEIGHT[c.severity] || 1), 0);

/**
 * Os limites desta execução. `report` é o resultado de runCheck. Devolve as ações de quem usa o kit, as evoluções
 * do kit (com o peso que destravariam), o que fica com uma pessoa e os limites de leitura da descoberta.
 */
function buildLimits(report) {
  const ctl = report.controls.filter((c) => c.state !== 'not_applicable').map((c) => ({ ...c, findings: c.findings || [], notes: c.notes || [] }));
  const byId = new Map(ctl.map((c) => [c.id, c]));
  const total = weightOf(ctl);
  const gaps = PM.analyzeGaps({ ...report, controls: ctl });
  const share = (ids) => pct(weightOf(ids.map((id) => byId.get(id)).filter(Boolean)), total);

  // 1. Ações de hoje: verificação automática que não rodou, e sonda sem o que testar.
  const actions = new Map();
  const addAction = (a, id, why) => {
    const cur = actions.get(a.id) || { ...a, controls: [], reasons: [] };
    if (!cur.controls.includes(id)) cur.controls.push(id);
    if (why && cur.reasons.length < 3 && !cur.reasons.includes(why)) cur.reasons.push(why);
    actions.set(a.id, cur);
  };
  for (const x of gaps.automatedNotRun) addAction(actionFor(x.why), x.id, x.why);
  for (const c of ctl.filter((x) => x.notes.some((n) => PROBE_GAP.test(n)))) {
    addAction(PROFILE_ACTION, c.id, c.notes.find((n) => PROBE_GAP.test(n)));
  }
  const today = [...actions.values()].map((a) => ({ ...a, weightPct: share(a.controls) })).sort((a, b) => b.weightPct - a.weightPct);

  // 2. Evoluções do kit: manuais que a máquina ainda não testa (nem em parte), fora os que provavelmente não se aplicam.
  const notYet = gaps.items.filter((i) => !i.runsToday && !i.likelyNA);
  const evolutions = Object.entries(EVOLUTION).map(([via, e]) => {
    const list = notYet.filter((i) => i.via === via);
    return { via, ...e, controls: list.map((i) => i.id), high: list.filter((i) => i.severity === 'critical' || i.severity === 'high').map((i) => i.id), weightPct: share(list.map((i) => i.id)) };
  }).filter((e) => e.controls.length).sort((a, b) => b.weightPct - a.weightPct);

  // 3. Com uma pessoa: processo, documento ou teste que nenhuma máquina faz.
  const human = notYet.filter((i) => i.via === 'pessoa').map((i) => i.id);
  // Em parte já testados pela máquina: a sonda que passa ajuda a atestação, mas não prova o controle inteiro.
  const partial = gaps.items.filter((i) => i.runsToday && !i.likelyNA).map((i) => i.id);

  // Limites de leitura: o que a descoberta não enxerga nesta aplicação.
  const d = (report.threatModel && report.threatModel.discovery) || {};
  const reading = [];
  const r = d.routes || { total: 0, byAuth: {} };
  if (report.profile && report.profile.flags && report.profile.flags.webApp && !r.total) reading.push({ title: 'Nenhuma rota lida', text: 'O perfil diz que é uma aplicação web, mas o kit não achou rotas: o framework pode não ser um dos que ele lê (Express e parecidos, Next.js, Flask e FastAPI).', evolution: 'Leitura de rotas de outros frameworks.' });
  if ((r.byAuth || {})['nao-vista']) reading.push({ title: `${r.byAuth['nao-vista']} rota(s) sem autenticação vista`, text: 'O kit lê texto e não enxerga toda forma de proteger uma rota (uma fábrica de roteador, um decorador, um proxy na frente). Cada uma precisa de uma pessoa olhando, ou da sonda com duas contas.', evolution: 'Seguir importações e middlewares entre arquivos.' });
  const loose = ((d.map && d.map.tables) || []).filter((t) => !t.areas.length);
  if (loose.length) reading.push({ title: `${loose.length} dado(s) sem área ligada`, text: 'O kit liga área e dado pelo nome da tabela no código das rotas. Uma área que passa por um serviço pode tocar dados que o mapa não mostra.', evolution: 'Seguir chamadas das rotas para os serviços.' });
  const j = d.journey || { pages: [] };
  const lost = j.pages.filter((p) => p.depth === null);
  if (lost.length) reading.push({ title: `${lost.length} página(s) sem caminho`, text: 'Nenhuma navegação lida leva a elas: menu montado por dados, link mandado por mensagem, ou página esquecida.', evolution: 'Ler menus montados por dados e outros frameworks de interface.' });
  if (d.sourceFilesRead >= 500) reading.push({ title: 'Limite de arquivos lidos', text: 'A descoberta lê até 500 arquivos de código; o resto ficou de fora do desenho.', evolution: 'Leitura por partes em repositórios grandes, ou excluir pastas que não importam (scan.excludePrefixes).' });
  const layers = d.layers || [];
  const OPS_NAME = { infra: 'infraestrutura', ci: 'CI' };
  const emptyOps = layers.filter((l) => OPS_NAME[l.id] && !l.items.length).map((l) => OPS_NAME[l.id]);
  if (emptyOps.length) reading.push({ title: `Sem ${emptyOps.join(' nem ')} no repositório`, text: 'O que vive fora do repositório (painel da hospedagem, CI de outra ferramenta) também fica fora do que o kit verifica.', evolution: 'Leitura da configuração da plataforma.' });

  return {
    totalControls: ctl.length,
    today, evolutions,
    human: { controls: human, weightPct: share(human) },
    partial: { controls: partial, weightPct: share(partial) },
    likelyNA: gaps.likelyNA.map((x) => x.id),
    reading,
    // O que o kit destravaria se evoluísse: soma das evoluções.
    kitWeightPct: Math.round(evolutions.reduce((s, e) => s + e.weightPct, 0) * 10) / 10,
    todayWeightPct: share([...new Set(today.flatMap((a) => a.controls))]),
  };
}

const ids = (list, n = 14) => `${list.slice(0, n).join(', ')}${list.length > n ? ` e mais ${list.length - n}` : ''}`;
const p = (n) => `${String(n).replace('.', ',')}%`;

/** O relatório dos limites em Markdown (lastro limites). */
function formatLimits(report, L) {
  const out = [`# Limites do LASTRO: ${report.profile.name}`, '', `Gerado em ${String(report.generatedAt).slice(0, 10)}. O que o kit não mediu nesta execução, por quê, e o que resolveria. Nada aqui conta como aprovado.`, ''];
  out.push('## 1. O que você resolve hoje, sem mudar o kit', '');
  if (!L.today.length) out.push('Nada: toda verificação automática rodou e nenhuma sonda ficou sem o que testar.', '');
  for (const a of L.today) out.push(`- **${a.title}** (${a.controls.length} controle(s), ${p(a.weightPct)} do peso): ${a.how}`, `  - Controles: ${ids(a.controls)}`, '');
  out.push('## 2. O que o kit precisa evoluir', '', `Se o kit evoluísse nestes caminhos, até ${p(L.kitWeightPct)} do peso poderia ser provado pela máquina em vez de depender de uma pessoa.`, '');
  if (!L.evolutions.length) out.push('Nenhum controle manual aberto que uma evolução do kit provaria.', '');
  for (const e of L.evolutions) out.push(`- **${e.title}** (${e.controls.length} controle(s), ${p(e.weightPct)} do peso${e.high.length ? `; ${e.high.length} alto(s) ou crítico(s)` : ''}): ${e.what}`, `  - Controles: ${ids(e.controls)}`, '');
  out.push('## 3. O que fica com uma pessoa', '');
  out.push(L.human.controls.length ? `${L.human.controls.length} controle(s), ${p(L.human.weightPct)} do peso, dependem de processo, documento ou teste de uma pessoa: ${ids(L.human.controls)}. O playbook traz o roteiro de cada um.` : 'Nenhum.', '');
  if (L.partial.controls.length) out.push(`Em parte já testados pela máquina (a sonda ajuda a atestação, mas não prova o controle inteiro): ${ids(L.partial.controls)}.`, '');
  if (L.likelyNA.length) out.push(`Provavelmente não se aplicam (uma pessoa confirma e registra): ${ids(L.likelyNA)}.`, '');
  out.push('## 4. Limites de leitura nesta aplicação', '');
  if (!L.reading.length) out.push('Nenhum limite de leitura apareceu nesta execução.', '');
  for (const x of L.reading) out.push(`- **${x.title}.** ${x.text} Evolução: ${x.evolution}`);
  out.push('', 'Cada lacuna é candidata à evolução do kit. As lições de cada aplicação entram no catálogo pelo ciclo de CONTRIBUTING.md.');
  return `${out.join('\n')}\n`;
}

module.exports = { buildLimits, formatLimits, actionFor, EVOLUTION };
