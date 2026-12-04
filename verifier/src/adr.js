'use strict';

// Registros de decisão de arquitetura (ADR) em .lastro/decisions/ADR-0001-titulo.md. Um arquivo Markdown por decisão:
// um cabeçalho fixo de linhas "chave: valor" entre "---", que o kit valida, e o texto livre depois (contexto, decisão,
// alternativas, o que muda e o que não muda). Regras:
//  - só a ADR "aceita", com quem decidiu e válida, conta. Ela vira prova parcial (metade do peso, autodeclarada) dos
//    controles MANUAIS de desenho que lista; nunca verifica um controle por inteiro e nunca esconde uma falha;
//  - ADR inválida não conta e vira aviso; o resto da análise segue;
//  - o agente só escreve rascunho ("proposta"). Aceitar é decisão de uma pessoa.

const fs = require('node:fs');
const path = require('node:path');
const U = require('./util');

const DIR = '.lastro/decisions';
const MAX_FILES = 200;
const MAX_BYTES = 64 * 1024;
const STATUSES = ['proposta', 'aceita', 'substituida', 'rejeitada'];
const KEYS = ['id', 'titulo', 'status', 'data', 'decidiuPor', 'controles', 'ameacas', 'substitui'];
const ID_ADR = /^ADR-\d{4}$/;
const ID_CONTROL = /^[A-Z]+-\d{3}$/;
const ID_THREAT = /^TM-[STRIDE]-[a-z]+$/;
const MARKER = 'LASTRO-PREENCHER';

/** Separa o cabeçalho (linhas "chave: valor") do corpo. Devolve { fields, body, errors }. */
function parseAdr(text) {
  const errors = [];
  const t = U.stripBom(String(text || '')).replace(/\r\n/g, '\n');
  if (!t.startsWith('---\n')) return { fields: {}, body: t, errors: ['o arquivo deve começar com o cabeçalho entre linhas "---"'] };
  const end = t.indexOf('\n---', 4);
  if (end < 0) return { fields: {}, body: t, errors: ['o cabeçalho não termina com uma linha "---"'] };
  const fields = {};
  for (const raw of t.slice(4, end).split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Za-z]+)\s*:\s*(.*)$/.exec(line);
    if (!m) { errors.push(`linha do cabeçalho fora do formato "chave: valor": ${line.slice(0, 60)}`); continue; }
    if (!KEYS.includes(m[1])) { errors.push(`campo desconhecido "${m[1]}" (use ${KEYS.join(', ')})`); continue; }
    if (m[1] in fields) { errors.push(`campo repetido "${m[1]}"`); continue; }
    fields[m[1]] = m[2].trim();
  }
  return { fields, body: t.slice(end + 4).replace(/^[^\n]*\n/, ''), errors };
}

const list = (v) => (v ? String(v).split(',').map((s) => s.trim()).filter(Boolean) : []);

