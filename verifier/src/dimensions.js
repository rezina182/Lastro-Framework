'use strict';

// Fase 8 (painel): a nota geral separada em dimensões, para cada público ler a sua, e a exportação em CSV.
//
//  - Segurança, Qualidade (QA) e Boas práticas: a mesma nota de 0 a 10 do kit (score.js), calculada só com os
//    controles daquela natureza (o "kind" do riskMap do catálogo), com o mesmo teto quando há achado bloqueante.
//  - Maturidade do SSDLC: a média das notas de cada fase do ciclo (projeto, desenvolvimento, teste, entrega,
//    operação e resposta), para nenhuma fase fraca se esconder atrás de uma forte; mostra a mais fraca.
//  - Conformidade com o catálogo: quantos controles aplicáveis estão verificados, em contagem simples, e a
//    cobertura do ASVS nível 2 quando o relatório traz o estado de cada requisito.
//
// Nada aqui cria prova: todas as notas vêm dos mesmos estados do relatório. Controle sem prova conta zero.

const { computeScore, gradeText } = require('./score');

const KIND_NAME = { security: 'Segurança', quality: 'Qualidade (QA)', practice: 'Boas práticas' };
const KIND_WHO = { security: 'segurança e liderança', quality: 'quem testa e quem desenvolve', practice: 'quem desenvolve e quem revisa' };
const round1 = (n) => Math.round(n * 10) / 10;
const pct = (n, d) => (d === 0 ? 0 : Math.round((n / d) * 1000) / 10);

/** Nota de uma natureza de controle (segurança, qualidade ou boa prática), com o teto dos bloqueantes dela. */
function kindDimension(report, riskMap, kind) {
  const controls = report.controls.filter((c) => c.state !== 'not_applicable' && ((riskMap[c.id] || {}).kind || 'practice') === kind);
  if (!controls.length) return { id: kind, name: KIND_NAME[kind], who: KIND_WHO[kind], grade: null, controls: 0, note: 'nenhum controle aplicável desta natureza' };
  const blocking = controls.flatMap((c) => c.findings || []).filter((f) => f.blocking).length;
  const s = computeScore({ controls, summary: { blocking } });
  const failing = controls.filter((c) => c.state === 'failed').length;
  const unproven = controls.filter((c) => c.state === 'unverified').length;
  return {
    id: kind, name: KIND_NAME[kind], who: KIND_WHO[kind], grade: s.grade, band: s.gradeBand, controls: controls.length,
    provenPct: s.provenPct, failing, unproven, capReason: s.grades.capReason,
    note: `${controls.length} controle(s): provado ${String(s.provenPct).replace('.', ',')}% do peso, ${failing} falhando, ${unproven} sem prova`,
  };
}

/**
 * Maturidade do SSDLC. Com a Nota SSDLC calculada (report.ssdlc), é ela: média das fases no que foi comprovado.
 * Sem ela (relatório antigo), a média das notas das fases do ciclo que têm controle.
 */
function ssdlcDimension(report) {
  const S = report.ssdlc;
  if (S) {
    const ok = S.grade !== null && S.band !== 'nao-avaliavel';
    return {
      id: 'ssdlc', name: 'Maturidade do SSDLC', who: 'liderança e segurança', grade: ok ? S.grade : null, phases: S.phases.length, weakest: S.weakest,
      note: ok ? `Nota SSDLC, ${S.bandText}, com ${String(S.provenPct).replace('.', ',')}% comprovado; a fase mais fraca é ${S.weakest}` : `não avaliável ainda: ${String(S.provenPct).replace('.', ',')}% comprovado (a nota vale a partir de 30%)`,
    };
  }
  const phases = ((report.score && report.score.byPhase) || []).filter((p) => Number.isFinite(p.grade));
  if (!phases.length) return { id: 'ssdlc', name: 'Maturidade do SSDLC', who: 'liderança e segurança', grade: null, controls: 0, note: 'sem dados por fase' };
  const grade = round1(phases.reduce((s, p) => s + p.grade, 0) / phases.length);
  const weakest = [...phases].sort((a, b) => a.grade - b.grade)[0];
  return {
    id: 'ssdlc', name: 'Maturidade do SSDLC', who: 'liderança e segurança', grade, phases: phases.length, weakest,
    note: `média das ${phases.length} fase(s) do ciclo; a mais fraca é ${weakest.name} (${gradeText(weakest.grade)})`,
  };
}

