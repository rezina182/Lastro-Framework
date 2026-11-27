'use strict';

// Fase 1 (desenho): a jornada do usuário e a visão em camadas, só por leitura de texto do repositório.
//
// Jornada: as páginas da interface (Next.js App e Pages Router, HTML estático, React Router e Vue Router), para onde
// cada página leva (links e navegação no código), que áreas da API ela chama e quem a vê. Visão em camadas:
// interface, API, serviços, dados, infraestrutura, CI e serviços externos, com a evidência de cada uma.
//
// Tudo é INDÍCIO para o desenho: nada aqui verifica controle. Guarda só caminhos de página, nomes e caminhos de
// arquivo. Consulta e âncora dos links saem (um token na URL nunca chega ao relatório); valores, nunca.

const path = require('node:path');
const { hasPrefix } = require('./util');
const { isTestPath } = require('./engineering');
const { AUTH_HINT, PUBLIC_PATH, depNames } = require('./discover');
const { moduleKey } = require('./surface');

const MAX_PAGES = 60;
const MAX_LINKS = 20;
const MAX_SCAN = 800;
const UI_EXT = /\.(?:tsx|jsx|ts|js|mjs|vue|svelte|html?)$/i;
const ADMIN_PATH = /(^|\/)(admin|administra\w*|gestao|manage|internal|interno|backoffice)(\/|$)/i;
const ASSET = /\.(?:css|js|mjs|map|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|pdf|json|xml|txt)$/i;

const usable = (ctx, f) => !isTestPath(f) && !hasPrefix(f, ctx.excludePrefixes) && !/\.min\./.test(f) && !/(^|\/)(?:dist|build|out|coverage)\//.test(f);