/** Valida uma ADR já lida. `catalogIds` é o conjunto de IDs de controle do catálogo. */
function validateAdr(parsed, { file = '', catalogIds = null, now = new Date() } = {}) {
  const errs = [...parsed.errors];
  const f = parsed.fields;
  if (!ID_ADR.test(f.id || '')) errs.push('id: formato ADR-0001');
  else if (file && !path.basename(file).startsWith(`${f.id}`)) errs.push(`id: o nome do arquivo deve começar com ${f.id}`);
  if (!f.titulo || f.titulo.length < 3 || f.titulo.length > 160) errs.push('titulo: de 3 a 160 caracteres');
  if (!STATUSES.includes(f.status)) errs.push(`status: ${STATUSES.join(' | ')}`);
  const d = U.parseDate(f.data || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.data || '') || d === null) errs.push('data: AAAA-MM-DD');
  else if (d > now.getTime()) errs.push('data: no futuro');
  const by = f.decidiuPor || '';
  if (by.length > 80) errs.push('decidiuPor: até 80 caracteres');
  if (by.includes(MARKER)) errs.push('decidiuPor: ainda a preencher');
  if (f.status === 'aceita' && !by) errs.push('decidiuPor: obrigatório quando a decisão está aceita (uma pessoa decide)');
  if (f.status === 'aceita' && parsed.body.includes(MARKER)) errs.push(`o texto ainda tem ${MARKER}: decisão aceita precisa estar escrita`);
  const controls = list(f.controles);
  if (!controls.length) errs.push('controles: pelo menos um ID do catálogo, separados por vírgula');
  for (const c of controls) {
    if (!ID_CONTROL.test(c)) errs.push(`controles: "${c.slice(0, 20)}" não é ID de controle`);
    else if (catalogIds && !catalogIds.has(c)) errs.push(`controles: ${c} não existe no catálogo`);
  }
  for (const a of list(f.ameacas)) if (!ID_THREAT.test(a)) errs.push(`ameacas: "${a.slice(0, 20)}" fora do formato TM-S-web`);
  if (f.substitui && (!ID_ADR.test(f.substitui) || f.substitui === f.id)) errs.push('substitui: ADR-0001 de outra decisão');
  if (!/^##\s+Decis[ãa]o\s*\n+\s*\S/im.test(parsed.body)) errs.push('o texto precisa de uma seção "## Decisão" preenchida');
  return errs;
}

/** Lê e valida todas as ADRs. Devolve { items, warnings }; item inválido fica com valid: false e os erros. */
function loadAdrs(root, { catalogIds = null, now = new Date() } = {}) {
  const dir = path.join(root, DIR);
  const warnings = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /\.md$/i.test(n)).sort(); } catch (e) { return { items: [], warnings }; }
  if (names.length > MAX_FILES) { warnings.push(`${DIR} tem ${names.length} arquivos: só os ${MAX_FILES} primeiros foram lidos.`); names = names.slice(0, MAX_FILES); }
  const items = [];
  for (const n of names) {
    const rel = `${DIR}/${n}`;
    let st;
    try { st = fs.lstatSync(path.join(root, rel)); } catch (e) { continue; }
    if (st.isSymbolicLink() || !st.isFile()) { warnings.push(`${rel}: link simbólico ou não é arquivo, ignorado.`); continue; }
    if (st.size > MAX_BYTES) { warnings.push(`${rel}: maior que ${MAX_BYTES / 1024} KB, ignorado.`); continue; }
    const parsed = parseAdr(U.readText(root, rel, MAX_BYTES));
    const errors = validateAdr(parsed, { file: n, catalogIds, now });
    const f = parsed.fields;
    items.push({ file: rel, id: f.id || null, title: f.titulo || n, status: f.status || null, date: f.data || null, decidedBy: f.decidiuPor || null, controls: list(f.controles), threats: list(f.ameacas), supersedes: f.substitui || null, valid: errors.length === 0, errors });
  }
  // Conferências entre arquivos: id repetido invalida os dois; "substitui" aponta para ADR que existe; a substituída sai da conta.
  const byId = new Map();
  for (const a of items.filter((x) => x.id)) byId.set(a.id, [...(byId.get(a.id) || []), a]);
  for (const [id, same] of byId) if (same.length > 1) for (const a of same) { a.valid = false; a.errors.push(`id ${id} repetido em ${same.map((x) => x.file).join(' e ')}`); }
  for (const a of items.filter((x) => x.valid && x.supersedes)) {
    const old = (byId.get(a.supersedes) || [])[0];
    if (!old) warnings.push(`${a.id} substitui ${a.supersedes}, que não existe em ${DIR}.`);
    else if (a.status === 'aceita' && old.status === 'aceita') { old.supersededBy = a.id; warnings.push(`${old.id} foi substituída por ${a.id} e ainda está como "aceita": mude o status para "substituida". Ela não conta mais.`); }
  }
  for (const a of items.filter((x) => !x.valid)) warnings.push(`${a.file} inválida, não conta: ${a.errors.slice(0, 3).join('; ')}${a.errors.length > 3 ? '...' : ''}`);
  return { items, warnings };
}

