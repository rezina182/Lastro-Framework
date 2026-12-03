'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../src/ssdlc');

// riskMap mínimo: natureza de cada controle (security, practice ou quality).
const RISK = {
  'SEC-1': { kind: 'security' }, 'SEC-2': { kind: 'security' }, 'SEC-3': { kind: 'security' }, 'SEC-4': { kind: 'security' },
  'PRA-1': { kind: 'practice' }, 'PRA-2': { kind: 'practice' }, 'AUTH-026': { kind: 'practice' },
};
const ctl = (id, state, extra = {}) => ({
  id, title: id, pack: 'core', severity: 'high', phase: ['build'], checkType: 'automated', state, findings: [], notes: [], evidence: null, partial: null, ...extra,
});
const run = (controls, extra = {}) => S.computeSsdlc({ controls, riskMap: RISK, ...extra });

test('ssdlc: verificado vale 1, falhando 0; a nota é a média ponderada pelo risco', () => {
  const s = run([ctl('SEC-1', 'verified'), ctl('SEC-2', 'failed', { findings: [{ severity: 'medium', message: 'achado real' }] })]);
  assert.equal(s.phases.find((p) => p.key === 'build').grade, 5);
  assert.equal(s.grade, 5);
  assert.equal(s.provenPct, 50, 'só o verificado tem prova');
});

test('ssdlc: o que o kit não alcança fica fora da conta; prática do time sem evidência conta zero', () => {
  // Técnico manual sem caminho de sonda do kit: fora da conta (não soma nem tira).
  const fora = run([ctl('SEC-1', 'verified'), ctl('SEC-3', 'unverified', { checkType: 'manual' })]);
  assert.equal(fora.grade, 10, 'o controle que o kit não alcança não derruba a nota');
  assert.equal(fora.provenPct, 50, 'mas reduz o comprovado');
  assert.equal(fora.counts.outOfReach, 1);
  // Prática do time sem evidência: é lacuna real do ciclo.
  const pratica = run([ctl('SEC-1', 'verified'), ctl('PRA-1', 'unverified', { checkType: 'manual' })]);
  assert.equal(pratica.grade, 5, 'prática sem evidência conta zero');
  assert.equal(pratica.counts.practiceGaps, 1);
  assert.deepEqual(pratica.queue.practices.map((i) => i.id), ['PRA-1']);
  assert.deepEqual(pratica.queue.fix, [], 'prática sem evidência não é vulnerabilidade a corrigir');
});

test('ssdlc: prova parcial vale metade, na nota e no comprovado', () => {
  const s = run([ctl('SEC-1', 'unverified', { checkType: 'manual', partial: { source: 'verifier-auth', tested: 3 } })]);
  assert.equal(s.grade, 5);
  assert.equal(s.provenPct, 50);
  assert.match(s.queue.prove[0].action, /falta uma pessoa completar/);
});

test('ssdlc: achado só em arquivo de teste não conta como falha; achado real conta', () => {
  const soTeste = run([ctl('SEC-1', 'failed', { findings: [{ severity: 'low', message: 'TLS desligado (arquivo de teste: gravidade limitada a baixa)' }] })]);
  assert.equal(soTeste.grade, 10);
  assert.deepEqual(soTeste.queue.fix, []);
  const real = run([ctl('SEC-1', 'failed', { findings: [{ severity: 'medium', message: 'TLS desligado' }] })]);
  assert.equal(real.grade, 0);
  assert.deepEqual(real.queue.fix.map((i) => i.id), ['SEC-1']);
});

test('ssdlc: autodeclarado vale metade; validado por outra pessoa vale inteiro', () => {
  const self = run([ctl('SEC-1', 'verified', { checkType: 'manual', evidence: { source: 'manual-attestation', attestedBy: 'Dev' } })]);
  assert.equal(self.grade, 5);
  assert.equal(self.composition.selfPct, 50);
  assert.match(self.queue.prove[0].action, /outra pessoa/);
  const ok = run([ctl('SEC-1', 'verified', { checkType: 'manual', evidence: { source: 'manual-attestation', attestedBy: 'Dev', validatedBy: 'AppSec' } })]);
  assert.equal(ok.grade, 10);
  assert.equal(ok.composition.validatedPct, 100);
});

test('ssdlc: teto por vulnerabilidade confirmada real; achado aceito ou só em teste não limita', () => {
  const many = Array.from({ length: 9 }, (_, i) => ctl(`SEC-${i + 10}`, 'verified'));
  const RISK2 = { ...RISK, ...Object.fromEntries(many.map((c) => [c.id, { kind: 'security' }])) };
  const crit = S.computeSsdlc({ riskMap: RISK2, controls: [...many, ctl('SEC-1', 'failed', { findings: [{ severity: 'critical', message: 'injeção' }] })] });
  assert.equal(crit.grade, 4);
  assert.match(crit.capReason, /crítica confirmada/);
  const aceito = S.computeSsdlc({ riskMap: RISK2, controls: [...many, ctl('SEC-1', 'failed', { findings: [{ severity: 'critical', message: 'injeção', accepted: true }] })] });
  assert.equal(aceito.capReason, null, 'risco aceito com dono e validade não aplica o teto');
});