/** "/app/(painel)/contas/[id]" vira "/contas/:id"; grupos, slots e pastas privadas saem. */
function routeOf(dir) {
  const parts = dir.split('/').filter(Boolean).filter((p) => !/^\(.*\)$/.test(p) && !p.startsWith('@') && !p.startsWith('_'));
  const segs = parts.map((p) => (/^\[\[?\.\.\./.test(p) ? '*' : /^\[(.+)\]$/.test(p) ? `:${p.slice(1, -1)}` : p));
  return `/${segs.join('/')}`.replace(/\/index$/, '') || '/';
}

/** Caminho de link normalizado: sem consulta, sem âncora, sem barra final; interpolação vira ":param". */
function cleanLink(raw) {
  let s = String(raw).trim();
  if (!s.startsWith('/') || s.startsWith('//')) return null;
  // Interpolação fechada vira ":param"; aberta (cortada por aspas dentro dela) sai inteira.
  s = s.replace(/\$\{[^}]*\}/g, ':param').replace(/\$\{.*$/, '').replace(/[?#].*$/, '').replace(/\/{2,}/g, '/');
  if (s.length > 1) s = s.replace(/\/$/, '');
  if (ASSET.test(s) && !/\.html?$/i.test(s)) return null;
  if (/^\/(?:_next|static|assets|public|favicon)/.test(s)) return null;
  return s.slice(0, 120) || '/';
}

const IMPORT_RE = /import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]([^'"]+)['"]/g;
const LAZY_RE = /([A-Za-z_$][\w$]*)\s*=\s*(?:React\.)?lazy\s*\(\s*\(\)\s*=>\s*import\s*\(\s*['"]([^'"]+)['"]/g;
const TRY_EXT = ['', '.tsx', '.jsx', '.ts', '.js', '.vue', '/index.tsx', '/index.jsx', '/index.ts', '/index.js', '/index.vue'];

function resolveRel(fileSet, from, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  for (const e of TRY_EXT) if (fileSet.has(base + e)) return base + e;
  return null;
}

/** As páginas: arquivo, caminho na aplicação e de onde veio a leitura. */
function findPages(ctx, ui, fileSet, isNext) {
  const pages = [];
  const seen = new Set();
  const add = (p, file, kind, extra = {}) => {
    if (!p || seen.has(p) || pages.length >= MAX_PAGES * 2) return;
    seen.add(p);
    pages.push({ path: p, file, kind, ...extra });
  };
  // Primeiro as rotas declaradas (React Router e Vue Router), depois o Next.js e por fim o HTML: numa SPA, o
  // index.html da raiz é só a casca, e a rota "/" de verdade é a do roteador.
  routerPages(ctx, ui, fileSet, add);
  for (const f of ui) {
    let m = isNext && /^(?:src\/)?app\/(.*\/)?page\.(?:tsx|jsx|ts|js|mdx)$/.exec(f);
    if (m) { add(routeOf((m[1] || '').replace(/\/$/, '')), f, 'Next.js'); continue; }
    m = isNext && /^(?:src\/)?pages\/(?!api\/)(.+)\.(?:tsx|jsx|ts|js)$/.exec(f);
    if (m && !/(^|\/)_(?:app|document|error)$/.test(m[1])) { add(routeOf(m[1]), f, 'Next.js'); continue; }
    m = /^(?:(?:public|static|www|client|frontend|web)\/)(.+\.html?)$/i.exec(f) || (/^[^/]+\.html?$/i.test(f) ? [f, f] : null);
    if (m) add(`/${m[1]}`.replace(/(^|\/)index\.html?$/i, '$1').replace(/\/$/, '') || '/', f, 'HTML');
  }
  return pages;
}

/** Imports com chaves (import { A, B as C } from './x'), que o Angular usa: nome local -> arquivo resolvido. */
function namedImports(fileSet, from, text) {
  const map = new Map();
  for (const m of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const target = resolveRel(fileSet, from, m[2]);
    if (!target) continue;
    for (const part of m[1].split(',')) { const name = part.split(/\s+as\s+/).pop().trim(); if (/^[A-Za-z_$][\w$]*$/.test(name)) map.set(name, target); }
  }
  return map;
}

/**
 * Angular Router: const routes: Routes = [{ path: 'produtos', component: ProdutosComponent, canActivate: [Guarda] }, ...].
 * O caminho vem SEM a barra inicial; "component" aponta para o arquivo importado; "loadChildren" para o módulo carregado
 * sob demanda; guarda (canActivate, canLoad, canMatch) marca a página como protegida no navegador. Rotas filhas
 * (children) não são aninhadas: entram pelo próprio caminho, sem o prefixo do pai. "**" e redirecionamentos não são páginas.
 */
function angularRoutes(fileSet, file, text, add) {
  const imports = namedImports(fileSet, file, text);
  const marks = [...text.matchAll(/\bpath\s*:\s*(['"`])([^'"`]*)\1/g)];
  marks.forEach((m, i) => {
    const seg = text.slice(m.index + m[0].length, marks[i + 1] ? marks[i + 1].index : m.index + m[0].length + 600);
    const body = seg.split('}')[0];
    if (/\bredirectTo\s*:/.test(body) || m[2] === '**') return;
    const p = cleanLink(`/${m[2].replace(/^\/+/, '')}`) || '/';
    const comp = /\bcomponent\s*:\s*([A-Za-z_$][\w$]*)/.exec(body);
    const lazy = /\bloadChildren\s*:\s*\(\)\s*=>\s*import\s*\(\s*['"]([^'"]+)['"]/.exec(body);
    const guarded = /\b(?:canActivate|canActivateChild|canLoad|canMatch)\s*:\s*\[[^\]]*[A-Za-z]/.test(body);
    const target = (comp && imports.get(comp[1])) || (lazy && resolveRel(fileSet, file, lazy[1])) || file;
    add(p, target, 'Angular Router', { guard: guarded });
  });
}

/** React Router, Vue Router e Angular Router: as rotas declaradas nos arquivos de rotas. */
function routerPages(ctx, ui, fileSet, add) {
  for (const f of ui.filter((x) => /rout/i.test(path.posix.basename(x)) || /(^|\/)(App|main)\.(?:tsx|jsx|js|ts)$/.test(x))) {
    const text = ctx.read(f) || '';
    if (/\bRoutes\b|RouterModule\s*\.\s*for(?:Root|Child)/.test(text) && /\.ts$/.test(f) && /\bpath\s*:\s*['"`]/.test(text)) { angularRoutes(fileSet, f, text, add); continue; }
    if (!/<Route\b|\bpath\s*:\s*['"`]\//.test(text)) continue;
    const imports = new Map();
    for (const im of [...text.matchAll(IMPORT_RE), ...text.matchAll(LAZY_RE)]) {
      const target = resolveRel(fileSet, f, im[2]);
      if (target) imports.set(im[1], target);
    }
    for (const r of text.matchAll(/<Route\b[^>]*?\bpath\s*=\s*\{?\s*['"`](\/[^'"`]*)['"`](?:[^>]*?(?:element\s*=\s*\{\s*<\s*([A-Za-z_$][\w$]*)|component\s*=\s*\{\s*([A-Za-z_$][\w$]*)))?/g)) {
      add(cleanLink(r[1]) || '/', imports.get(r[2] || r[3]) || f, 'React Router');
    }
    for (const r of text.matchAll(/\{\s*path\s*:\s*['"`](\/[^'"`]*)['"`]\s*,[^}]*?component\s*:\s*(?:([A-Za-z_$][\w$]*)|\(\)\s*=>\s*import\s*\(\s*['"]([^'"]+)['"])/g)) {
      add(cleanLink(r[1]) || '/', (r[2] && imports.get(r[2])) || (r[3] && resolveRel(fileSet, f, r[3])) || f, 'Vue Router');
    }
  }
}

const LINK_RES = [
  /\bhref\s*=\s*\{?\s*['"`]([^'"`]+)['"`]/g,
  /\bhref\s*:\s*['"`]([^'"`]+)['"`]/g,
  /\b(?:router|navigation)\s*\.\s*(?:push|replace)\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\b(?:navigate|redirect|permanentRedirect)\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\blocation(?:\.href)?\s*=\s*['"`]([^'"`]+)['"`]/g,
  /\blocation\s*\.\s*(?:assign|replace)\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\bto\s*=\s*\{?\s*['"`](\/[^'"`]*)['"`]/g,
];
// Angular: o destino costuma vir SEM a barra inicial (routerLink="produtos") e dentro de uma lista ([routerLink]="['/x']").
const ANGULAR_LINKS = [
  /\brouterLink\s*=\s*['"]([^'"]+)['"]/g,
  /\[routerLink\]\s*=\s*"\s*\[\s*'([^']+)'/g,
  /\bnavigateByUrl\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\bnavigate\s*\(\s*\[\s*['"`]([^'"`]+)['"`]/g,
];

const CALL_RES = [
  /\bfetch\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\b(?:axios|api|http|client)\s*\.\s*(?:get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/g,
  /\b(?:apiFetch|request|chamar|api)\s*\(\s*(?:['"`](?:GET|POST|PUT|PATCH|DELETE)['"`]\s*,\s*)?['"`](\/[^'"`]*)['"`]/g,
  /\baction\s*=\s*['"`](\/[^'"`]*)['"`]/g,
];

/** Para onde o texto de um arquivo leva (links) e o que ele chama (API). HTML: links relativos ao arquivo. */
function linksOf(text, file, isHtml) {
  const links = new Set();
  const calls = new Set();
  for (const re of LINK_RES) {
    for (const m of text.matchAll(re)) {
      let raw = m[1];
      if (isHtml && !raw.startsWith('/') && !/^[a-z]+:/i.test(raw) && !raw.startsWith('#') && /\.html?(?:[?#]|$)/i.test(raw)) {
        const dir = path.posix.dirname(file).replace(/^(?:public|static|www|client|frontend|web)(?:\/|$)/i, '');
        raw = `/${path.posix.normalize(path.posix.join(dir, raw))}`;
      }
      const l = cleanLink(raw);
      if (!l) continue;
      if (/^\/api(\/|$)/.test(l)) calls.add(l);
      else links.add(isHtml ? l.replace(/(^|\/)index\.html?$/i, '$1').replace(/\/$/, '') || '/' : l);
    }
  }
  for (const re of ANGULAR_LINKS) {
    for (const m of text.matchAll(re)) {
      let raw = m[1].trim();
      if (!raw || /^[a-z]+:/i.test(raw) || raw.startsWith('#') || raw.startsWith('..')) continue;
      raw = raw.replace(/^\.\//, '');
      const l = cleanLink(raw.startsWith('/') ? raw : `/${raw}`);
      if (!l) continue;
      if (/^\/api(\/|$)/.test(l)) calls.add(l); else links.add(l);
    }
  }
  for (const re of CALL_RES) {
    for (const m of text.matchAll(re)) {
      const l = cleanLink(m[1]);
      // Buscar um .html é abrir outra página, não chamar a API.
      if (l && /\.html?$/i.test(l)) links.add(l.replace(/(^|\/)index\.html?$/i, '$1').replace(/\/$/, '') || '/');
      else if (l) calls.add(l);
    }
  }
  return { links: [...links], calls: [...calls] };
}

/**
 * Endereços em que o servidor entrega uma página HTML com outro nome (app.get('/login', ... sendFile(PAINEL)))
 * ou redireciona (app.get('/painel.html', ... redirect('/login'))). Devolve nome do arquivo -> endereços.
 */
function serverAliases(ctx) {
  const byFile = new Map();
  const redirects = new Map();
  const files = ctx.files.filter((f) => /\.(?:js|mjs|cjs|ts)$/.test(f) && usable(ctx, f) && !WEB_ROOT.test(f)).slice(0, 300);
  const ROUTE = /\.get\s*\(\s*['"`](\/[^'"`]*)['"`]((?:(?!\.(?:get|post|put|patch|delete|use)\s*\()[\s\S]){0,300})/g;
  for (const f of files) {
    const text = ctx.read(f) || '';
    if (!/sendFile|redirect/.test(text)) continue;
    const consts = new Map();
    for (const m of text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*?['"`]([\w.-]+\.html?)['"`]/g)) consts.set(m[1], m[2]);
    for (const m of text.matchAll(ROUTE)) {
      const route = cleanLink(m[1]);
      if (!route) continue;
      const send = /sendFile\s*\(\s*([^,)]+)/.exec(m[2]);
      if (send) {
        const lit = /['"`]([\w.-]+\.html?)['"`]/.exec(send[1]);
        const name = lit ? lit[1] : consts.get(send[1].trim());
        if (name) byFile.set(name, [...(byFile.get(name) || []), route]);
      }
      const red = /redirect\s*\(\s*(?:\d+\s*,\s*)?['"`](\/[^'"`]*)['"`]/.exec(m[2]);
      if (red && cleanLink(red[1])) redirects.set(route, cleanLink(red[1]));
    }
  }
  return { byFile, redirects };
}

/** Componente Angular: o código mais o modelo (.html) apontado por templateUrl, ou o de mesmo nome ao lado. */
function angularPageText(ctx, fileSet, file) {
  const ts = ctx.read(file) || '';
  const m = /\btemplateUrl\s*:\s*['"]([^'"]+)['"]/.exec(ts);
  const guess = file.replace(/\.ts$/, '.html');
  const rel = m ? resolveRel(fileSet, file, m[1].startsWith('.') ? m[1] : `./${m[1]}`) : null;
  const tpl = rel || (fileSet.has(guess) ? guess : null);
  return tpl ? `${ts}\n${ctx.read(tpl) || ''}` : ts;
}

const WEB_ROOT = /^(public|static|www|client|frontend|web)\//i;

/** Scripts locais que uma página HTML carrega (<script src>), até oito. CDN e endereço externo ficam de fora. */
function localScripts(ctx, fileSet, file) {
  const html = ctx.read(file) || '';
  const root = (WEB_ROOT.exec(file) || ['', ''])[1];
  const out = [];
  for (const m of html.matchAll(/<script\b[^>]*\bsrc\s*=\s*['"]([^'"?#]+)/gi)) {
    const src = m[1];
    if (/^[a-z]+:|^\/\//i.test(src)) continue;
    const rel = src.startsWith('/') ? path.posix.normalize(`${root ? `${root}/` : ''}${src.slice(1)}`) : path.posix.normalize(path.posix.join(path.posix.dirname(file), src));
    if (fileSet.has(rel) && !out.includes(rel)) out.push(rel);
    if (out.length >= 8) break;
  }
  return out;
}

/** O link "/contas/:param" leva à página "/contas/:id"? Segmento com parâmetro casa com qualquer valor. */
function matchPage(pages, link) {
  const ls = link.split('/').filter(Boolean);
  return pages.find((p) => p.path === link || (p.aliases || []).includes(link)) || pages.find((p) => {
    const ps = p.path.split('/').filter(Boolean);
    if (ps[ps.length - 1] === '*') return ps.slice(0, -1).every((s, i) => s === ls[i] || s.startsWith(':'));
    return ps.length === ls.length && ps.every((s, i) => s === ls[i] || s.startsWith(':') || ls[i] === ':param');
  }) || null;
}

/** O middleware do Next.js protege este caminho? Reaproveita a mesma leitura simplificada do matcher. */
function middlewareCovers(ctx) {
  const f = ctx.files.find((x) => /^(?:src\/)?middleware\.(?:ts|js|mjs)$/.test(x));
  if (!f) return null;
  const text = ctx.read(f) || '';
  if (!AUTH_HINT.test(text)) return null;
  const at = text.search(/matcher\s*:/);
  const list = at < 0 ? [] : [...text.slice(at, at + 1500).split(/\]/)[0].matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]);
  const tests = list.map((m) => {
    const neg = /^\/\(\(\?!([^)]*)\)/.exec(m);
    if (neg) { const ex = neg[1].split('|').map((x) => x.replace(/\\/g, '').replace(/\..*$/, '')).filter(Boolean); return (p) => !ex.some((e) => p.slice(1).startsWith(e)); }
    const prefix = m.split(/[:(*]/)[0].replace(/\/$/, '');
    return (p) => p === prefix || p.startsWith(`${prefix}/`) || prefix === '';
  });
  return (p) => !tests.length || tests.some((t) => t(p));
}

// Pista de que a página confere a sessão (não basta ter um link para o login).
// No navegador também conta perguntar à API quem está logado. Tratar um 401 não conta: a página de quem joga sem
// conta também trata 401 (sala encerrada), e isso não é login.
const SESSION_CHECK = /\b(getServerSession|useSession|getSession|currentUser|getCurrentUser|requireAuth|requireUser|isAuthenticated|withAuth|ProtectedRoute|RequireAuth|PrivateRoute|useAuth|auth\(\s*\))|redirect\s*\(\s*['"`]\/(?:login|entrar|signin)|localStorage\.getItem\(\s*['"`](?:token|auth|jwt|access_?token)|['"`]\/api\/(?:me|eu|sessao|session|whoami)['"`]|['"`]\/api\/auth\/(?:me|eu|sessao|session|whoami|status|perfil|profile)['"`]/i;

/** Quem vê a página: administração, visitante, pessoa logada, ou "não visto" (o kit não sabe). */
function whoOf(page, text, covers) {
  if (ADMIN_PATH.test(page.path)) return 'admin';
  // Rota com guarda do Angular (canActivate, canLoad...): protegida só no navegador, mas é a checagem que a página tem.
  if (page.guard) return 'logado';
  const code = text.split(/\r?\n/).filter((l) => !/^\s*(import|\/\/|\*)/.test(l)).join('\n');
  // A raiz de uma aplicação de página única costuma ser o próprio sistema: se ela confere a sessão, é logada.
  if (page.path === '/' && SESSION_CHECK.test(code)) return 'logado';
  if (page.path === '/' || PUBLIC_PATH.test(page.path)) return 'publico';
  if (SESSION_CHECK.test(code) || (covers && covers(page.path))) return 'logado';
  return 'nao-visto';
}

/**
 * A jornada do usuário: páginas, para onde cada uma leva, que áreas da API ela chama, a navegação global
 * (menus e layouts) e as páginas de entrada. A profundidade é o número de cliques a partir de uma entrada.
 */
function discoverJourney(ctx) {
  const ui = ctx.files.filter((f) => UI_EXT.test(f) && usable(ctx, f)).slice(0, MAX_SCAN);
  const fileSet = new Set(ctx.files);
  const all = findPages(ctx, ui, fileSet, depNames(ctx).has('next'));
  const covers = middlewareCovers(ctx);
  const pages = all.slice(0, MAX_PAGES).map((p) => {
    // Página HTML: a navegação e a checagem de sessão costumam estar nos scripts locais que ela carrega.
    const text = p.kind === 'HTML' ? [ctx.read(p.file) || '', ...localScripts(ctx, fileSet, p.file).map((f) => ctx.read(f) || '')].join('\n')
      : p.kind === 'Angular Router' ? angularPageText(ctx, fileSet, p.file)
        : ctx.read(p.file) || '';
    const { links, calls } = linksOf(text, p.file, p.kind === 'HTML');
    return { ...p, who: whoOf(p, text, covers), rawLinks: links, calls };
  });
  // Navegação global: layouts e componentes de menu, cabeçalho e barra lateral.
  const navFiles = ui.filter((f) => /^(?:src\/)?app\/(?:.*\/)?layout\.(?:tsx|jsx|ts|js)$/.test(f) || /(^|\/)_app\.(?:tsx|jsx)$/.test(f)
    || /(^|\/)[\w-]*(?:nav|menu|header|sidebar|topbar|layout)[\w-]*\.(?:tsx|jsx|vue|svelte)$/i.test(f)).slice(0, 20);
  const nav = new Set();
  const navCalls = new Set();
  for (const f of navFiles) {
    const { links, calls } = linksOf(ctx.read(f) || '', f, false);
    for (const l of links) nav.add(l);
    for (const c of calls) navCalls.add(c);
  }
  // Endereços servidos pelo próprio servidor (sendFile) e redirecionamentos viram apelidos da página.
  const { byFile, redirects } = serverAliases(ctx);
  for (const p of pages) p.aliases = p.kind === 'HTML' ? (byFile.get(path.posix.basename(p.file)) || []).filter((a) => a !== p.path).slice(0, 4) : [];
  const resolve = (l) => { const p = matchPage(pages, redirects.get(l) || l); return p ? p.path : null; };
  for (const p of pages) {
    p.links = [...new Set(p.rawLinks.map(resolve).filter((x) => x && x !== p.path))].slice(0, MAX_LINKS);
    p.broken = p.rawLinks.filter((l) => !resolve(l)).slice(0, 6);
    p.areas = [...new Set(p.calls.map((c) => moduleKey(c)))].slice(0, 10);
    delete p.rawLinks;
    delete p.calls;
  }
  const globalNav = [...new Set([...nav].map(resolve).filter(Boolean))].slice(0, MAX_LINKS);
  // Entradas: a raiz e as páginas públicas de acesso (login, cadastro). Sem nenhuma delas, as que nenhuma página
  // aponta. Página que nenhum caminho alcança fica com profundidade nula: navegação que o kit não lê, ou esquecida.
  const pointed = new Set([...pages.flatMap((p) => p.links), ...globalNav]);
  const access = (p) => [p.path, ...p.aliases].some((x) => x === '/') || (p.who === 'publico' && /(login|signin|entrar|cadastr|signup|register)/i.test(p.path));
  const hasAccess = pages.some(access);
  const entry = (p) => access(p) || (!hasAccess && !pointed.has(p.path));
  const depth = new Map();
  const queue = [];
  for (const p of pages) if (entry(p)) { depth.set(p.path, 0); queue.push(p.path); }
  for (const g of globalNav) if (!depth.has(g)) { depth.set(g, 1); queue.push(g); }
  while (queue.length) {
    const cur = queue.shift();
    const p = pages.find((x) => x.path === cur);
    for (const l of (p && p.links) || []) if (!depth.has(l)) { depth.set(l, depth.get(cur) + 1); queue.push(l); }
  }
  for (const p of pages) { p.entry = entry(p); p.depth = depth.has(p.path) ? depth.get(p.path) : null; }
  return {
    pages,
    more: Math.max(0, all.length - MAX_PAGES),
    kinds: [...new Set(pages.map((p) => p.kind))],
    globalNav,
    navFiles: navFiles.slice(0, 6),
    navAreas: [...new Set([...navCalls].map((c) => moduleKey(c)))].slice(0, 10),
    edges: pages.reduce((s, p) => s + p.links.length, 0),
  };
}

// --- Visão em camadas ---

const FRONT = { react: 'React', 'react-dom': 'React', next: 'Next.js', vue: 'Vue', nuxt: 'Nuxt', svelte: 'Svelte', '@sveltejs/kit': 'SvelteKit', '@angular/core': 'Angular', vite: 'Vite', 'solid-js': 'Solid', astro: 'Astro', tailwindcss: 'Tailwind' };
const BACK = { express: 'Express', fastify: 'Fastify', koa: 'Koa', '@nestjs/core': 'NestJS', hapi: 'hapi', '@hapi/hapi': 'hapi', next: 'Next.js (rotas de API)', flask: 'Flask', django: 'Django', fastapi: 'FastAPI', 'graphql': 'GraphQL', '@trpc/server': 'tRPC' };
const SERVICE_DEPS = { bull: 'fila (Bull)', bullmq: 'fila (BullMQ)', amqplib: 'fila (RabbitMQ)', kafkajs: 'fila (Kafka)', 'node-cron': 'tarefas agendadas (node-cron)', agenda: 'tarefas agendadas (Agenda)', celery: 'fila (Celery)', nodemailer: 'envio de e-mail (nodemailer)' };
const EXTERNAL_DEPS = {
  stripe: 'Stripe', '@aws-sdk/client-s3': 'AWS S3', 'aws-sdk': 'AWS', firebase: 'Firebase', 'firebase-admin': 'Firebase', '@supabase/supabase-js': 'Supabase',
  '@sendgrid/mail': 'SendGrid', twilio: 'Twilio', openai: 'OpenAI', '@anthropic-ai/sdk': 'Anthropic', resend: 'Resend', 'mercadopago': 'Mercado Pago', '@google-cloud/storage': 'Google Cloud Storage', cloudinary: 'Cloudinary', '@sentry/node': 'Sentry', '@sentry/nextjs': 'Sentry',
};
const SERVICE_DIR = /(^|\/)(services?|lib|domain|usecases?|core|jobs|workers?|queues?|repositor(?:y|ies)|controllers?|helpers?|utils?)\//i;
const CI_FILES = [[/^\.gitlab-ci\.ya?ml$/, 'GitLab CI'], [/(^|\/)Jenkinsfile$/, 'Jenkins'], [/^azure-pipelines\.ya?ml$/, 'Azure Pipelines'], [/^\.circleci\/config\.ya?ml$/, 'CircleCI'], [/^bitbucket-pipelines\.ya?ml$/, 'Bitbucket Pipelines']];
const INFRA_FILES = [
  [/(^|\/)Dockerfile(?:\.[\w-]+)?$/, 'Dockerfile'], [/(^|\/)(?:docker-)?compose[\w.-]*\.ya?ml$/, 'Docker Compose'], [/\.tf$/, 'Terraform'], [/(^|\/)Chart\.yaml$/, 'Helm'],
  [/(^|\/)kustomization\.ya?ml$/, 'Kustomize'], [/(^|\/)serverless\.ya?ml$/, 'Serverless Framework'], [/^vercel\.json$/, 'Vercel'], [/^netlify\.toml$/, 'Netlify'], [/^fly\.toml$/, 'Fly.io'],
  [/^render\.ya?ml$/, 'Render'], [/^Procfile$/, 'Procfile'], [/(^|\/)nginx[\w.-]*\.conf$/, 'Nginx'], [/^app\.ya?ml$/, 'App Engine'], [/(^|\/)Pulumi\.ya?ml$/, 'Pulumi'],
];

/** Nomes dos serviços de um docker-compose (só os nomes, nunca imagem, porta nem variável). */
function composeServices(text) {
  const at = text.search(/^services\s*:/m);
  if (at < 0) return [];
  const body = text.slice(at).split(/\r?\n/).slice(1);
  const out = [];
  for (const line of body) {
    if (/^\S/.test(line)) break;
    const m = /^ {2}([A-Za-z0-9_.-]+)\s*:\s*$/.exec(line);
    if (m) out.push(m[1]);
  }
  return out.slice(0, 12);
}

/** Tipos de recurso do Terraform e tipos de objeto do Kubernetes (só os tipos). */
function iacKinds(ctx, files) {
  const kinds = new Set();
  for (const f of files.filter((x) => /\.tf$/.test(x)).slice(0, 40)) for (const m of (ctx.read(f) || '').matchAll(/^\s*resource\s+"([a-z0-9_]+)"/gm)) kinds.add(m[1]);
  for (const f of files.filter((x) => /\.ya?ml$/.test(x) && /(^|\/)(k8s|kubernetes|manifests|deploy|helm|charts)\//.test(x)).slice(0, 40)) {
    for (const m of (ctx.read(f) || '').matchAll(/^kind\s*:\s*([A-Za-z]+)\s*$/gm)) kinds.add(`k8s ${m[1]}`);
  }
  return [...kinds].slice(0, 16);
}

/**
 * As camadas da aplicação, de cima para baixo. Cada uma traz o que foi visto e onde (até quatro arquivos).
 * `disc` é a descoberta já feita (rotas, dados, CI, hosts); `journey` é a jornada acima.
 */
function buildLayers(ctx, disc, journey) {
  const deps = depNames(ctx);
  const pick = (map) => [...new Set([...deps].filter((d) => map[d]).map((d) => map[d]))];
  const files = ctx.files.filter((f) => usable(ctx, f));
  const ev = (list) => list.slice(0, 4);
  const layer = (id, name, question, items, evidence, count) => ({ id, name, question, items: items.filter(Boolean), evidence: ev(evidence), count });

  const pageFiles = journey.pages.map((p) => p.file);
  const uiItems = [
    journey.pages.length ? `${journey.pages.length}${journey.more ? '+' : ''} página(s) (${journey.kinds.join(', ')})` : '',
    ...pick(FRONT),
    journey.globalNav.length ? `navegação global com ${journey.globalNav.length} destino(s)` : '',
  ];

  const r = disc.routes || { total: 0, byAuth: {} };
  const areas = ((disc.map && disc.map.areas) || []).length;
  const apiItems = [
    r.total ? `${r.total} rota(s) em ${areas} área(s)` : '',
    r.total ? `${r.byAuth['nao-vista'] || 0} sem autenticação vista` : '',
    ...pick(BACK).filter((x) => r.total || !/Next/.test(x)),
  ];
  const apiFiles = [...new Set(((disc.map && disc.map.areas) || []).flatMap((a) => a.files || []))];

  const svcFiles = files.filter((f) => /\.(?:js|mjs|cjs|ts|py)$/.test(f) && SERVICE_DIR.test(f));
  const svcDirs = [...new Set(svcFiles.map((f) => path.posix.dirname(f)))].slice(0, 6);
  const svcItems = [svcFiles.length ? `${svcFiles.length} arquivo(s) em ${svcDirs.join(', ')}` : '', ...pick(SERVICE_DEPS)];

  const tables = disc.tables || [];
  const personal = tables.filter((t) => (t.categories || []).length);
  const dataItems = [...(disc.stores || []), tables.length ? `${tables.length} tabela(s) ou modelo(s)` : '', personal.length ? `${personal.length} com indício de dado pessoal` : ''];
  const dataFiles = [...new Set(tables.map((t) => t.file))];

  const infra = [];
  const infraFiles = [];
  for (const [re, name] of INFRA_FILES) {
    const hit = files.filter((f) => re.test(f));
    if (!hit.length) continue;
    infraFiles.push(...hit);
    if (name === 'Docker Compose') {
      const svcs = [...new Set(hit.flatMap((f) => composeServices(ctx.read(f) || '')))];
      infra.push(`Docker Compose${svcs.length ? ` (serviços: ${svcs.join(', ')})` : ''}`);
    } else infra.push(hit.length > 1 ? `${name} (${hit.length})` : name);
  }
  const kinds = iacKinds(ctx, files);
  if (kinds.length) infra.push(`recursos: ${kinds.join(', ')}`);

  const ci = [];
  const ciFiles = files.filter((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f));
  if (ciFiles.length) ci.push(`GitHub Actions: ${ciFiles.length} workflow(s), ${(disc.ciJobs || []).length} job(s)${(disc.ciJobs || []).length ? ` (${disc.ciJobs.slice(0, 6).map((j) => j.job).join(', ')})` : ''}`);
  for (const [re, name] of CI_FILES) { const hit = files.filter((f) => re.test(f)); if (hit.length) { ci.push(name); ciFiles.push(...hit); } }
  if (files.some((f) => /^\.github\/dependabot\.ya?ml$/.test(f))) { ci.push('Dependabot'); ciFiles.push('.github/dependabot.yml'); }
  if (files.some((f) => /^(?:\.github\/)?CODEOWNERS$/.test(f))) ci.push('CODEOWNERS');

  const ext = [...pick(EXTERNAL_DEPS), ...(disc.externalHosts || []).slice(0, 10)];

  return [
    layer('interface', 'Interface', 'O que a pessoa vê e usa', uiItems, pageFiles, journey.pages.length),
    layer('api', 'API', 'Por onde a interface e os clientes pedem ou mandam dados', apiItems, apiFiles, r.total),
    layer('servicos', 'Serviços', 'Onde fica a regra de negócio, as filas e as tarefas', svcItems, svcFiles, svcFiles.length),
    layer('dados', 'Dados', 'Onde a informação fica guardada', dataItems, dataFiles, tables.length + (disc.stores || []).length),
    layer('infra', 'Infraestrutura', 'Onde e como a aplicação roda', infra, infraFiles, infra.length),
    layer('ci', 'CI e entrega', 'Como o código vira versão publicada', ci, ciFiles, ci.length),
    layer('externos', 'Serviços externos', 'Com quem a aplicação conversa fora dela', ext, [], ext.length),
  ];
}

module.exports = { discoverJourney, buildLayers, routeOf, cleanLink, matchPage, composeServices };