/**
 * Quais controles cada ADR aceita atende. Só conta controle manual com a fase "design". Devolve
 * { byControl: Map(id -> [{ id, title, decidedBy, date }]), warnings }.
 */
function designCredit(items, controls) {
  const byControl = new Map();
  const warnings = [];
  const ctl = new Map(controls.map((c) => [c.id, c]));
  for (const a of items.filter((x) => x.valid && x.status === 'aceita' && !x.supersededBy)) {
    for (const id of a.controls) {
      const c = ctl.get(id);
      if (!c) continue; // fora do perfil: não se aplica nesta aplicação
      if (c.checkType === 'automated' || !(c.phase || []).includes('design')) { warnings.push(`${a.id} cita ${id}, que não é controle manual de desenho: a decisão não conta para ele.`); continue; }
      byControl.set(id, [...(byControl.get(id) || []), { id: a.id, title: a.title, decidedBy: a.decidedBy, date: a.date }]);
    }
  }
  return { byControl, warnings };
}

/** Próximo id livre (ADR-0001, ADR-0002...). */
function nextId(items) {
  const n = items.map((a) => /^ADR-(\d{4})$/.exec(a.id || '')).filter(Boolean).map((m) => Number(m[1]));
  return `ADR-${String((n.length ? Math.max(...n) : 0) + 1).padStart(4, '0')}`;
}

/** Nome de arquivo seguro a partir do título: sem acento, minúsculas, hífen, até 50 caracteres. */
function slug(title) {
  return String(title).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-+$/, '') || 'decisao';
}

/** Texto de um rascunho. Sempre "proposta" e sem quem decidiu: aceitar é de uma pessoa. */
function draftAdr({ id, title, controls, threats = [], today }) {
  const clean = String(title).replace(/[\r\n]+/g, ' ').trim().slice(0, 160);
  return [
    '---',
    `id: ${id}`,
    `titulo: ${clean}`,
    'status: proposta            # proposta | aceita | substituida | rejeitada',
    `data: ${today}`,
    'decidiuPor:                 # quem decidiu; obrigatório para "aceita"',
    `controles: ${controls.join(', ')}`,
    ...(threats.length ? [`ameacas: ${threats.join(', ')}`] : []),
    '---',
    '',
    `# ${id}: ${clean}`,
    '',
    '## Contexto',
    '',
    `${MARKER}: o problema, as restrições e o que motivou a decisão.`,
    '',
    '## Decisão',
    '',
    `${MARKER}: o que foi decidido, em uma ou duas frases.`,
    '',
    '## Alternativas consideradas',
    '',
    `- ${MARKER}: cada alternativa e por que não foi a escolhida.`,
    '',
    '## O que muda e o que não muda',
    '',
    `- Muda: ${MARKER}.`,
    `- Não muda: ${MARKER}.`,
    '',
  ].join('\n');
}

/** Texto do `lastro adr`: as decisões, o estado e os controles ligados. */
function formatAdrs({ items, warnings }) {
  if (!items.length) return `Nenhuma decisão em ${DIR}. Crie um rascunho com: lastro adr novo "Título" --controls AUTH-026,CORE-023`;
  const L = [`Decisões de arquitetura em ${DIR}: ${items.length}`];
  for (const a of items) {
    const tag = !a.valid ? 'INVÁLIDA' : a.supersededBy ? `substituída por ${a.supersededBy}` : a.status;
    L.push(`  ${a.id || '(sem id)'} [${tag}] ${a.title}${a.date ? ` (${a.date}${a.decidedBy ? `, ${a.decidedBy}` : ''})` : ''} | controles: ${a.controls.join(', ') || '-'}`);
  }
  for (const w of warnings) L.push(`AVISO: ${w}`);
  L.push('Só a decisão "aceita", com quem decidiu, conta: vira prova parcial (metade do peso) dos controles manuais de desenho que ela lista.');
  return L.join('\n');
}

module.exports = { DIR, STATUSES, MARKER, parseAdr, validateAdr, loadAdrs, designCredit, nextId, slug, draftAdr, formatAdrs };
