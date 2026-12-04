'use strict';

// Nota SSDLC da aplicação: o quanto ela segue o ciclo de desenvolvimento seguro, fase por fase, no que foi
// comprovado. Vem sempre junto do "comprovado": quanto do que se aplica o LASTRO de fato provou.
// Regras em docs/PROPOSTA-NOTA-SSDLC.md e docs/SCORE.md. Base: OWASP SAMM (resposta parcial vale fração, nota pela
// média das partes, uma área não compensa outra) e OpenSSF Scorecard (média ponderada pelo risco, inconclusivo fora
// da conta).
//
// Valor de cada controle aplicável:
//   verificado pela máquina ou atestado e validado por outra pessoa: 1
//   atestado só por quem fez (autodeclarado): 0,5, sempre marcado
//   prova parcial (sonda passou nas rotas do perfil; prática documentada na spec): 0,5
//   falhando, ou prática do time sem evidência: 0
//   o LASTRO ainda não alcança (técnico sem sonda ou leitura que o kit tenha): fora da conta
// "Desconhecido não é aprovado": nada sem prova soma ponto. Fora da conta não soma nem tira; reduz o comprovado.

const { execFileSync } = require('node:child_process');
const PM = require('./proofmap');

const WEIGHT = { critical: 10, high: 7.5, medium: 5, low: 2.5 };
// Controle do catálogo que mede a fração das mudanças de código que passaram pela spec (checks/process.js).
const SPEC_CONTROL = 'AG-015';
// Governança e planejamento: transversal, com nota própria (fora da média das fases).
const GOVERN = 'govern';
const PHASES = [
  ['govern', 'Governança e planejamento'],
  ['design', 'Requisitos e desenho'],
  ['build', 'Desenvolvimento'],
  ['test', 'Verificação e teste'],
  ['deploy', 'Entrega'],
  ['runtime', 'Operação e monitoramento'],
  ['respond', 'Resposta a vulnerabilidades'],
];
// Faixas do comprovado: abaixo de 30% a nota não vale; de 30% a 69% é preliminar; 70% ou mais é consistente.
const MIN_PROVEN = 0.3;
const SOLID_PROVEN = 0.7;
// Teto por vulnerabilidade confirmada real (não só em arquivo de teste, não aceita): crítica 4, alta 6.
const CAP = { critical: 4, high: 6 };
const RECENT_DAYS = 90;
const MAX_SPEC_BYTES = 400 * 1024;

// Práticas de desenho que uma spec (requisitos e desenho) pode documentar: o tema vem do catálogo (campo specTopic
// do controle). Documentar não prova que se faz: vale como prova parcial, e uma pessoa confirma.
const topicCache = new Map();
function topicOf(c) {
  if (!c.specTopic) return null;
  if (!topicCache.has(c.specTopic)) {
    let re = null;
    try { re = new RegExp(c.specTopic, 'i'); } catch (e) { re = null; }
    topicCache.set(c.specTopic, re);
  }
  return topicCache.get(c.specTopic);
}

const round1 = (x) => Math.round(x * 10) / 10;
const pct1 = (x) => round1(x * 100);
const testOnly = (c) => (c.findings || []).length > 0 && c.findings.every((f) => /arquivo de teste/.test(f.message || ''));

/** Faixa pelo comprovado (0 a 1). */
function bandOf(proven) {
  if (proven < MIN_PROVEN) return 'nao-avaliavel';
  return proven < SOLID_PROVEN ? 'preliminar' : 'consistente';
}
const BAND_PT = { 'nao-avaliavel': 'não avaliável ainda', preliminar: 'preliminar', consistente: 'consistente' };

/**
 * Sinais do processo de desenvolvimento, lidos do repositório: spec com requisitos e desenho, arquivos de agente de
 * IA e a fração das mudanças recentes de código que passaram pela spec (histórico do Git). Só nomes e contagens;
 * nenhum conteúdo de commit sai daqui. Erro ou falta de Git: a fração fica desconhecida (null), nunca zero.
 */
