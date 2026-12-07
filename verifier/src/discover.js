'use strict';

// Descoberta da superfície da aplicação, só por leitura de texto do repositório (nada é executado nem acessado
// pela rede). Alimenta o rascunho do modelo de ameaças com fatos: rotas, armazenamentos, tempo real, uploads,
// chamadas externas, variáveis de ambiente (só os NOMES) e indícios de tipos de dado (só categorias e arquivos).
//
// São heurísticas por texto, linha a linha. "Não vista" não quer dizer "pública" nem "desprotegida": quer dizer
// que o kit não enxergou autenticação ali, e que alguém precisa olhar. Nunca se registra valor de dado,
// segredo ou variável.

const path = require('node:path');
const { hasPrefix } = require('./util');
const { isTestPath } = require('./engineering');
const S = require('./surface');
const { detectTech } = require('./tech');

const CODE_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.py']);
const MAX_FILES = 500;
const MAX_ROUTES = 2000;
const MAX_EXAMPLES = 12;

const JS_ROUTE = /\b([A-Za-z_$][\w$]*)\.(get|post|put|patch|delete|all)\s*\(\s*(['"`])(\/[^'"`]*)\3\s*(.*)$/;
const JS_GLOBAL_USE = /\b(?:app|server|api|router)\.use\s*\(\s*([^)]*)\)/;
const PY_ROUTE = /^\s*@\s*\w+\.(?:route|get|post|put|patch|delete)\s*\(\s*(['"])(\/[^'"]*)\1(.*)$/;
const AUTH_HINT = /(auth|login|session|sess[aã]o|autentic|autoriz|exigir|permiss|logado|token|jwt|passport|protect|guard|role|admin|verify|credential)/i;
const AUTH_EVENT_PATH = /(login|signin|sign-in|logon|entrar|sessions?(?:\/|$)|auth\/token|senha|password|passwd|reset|redefin|recuper|recover|forgot|esqueci|mfa|2fa|otp|totp)/i;
const SENSITIVE_PATH = /(register|sign-?up|cadastr|forgot|reset|recover|recuper|redefin|esqueci|senha|password|otp|sms|send|enviar|envio|contato|contact|feedback|fale-?conosco|invit|convit|export|newsletter|subscri|inscri|checkout|pagamento|payment|chat|completion|gerar|generate)/i;
const PUBLIC_PATH = /(^\/$|login|logout|signin|signup|register|health|status|ping|public|webhook|callback|manifest|robots|favicon|\.well-known|static|assets|nps|reset|forgot|recover|verify-email|sw\.js|cadastr|esqueci|recuperar|redefinir|entrar|\/sair\b|convites?\/(?:verificar|aceitar)|invit\w*\/(?:verify|accept)|accept-invit|\/(?:mfa|2fa|otp|totp)\/?$)/i;

const STORE_DEPS = {
  pg: 'PostgreSQL', mysql: 'MySQL', mysql2: 'MySQL', sqlite3: 'SQLite', 'better-sqlite3': 'SQLite', mongoose: 'MongoDB', mongodb: 'MongoDB',
  redis: 'Redis', ioredis: 'Redis', sequelize: 'ORM (Sequelize)', prisma: 'ORM (Prisma)', '@prisma/client': 'ORM (Prisma)', typeorm: 'ORM (TypeORM)', knex: 'Knex',
  psycopg2: 'PostgreSQL', 'psycopg2-binary': 'PostgreSQL', sqlalchemy: 'ORM (SQLAlchemy)', pymongo: 'MongoDB',
  'json-server': 'json-server (arquivo db.json)', '@angular/fire': 'Firebase (Auth e Firestore)', firebase: 'Firebase', 'firebase-admin': 'Firebase (servidor)',
};
const REALTIME_DEPS = { ws: 'WebSocket (ws)', 'socket.io': 'Socket.IO', websocket: 'WebSocket', sockjs: 'SockJS' };
const UPLOAD_DEPS = { multer: 'multer', formidable: 'formidable', busboy: 'busboy', 'express-fileupload': 'express-fileupload', 'multer-s3': 'multer-s3' };
// SDKs de modelo de linguagem e de orquestração (npm e PyPI, em minúsculas no requirements). O rótulo é o nome do pacote.
const LLM_DEPS = Object.fromEntries([
  'openai', '@anthropic-ai/sdk', 'anthropic', '@google/generative-ai', '@google/genai', 'google-generativeai', 'google-genai',
  'langchain', '@langchain/core', '@langchain/openai', '@langchain/anthropic', 'langchain-core', 'langchain-openai', 'ai',
  'ollama', 'llamaindex', 'llama-index', '@aws-sdk/client-bedrock-runtime', '@mistralai/mistralai', 'mistralai', 'cohere-ai',
  'cohere', '@huggingface/inference', 'huggingface-hub', 'groq-sdk', 'groq', 'litellm',
].map((n) => [n, n]));

const DATA_CATEGORIES = [
  { id: 'identificacao', name: 'identificação pessoal', re: /\b(cpf|cnpj|rg|passaporte|cnh|ssn|document[oa]?_?id)\b/i, sensitive: false },
  { id: 'contato', name: 'contato', re: /\b(e-?mail|telefone|celular|phone|whatsapp|endereco|endereço|address|cep)\b/i, sensitive: false },
  { id: 'credencial', name: 'credenciais', re: /\b(senha|senha_?hash|password|passwd|password_?hash|token_?hash|id_?hash|api_?key|secret|\w*_secret\w*)\b/i, sensitive: false },
  { id: 'financeiro', name: 'financeiro', re: /\b(cartao|cartão|card_?number|cvv|salario|salário|pix|iban|conta_?bancaria)\b/i, sensitive: false },
  { id: 'nascimento', name: 'data de nascimento', re: /\b(nascimento|birth_?date|data_?nasc|dob|idade)\b/i, sensitive: false },
  { id: 'sensivel', name: 'possível dado sensível (LGPD, art. 5º, II)', re: /\b((?:dados?_?|historico_?|ficha_?)sa[uú]de|sa[uú]de_?(?:paciente|usuario|aluno|cliente|dados?)|health_?(?:data|record|condition)|medical|medico|médico|prontuario|prontuário|diagnostico|diagnóstico|doenca|doença|biometri\w*|digital_?impressao|religiao|religião|etnia|raca|raça|orientacao_?sexual|filiacao_?sindical|genetic\w*)\b/i, sensitive: true },
];

function codeFiles(ctx) {
  return ctx.files
    .filter((f) => CODE_EXT.has(path.extname(f).toLowerCase()) && !isTestPath(f) && !hasPrefix(f, ctx.excludePrefixes) && !/\.min\./.test(f))
    .slice(0, MAX_FILES);
}

function depNames(ctx) {
  const names = new Set();
  const pkgFiles = ctx.files.filter((f) => /(^|\/)package\.json$/.test(f) && f.split('/').length <= 3);
  for (const f of pkgFiles) {
    try {
      const pkg = JSON.parse(ctx.read(f) || 'null');
      if (pkg) for (const k of ['dependencies', 'devDependencies', 'optionalDependencies']) for (const n of Object.keys(pkg[k] || {})) names.add(n);
    } catch (e) { /* package.json inválido: segue sem dependências */ }
  }
  for (const f of ctx.files.filter((x) => /(^|\/)requirements[\w.-]*\.txt$/.test(x))) {
    for (const line of (ctx.read(f) || '').split(/\r?\n/)) {
      const m = /^\s*([A-Za-z0-9_.-]+)/.exec(line);
      if (m && !line.trim().startsWith('#')) names.add(m[1].toLowerCase());
    }
  }
  return names;
}

// --- Ligação entre a montagem do roteador e o arquivo das rotas (Express e semelhantes) ---

const EXT_TRY = ['', '.js', '.mjs', '.cjs', '.ts', '/index.js', '/index.mjs', '/index.ts'];

function resolveSpec(fileSet, fromFile, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  for (const e of EXT_TRY) if (fileSet.has(base + e)) return base + e;
  return null;
}

/** Nomes importados por arquivo: identificador -> caminho resolvido (const x = require('./y'), import x from './y', desestruturação). */
function importMap(ctx, fileSet, file, text) {
  const map = new Map();
  const add = (names, spec) => {
    const target = resolveSpec(fileSet, file, spec);
    if (target) for (const n of names) map.set(n, target);
  };
  for (const m of text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) add([m[1]], m[2]);
  for (const m of text.matchAll(/(?:const|let|var)\s*\{([^}]*)\}\s*=\s*require\(\s*['"]([^'"]+)['"]\s*\)/g)) add(m[1].split(',').map((s) => s.split(':').pop().trim()).filter(Boolean), m[2]);
  for (const m of text.matchAll(/import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+)['"]/g)) add([m[1]], m[2]);
  for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s+['"]([^'"]+)['"]/g)) add(m[1].split(',').map((s) => s.split(/\s+as\s+/).pop().trim()).filter(Boolean), m[2]);
  return map;
}

function splitArgs(s) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if ('([{'.includes(ch)) depth += 1;
    else if (')]}'.includes(ch)) depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Texto do valor atribuído a `nome` no arquivo (const nome = ...;), até o ponto e vírgula do mesmo nível. */
function definitionOf(text, name) {
  const m = new RegExp(`(?:const|let|var)\\s+${name.replace(/[$]/g, '\\$')}\\s*=\\s*`).exec(text);
  if (!m) return '';
  let depth = 0;
  let i = m.index + m[0].length;
  const start = i;
  for (; i < text.length && i - start < 800; i += 1) {
    const ch = text[i];
    if ('([{'.includes(ch)) depth += 1;
    else if (')]}'.includes(ch)) depth -= 1;
    else if (ch === ';' && depth <= 0) break;
  }
  return text.slice(start, i);
}

/** O middleware tem pista de autenticação, pelo nome ou, se for uma variável do mesmo arquivo, pela definição dela. */
function isAuthMiddleware(mw, text) {
  if (AUTH_HINT.test(mw)) return true;
  // Lista espalhada (...professor) conta como a variável que ela espalha.
  const id = /^(?:\.\.\.)?([A-Za-z_$][\w$]*)$/.exec(mw.trim());
  return !!(id && AUTH_HINT.test(definitionOf(text, id[1])));
}

/**
 * Chamadas .use('/prefixo', ...) do arquivo, inclusive as que ocupam várias linhas: devolve o texto dos argumentos
 * depois do prefixo. Acompanha parênteses e pula o conteúdo de strings e comentários de linha.
 */
function mountCalls(text) {
  const out = [];
  const re = /\.use\s*\(/g;
  let m;
  while ((m = re.exec(text)) && out.length < 500) {
    let depth = 1;
    let i = re.lastIndex;
    let quote = null;
    for (; i < text.length && depth > 0 && i - re.lastIndex < 6000; i += 1) {
      const ch = text[i];
      if (quote) { if (ch === '\\') i += 1; else if (ch === quote) quote = null; continue; }
      if (ch === '/' && text[i + 1] === '/') { const nl = text.indexOf('\n', i); i = nl < 0 ? text.length : nl; continue; }
      if (ch === '"' || ch === "'" || ch === '`') quote = ch;
      else if (ch === '(') depth += 1;
      else if (ch === ')') depth -= 1;
    }
    if (depth !== 0) continue;
    const inner = text.slice(re.lastIndex, i - 1);
    const p = /^\s*(['"`])\/[^'"`]*\1\s*,([\s\S]*)$/.exec(inner);
    if (p) out.push(p[2].replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim());
  }
  return out;
}

/** Arquivo do alvo de uma montagem: require('./x'), um nome importado ou uma fábrica importada (pelo nome inicial). */
function mountTarget(fileSet, file, imports, target) {
  const req = /require\(\s*['"]([^'"]+)['"]\s*\)/.exec(target);
  if (req) return resolveSpec(fileSet, file, req[1]);
  const id = /^([A-Za-z_$][\w$]*)/.exec(target);
  return id && imports.has(id[1]) ? imports.get(id[1]) : null;
}

/** O valor tem autenticação: um middleware com pista, ou uma lista ([a, b]) em que algum item tem. */
function valueHasAuth(value, text) {
  const v = value.trim();
  const items = v.startsWith('[') && v.endsWith(']') ? splitArgs(v.slice(1, -1)) : [v];
  return items.some((x) => isAuthMiddleware(x, text));
}

/**
 * Middleware injetado na fábrica de rotas: app.use('/api', criarRotas(pool, { antesUpload: [sessao, csrf] })), e no
 * arquivo das rotas, router.post('/x', ...antesUpload, h). Devolve arquivo -> (nome do parâmetro -> tem autenticação).
 * Vale só se TODAS as montagens daquele arquivo passam autenticação naquele nome: uma que não passa derruba (falha fechada).
 */
function injectedAuth(ctx, files) {
  const fileSet = new Set(ctx.files);
  const out = new Map();
  for (const f of files) {
    if (f.endsWith('.py')) continue;
    const text = ctx.read(f);
    if (!text || !text.includes('.use')) continue;
    const imports = importMap(ctx, fileSet, f, text);
    for (const argsText of mountCalls(text)) {
      const args = splitArgs(argsText);
      const target = args[args.length - 1] || '';
      const call = /^([A-Za-z_$][\w$]*)\s*\(([\s\S]*)\)$/.exec(target);
      if (!call) continue;
      const file = mountTarget(fileSet, f, imports, target);
      if (!file) continue;
      for (const a of splitArgs(call[2])) {
        if (!(a.startsWith('{') && a.endsWith('}'))) continue;
        for (const prop of splitArgs(a.slice(1, -1))) {
          const kv = /^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]+)$/.exec(prop);
          const short = /^([A-Za-z_$][\w$]*)$/.exec(prop);
          const key = kv ? kv[1] : short ? short[1] : null;
          if (!key) continue;
          const has = valueHasAuth(kv ? kv[2] : short[1], text);
          if (!out.has(file)) out.set(file, new Map());
          const m = out.get(file);
          m.set(key, (m.has(key) ? m.get(key) : true) && has);
        }
      }
    }
  }
  return out;
}

/** O resto da linha da rota usa um parâmetro injetado com autenticação (...antesUpload ou antesUpload) que a fábrica do arquivo recebe. */
function usesInjectedAuth(rest, text, injected) {
  if (!injected) return false;
  for (const [key, has] of injected) {
    if (!has) continue;
    const esc = key.replace(/\$/g, '\\$');
    if (!new RegExp(`(?:^|[,(\\s])(?:\\.\\.\\.)?${esc}\\s*(?:,|\\))`).test(rest)) continue;
    // O nome precisa ser parâmetro de uma função do arquivo (a fábrica), não uma variável qualquer.
    if (new RegExp(`(?:function\\s*[\\w$]*\\s*\\(|\\(|=>)[^)]*\\b${esc}\\b[^)]*\\)\\s*(?:=>|\\{)`).test(text)) return true;
  }
  return false;
}

/**
 * Arquivos de rotas cobertos por um middleware de autenticação aplicado na montagem, como
 * app.use('/api', requireAuth, require('./rotas')) ou router.use('/x', auth, sub), também em várias linhas. A cobertura
 * desce pelos roteadores montados por um arquivo coberto. Heurística de texto: não segue importações dinâmicas.
 */
function authMountedFiles(ctx, files) {
  const fileSet = new Set(ctx.files);
  const edges = [];
  for (const f of files) {
    if (f.endsWith('.py')) continue;
    const text = ctx.read(f);
    if (!text || !text.includes('.use')) continue;
    const imports = importMap(ctx, fileSet, f, text);
    for (const argsText of mountCalls(text)) {
      const args = splitArgs(argsText);
      if (!args.length) continue;
      const target = args[args.length - 1];
      const mws = args.slice(0, -1);
      const file = mountTarget(fileSet, f, imports, target);
      if (file) edges.push({ from: f, to: file, auth: mws.some((a) => isAuthMiddleware(a, text)) });
    }
  }
  const covered = new Set(edges.filter((e) => e.auth).map((e) => e.to));
  for (let changed = true; changed;) {
    changed = false;
    for (const e of edges) if (covered.has(e.from) && !covered.has(e.to)) { covered.add(e.to); changed = true; }
  }
  return covered;
}

/** Arquivo de rotas para o último argumento de um .use(): require('./x'), um nome importado ou uma fábrica importada. */
function targetResolver(ctx) {
  const fileSet = new Set(ctx.files);
  const cache = new Map();
  return (file, text, argsText) => {
    if (!cache.has(file)) cache.set(file, importMap(ctx, fileSet, file, text));
    const args = splitArgs(argsText);
    const target = args[args.length - 1] || '';
    const req = /require\(\s*['"]([^'"]+)['"]\s*\)/.exec(target);
    if (req) return resolveSpec(fileSet, file, req[1]);
    const id = /^([A-Za-z_$][\w$]*)/.exec(target);
    return id && cache.get(file).has(id[1]) ? cache.get(file).get(id[1]) : null;
  };
}

function discoverRoutes(ctx, files) {
  const routes = [];
  const mounted = authMountedFiles(ctx, files);
  const injected = injectedAuth(ctx, files);
  for (const f of files) {
    const text = ctx.read(f);
    if (!text) continue;
    const lines = text.split(/\r?\n/);
    const isPy = f.endsWith('.py');
    let globalAuthLine = Infinity;
    if (!isPy) {
      lines.forEach((line, i) => {
        const m = JS_GLOBAL_USE.exec(line);
        if (m && !/^\s*['"`]\//.test(m[1]) && AUTH_HINT.test(m[1]) && !/express\.(static|json|urlencoded)|cors|helmet|compression|cookieParser|morgan/i.test(m[1]) && i + 1 < globalAuthLine) globalAuthLine = i + 1;
      });
    }
    lines.forEach((line, i) => {
      if (routes.length >= MAX_ROUTES) return;
      let method;
      let route;
      let rest;
      if (isPy) {
        const m = PY_ROUTE.exec(line);
        if (!m) return;
        route = m[2];
        method = /\.(get|post|put|patch|delete)\b/.exec(line) ? /\.(get|post|put|patch|delete)\b/.exec(line)[1].toUpperCase() : 'ROUTE';
        rest = `${m[3]} ${lines.slice(i + 1, i + 4).join(' ')}`;
      } else {
        const m = JS_ROUTE.exec(line);
        if (!m || /^(console|Math|Object|Array|JSON|process)$/.test(m[1])) return;
        method = m[2].toUpperCase();
        route = m[4];
        rest = m[5];
      }
      let auth;
      // "/" dentro de um roteador montado com autenticação é a raiz do módulo (/api/pedidos), não a home pública.
      // Rota pública de propósito, justificada com "lastro-ignore unauth-write: motivo" na linha ou na anterior.
      if (IGNORE_UNAUTH.test(`${lines[i - 1] || ''}\n${line}`)) auth = 'publica-esperada';
      else if (PUBLIC_PATH.test(route) && !(route === '/' && mounted.has(f))) auth = 'publica-esperada';
      else if (AUTH_HINT.test(rest)) auth = 'visivel';
      else if (!isPy && i + 1 > globalAuthLine) auth = 'global';
      else if (mounted.has(f)) auth = 'montagem';
      // Middleware que a montagem injeta na fábrica de rotas (app.use('/api', criar({ antes: [sessao] }))).
      else if (!isPy && usesInjectedAuth(rest, text, injected.get(f))) auth = 'montagem';
      else auth = 'nao-vista';
      routes.push({ method, path: route.slice(0, 120), file: f, line: i + 1, auth, ...(mounted.has(f) ? { mounted: true } : {}) });
    });
  }
  for (const r of nextRoutes(ctx, files)) if (routes.length < MAX_ROUTES) routes.push(r);
  return routes;
}

// Next.js: a rota vem do caminho do arquivo, não de app.get('/x'). App Router: app/**/route.ts com "export function GET";
// Pages Router: pages/api/**. O middleware.ts da raiz (ou de src/) vale para os caminhos do "matcher".
const IGNORE_UNAUTH = /lastro-ignore\s+unauth-write\s*:\s*\S/;
const NEXT_APP_ROUTE = /^(?:src\/)?app\/(.*\/)?route\.(?:ts|js|mjs)$/;
const NEXT_PAGES_API = /^(?:src\/)?pages\/(api\/.*)\.(?:ts|js|mjs)$/;
const NEXT_METHOD = /^\s*export\s+(?:async\s+)?(?:function\s+|const\s+)(GET|POST|PUT|PATCH|DELETE)\b/;

/** "/app/(painel)/usuarios/[id]" vira "/usuarios/:id"; grupos entre parênteses e pastas privadas (_x) saem. */
function nextPath(dir) {
  const parts = dir.split('/').filter(Boolean).filter((p) => !/^\(.*\)$/.test(p) && !p.startsWith('@'));
  const segs = parts.map((p) => (/^\[\[?\.\.\./.test(p) ? '*' : /^\[(.+)\]$/.test(p) ? `:${p.slice(1, -1)}` : p));
  return `/${segs.join('/')}`.replace(/\/index$/, '') || '/';
}

/** O middleware do Next.js: se tem pista de autenticação, a quais caminhos ele se aplica (matcher). */
function nextMiddleware(ctx) {
  const f = ctx.files.find((x) => /^(?:src\/)?middleware\.(?:ts|js|mjs)$/.test(x));
  if (!f) return null;
  const text = ctx.read(f) || '';
  if (!AUTH_HINT.test(text)) return null;
  const at = text.search(/matcher\s*:/);
  const list = at < 0 ? [] : [...text.slice(at, at + 1500).split(/\]/)[0].matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
  // Sem matcher: vale para tudo. "/((?!api|_next).*)": vale para tudo, menos os prefixos excluídos.
  const tests = list.map((m) => {
    const neg = /^\/\(\(\?!([^)]*)\)/.exec(m);
    if (neg) { const ex = neg[1].split('|').map((x) => x.replace(/\\/g, '').replace(/\..*$/, '')).filter(Boolean); return (p) => !ex.some((e) => p.slice(1).startsWith(e)); }
    const prefix = m.split(/[:(*]/)[0].replace(/\/$/, '');
    return (p) => p === prefix || p.startsWith(`${prefix}/`) || prefix === '';
  });
  return { file: f, covers: (p) => !tests.length || tests.some((t) => t(p)) };
}

function nextRoutes(ctx, files) {
  const out = [];
  const mw = nextMiddleware(ctx);
  for (const f of files) {
    const app = NEXT_APP_ROUTE.exec(f);
    const pages = !app && NEXT_PAGES_API.exec(f);
    if (!app && !pages) continue;
    const route = app ? nextPath((app[1] || '').replace(/\/$/, '')) : nextPath(pages[1]);
    const text = ctx.read(f) || '';
    const lines = text.split(/\r?\n/);
    // Pista de autenticação no próprio arquivo (sessão, token, guarda): vale para os métodos dele.
    const fileAuth = AUTH_HINT.test(lines.filter((l) => !/^\s*(import|\/\/|\*)/.test(l)).join('\n'));
    const auth = PUBLIC_PATH.test(route) ? 'publica-esperada' : fileAuth ? 'visivel' : mw && mw.covers(route) ? 'global' : 'nao-vista';
    let found = 0;
    lines.forEach((line, i) => {
      const m = NEXT_METHOD.exec(line);
      if (!m) return;
      found += 1;
      const ignored = IGNORE_UNAUTH.test(`${lines[i - 1] || ''}\n${line}`);
      out.push({ method: m[1], path: route.slice(0, 120), file: f, line: i + 1, auth: ignored ? 'publica-esperada' : auth });
    });
    if (!found && pages) out.push({ method: 'ALL', path: route.slice(0, 120), file: f, line: 1, auth });
  }
  return out;
}

/** Montagens de roteador com autenticação, como app.use('/api', requireAuth, router). O kit não liga a montagem aos arquivos de rotas. */
function countAuthMounts(ctx, files) {
  let n = 0;
  for (const f of files) {
    if (f.endsWith('.py')) continue;
    const text = ctx.read(f) || '';
    if (!text.includes('.use')) continue;
    for (const argsText of mountCalls(text)) if (splitArgs(argsText).slice(0, -1).some((a) => isAuthMiddleware(a, text))) n += 1;
  }
  return n;
}

function discoverEnv(ctx, files) {
  const names = new Set();
  for (const f of files) {
    const text = ctx.read(f);
    if (!text) continue;
    for (const m of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]{1,60})|os\.environ(?:\.get)?\s*[\[(]\s*['"]([A-Z][A-Z0-9_]{1,60})['"]/g)) names.add(m[1] || m[2]);
  }
  const all = [...names].sort();
  return { total: all.length, credentials: all.filter((n) => /(SECRET|KEY|TOKEN|PASS|PASSWORD|DATABASE_URL|PRIVATE|CREDENTIAL)/.test(n)).slice(0, 30) };
}

/**
 * json-server: um arquivo JSON vira uma API REST completa, SEM autenticação. Cada chave do db.json é uma coleção
 * (lista: consultar, criar, e por id consultar, alterar, apagar) ou um recurso único. Só os NOMES das chaves e dos
 * campos são lidos; nenhum valor é guardado. É ferramenta de desenvolvimento, e o kit diz isso na mensagem do achado.
 */
function jsonServerSurface(ctx, deps) {
  const out = { routes: [], tables: [] };
  if (!deps.has('json-server')) return out;
  const dbs = new Set();
  for (const pf of ctx.files.filter((f) => /(^|\/)package\.json$/.test(f) && f.split('/').length <= 3)) {
    let pkg = null;
    try { pkg = JSON.parse(ctx.read(pf) || 'null'); } catch (e) { pkg = null; }
    if (!pkg || !((pkg.dependencies || {})['json-server'] || (pkg.devDependencies || {})['json-server'])) continue;
    const dir = path.posix.dirname(pf) === '.' ? '' : path.posix.dirname(pf);
    // O arquivo que o script passa ao json-server; sem script, o db.json ao lado do package.json.
    for (const s of Object.values(pkg.scripts || {})) {
      const m = /json-server\b[^&|;]*?\s([\w./-]+\.json5?)\b/.exec(String(s));
      if (m && !m[1].startsWith('..')) dbs.add(path.posix.normalize(path.posix.join(dir, m[1])));
    }
    if (!dbs.size) for (const c of ['db.json', 'db.json5']) if (ctx.files.includes(path.posix.join(dir, c))) dbs.add(path.posix.join(dir, c));
  }
  for (const f of [...dbs].filter((x) => ctx.files.includes(x)).slice(0, 3)) {
    let j = null;
    try { j = JSON.parse(ctx.read(f) || 'null'); } catch (e) { j = null; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) continue;
    for (const key of Object.keys(j).slice(0, 30)) {
      if (!/^[A-Za-z_][\w-]{0,60}$/.test(key)) continue;
      const list = Array.isArray(j[key]);
      const add = (method, p) => out.routes.push({ method, path: p, file: f, line: 1, auth: 'nao-vista', via: 'json-server' });
      if (list) { add('GET', `/${key}`); add('POST', `/${key}`); for (const m of ['GET', 'PUT', 'PATCH', 'DELETE']) add(m, `/${key}/:id`); } else { add('GET', `/${key}`); add('PUT', `/${key}`); add('PATCH', `/${key}`); }
      // Categorias de dado pelos NOMES dos campos do primeiro registro.
      const sample = list ? (j[key][0] && typeof j[key][0] === 'object' ? j[key][0] : {}) : (j[key] && typeof j[key] === 'object' ? j[key] : {});
      const names = Object.keys(sample).join(' ');
      out.tables.push({ name: key.toLowerCase(), categories: DATA_CATEGORIES.filter((c) => new RegExp(c.re.source, 'i').test(`${key} ${names}`)).map((c) => c.id), file: f });
    }
  }
  return out;
}

function discoverExternal(ctx, files) {
  const hosts = new Set();
  for (const f of files) {
    const text = ctx.read(f);
    if (!text) continue;
    for (const line of text.split(/\r?\n/)) {
      // Inclui o HttpClient do Angular (this.http.get, httpClient.post): é por onde a interface chama serviços de fora.
      if (!/(fetch|axios|request|http\.get|https\.get|got\(|urlopen|requests\.|http(?:Client)?\s*\.\s*(?:get|post|put|patch|delete)\s*[<(])/i.test(line)) continue;
      for (const m of line.matchAll(/https?:\/\/([a-z0-9][a-z0-9.-]*\.[a-z]{2,})/gi)) {
        const h = m[1].toLowerCase();
        if (!/^(localhost|127\.|www\.w3\.org|example\.)/.test(h)) hosts.add(h);
      }
    }
  }
  return [...hosts].sort().slice(0, 20);
}

/** Indícios de tipos de dado: procura nomes de campo em esquemas SQL, migrações e código. Registra só categorias e arquivos. */
function discoverDataHints(ctx) {
  const files = ctx.files.filter((f) => (/\.sql$/i.test(f) || CODE_EXT.has(path.extname(f).toLowerCase())) && !isTestPath(f) && !hasPrefix(f, ctx.excludePrefixes) && !/\.min\./.test(f)).slice(0, MAX_FILES);
  const found = new Map();
  for (const f of files) {
    const text = ctx.read(f);
    if (!text) continue;
    const isSql = /\.sql$/i.test(f) || /migrat/i.test(f);
    for (const cat of DATA_CATEGORIES) {
      // Em código, só conta se o nome aparece como campo/coluna (chave de objeto, coluna, parâmetro SQL), não em qualquer texto.
      const re = new RegExp(cat.re.source, 'gi');
      const m = isSql ? re.exec(text) : new RegExp(`(?:['"\`.]|\\b)(${cat.re.source.replace(/^\\b\(/, '(').replace(/\)\\b$/, ')')})(?:['"\`:,\\s=)])`, 'i').exec(text);
      if (!m) continue;
      const entry = found.get(cat.id) || { category: cat.id, name: cat.name, sensitive: cat.sensitive, files: [] };
      if (entry.files.length < 4 && !entry.files.includes(f)) entry.files.push(f);
      found.set(cat.id, entry);
    }
  }
  return [...found.values()];
}

function discover(ctx) {
  const files = codeFiles(ctx);
  const deps = depNames(ctx);
  const routes = discoverRoutes(ctx, files);
  const jsonServer = jsonServerSurface(ctx, deps);
  for (const r of jsonServer.routes) if (routes.length < MAX_ROUTES) routes.push(r);
  const withoutAuth = routes.filter((r) => r.auth === 'nao-vista');
  const byAuth = { visivel: 0, global: 0, montagem: 0, 'publica-esperada': 0, 'nao-vista': 0 };
  for (const r of routes) byAuth[r.auth] += 1;
  const pick = (map) => [...new Set([...deps].filter((d) => map[d]).map((d) => map[d]))];
  // SSE só conta quando a resposta é de fato configurada como text/event-stream (cabeçalho), não quando o texto aparece solto.
  const SSE_RE = /(setHeader|writeHead|set|header|type|headers|Content-Type)[^\n]{0,60}text\/event-stream/i;
  const sse = files.some((f) => SSE_RE.test(ctx.read(f) || ''));
  const realtime = [...pick(REALTIME_DEPS), ...(sse ? ['SSE (text/event-stream)'] : [])];
  const pyUploads = files.some((f) => f.endsWith('.py') && /request\.files/.test(ctx.read(f) || ''));
  const uploads = [...pick(UPLOAD_DEPS), ...(pyUploads ? ['request.files (Python)'] : [])];
  const llm = pick(LLM_DEPS);
  const workflows = ctx.files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f)).length;
  const prefixOf = S.mountPrefixes(ctx, files, targetResolver(ctx));
  const found = S.discoverTables(ctx, DATA_CATEGORIES);
  const tables = [...found, ...jsonServer.tables.filter((t) => !found.some((x) => x.name === t.name))].slice(0, 40);
  return {
    modules: S.routeModules(routes, prefixOf),
    map: S.appMap(ctx, routes, prefixOf, tables),
    defenses: S.discoverDefenses(ctx, files, deps),
    tables,
    ciJobs: S.discoverCiJobs(ctx),
    sourceFilesRead: files.length,
    routes: {
      total: routes.length,
      byAuth,
      authMounts: countAuthMounts(ctx, files),
      examples: withoutAuth.slice(0, MAX_EXAMPLES).map((r) => ({ method: r.method, path: r.path, location: `${r.file}:${r.line}` })),
      // Rotas de escrita sem autenticação vista (AUTH-044), todas, até 60.
      unauthWrites: withoutAuth.filter((r) => ['POST', 'PUT', 'PATCH', 'DELETE', 'ALL'].includes(r.method)).slice(0, 60).map((r) => ({ method: r.method, path: r.path, location: `${r.file}:${r.line}`, ...(r.via ? { via: r.via } : {}) })),
      // Rotas de escrita sensíveis ou caras (WEB-017): cadastro, recuperação, envio, contato, convite, exportação,
      // pagamento, geração por IA. O login fica com AUTH-016/AUTH-040. As do json-server não têm código para ler.
      sensitive: routes.filter((r) => ['POST', 'PUT', 'PATCH', 'ALL'].includes(r.method) && SENSITIVE_PATH.test(r.path) && r.via !== 'json-server').slice(0, 40).map((r) => ({ method: r.method, path: r.path, file: r.file, line: r.line, auth: r.auth, ...(r.mounted ? { mounted: true } : {}) })),
      // Rotas de escrita de login e de senha (CORE-025): o registro do evento de segurança, com sucesso e falha.
      authEvents: routes.filter((r) => ['POST', 'PUT', 'PATCH', 'ALL'].includes(r.method) && AUTH_EVENT_PATH.test(r.path) && r.via !== 'json-server').slice(0, 40).map((r) => ({ method: r.method, path: r.path, file: r.file, line: r.line })),
      uploadRoutes: routes.filter((r) => /(upload|import|attach|arquivo|file|media|foto|imagem|avatar)/i.test(r.path) && r.method !== 'GET').slice(0, 6).map((r) => `${r.method} ${r.path}`),
      // GET da própria aplicação com cara de métrica, diagnóstico ou documentação, sem parâmetro (a sonda WEB-022 testa).
      diag: [...new Set(routes.filter((r) => r.method === 'GET' && /(metric|debug|diagn|swagger|openapi|api-?docs|actuator|stats|internal|interno|monitor)/i.test(r.path) && !/[:{*]/.test(r.path)).map((r) => r.path))].slice(0, 10),
    },
    stores: pick(STORE_DEPS),
    realtime,
    uploads,
    llm,
    externalHosts: discoverExternal(ctx, files),
    env: discoverEnv(ctx, files),
    dataHints: discoverDataHints(ctx),
    workflows,
    tech: detectTech(ctx, files, deps),
  };
}

module.exports = { discover, depNames, AUTH_HINT, PUBLIC_PATH };
