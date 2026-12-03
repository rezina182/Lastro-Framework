'use strict';

// Correção do AG-003 (lastro fix): CODEOWNERS que dá dono aos arquivos de instrução do agente (steering, regras,
// skills, hooks, MCP). Quem é o dono só uma pessoa sabe:
//  - com --codeowner (@usuario, @org/time ou e-mail), o kit usa esse dono;
//  - sem ele, o arquivo sai com LASTRO-PREENCHER no lugar do dono, e o AG-003 continua falhando até uma pessoa trocar
//    (modelo em branco não é revisão obrigatória: falha fechado).
// O nome de pasta só entra no arquivo se for um caminho simples (sem espaço, curinga ou caractere estranho).

const MARKER = 'LASTRO-PREENCHER';
const PLACEHOLDER = `@${MARKER}`;
const OWNER = /^(?:@[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\/[A-Za-z0-9._-]{1,100})?|[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24})$/;
const SIMPLE = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

/** Valida o dono informado. Devolve o dono ou lança Error com o motivo. */
function checkOwner(owner) {
  const o = String(owner || '').trim();
  if (!OWNER.test(o) || o.includes(MARKER)) throw new Error(`dono inválido para o CODEOWNERS: use @usuario, @organizacao/time ou um e-mail (recebido: ${o.slice(0, 60) || 'vazio'})`);
  return o;
}

/** Padrões do CODEOWNERS para os grupos sem dono: arquivo exato ou pasta. Ignora o que não é caminho simples. */
function patternsFor(groups, files) {
  const set = new Set(files);
  const out = [];
  for (const g of groups) {
    if (!SIMPLE.test(g) || g.split('/').some((p) => p === '.' || p === '..')) continue;
    out.push(set.has(g) ? `/${g}` : `/${g}/`);
  }
  return [...new Set(out)].sort();
}

/** Grupos (primeiros dois segmentos) dos arquivos de instrução, como o AG-003 agrupa. */
function groupsOf(instructionFiles) {
  return [...new Set(instructionFiles.map((f) => f.split('/').slice(0, 2).join('/')))].sort();
}

/** Texto de um CODEOWNERS novo: dono padrão para tudo e linhas explícitas para os arquivos de instrução. */
function codeownersTemplate({ owner, instructionFiles, files }) {
  const o = owner || PLACEHOLDER;
  const lines = [
    '# Gerado pelo LASTRO (AG-003). Quem estiver aqui é chamado para revisar toda mudança nesses caminhos.',
    '# Para valer, ligue na proteção da branch a revisão obrigatória dos donos do código (veja docs/PLATAFORMA.md).',
  ];
  if (!owner) lines.push(`# Troque ${PLACEHOLDER} pelo dono real (@usuario, @organizacao/time ou e-mail). Enquanto o marcador existir, o AG-003 falha.`);
  lines.push('', '# Dono padrão do repositório.', `* ${o}`, '', '# Arquivos de instrução do agente (steering, regras, skills, hooks, MCP) e a configuração do LASTRO.');
  for (const p of patternsFor(groupsOf(instructionFiles), files)) lines.push(`${p} ${o}`);
  if (files.some((f) => f.startsWith('.lastro/'))) lines.push(`/.lastro/ ${o}`);
  if (files.some((f) => f.startsWith('.github/'))) lines.push(`/.github/ ${o}`);
  return `${[...new Set(lines)].join('\n')}\n`;
}

/** Linhas a acrescentar num CODEOWNERS que existe, para os grupos sem dono. Exige um dono real. */
function appendFor({ before, owner, groups, files }) {
  const pats = patternsFor(groups, files);
  if (!pats.length) return null;
  const add = ['', '# Acrescentado pelo LASTRO (AG-003): arquivos de instrução do agente sem dono.', ...pats.map((p) => `${p} ${owner}`)];
  return { text: `${before.replace(/\s*$/, '')}\n${add.join('\n')}\n`, patterns: pats };
}

module.exports = { MARKER, PLACEHOLDER, checkOwner, codeownersTemplate, appendFor, groupsOf, patternsFor };