test('ssdlc: faixas do comprovado; fase com pouca prova entra na média, marcada', () => {
  assert.equal(S.bandOf(0.29), 'nao-avaliavel');
  assert.equal(S.bandOf(0.3), 'preliminar');
  assert.equal(S.bandOf(0.7), 'consistente');
  const s = run([
    ctl('SEC-1', 'verified', { phase: ['build'] }),
    ctl('SEC-2', 'failed', { phase: ['test'], findings: [{ severity: 'medium', message: 'achado real' }] }),
    ...['SEC-3', 'SEC-4'].map((id) => ctl(id, 'unverified', { checkType: 'manual', phase: ['test'] })),
  ]);
  const t = s.phases.find((p) => p.key === 'test');
  assert.equal(t.band, 'nao-avaliavel');
  assert.equal(t.bandText, 'pouca prova');
  assert.equal(s.grade, 5, 'a fase fraca entra na média: (10 + 0) / 2');
});

test('ssdlc: escopo sem nada na conta fica sem nota, nunca 10', () => {
  const s = run([ctl('SEC-3', 'unverified', { checkType: 'manual', pack: 'uploads' })]);
  const up = s.scopes.find((x) => x.pack === 'uploads');
  assert.equal(up.grade, null);
  assert.equal(up.band, 'nao-avaliavel');
  assert.equal(s.grade, null);
});

test('ssdlc: governança é transversal, com nota própria fora da média das fases, e o mapeamento aprovado está no catálogo', () => {
  const s = run([ctl('SEC-1', 'verified', { phase: ['govern', 'respond'] }), ctl('SEC-2', 'failed', { phase: ['build'] })]);
  assert.ok(!s.phases.some((p) => p.key === 'govern'), 'não é uma fase da média');
  assert.equal(s.governance.name, 'Governança do ciclo');
  assert.equal(s.governance.grade, 10);
  assert.equal(s.grade, 5, 'média de Desenvolvimento (0) e Resposta (10): a governança não entra');
  assert.equal(run([ctl('SEC-2', 'failed', { phase: ['build'] })]).governance, null, 'sem controle de governança, sem nota de governança');
  const cat = require('../src/catalog').loadCatalog();
  const gov = cat.controls.filter((c) => c.phase.includes('govern')).map((c) => c.id).sort();
  assert.deepEqual(gov, ['AG-003', 'AG-014', 'AG-015', 'CORE-011', 'CORE-013', 'CORE-014', 'CORE-043', 'CORE-050', 'CORE-053']);
  assert.ok(cat.controls.filter((c) => c.phase.includes('govern')).every((c) => c.phase.length >= 2), 'continuam também nas fases de antes');
});

test('ssdlc: a spec documenta a prática de desenho (parcial); sem o tema na spec, continua sem evidência', () => {
  // O tema vem do catálogo (specTopic do AUTH-026).
  const topic = require('../src/catalog').loadCatalog().controls.find((x) => x.id === 'AUTH-026').specTopic;
  assert.ok(topic, 'o AUTH-026 tem o tema da spec no catálogo');
  const c = ctl('AUTH-026', 'unverified', { checkType: 'manual', phase: ['design'], specTopic: topic });
  // Sem o tema no controle, a spec não conta.
  assert.equal(run([ctl('AUTH-026', 'unverified', { checkType: 'manual', phase: ['design'] })], { process: { specText: 'autorização por objeto' } }).counts.partial, 0);
  const com = run([c], { process: { specText: 'O servidor confere a autorização por objeto: um professor não vê o quiz de outro professor.' } });
  assert.equal(com.counts.partial, 1);
  assert.match(com.queue.practices[0].why, /spec/);
  const sem = run([c], { process: { specText: 'Tela de login com logotipo.' } });
  assert.equal(sem.counts.practiceGaps, 1);
});

test('ssdlc: a fração de mudanças que passaram pela spec entra na fase de desenho, medida pela máquina', () => {
  const process = { kind: 'ai-dlc', specText: '', aidlc: { recent: 4, withSpec: 1, pct: 25, days: 90 } };
  const s = run([ctl('SEC-1', 'verified', { phase: ['design'] })], { process });
  const d = s.phases.find((p) => p.key === 'design');
  assert.equal(d.grade, 6.3, '(10 x 7,5 + 2,5 x 7,5) / 15');
  assert.equal(s.queue.practices[0].id, 'PROCESSO-SPEC');
  // Sem histórico (repositório sem Git): a fração é desconhecida e fica fora, nunca zero.
  const semGit = run([ctl('SEC-1', 'verified', { phase: ['design'] })], { process: { specText: '', aidlc: null } });
  assert.equal(semGit.phases.find((p) => p.key === 'design').grade, 10);
});

test('ssdlc: sinais do processo vêm do repositório; declarar menos que o encontrado vira contradição', () => {
  const files = ['.kiro/specs/app/requirements.md', '.kiro/specs/app/design.md', '.kiro/steering/x.md', 'src/a.js'];
  const p = S.processSignals({ files, read: () => 'texto', isGit: false, isInstructionFile: (f) => f.startsWith('.kiro/'), declaredAi: false });
  assert.deepEqual(p.specs, ['app']);
  assert.equal(p.aidlc, null, 'sem Git, a fração é desconhecida');
  assert.equal(p.kind, 'assistido', 'sem histórico não se prova o ciclo com spec');
  assert.match(p.contradiction, /vale o mais exigente/);
  const nada = S.processSignals({ files: ['src/a.js'], read: () => null, isGit: false, isInstructionFile: () => false, declaredAi: false });
  assert.equal(nada.kind, 'sem-sinais');
  assert.equal(nada.contradiction, null);
});
