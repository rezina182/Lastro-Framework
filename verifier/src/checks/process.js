'use strict';

// Verificações do processo de desenvolvimento, lidas do repositório (só nomes de arquivo e contagens do Git).
// AG-015: as mudanças de código passam por requisitos e desenho (spec) antes, como no AI-DLC. Mede a fração dos
// commits de código dos últimos 90 dias que mudaram também a spec (.kiro/specs/ ou aidlc-docs/) no mesmo commit.
// Sem Git, sem mudança de código recente ou com erro: fica sem prova, nunca "passou".

const SSDLC = require('../ssdlc');

const SPEC_MIN = 0.8;

/** Os sinais do processo, uma vez por execução (o motor usa os mesmos para a Nota SSDLC). */
function signals(ctx) {
  if (!ctx.processSignals) ctx.processSignals = SSDLC.processSignals({ root: ctx.root, files: ctx.files, read: (rel) => ctx.read(rel), isGit: ctx.isGit, now: ctx.now });
  return ctx.processSignals;
}

const checks = {
  'repo.process.spec-fraction': (ctx) => {
    const p = signals(ctx);
    if (!ctx.isGit || !p.aidlc) return { state: 'unverified', findings: [], notes: ['Sem histórico do Git legível: não dá para medir quantas mudanças passaram pela spec.'] };
    const a = p.aidlc;
    if (!a.recent) return { state: 'unverified', findings: [], notes: [`Nenhuma mudança de código nos últimos ${a.days} dias: nada a medir.`] };
    const pct = String(a.pct).replace('.', ',');
    const where = p.specs.length ? `Há spec em .kiro/specs/ (${p.specs.slice(0, 3).join(', ')})` : 'Não há spec com requisitos e desenho em .kiro/specs/';
    if (a.withSpec / a.recent >= SPEC_MIN) {
      return { state: 'verified', findings: [], notes: [`${a.withSpec} de ${a.recent} mudança(s) de código dos últimos ${a.days} dias (${pct}%) passaram pela spec no mesmo commit. ${where}.`] };
    }
    return {
      state: 'failed',
      findings: [{
        severity: 'medium', key: 'spec-fraction', location: p.specs.length ? `.kiro/specs/${p.specs[0]}` : '.kiro/specs/',
        message: `Só ${a.withSpec} de ${a.recent} mudança(s) de código dos últimos ${a.days} dias (${pct}%) passaram por requisitos e desenho (spec) no mesmo commit; o mínimo é ${Math.round(SPEC_MIN * 100)}%. ${where}. Atualize requisitos, desenho ou tarefas no mesmo PR do código.`,
      }],
      notes: [],
    };
  },
};

module.exports = { checks, SPEC_MIN };