function processSignals({ root, files = [], read = () => null, isGit = false, isInstructionFile = () => false, now = new Date(), declaredAi = false, process = null }) {
  const specDirs = [...new Set(files.filter((f) => /^\.kiro\/specs\/[^/]+\/(requirements|design)\.md$/.test(f)).map((f) => f.split('/')[2]))]
    .filter((d) => files.includes(`.kiro/specs/${d}/requirements.md`) && files.includes(`.kiro/specs/${d}/design.md`)).sort();
  let specText = '';
  for (const d of specDirs) {
    for (const f of ['requirements.md', 'design.md']) {
      const t = read(`.kiro/specs/${d}/${f}`);
      if (typeof t === 'string' && specText.length < MAX_SPEC_BYTES) specText += `\n${t.slice(0, MAX_SPEC_BYTES)}`;
    }
  }
  const agentFiles = files.filter((f) => isInstructionFile(f) && !f.startsWith('.kiro/specs/')).length;
  let aidlc = null;
  if (isGit) {
    try {
      const since = new Date(now.getTime() - RECENT_DAYS * 24 * 60 * 60 * 1000).toISOString();
      const out = execFileSync('git', ['-C', root, 'log', `--since=${since}`, '--name-only', '--format=@@%h'], { encoding: 'utf8', timeout: 15000, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
      const commits = out.split('@@').slice(1).map((blk) => blk.split(/\r?\n/).slice(1).map((s) => s.trim()).filter(Boolean));
      const isCode = (f) => /\.(js|mjs|cjs|ts|tsx|jsx|py|go|rb|php|java|cs|kt|rs|vue|svelte)$/i.test(f) && !/^(\.kiro|docs|test|tests|__tests__|spec)\//.test(f) && !/\.(test|spec)\.[a-z]+$/i.test(f);
      const code = commits.filter((fs) => fs.some(isCode));
      const withSpec = code.filter((fs) => fs.some((f) => f.startsWith('.kiro/specs/') || f.startsWith('aidlc-docs/'))).length;
      aidlc = code.length ? { recent: code.length, withSpec, pct: pct1(withSpec / code.length), days: RECENT_DAYS } : { recent: 0, withSpec: 0, pct: null, days: RECENT_DAYS };
    } catch (e) {
      aidlc = null;
    }
  }
  const usesAi = agentFiles > 0 || specDirs.length > 0 || !!declaredAi;
  const kind = specDirs.length && aidlc && aidlc.withSpec > 0 ? 'ai-dlc' : usesAi ? 'assistido' : 'sem-sinais';
  const label = kind === 'ai-dlc'
    ? `ciclo com spec (AI-DLC) em ${String(aidlc.pct).replace('.', ',')}% das mudanças de código dos últimos ${RECENT_DAYS} dias; o resto, assistido por IA`
    : kind === 'assistido' ? 'assistido por IA, sem mudanças recentes passando por spec de requisitos e desenho' : 'sem sinais de IA no repositório (o uso fora do repositório não é visível)';
  const contradictions = [];
  if (!declaredAi && (agentFiles > 0 || specDirs.length > 0)) contradictions.push('O perfil não declara agente de IA (aiCodingAgents), mas o repositório tem arquivos de agente ou spec: vale o mais exigente até uma pessoa confirmar.');
  // Processo declarado por uma pessoa (profile.process). Na dúvida, vale o mais exigente: declarar menos que o
  // encontrado não rebaixa a conta, e declarar mais que o encontrado não vale até o repositório mostrar.
  const asDeclared = { 'ai-dlc': 'ai-dlc', assistido: 'assistido', 'sem-sinais': 'sem-ia' }[kind];
  let declared = null;
  let confirmed = false;
  if (process && process.declared) {
    const at = Date.parse(process.confirmedAt);
    const valid = Number.isFinite(at) && at <= now.getTime() + 24 * 60 * 60 * 1000;
    declared = { kind: process.declared, by: process.confirmedBy, at: String(process.confirmedAt).slice(0, 10), valid };
    if (!valid) contradictions.push('A confirmação do processo no perfil tem data inválida ou no futuro: vale o que o repositório mostra.');
    else if (PROC_RANK[process.declared] < PROC_RANK[asDeclared]) contradictions.push(`O perfil declara "${PROC_LABEL[process.declared]}", mas o repositório mostra "${PROC_LABEL[asDeclared]}": vale o mais exigente, o do repositório.`);
    else if (PROC_RANK[process.declared] > PROC_RANK[asDeclared]) contradictions.push(`O perfil declara "${PROC_LABEL[process.declared]}", mas o repositório ainda não mostra isso (${PROC_LABEL[asDeclared]}): a conta usa o que o repositório mostra até as mudanças passarem pela spec.`);
    else confirmed = true;
  }
  const contradiction = contradictions.length ? contradictions.join(' ') : null;
  return { kind, label, specs: specDirs, specText, agentFiles, aidlc, declaredAi: !!declaredAi, declared, contradiction, confirmed };
}

// Processo, do menos para o mais exigente: com IA, a spec e a revisão do que o agente faz entram no ciclo.
const PROC_RANK = { 'sem-ia': 0, assistido: 1, 'ai-dlc': 2 };
const PROC_LABEL = { 'sem-ia': 'sem IA', assistido: 'assistido por IA', 'ai-dlc': 'AI-DLC (com spec)' };

/** Como cada controle entra na conta. */
function classify(c, { riskMap, disc, specText, aidlc = null }) {
  // gap: ok | falha | parcial | autodeclarado | auto (não rodou) | na | sem-evidencia | fora (o kit não alcança).
  // team: a prova depende de processo do time (prática, ou configuração da plataforma), não do código.
  const kind = (riskMap[c.id] || {}).kind || 'practice';
  const p = c.state === 'unverified' && c.checkType !== 'automated' ? PM.proofFor(c, disc) : null;
  const via = p ? p.via : undefined;
  const base = { id: c.id, title: c.title, pack: c.pack, severity: c.severity, phases: c.phase || [], kind, via, team: kind === 'practice' || via === 'plataforma' };
  // AG-015 (fração das mudanças que passaram pela spec): vale a fração medida, não só passou ou falhou.
  if (c.id === SPEC_CONTROL && (c.state === 'verified' || c.state === 'failed') && aidlc && aidlc.recent > 0) {
    return { ...base, v: aidlc.withSpec / aidlc.recent, proof: 1, origin: 'maquina', gap: c.state === 'verified' ? 'ok' : 'falha', why: `${aidlc.withSpec} de ${aidlc.recent} mudança(s) de código nos últimos ${aidlc.days} dias passaram pela spec` };
  }
  if (c.state === 'verified') {
    const e = c.evidence || {};
    if (e.source === 'manual-attestation') {
      return e.validatedBy ? { ...base, v: 1, proof: 1, origin: 'validado', gap: 'ok', why: 'atestado e validado por outra pessoa' } : { ...base, v: 0.5, proof: 0.5, origin: 'autodeclarado', gap: 'autodeclarado', why: 'atestado só por quem fez (autodeclarado)' };
    }
    return { ...base, v: 1, proof: 1, origin: 'maquina', gap: 'ok', why: 'verificado pela máquina' };
  }
  if (c.state === 'failed') {
    if (testOnly(c)) return { ...base, v: 1, proof: 1, origin: 'maquina', gap: 'ok', why: 'o achado aparece só em arquivo de teste; o código de produção passou' };
    return { ...base, v: 0, proof: 0, origin: null, gap: 'falha', why: kind === 'practice' ? 'prática ausente (falhando)' : 'falhando' };
  }
  // sem prova
  if (c.partial) return { ...base, v: 0.5, proof: 0.5, origin: 'maquina', gap: 'parcial', why: 'prova parcial da máquina' };
  // Política estruturada (policy.js): coerente com o código e aprovada num PR por outra pessoa; vale metade, porque
  // falta conferir na prática que a aplicação faz o que o documento diz.
  if (c.policy) return { ...base, v: 0.5, proof: 0.5, origin: 'validado', gap: 'parcial', why: `política estruturada aprovada no PR #${c.policy.pr} (${c.policy.file}); falta uma pessoa conferir na prática` };
  // Decisão de arquitetura aceita (adr.js): uma pessoa decidiu e registrou; vale metade, como autodeclaração.
  if (c.adr && c.adr.length) return { ...base, v: 0.5, proof: 0.5, origin: 'autodeclarado', gap: 'parcial', why: `decisão de arquitetura registrada (${c.adr.map((a) => a.id).join(', ')}); falta conferir que o código a segue` };
  if (kind === 'practice' && specText && topicOf(c) && topicOf(c).test(specText)) {
    return { ...base, v: 0.5, proof: 0.5, origin: 'maquina', gap: 'parcial', why: 'documentado na spec de requisitos e desenho (falta uma pessoa confirmar)' };
  }
  if (c.checkType === 'automated') return { ...base, v: null, proof: 0, origin: null, gap: 'auto', why: 'verificação automática que não rodou nesta execução' };
  if (p.likelyNA) return { ...base, v: null, proof: 0, origin: null, gap: 'na', why: `provavelmente não se aplica (${p.likelyNA})` };
  if (base.team) return { ...base, v: 0, proof: 0, origin: null, gap: 'sem-evidencia', why: 'prática do time sem evidência' };
  return { ...base, v: null, proof: 0, origin: null, gap: 'fora', why: 'o LASTRO ainda não alcança', runsToday: p.runsToday };
}

/** Nota e comprovado de um conjunto de itens. Nota: média ponderada dos que entram na conta, de 0 a 10. */
function rollup(items) {
  const all = items.reduce((a, i) => a + WEIGHT[i.severity], 0);
  const counted = items.filter((i) => i.v !== null);
  const wc = counted.reduce((a, i) => a + WEIGHT[i.severity], 0);
  const proven = items.reduce((a, i) => a + WEIGHT[i.severity] * i.proof, 0);
  const share = (origin) => (all ? items.filter((i) => i.origin === origin).reduce((a, i) => a + WEIGHT[i.severity] * i.proof, 0) / all : 0);
  const p = all ? proven / all : 0;
  return {
    grade: wc ? round1((10 * counted.reduce((a, i) => a + WEIGHT[i.severity] * i.v, 0)) / wc) : null,
    provenPct: pct1(p), band: bandOf(p), counted: counted.length, total: items.length,
    composition: { machinePct: pct1(share('maquina')), validatedPct: pct1(share('validado')), selfPct: pct1(share('autodeclarado')) },
  };
}

/** Como comprovar um controle que falta, em palavras simples. */
function howToProve(i) {
  if (i.origin === 'autodeclarado') return 'já atestado por quem fez; peça a outra pessoa (AppSec ou par) para validar no PR, e a prova passa a valer inteira';
  if (/^política estruturada/.test(i.why || '')) return 'a política já foi revisada no PR; uma pessoa confere na prática que a aplicação faz o que ela diz e registra a atestação (playbook)';
  if (i.why === 'prova parcial da máquina') return 'a máquina já testou parte; falta uma pessoa completar e registrar a atestação (playbook)';
  if (/spec/.test(i.why)) return 'está documentado na spec; uma pessoa confere que a aplicação faz o que o documento diz e registra (playbook)';
  if (/não rodou/.test(i.why)) return 'rode o kit no ambiente certo (lastro check --url, em local ou staging)';
  if (i.via === 'plataforma') return 'pela configuração da plataforma: rode lastro check --github com um token só de leitura (LASTRO_GITHUB_TOKEN), e uma pessoa confirma na prática e registra (lastro atestar)';
  if (i.via === 'codigo') return 'lendo o código: o agente mostra o trecho e propõe a atestação, e uma pessoa confirma (playbook)';
  if (i.via === 'sonda-auth') return i.runsToday ? 'rode as sondas com duas contas de teste (--auth) e registre o que elas não cobrem' : 'teste com duas contas, seguindo o playbook, e registre a atestação';
  if (i.via === 'sonda') return i.runsToday ? 'rode as sondas do kit (--url, --active em staging) e registre o que elas não cobrem' : 'teste seguindo o playbook e registre a atestação';
  return 'siga o playbook, guarde a evidência onde o time já guarda (PR, ticket, wiki) e registre a atestação com o link';
}

/**
 * Calcula a Nota SSDLC. `controls`: report.controls. `risk`: report.risk (para a ordem da fila). `process`: saída
 * de processSignals. Devolve o objeto que o portal e o relatório mostram.
 */
function computeSsdlc({ controls, riskMap = {}, risk = null, disc = null, process = null }) {
  const applicable = controls.filter((c) => c.state !== 'not_applicable');
  const specText = (process && process.specText) || '';
  const a = process && process.aidlc;
  const items = applicable.map((c) => classify(c, { riskMap, disc, specText, aidlc: a }));
  // Sinal de processo medido pela máquina: a fração das mudanças recentes que passaram por requisitos e desenho.
  // Com o controle AG-015 no catálogo (pacote do agente de IA), a fração entra por ele; sem ele, por este item.
  if (a && a.recent > 0 && !applicable.some((c) => c.id === SPEC_CONTROL)) {
    items.push({ id: 'PROCESSO-SPEC', title: 'Mudanças de código passam por requisitos e desenho antes (spec)', pack: 'core', severity: 'high', phases: ['design'], kind: 'practice', v: a.withSpec / a.recent, proof: 1, origin: 'maquina', why: `${a.withSpec} de ${a.recent} mudança(s) de código nos últimos ${a.days} dias passaram pela spec` });
  }

  // Governança e planejamento é transversal (SAMM Governance): começa no desenho e acompanha todas as fases, então
  // tem nota própria e não entra na média das fases do ciclo. Os controles dela continuam também nas fases de antes.
  const govItems = items.filter((i) => i.phases.includes(GOVERN));
  const governance = govItems.length ? { key: GOVERN, name: 'Governança do ciclo', ...rollup(govItems) } : null;
  const phases = PHASES.filter(([key]) => key !== GOVERN).map(([key, name]) => ({ key, name, ...rollup(items.filter((i) => i.phases.includes(key))) })).filter((p) => p.total > 0);
  const graded = phases.filter((p) => p.grade !== null);
  // Média simples das fases, inclusive as com pouca prova (marcadas): uma fase fraca não se esconde (SAMM).
  let grade = graded.length ? round1(graded.reduce((s, p) => s + p.grade, 0) / graded.length) : null;
  const total = rollup(items);

  // Teto: vulnerabilidade de segurança confirmada, fora de arquivo de teste e sem risco aceito.
  const real = applicable.filter((c) => c.state === 'failed' && (riskMap[c.id] || {}).kind === 'security' && !testOnly(c));
  const sevs = real.flatMap((c) => (c.findings || []).filter((f) => !f.accepted && !/arquivo de teste/.test(f.message || '')).map((f) => f.severity));
  const capSev = sevs.includes('critical') ? 'critical' : sevs.includes('high') ? 'high' : null;
  let capReason = null;
  if (capSev && grade !== null && grade > CAP[capSev]) {
    grade = CAP[capSev];
    capReason = `limitada a ${CAP[capSev]} por vulnerabilidade ${capSev === 'critical' ? 'crítica' : 'alta'} confirmada`;
  }

  const packs = [...new Set(items.filter((i) => !i.id.startsWith('PROCESSO-')).map((i) => i.pack))].sort();
  const scopes = packs.map((pack) => ({ pack, ...rollup(items.filter((i) => i.pack === pack && !i.id.startsWith('PROCESSO-'))) }));

  // A fila, do maior risco para o menor. 1) corrigir o que falha; 2) comprovar o que falta; 3) práticas do ciclo.
  const secOrder = new Map(((risk && risk.security) || []).map((r, idx) => [r.id, { idx, cls: r.class }]));
  const byRisk = (x, y) => ((secOrder.get(x.id) || { idx: 1e6 }).idx - (secOrder.get(y.id) || { idx: 1e6 }).idx) || (WEIGHT[y.severity] - WEIGHT[x.severity]) || x.id.localeCompare(y.id);
  const riskClass = (i) => (secOrder.get(i.id) || {}).cls || null;
  const proc = (i) => i.id.startsWith('PROCESSO-');
  const fix = items.filter((i) => i.gap === 'falha' && !i.team && !proc(i)).sort(byRisk).map((i) => ({ id: i.id, title: i.title, severity: i.severity, riskClass: riskClass(i), why: i.why, phases: i.phases,
    action: 'corrigir; se for falso positivo, justificar no código com lastro-ignore e o motivo', changes: 'a fase sobe e o item sai da lista de vulnerabilidades', keeps: 'nada muda sem uma pessoa revisar o PR' }));
  const prove = items.filter((i) => !i.team && ['parcial', 'autodeclarado', 'auto', 'fora'].includes(i.gap)).sort(byRisk).map((i) => ({ id: i.id, title: i.title, severity: i.severity, riskClass: riskClass(i), why: i.why, phases: i.phases,
    action: howToProve(i), changes: 'o comprovado sobe e o controle passa a contar na nota', keeps: 'o código não muda: é a prova que falta' }));
  const practices = items.filter((i) => i.team && ['falha', 'sem-evidencia', 'parcial', 'autodeclarado'].includes(i.gap) && !proc(i)).sort((x, y) => (WEIGHT[y.severity] - WEIGHT[x.severity]) || x.id.localeCompare(y.id)).map((i) => ({ id: i.id, title: i.title, severity: i.severity, why: i.why, phases: i.phases,
    action: howToProve(i), changes: 'a fase sobe: é uma lacuna do ciclo, não do código', keeps: 'a aplicação no ar não muda' }));
  const spec = items.find((i) => i.id === 'PROCESSO-SPEC' || (i.id === SPEC_CONTROL && i.v !== null && i.why && /passaram pela spec/.test(i.why)));
  if (spec && spec.v < 1 && (spec.id === 'PROCESSO-SPEC' || spec.gap === 'falha')) {
    const at = practices.findIndex((x) => x.id === spec.id);
    if (at >= 0) practices.splice(at, 1);
    practices.unshift({ id: spec.id, title: spec.title, severity: spec.severity, why: spec.why, phases: spec.phases,
      action: 'passe as próximas mudanças pela spec: atualize requisitos, desenho ou tarefas no mesmo PR do código', changes: 'a fase Requisitos e desenho sobe a cada mudança que passa pela spec', keeps: 'nada a atestar: o kit mede sozinho pelo histórico do Git' });
  }

  const count = (pred) => items.filter(pred).length;
  return {
    method: 'ssdlc-v1',
    grade, capReason,
    band: total.band, bandText: BAND_PT[total.band],
    provenPct: total.provenPct, composition: total.composition,
    phases: phases.map((p) => ({ ...p, bandText: p.band === 'nao-avaliavel' ? 'pouca prova' : BAND_PT[p.band] })),
    governance: governance ? { ...governance, bandText: governance.band === 'nao-avaliavel' ? 'pouca prova' : BAND_PT[governance.band] } : null,
    weakest: graded.length ? [...graded].sort((x, y) => x.grade - y.grade)[0].name : null,
    scopes: scopes.map((s) => ({ ...s, bandText: BAND_PT[s.band] })),
    process: process ? { kind: process.kind, label: process.label, specs: process.specs, agentFiles: process.agentFiles, aidlc: process.aidlc, declaredAi: process.declaredAi, declared: process.declared || null, contradiction: process.contradiction, confirmed: process.confirmed } : null,
    counts: {
      applicable: applicable.length,
      verified: count((i) => i.gap === 'ok' && !proc(i)), partial: count((i) => i.gap === 'parcial'), selfAttested: count((i) => i.gap === 'autodeclarado'),
      failing: count((i) => i.gap === 'falha'), practiceGaps: count((i) => i.gap === 'sem-evidencia'),
      outOfReach: count((i) => i.gap === 'fora' || i.gap === 'auto'), likelyNA: count((i) => i.gap === 'na'),
    },
    queue: { fix, prove, practices },
    disclaimer: 'A Nota SSDLC mede o quanto a aplicação segue o ciclo de desenvolvimento seguro no que foi comprovado. Ela vale junto do comprovado: com pouca prova, é preliminar; abaixo de 30% comprovado, não é avaliável.',
  };
}

module.exports = { computeSsdlc, processSignals, classify, bandOf, WEIGHT, PHASES, SPEC_CONTROL, MIN_PROVEN, SOLID_PROVEN, BAND_PT };
