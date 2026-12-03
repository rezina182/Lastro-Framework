'use strict';

// Planejador do modo corrigir (lastro fix). Só lê: devolve as edições que SERIAM feitas e o que fica para uma pessoa.
// Corrige apenas o que tem correção determinística. Na dúvida, não corrige e explica.

const fs = require('node:fs');
const path = require('node:path');
const U = require('../util');
const { findUnpinned, pinActions, addPermissions } = require('./workflow');
const { SECURITY_TEMPLATE } = require('./security-md');
const { GITIGNORE_BLOCK, GITIGNORE_MARK, dependabotConfig } = require('./templates');
const CO = require('./codeowners');
const { isInstructionFile } = require('../checks/repo');

const FIXABLE = ['AG-003', 'CORE-001', 'CORE-005', 'CORE-006', 'CORE-010', 'CORE-011'];
const CODEOWNERS_FILES = ['.github/CODEOWNERS', 'CODEOWNERS', 'docs/CODEOWNERS'];
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const SECURITY_FILES = ['SECURITY.md', '.github/SECURITY.md', 'docs/SECURITY.md'];

/** Lê o arquivo só se for um arquivo comum (symlink nunca é seguido nem reescrito). */
function readPlain(root, rel) {
  try {
    const full = path.join(root, rel);
    if (fs.lstatSync(full).isSymbolicLink()) return null;
    return U.readText(root, rel);
  } catch (e) {
    return null;
  }
}

const stateOf = (report, id) => (report.controls.find((c) => c.id === id) || {}).state;

