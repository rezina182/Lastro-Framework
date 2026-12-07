'use strict';

// Políticas estruturadas (docs/POLITICAS.md) em .lastro/policies/<ID>.json. Um arquivo por controle manual da rota
// "pessoa" que depende de um documento (inventário de logs, retenção, matriz de permissões...). Cada controle tem um
// modelo de campos, e o kit confere três coisas:
//   1. os campos: tipos, limites e nada "a preencher" (LASTRO-PREENCHER);
//   2. a coerência com o código: o arquivo citado existe e tem o que a política diz (o nome da função, o segredo, a
//      chamada de log, o limite de tamanho do upload);
//   3. a revisão: a versão atual do arquivo foi aprovada num PR por outra pessoa (com --github), e o prazo de revisão
//      não venceu.
// Com as três, a política vira prova parcial (metade do peso) do controle. Nunca verifica o controle por inteiro: falta
// uma pessoa conferir na prática que a aplicação faz o que o documento diz. O agente pode escrever a política; a parte
// humana é a aprovação do PR. Política inválida ou incoerente não conta e vira aviso; o resto da análise segue.

const fs = require('node:fs');
const path = require('node:path');
const U = require('./util');

const DIR = '.lastro/policies';
const MAX_FILES = 100;
const MAX_BYTES = 64 * 1024;
const MAX_ITEMS = 200;
const MAX_REVIEW_DAYS = 400;
const DAY = 24 * 60 * 60 * 1000;
const MARKER = 'LASTRO-PREENCHER';
const ENVELOPE = ['controle', 'responsavel', 'atualizadaEm', 'revisarAte', 'conteudo'];

// Tipos de campo: texto, inteiro com limites, lista de textos, caminho de arquivo do repositório, nome de variável de ambiente.
const text = (min = 2, max = 500) => ({ t: 'text', min, max });
const int = (min, max) => ({ t: 'int', min, max });
const strings = (min = 1) => ({ t: 'strings', min });
const file = () => ({ t: 'file' });
const files = (min = 1) => ({ t: 'files', min });
const oneOf = (...values) => ({ t: 'enum', values });
const envName = () => ({ t: 'env' });
const list = (item, min = 1) => ({ t: 'list', item, min });

const LOG_CALL = /\b(?:console\.(?:log|info|warn|error|debug)|logger\.\w+|log\.(?:info|warn|error|debug|trace)|logging\.\w+|winston|pino|bunyan|log4js|Log\.(?:i|w|e|d)\b|slog\.|zap\.)/;
const DELETE_CALL = /\b(?:delete\w*|destroy\w*|remove\w*|purge\w*|anonymi[sz]e\w*|unlink\w*|truncate)\b|\bDELETE\s+FROM\b/i;
const WEAK_ALGO = /\b(?:md5|md4|sha-?1|des|3des|tripledes|rc4|ecb)\b/i;
const UPLOAD_LIB = /\b(?:multer|busboy|express-fileupload|formidable|multiparty|UploadFile|FileStorage|MultipartFile)\b/;
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (code, name) => new RegExp(`(^|[^A-Za-z0-9_])${esc(name)}([^A-Za-z0-9_]|$)`, 'i').test(code);

/** Limite de tamanho escrito no código (fileSize: 5 * 1024 * 1024). Só número e multiplicação; o resto não é lido. */
function codeFileSize(code) {
  const m = /\bfileSize\s*:\s*([\d_\s*]+)/.exec(code || '');
  if (!m) return null;
  const parts = m[1].split('*').map((s) => s.replace(/[_\s]/g, '')).filter(Boolean);
  if (!parts.length || parts.some((p) => !/^\d{1,12}$/.test(p))) return null;
  const n = parts.reduce((a, p) => a * Number(p), 1);
  return Number.isSafeInteger(n) ? n : null;
}