/** Conformidade: controles aplicáveis verificados (contagem) e, se houver, requisitos do ASVS nível 2 verificados. */
function conformanceDimension(report, coverage) {
  const ctl = report.controls.filter((c) => c.state !== 'not_applicable');
  const verified = ctl.filter((c) => c.state === 'verified').length;
  const t = coverage && coverage.withState ? coverage.totals : null;
  const asvsBase = t ? t.total - t.notApplicable - t.outOfProfile : 0;
  return {
    id: 'conformidade', name: 'Conformidade com o catálogo', who: 'auditoria, segurança e liderança',
    grade: ctl.length ? round1((10 * verified) / ctl.length) : null, controls: ctl.length, verified, verifiedPct: pct(verified, ctl.length),
    asvs: t ? { level: coverage.level, verified: t.verified, failed: t.failed, base: asvsBase, verifiedPct: pct(t.verified, asvsBase) } : null,
    note: `${verified} de ${ctl.length} controle(s) aplicável(is) verificado(s)${t ? `; ASVS nível ${coverage.level}: ${t.verified} de ${asvsBase} requisito(s) do perfil verificado(s)` : ''}`,
  };
}

/** As dimensões do painel, na ordem de leitura. */
function computeDimensions(report, { riskMap = {}, coverage = null } = {}) {
  return [
    kindDimension(report, riskMap, 'security'),
    kindDimension(report, riskMap, 'quality'),
    kindDimension(report, riskMap, 'practice'),
    ssdlcDimension(report),
    conformanceDimension(report, coverage),
  ];
}

// --- CSV ---

/**
 * Célula de CSV: entre aspas quando precisa, aspas dobradas, e sem fórmula. Valor que começa com =, +, -, @,
 * tabulação ou retorno ganha um apóstrofo na frente, para a planilha não executar nada (injeção de CSV).
 */
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  s = s.replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const csvLine = (cells) => cells.map(csvCell).join(';');
const STATE_PT = { verified: 'verificado', failed: 'falhando', unverified: 'sem prova', not_applicable: 'não se aplica' };
const SEV_PT = { critical: 'crítica', high: 'alta', medium: 'média', low: 'baixa' };
const KIND_PT = { security: 'segurança', quality: 'qualidade', practice: 'boa prática' };

function proofOf(c) {
  const e = c.evidence || {};
  if (c.state === 'verified' && e.source === 'manual-attestation') return `atestação de ${e.attestedBy || 'pessoa não informada'} até ${String(e.expiresAt || '').slice(0, 10)}`;
  if (c.state === 'verified') return e.source === 'verifier-http' ? 'sonda HTTP' : 'leitura do repositório';
  if (c.state === 'unverified' && c.partial) return 'prova parcial da máquina';
  return '';
}

/**
 * Um controle por linha, separado por ponto e vírgula (abre direto em planilha em português), com o cabeçalho.
 * Só dados do catálogo e estados; o texto do achado entra resumido e passa pela proteção contra fórmula.
 */
function controlsCsv(report, { riskMap = {} } = {}) {
  const out = [csvLine(['controle', 'titulo', 'escopo', 'natureza', 'gravidade', 'verificacao', 'estado', 'bloqueia_portao', 'prova', 'achado'])];
  for (const c of report.controls) {
    const f = (c.findings || []).find((x) => x.blocking) || (c.findings || [])[0];
    out.push(csvLine([
      c.id, c.title, c.pack, KIND_PT[(riskMap[c.id] || {}).kind || 'practice'], SEV_PT[c.severity] || c.severity,
      c.checkType === 'manual' ? 'manual' : 'automática', STATE_PT[c.state] || c.state,
      (c.findings || []).some((x) => x.blocking) ? 'sim' : 'não', proofOf(c), f ? String(f.message).slice(0, 200) : '',
    ]));
  }
  return `${out.join('\r\n')}\r\n`;
}

/** As dimensões em CSV: uma linha por nota. */
function dimensionsCsv(dims) {
  const out = [csvLine(['dimensao', 'nota_0_a_10', 'detalhe'])];
  for (const d of dims) out.push(csvLine([d.name, Number.isFinite(d.grade) ? gradeText(d.grade) : 'n/d', d.note]));
  return `${out.join('\r\n')}\r\n`;
}

module.exports = { computeDimensions, controlsCsv, dimensionsCsv, csvCell, KIND_NAME };