function dockerWithoutDigest(text) {
  return text.split(/\r?\n/).filter((l) => /^\s*-?\s*uses:\s*['"]?docker:\/\/(?!.*@sha256:[0-9a-f]{64})/.test(l)).length;
}

/**
 * @param {{root:string, report:object, only?:string[]|null, allowNetwork?:boolean, resolve?:Function}} o
 * @returns {Promise<{edits:object[], manual:object[]}>} edits: { file, kind, before, after, controls, summary }
 */
async function planFixes({ root, report, only = null, allowNetwork = false, resolve = null, codeowner = null, instructionPaths = [] }) {
  const want = (id) => (!only || only.includes(id)) && stateOf(report, id) === 'failed';
  const files = U.listFiles(root);
  const edits = [];
  const manual = [];

  for (const file of files.filter((f) => WORKFLOW.test(f))) {
    const before = readPlain(root, file);
    if (before === null) continue;
    let cur = before;
    const controls = [];
    const summary = [];

    if (want('CORE-006')) {
      const docker = dockerWithoutDigest(cur);
      if (docker) manual.push({ control: 'CORE-006', file, reason: `${docker} imagem(ns) Docker sem digest: o kit não fixa imagem por digest. Fixe com "@sha256:..." depois de conferir a origem.` });
      if (findUnpinned(cur).length) {
        if (!allowNetwork || !resolve) {
          manual.push({ control: 'CORE-006', file, reason: 'Action(s) por tag ou branch: o SHA do commit só se descobre com rede. Rode de novo com --allow-network.' });
        } else {
          const r = await pinActions(cur, resolve);
          for (const s of r.skipped) manual.push({ control: 'CORE-006', file, reason: `linha ${s.line} (${s.from}): ${s.reason}.` });
          if (r.changes.length) {
            cur = r.text;
            controls.push('CORE-006');
            for (const c of r.changes) summary.push({ control: 'CORE-006', text: `linha ${c.line}: ${c.from} → ${c.to.split('@')[0]}@${c.sha.slice(0, 12)}… (# ${c.ref}${c.kind === 'branch' ? ', era uma BRANCH: o SHA muda a cada commit nela' : ''})` });
          }
        }
      }
    }

    if (want('CORE-010')) {
      const r = addPermissions(cur);
      if (r.manual) manual.push({ control: 'CORE-010', file, reason: r.manual });
      if (r.change) {
        cur = r.text;
        controls.push('CORE-010');
        summary.push({ control: 'CORE-010', text: `linha ${r.change.line}: acrescentado "${r.change.added}". Se algum job precisar de mais (release, comentário em PR), declare "permissions" nele.` });
      }
    }

    if (cur !== before) edits.push({ file, kind: 'modify', before, after: cur, controls, summary });
  }

  // CORE-001: o .gitignore da raiz passa a ignorar arquivos de ambiente e chaves. Isso só impede arquivos NOVOS: o que já
  // está no repositório (ou no histórico) continua lá, e tirar do índice e trocar o segredo é com uma pessoa.
  if (want('CORE-001')) {
    const found = (report.controls.find((c) => c.id === 'CORE-001') || {}).findings || [];
    for (const f of found.filter((x) => /^(env|key):/.test(x.key || '') || /^(Arquivo de ambiente|Possível chave)/.test(x.message || ''))) {
      manual.push({ control: 'CORE-001', file: f.location || '(arquivo)', reason: 'o arquivo está no repositório e o .gitignore não o remove. Tire-o do índice (git rm --cached), troque o segredo que ele contém (já está no histórico) e só então commite.' });
    }
    if (found.some((x) => x.key === 'gitignore-env' || /não está no \.gitignore/.test(x.message || ''))) {
      const existing = files.includes('.gitignore');
      const before = existing ? readPlain(root, '.gitignore') : null;
      if (existing && before === null) manual.push({ control: 'CORE-001', file: '.gitignore', reason: 'o .gitignore é um link simbólico ou não pôde ser lido: o kit não o reescreve. Acrescente você os padrões de .env e de chaves.' });
      else if (before !== null && before.includes(GITIGNORE_MARK)) manual.push({ control: 'CORE-001', file: '.gitignore', reason: 'o bloco do LASTRO já está no .gitignore e o .env ainda não é ignorado: confira se alguma regra posterior o reabilita (uma linha com "!").' });
      else {
        const after = before === null ? GITIGNORE_BLOCK : `${before.replace(/\s*$/, '')}\n\n${GITIGNORE_BLOCK}`;
        edits.push({ file: '.gitignore', kind: before === null ? 'create' : 'modify', before, after, controls: ['CORE-001'], summary: [{ control: 'CORE-001', text: `${before === null ? 'criado' : 'acrescentado ao final'} o bloco que ignora .env, .env.* (menos os exemplos) e chaves privadas (.pem, .key, .p12, .pfx, id_rsa).` }] });
      }
    }
  }

  // CORE-005: configuração do Dependabot pelos gerenciadores de pacotes que o repositório tem.
  if (want('CORE-005')) {
    const cfg = dependabotConfig(files);
    if (!cfg) manual.push({ control: 'CORE-005', file: '.github/dependabot.yml', reason: 'nenhum gerenciador de pacotes reconhecido (npm, pip, Docker, Go, Cargo, workflows): configure o Dependabot ou o Renovate à mão.' });
    else edits.push({ file: '.github/dependabot.yml', kind: 'create', before: null, after: cfg.text, controls: ['CORE-005'], summary: [{ control: 'CORE-005', text: `criada a configuração do Dependabot para ${cfg.entries.map((e) => `${e.eco} (${e.dir})`).join(', ')}, com atualizações menores e correções agrupadas e cada atualização maior em PR próprio.` }] });
  }

  if (want('CORE-011')) {
    const existing = SECURITY_FILES.find((f) => files.includes(f));
    const hasTxt = files.some((f) => /(^|\/)security\.txt$/.test(f));
    if (existing) manual.push({ control: 'CORE-011', file: existing, reason: 'o arquivo existe, mas não descreve como reportar: preencha o contato.' });
    else if (!hasTxt) {
      edits.push({ file: 'SECURITY.md', kind: 'create', before: null, after: SECURITY_TEMPLATE, controls: ['CORE-011'], summary: [{ control: 'CORE-011', text: 'criado um modelo. O CORE-011 só passa depois que uma pessoa trocar os campos LASTRO-PREENCHER pelo contato real.' }] });
    }
  }

  // AG-003: dono no CODEOWNERS para os arquivos de instrução do agente. O dono vem de --codeowner (uma pessoa decide);
  // sem ele, o arquivo novo sai com o marcador e o controle segue falhando até alguém preencher.
  if (want('AG-003')) {
    const owner = codeowner ? CO.checkOwner(codeowner) : null;
    const existing = CODEOWNERS_FILES.find((f) => files.includes(f));
    const instr = files.filter((f) => isInstructionFile(f, instructionPaths));
    if (!existing) {
      edits.push({ file: '.github/CODEOWNERS', kind: 'create', before: null, after: CO.codeownersTemplate({ owner, instructionFiles: instr, files }), controls: ['AG-003'], summary: [{ control: 'AG-003', text: owner ? `criado o CODEOWNERS com ${owner} como dono padrão e dos arquivos de instrução do agente. Ligue a revisão obrigatória dos donos na proteção da branch.` : `criado um modelo de CODEOWNERS. O AG-003 só passa depois que uma pessoa trocar ${CO.PLACEHOLDER} pelo dono real (ou rode de novo com --codeowner).` }] });
    } else {
      const before = readPlain(root, existing);
      const found = (report.controls.find((c) => c.id === 'AG-003') || {}).findings || [];
      const groups = found.map((x) => /^Sem dono no CODEOWNERS: (.+)$/.exec(x.message || '')).filter(Boolean).map((m) => m[1]);
      if (before === null) manual.push({ control: 'AG-003', file: existing, reason: 'o CODEOWNERS é um link simbólico ou não pôde ser lido: o kit não o reescreve.' });
      else if (before.includes(CO.MARKER)) manual.push({ control: 'AG-003', file: existing, reason: `troque ${CO.PLACEHOLDER} pelo dono real.` });
      else if (!groups.length) manual.push({ control: 'AG-003', file: existing, reason: 'o CODEOWNERS existe, mas o kit não identificou o que falta: confira o achado do AG-003.' });
      else if (!owner) manual.push({ control: 'AG-003', file: existing, reason: `sem dono para ${groups.join(', ')}: rode de novo com --codeowner @usuario (ou @organizacao/time) para o kit acrescentar as linhas.` });
      else {
        const r = CO.appendFor({ before, owner, groups, files });
        if (!r) manual.push({ control: 'AG-003', file: existing, reason: `caminho(s) fora do padrão simples (${groups.join(', ')}): acrescente o dono à mão.` });
        else edits.push({ file: existing, kind: 'modify', before, after: r.text, controls: ['AG-003'], summary: [{ control: 'AG-003', text: `acrescentado ${owner} como dono de ${r.patterns.join(', ')} no fim do arquivo (a última regra que casa vale).` }] });
      }
    }
  }

  return { edits, manual };
}

module.exports = { planFixes, FIXABLE, readPlain };