// CORE-054: a defesa declarada e o que ela deixa ver no código.
const DEFENSE = {
  fila: /\b(?:bull(?:mq)?|bee-queue|agenda|amqp(?:lib)?|kafkajs|sqs|SQSClient|pg-boss|graphile-worker|celery|rq|Queue|queue\.(?:add|push|enqueue)|fila\w*\.(?:add|adicionar|enfileirar))\b/,
  assincrono: /\b(?:worker_threads|new Worker\(|child_process|fork\(|setImmediate|queueMicrotask|process\.nextTick|BackgroundTasks|asyncio\.create_task|celery|spawn\()/,
  'limite-paralelo': /\b(?:p-limit|pLimit|p-queue|PQueue|Semaphore|semaphore|concurrency|MAX_CONCURRENT\w*|MAX_PARALLEL\w*|maxConcurrent\w*|BoundedSemaphore)\b/,
  'limite-taxa': /rate.?limit|limiter|limitador|throttl|slow.?down|\.consume\s*\(/i,
  'tempo-limite': /\b(?:AbortController|AbortSignal\.timeout|timeout\s*[:=]|setTimeout|statement_timeout|requestTimeout|deadline)\b/,
};
// AUTH-015: tipos de caminho, os que dão acesso à conta e as rotas de entrada que o código mostra.
const AUTH_PATHS = ['senha', 'sso', 'token-api', 'link-magico', 'convite', 'recuperacao', 'aplicativo', 'segundo-fator'];
const FULL_ACCESS = new Set(['senha', 'sso', 'link-magico', 'aplicativo', 'token-api']);
const SECOND_FACTOR = /mfa|2fa|totp|\botp\b|segundo fator|segundo-fator|webauthn|passkey|fido|chave (?:f[ií]sica|de seguran[cç]a)|security key/i;
const LOGIN_ROUTE = /(login|signin|sign-in|logon|entrar|sessions?(?:\/|$)|auth\/token|callback|magic|link-magico|oauth)/i;

// Modelo de cada controle: o que a política precisa ter e como ela se liga ao código.
// `check(conteudo, code)` devolve erros de coerência; `code(rel)` é o texto do arquivo do repositório (ou null).
const TEMPLATES = {
  'CORE-023': {
    titulo: 'Inventário de logs: camadas, destinos e retenção',
    campos: { destinos: list({ nome: text(2, 80), tipo: oneOf('arquivo', 'saida-padrao', 'servico'), retencaoDias: int(1, 3650), arquivos: files() }) },
    check: (c, code) => c.destinos.flatMap((d, i) => d.arquivos.filter((f) => !LOG_CALL.test(code(f) || '')).map((f) => `destinos[${i}].arquivos: ${f} não tem chamada de log`)),
  },
  'CORE-040': {
    titulo: 'Regras de validação e de lógica de negócio',
    campos: { regras: list({ campo: text(1, 80), regra: text(3, 300), arquivo: file() }) },
    check: (c, code) => c.regras.filter((r) => !mentions(code(r.arquivo) || '', r.campo)).map((r) => `regras: o campo "${r.campo}" não aparece em ${r.arquivo}`),
  },
  'CORE-043': {
    titulo: 'Gestão de chaves e inventário criptográfico',
    campos: { chaves: list({ nome: text(2, 80), uso: text(3, 200), algoritmo: text(2, 60), segredo: envName(), rotacaoDias: int(1, 1095), arquivo: file() }) },
    check: (c, code) => c.chaves.flatMap((k) => [
      ...(WEAK_ALGO.test(k.algoritmo) ? [`chaves: "${k.nome}" usa algoritmo fraco (${k.algoritmo})`] : []),
      ...(mentions(code(k.arquivo) || '', k.segredo) ? [] : [`chaves: o segredo ${k.segredo} não aparece em ${k.arquivo}`]),
    ]),
  },
  'CORE-050': {
    titulo: 'Classificação dos dados sensíveis e proteção por nível',
    campos: { niveis: list({ nome: text(2, 40), protecao: text(3, 300) }), dados: list({ nome: text(2, 80), nivel: text(2, 40) }) },
    check: (c) => {
      const names = new Set(c.niveis.map((n) => n.nome.toLowerCase()));
      return c.dados.filter((d) => !names.has(d.nivel.toLowerCase())).map((d) => `dados: "${d.nome}" está no nível "${d.nivel}", que não está em niveis`);
    },
  },
  'PII-001': {
    titulo: 'Coleta mínima de dados pessoais',
    campos: { dados: list({ nome: text(2, 80), finalidade: text(5, 300), arquivo: file() }) },
    check: (c, code) => c.dados.filter((d) => !mentions(code(d.arquivo) || '', d.nome)).map((d) => `dados: "${d.nome}" não aparece em ${d.arquivo}`),
  },
  'PII-002': {
    titulo: 'Retenção definida e exclusão completa',
    campos: { dados: list({ nome: text(2, 80), retencaoDias: int(1, 3650), exclusao: file() }) },
    check: (c, code) => c.dados.filter((d) => !DELETE_CALL.test(code(d.exclusao) || '')).map((d) => `dados: ${d.exclusao} (exclusão de "${d.nome}") não tem chamada de exclusão`),
  },
  'UP-004': {
    titulo: 'Documentação de cada upload',
    campos: { uploads: list({ arquivo: file(), tipos: strings(), extensoes: strings(), tamanhoMaxBytes: int(1, 10 * 1024 * 1024 * 1024), arquivoMalicioso: text(5, 300) }) },
    check: (c, code) => c.uploads.flatMap((u) => {
      const src = code(u.arquivo) || '';
      const lim = codeFileSize(src);
      if (lim !== null && lim > u.tamanhoMaxBytes) return [`uploads: ${u.arquivo} aceita até ${lim} bytes no código, e a política diz ${u.tamanhoMaxBytes}`];
      return UPLOAD_LIB.test(src) || /upload/i.test(src) ? [] : [`uploads: ${u.arquivo} não trata upload`];
    }),
  },
  'AUTH-026': {
    titulo: 'Regras de autorização por função',
    campos: { funcoes: list({ nome: text(2, 60), pode: strings() }), arquivos: files() },
    check: (c, code) => {
      const all = c.arquivos.map((f) => code(f) || '').join('\n');
      return c.funcoes.filter((f) => !mentions(all, f.nome)).map((f) => `funcoes: "${f.nome}" não aparece nos arquivos de autorização`);
    },
  },
  'CORE-054': {
    titulo: 'Funções caras e defesas contra perda de disponibilidade',
    campos: { funcoes: list({ nome: text(2, 80), defesa: oneOf(...Object.keys(DEFENSE)), detalhe: text(5, 300), arquivos: files() }) },
    check: (c, code) => c.funcoes.filter((f) => !DEFENSE[f.defesa].test(f.arquivos.map((x) => code(x) || '').join('\n')))
      .map((f) => `funcoes: "${f.nome}" diz "${f.defesa}", mas ${f.arquivos.join(', ')} não mostra essa defesa`),
  },
  'AUTH-015': {
    titulo: 'Caminhos de autenticação e a força de cada um',
    campos: { caminhos: list({ nome: text(2, 80), tipo: oneOf(...AUTH_PATHS), rota: text(1, 200), fatores: strings(), arquivo: file() }) },
    check: (c, code, repo) => {
      const errs = c.caminhos.filter((x) => !(code(x.arquivo) || '').includes(x.rota)).map((x) => `caminhos: a rota ${x.rota} não aparece em ${x.arquivo}`);
      // Mesma força: quem dá acesso à conta e não pede o segundo fator que outro caminho pede.
      const strong = (x) => x.fatores.some((f) => SECOND_FACTOR.test(f));
      if (c.caminhos.some(strong)) {
        for (const x of c.caminhos.filter((y) => FULL_ACCESS.has(y.tipo) && !strong(y))) errs.push(`caminhos: "${x.nome}" (${x.tipo}) não pede o segundo fator que outro caminho pede: a força não é a mesma`);
      }
      // Nenhum caminho fora da política: as rotas de entrada achadas no código precisam estar listadas.
      const listed = new Set(c.caminhos.map((x) => x.rota));
      const routes = (repo && repo.routes) || [];
      for (const r of routes.filter((x) => LOGIN_ROUTE.test(x.path) && ![...listed].some((p) => x.path === p || x.path.endsWith(p) || p.endsWith(x.path)))) errs.push(`caminhos: a rota ${r.method} ${r.path} (${r.file}:${r.line}) concede acesso e não está na política`);
      return errs;
    },
  },
  'PII-004': {
    titulo: 'Aviso de privacidade para crianças e adolescentes',
    campos: { aviso: { t: 'obj', fields: { arquivo: file(), texto: text(20, 1000) } }, dados: strings(), finalidade: text(5, 300), prazoDias: int(1, 3650) },
    check: (c, code) => {
      const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').toLowerCase();
      const start = norm(c.aviso.texto).slice(0, 40).trim();
      return norm(code(c.aviso.arquivo) || '').includes(start) ? [] : [`aviso: o texto do aviso não aparece em ${c.aviso.arquivo} (o começo dele, "${start.slice(0, 30)}...", deveria estar na tela)`];
    },
  },
  'RT-002': {
    titulo: 'Limites de conexão em tempo real',
    campos: { conexoesPorOrigem: int(1, 100000), participantesPorSala: int(1, 100000), mensagensPorSegundo: int(1, 10000), arquivos: files() },
    check: (c, code) => {
      const all = c.arquivos.map((x) => code(x) || '').join('\n');
      const errs = ['conexoesPorOrigem', 'participantesPorSala', 'mensagensPorSegundo'].filter((k) => !new RegExp(`(^|[^\\d_])${c[k]}([^\\d_]|$)`).test(all)).map((k) => `${k}: o limite ${c[k]} não aparece em ${c.arquivos.join(', ')}`);
      // Uma sala cheia atrás do mesmo IP (escola, empresa) precisa caber no limite por origem.
      if (c.conexoesPorOrigem < c.participantesPorSala) errs.push(`conexoesPorOrigem: ${c.conexoesPorOrigem} é menor que participantesPorSala (${c.participantesPorSala}); uma sala cheia atrás do mesmo IP é cortada`);
      return errs;
    },
  },
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const safePath = (p) => typeof p === 'string' && p.length <= 300 && !/^[\\/]|^[A-Za-z]:|(^|[\\/])\.\.([\\/]|$)|[\u0000-\u001f]/.test(p) && !/^\.lastro[\\/]/.test(p);

/** Confere um valor contra o tipo do modelo. `has(rel)` diz se o arquivo existe no repositório. */
function checkValue(spec, v, where, has, errs) {
  if (spec.t === 'text') {
    if (typeof v !== 'string' || v.trim().length < spec.min || v.length > spec.max) errs.push(`${where}: texto de ${spec.min} a ${spec.max} caracteres`);
  } else if (spec.t === 'int') {
    if (!Number.isInteger(v) || v < spec.min || v > spec.max) errs.push(`${where}: número inteiro de ${spec.min} a ${spec.max}`);
  } else if (spec.t === 'enum') {
    if (!spec.values.includes(v)) errs.push(`${where}: ${spec.values.join(' | ')}`);
  } else if (spec.t === 'env') {
    if (typeof v !== 'string' || !/^[A-Z][A-Z0-9_]{2,63}$/.test(v)) errs.push(`${where}: nome da variável de ambiente (MAIUSCULAS_COM_SUBLINHADO), nunca o valor`);
  } else if (spec.t === 'strings') {
    if (!Array.isArray(v) || v.length < spec.min || v.length > MAX_ITEMS || v.some((s) => typeof s !== 'string' || !s.trim() || s.length > 120)) errs.push(`${where}: lista de textos (pelo menos ${spec.min})`);
  } else if (spec.t === 'file' || spec.t === 'files') {
    const arr = spec.t === 'file' ? [v] : v;
    if (!Array.isArray(arr) || arr.length < (spec.min || 1) || arr.length > MAX_ITEMS) { errs.push(`${where}: ${spec.t === 'file' ? 'caminho de um arquivo' : `lista de caminhos (pelo menos ${spec.min})`} do repositório`); return; }
    for (const p of arr) {
      if (!safePath(p)) errs.push(`${where}: "${String(p).slice(0, 60)}" não é caminho relativo dentro do repositório`);
      else if (!has(p.replace(/\\/g, '/'))) errs.push(`${where}: ${p} não existe no repositório`);
    }
  } else if (spec.t === 'obj') {
    checkObject(spec.fields, v, where, has, errs);
  } else if (spec.t === 'list') {
    if (!Array.isArray(v) || v.length < spec.min || v.length > MAX_ITEMS) { errs.push(`${where}: lista com pelo menos ${spec.min} item(ns), até ${MAX_ITEMS}`); return; }
    v.forEach((item, i) => checkObject(spec.item, item, `${where}[${i}]`, has, errs));
  }
}

function checkObject(fields, obj, where, has, errs) {
  if (!isObj(obj)) { errs.push(`${where}: objeto com ${Object.keys(fields).join(', ')}`); return; }
  for (const k of Object.keys(obj)) if (!(k in fields)) errs.push(`${where}: campo desconhecido "${k.slice(0, 40)}"`);
  for (const [k, spec] of Object.entries(fields)) checkValue(spec, obj[k], where ? `${where}.${k}` : k, has, errs);
}

/**
 * Valida uma política já lida (objeto JSON). `repo`: { has(rel), read(rel) } do repositório. Devolve
 * { errors, incoherent }: `errors` são os de formato; `incoherent`, as divergências com o código.
 */
function validatePolicy(p, { file: name = '', repo, now = new Date(), raw = '' } = {}) {
  const errors = [];
  if (!isObj(p)) return { errors: ['o arquivo deve ser um objeto JSON'], incoherent: [] };
  if (raw.includes(MARKER)) errors.push(`ainda tem ${MARKER}: preencha os campos marcados`);
  for (const k of Object.keys(p)) if (!ENVELOPE.includes(k)) errors.push(`campo desconhecido "${k.slice(0, 40)}" (use ${ENVELOPE.join(', ')})`);
  const tpl = TEMPLATES[p.controle];
  if (!tpl) errors.push(`controle: um de ${Object.keys(TEMPLATES).join(', ')}`);
  else if (name && path.basename(name) !== `${p.controle}.json`) errors.push(`o nome do arquivo deve ser ${p.controle}.json`);
  if (typeof p.responsavel !== 'string' || p.responsavel.trim().length < 2 || p.responsavel.length > 80) errors.push('responsavel: quem mantém a política (time ou pessoa), até 80 caracteres');
  const up = /^\d{4}-\d{2}-\d{2}$/.test(p.atualizadaEm || '') ? U.parseDate(p.atualizadaEm) : null;
  const due = /^\d{4}-\d{2}-\d{2}$/.test(p.revisarAte || '') ? U.parseDate(p.revisarAte) : null;
  if (up === null) errors.push('atualizadaEm: AAAA-MM-DD');
  else if (up > now.getTime()) errors.push('atualizadaEm: no futuro');
  if (due === null) errors.push('revisarAte: AAAA-MM-DD');
  else if (up !== null && (due <= up || due - up > MAX_REVIEW_DAYS * DAY)) errors.push(`revisarAte: depois de atualizadaEm e em até ${MAX_REVIEW_DAYS} dias`);
  const has = (rel) => !!(repo && repo.has(rel));
  if (tpl) checkObject(tpl.campos, p.conteudo, 'conteudo', has, errors);
  // Coerência com o código só quando o formato está certo: cada divergência tira a política da conta.
  // `repo.routes`: as rotas de entrada que a descoberta achou no código (AUTH-015 confere que nenhuma ficou fora).
  const incoherent = !errors.length && tpl ? tpl.check(p.conteudo, (rel) => (repo ? repo.read(rel.replace(/\\/g, '/')) : null), repo) : [];
  return { errors, incoherent };
}

/** Lê e valida as políticas. Devolve { items, warnings }; item que não conta fica com valid: false e o motivo. */
function loadPolicies(root, { repo, now = new Date() } = {}) {
  const dir = path.join(root, DIR);
  const warnings = [];
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /\.json$/i.test(n)).sort(); } catch (e) { return { items: [], warnings }; }
  if (names.length > MAX_FILES) { warnings.push(`${DIR} tem ${names.length} arquivos: só os ${MAX_FILES} primeiros foram lidos.`); names = names.slice(0, MAX_FILES); }
  const items = [];
  for (const n of names) {
    const rel = `${DIR}/${n}`;
    let st;
    try { st = fs.lstatSync(path.join(root, rel)); } catch (e) { continue; }
    if (st.isSymbolicLink() || !st.isFile()) { warnings.push(`${rel}: link simbólico ou não é arquivo, ignorado.`); continue; }
    if (st.size > MAX_BYTES) { warnings.push(`${rel}: maior que ${MAX_BYTES / 1024} KB, ignorado.`); continue; }
    const raw = U.readText(root, rel, MAX_BYTES) || '';
    let p = null;
    let errors = [];
    let incoherent = [];
    try { p = JSON.parse(U.stripBom(raw)); } catch (e) { errors = ['JSON ilegível']; }
    if (p !== null) ({ errors, incoherent } = validatePolicy(p, { file: n, repo, now, raw }));
    const expired = !errors.length && U.parseDate(p.revisarAte) < now.getTime();
    const item = {
      file: rel, control: p && typeof p.controle === 'string' ? p.controle.slice(0, 20) : null, title: p && TEMPLATES[p.controle] ? TEMPLATES[p.controle].titulo : n,
      owner: p && typeof p.responsavel === 'string' ? p.responsavel.slice(0, 80) : null, updatedAt: p && !errors.length ? p.atualizadaEm : null, reviewBy: p && !errors.length ? p.revisarAte : null,
      valid: !errors.length && !incoherent.length && !expired, errors, incoherent, expired,
    };
    items.push(item);
    if (errors.length) warnings.push(`${rel} inválida, não conta: ${errors.slice(0, 3).join('; ')}${errors.length > 3 ? '...' : ''}`);
    else if (incoherent.length) warnings.push(`${rel} não bate com o código, não conta: ${incoherent.slice(0, 3).join('; ')}${incoherent.length > 3 ? '...' : ''}`);
    else if (expired) warnings.push(`${rel} venceu em ${p.revisarAte}: revise o conteúdo, atualize as datas e passe de novo pelo PR. Não conta até lá.`);
  }
  return { items, warnings };
}

/**
 * Quais controles cada política válida atende, conferindo a revisão no PR. `reviews`: Map(arquivo -> { reviewed, pr, why })
 * de testproof.reviewsOf. Devolve { byControl: Map(id -> { file, pr, owner, updatedAt }), pending: Map(id -> motivo) }.
 */
function policyCredit(items, controls, reviews) {
  const byControl = new Map();
  const pending = new Map();
  const ctl = new Map(controls.map((c) => [c.id, c]));
  for (const p of items.filter((x) => x.valid)) {
    const c = ctl.get(p.control);
    if (!c || c.checkType === 'automated') continue; // fora do perfil: não se aplica nesta aplicação
    const r = reviews.get(p.file) || { reviewed: false, why: 'revisão não conferida' };
    if (r.reviewed) byControl.set(p.control, { file: p.file, pr: r.pr, owner: p.owner, updatedAt: p.updatedAt });
    else pending.set(p.control, `${p.file}: ${r.why}`);
  }
  return { byControl, pending };
}

/** Arquivos de código (não teste, não .lastro) cujo texto casa com `re`, até `max`. */
function codeFiles(repo, re, max = 5) {
  const out = [];
  for (const f of repo.files) {
    if (out.length >= max) break;
    // Só código do servidor: fora testes, documentação, o código do navegador e a configuração de agentes e do CI.
    if (/^\.(?:lastro|kiro|github|vscode)\/|(^|\/)(test|tests|__tests__|spec|fixtures|node_modules|docs?|public|static|assets|www|scripts|tools|bench|benchmarks?)\//.test(f) || /\.(test|spec)\.[a-z]+$/.test(f)) continue;
    if (!/\.(js|mjs|cjs|ts|tsx|jsx|py|rb|go|java|kt|cs|php)$/.test(f)) continue;
    if (re.test(repo.read(f) || '')) out.push(f);
  }
  return out;
}

const SECRET_ENV = /\b(?:process\.env\.|os\.environ(?:\.get)?\(\s*['"]|os\.getenv\(\s*['"]|ENV\[\s*['"]|System\.getenv\(\s*")((?=[A-Z])[A-Z0-9_]*(?:KEY|SECRET|TOKEN|SALT|PEPPER|CHAVE|SEGREDO)[A-Z0-9_]*)/g;

/** Conteúdo inicial que o kit consegue tirar do código; o resto fica marcado com LASTRO-PREENCHER. */
function prefill(id, repo) {
  const M = MARKER;
  if (id === 'CORE-023') {
    const fl = codeFiles(repo, LOG_CALL);
    return { destinos: [{ nome: `${M}: nome do destino (ex.: saída padrão do contêiner)`, tipo: 'saida-padrao', retencaoDias: 90, arquivos: fl.length ? fl : [`${M}: arquivo que grava o log`] }] };
  }
  if (id === 'CORE-043') {
    const found = [];
    for (const f of codeFiles(repo, new RegExp(SECRET_ENV.source), 50)) {
      for (const m of (repo.read(f) || '').matchAll(SECRET_ENV)) if (!found.some((x) => x.segredo === m[1])) found.push({ segredo: m[1], arquivo: f });
      if (found.length >= 10) break;
    }
    const base = (k) => ({ nome: `${M}: nome da chave`, uso: `${M}: para que serve`, algoritmo: `${M}: ex.: AES-256-GCM, HMAC-SHA256`, segredo: k.segredo, rotacaoDias: 365, arquivo: k.arquivo });
    return { chaves: found.length ? found.map(base) : [base({ segredo: 'NOME_DA_VARIAVEL', arquivo: `${M}: arquivo que usa a chave` })] };
  }
  if (id === 'UP-004') {
    const fl = codeFiles(repo, UPLOAD_LIB, 10);
    const one = (f) => ({ arquivo: f, tipos: [`${M}: ex.: image/png`], extensoes: [`${M}: ex.: .png`], tamanhoMaxBytes: (f && codeFileSize(repo.read(f))) || 5 * 1024 * 1024, arquivoMalicioso: `${M}: o que acontece com arquivo malicioso` });
    return { uploads: fl.length ? fl.map(one) : [one(`${M}: arquivo que recebe o upload`)] };
  }
  if (id === 'AUTH-026') return { funcoes: [{ nome: `${M}: nome da função (papel)`, pode: [`${M}: o que ela pode fazer`] }], arquivos: [`${M}: arquivo onde a autorização é decidida`] };
  if (id === 'CORE-040') return { regras: [{ campo: `${M}: campo`, regra: `${M}: a regra`, arquivo: `${M}: arquivo que aplica a regra` }] };
  if (id === 'CORE-050') return { niveis: [{ nome: 'restrito', protecao: `${M}: proteção exigida` }, { nome: 'interno', protecao: `${M}: proteção exigida` }], dados: [{ nome: `${M}: dado`, nivel: 'restrito' }] };
  if (id === 'PII-001') return { dados: [{ nome: `${M}: dado pessoal coletado`, finalidade: `${M}: por que é preciso`, arquivo: `${M}: arquivo que recebe o dado` }] };
  if (id === 'PII-002') return { dados: [{ nome: `${M}: dado pessoal`, retencaoDias: 365, exclusao: `${M}: arquivo que apaga o dado` }] };
  if (id === 'CORE-054') {
    // A defesa que o código já mostra entra como sugestão; o nome e o detalhe ficam para preencher.
    const found = [];
    for (const [defesa, re] of Object.entries(DEFENSE)) for (const f of codeFiles(repo, re, 3)) if (!found.some((x) => x.arquivos[0] === f)) found.push({ nome: `${M}: função cara (ex.: exportação, relatório, upload)`, defesa, detalhe: `${M}: como a defesa funciona`, arquivos: [f] });
    return { funcoes: found.length ? found.slice(0, 8) : [{ nome: `${M}: função cara`, defesa: 'fila', detalhe: `${M}: como a defesa funciona`, arquivos: [`${M}: arquivo da defesa`] }] };
  }
  if (id === 'AUTH-015') {
    // Toda rota de entrada que a descoberta achou: o tipo é um palpite pelo caminho, os fatores ficam para preencher.
    // A ordem importa: "resetar-mfa" é recuperação, e "sso" só vale como pedaço inteiro do caminho ("professores" não é SSO).
    const tipo = (p) => (/reset|redefin|recuper|recover|forgot|esqueci/i.test(p) ? 'recuperacao' : /convit|invit/i.test(p) ? 'convite' : /(?:^|\/)(?:sso|oauth|callback|saml|oidc)(?:\/|$)/i.test(p) ? 'sso'
      : /magic|link-?magico/i.test(p) ? 'link-magico' : /mfa|2fa|\botp\b|totp/i.test(p) ? 'segundo-fator' : /token/i.test(p) ? 'token-api' : 'senha');
    const rs = (repo.routes || []).slice(0, 20);
    return { caminhos: rs.length ? rs.map((r) => ({ nome: `${M}: nome do caminho`, tipo: tipo(r.path), rota: r.path, fatores: [`${M}: ex.: senha, totp`], arquivo: r.file }))
      : [{ nome: `${M}: nome do caminho`, tipo: 'senha', rota: `${M}: /login`, fatores: [`${M}: ex.: senha, totp`], arquivo: `${M}: arquivo da rota` }] };
  }
  if (id === 'PII-004') return { aviso: { arquivo: `${M}: arquivo da tela de entrada`, texto: `${M}: o aviso, em linguagem simples, como aparece na tela` }, dados: [`${M}: dado coletado`], finalidade: `${M}: para que serve`, prazoDias: 365 };
  if (id === 'RT-002') {
    const fl = codeFiles(repo, /\b(?:socket\.io|from ['"]ws['"]|require\(['"]ws['"]\)|WebSocketServer|EventSource|text\/event-stream)/, 3);
    // Os zeros não passam na validação (o mínimo é 1): troque pelos limites que o código aplica.
    return { conexoesPorOrigem: 0, participantesPorSala: 0, mensagensPorSegundo: 0, arquivos: fl.length ? fl : [`${M}: arquivo do servidor de tempo real`] };
  }
  return {};
}

/** Rascunho de uma política, com o que o código já mostra. Sempre com LASTRO-PREENCHER no responsável: é para revisar. */
function draftPolicy(id, repo, today) {
  const t = U.parseDate(today);
  return {
    controle: id,
    responsavel: `${MARKER}: time ou pessoa que mantém a política`,
    atualizadaEm: today,
    revisarAte: new Date(t + 365 * DAY).toISOString().slice(0, 10),
    conteudo: prefill(id, repo),
  };
}

/** Texto do `lastro politica`: os modelos e o estado de cada arquivo. */
function formatPolicies({ items, warnings }) {
  const L = [`Políticas estruturadas em ${DIR}: ${items.length} arquivo(s)`];
  for (const p of items) {
    const tag = p.errors.length ? 'INVÁLIDA' : p.incoherent.length ? 'NÃO BATE COM O CÓDIGO' : p.expired ? 'VENCIDA' : 'válida';
    L.push(`  ${p.control || '(sem controle)'} [${tag}] ${p.title}${p.owner ? ` | ${p.owner}` : ''}${p.reviewBy ? ` | revisar até ${p.reviewBy}` : ''}`);
  }
  for (const w of warnings) L.push(`AVISO: ${w}`);
  L.push('', 'Modelos disponíveis (lastro politica novo ID [--write]):');
  for (const [id, t] of Object.entries(TEMPLATES)) L.push(`  ${id} ${t.titulo}`);
  L.push('', 'A política válida e coerente com o código conta como prova parcial depois que a versão atual é aprovada num PR por outra pessoa (lastro check --github).');
  return L.join('\n');
}

module.exports = { DIR, MARKER, TEMPLATES, MAX_REVIEW_DAYS, codeFileSize, validatePolicy, loadPolicies, policyCredit, draftPolicy, formatPolicies };
