'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/design');
const { discover } = require('../src/discover');
const { runCheck } = require('../src/engine');
const H = require('../src/history');
const { buildSite } = require('../src/site');
const { buildPlaybook } = require('../src/playbook');
const { loadCatalog } = require('../src/catalog');
const { makeProject, profileJson, cleanup, ctxFor, badHrefs } = require('./helpers');

const NOW = new Date('2026-11-17T12:00:00Z');

// Aplicação Next.js com páginas, menu, middleware, chamadas à API e um link com token na consulta.
const NEXT_APP = {
  'package.json': JSON.stringify({ name: 'n', version: '1.0.0', dependencies: { next: '15.0.0', react: '19.0.0', stripe: '1.0.0' } }),
  'middleware.ts': "import { auth } from '@/lib/auth';\nexport default auth;\nexport const config = { matcher: ['/painel/:path*'] };\n",
  'app/page.tsx': "import Link from 'next/link';\nexport default function Home() { return <Link href=\"/login\">Entrar</Link>; }\n",
  'app/login/page.tsx': "export default function Login() { router.push('/painel'); return <form action=\"/api/sessao\" />; }\n",
  'app/painel/page.tsx': "export default function P() { fetch('/api/contas'); return <a href=\"/painel/contas/${id}?token=abc123#x\">ver</a>; }\n",
  'app/painel/contas/[id]/page.tsx': "export default function C() { return <a href=\"/painel\">voltar</a>; }\n",
  'app/admin/page.tsx': 'export default function A() { return null; }\n',
  'app/relatorio-antigo/page.tsx': 'export default function E() { return null; }\n',
  'components/Navbar.tsx': "export const Nav = () => <a href=\"/painel\">Painel</a>;\n",
  'app/api/contas/route.ts': 'export async function GET() { return Response.json([]) }\n',
  'lib/services/contas.ts': 'export const x = 1;\n',
  'prisma/schema.prisma': 'model Conta {\n  id String @id\n  email String\n}\n',
  'Dockerfile': 'FROM node:22\n',
  'docker-compose.yml': 'services:\n  web:\n    image: x\n    environment:\n      SENHA: naoaparece\n  db:\n    image: postgres\n',
  'infra/main.tf': 'resource "aws_s3_bucket" "b" {}\nresource "aws_db_instance" "d" {}\n',
  '.github/workflows/ci.yml': 'name: ci\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n',
};

test('jornada (Next.js): páginas, quem vê, para onde levam, o que chamam, navegação global e entradas', () => {
  const root = makeProject(NEXT_APP);
  try {
    const j = D.discoverJourney(ctxFor(root));
    const pg = (p) => j.pages.find((x) => x.path === p);
    assert.deepEqual(j.pages.map((p) => p.path).sort(), ['/', '/admin', '/login', '/painel', '/painel/contas/:id', '/relatorio-antigo']);
    assert.equal(pg('/').who, 'publico');
    assert.equal(pg('/painel').who, 'logado', 'coberta pelo matcher do middleware');
    assert.equal(pg('/admin').who, 'admin');
    assert.equal(pg('/relatorio-antigo').who, 'nao-visto', 'nada indica checagem de sessão');
    assert.deepEqual(pg('/').links, ['/login']);
    assert.deepEqual(pg('/login').links, ['/painel'], 'router.push conta como navegação');
    assert.deepEqual(pg('/login').areas, ['/api/sessao'], 'o action do formulário é chamada à API');
    assert.deepEqual(pg('/painel').links, ['/painel/contas/:id'], 'link com interpolação casa com a página de parâmetro');
    assert.deepEqual(pg('/painel').areas, ['/api/contas']);
    assert.deepEqual(j.globalNav, ['/painel']);
    assert.equal(pg('/').depth, 0);
    assert.equal(pg('/login').depth, 0, 'a página de acesso é entrada');
    assert.equal(pg('/painel').depth, 1);
    assert.equal(pg('/painel/contas/:id').depth, 2);
    // Página que nenhuma outra aponta: sem caminho a partir de uma entrada (esquecida, ou navegação que o kit não lê).
    assert.equal(pg('/relatorio-antigo').entry, false);
    assert.equal(pg('/relatorio-antigo').depth, null);
    // Consulta e âncora saem: o token da URL nunca chega à jornada.
    assert.doesNotMatch(JSON.stringify(j), /abc123|token=/);
  } finally { cleanup(root); }
});

test('jornada (HTML estático): links relativos entre arquivos; página sem link não leva a nada', () => {
  const root = makeProject({
    'public/index.html': '<a href="sobre.html">Sobre</a> <a href="https://externo.example/x">fora</a> <a href="/estilo.css">css</a>',
    'public/sobre.html': '<a href="contato/index.html">Contato</a>',
    'public/contato/index.html': '<p>sem links</p>',
  });
  try {
    const j = D.discoverJourney(ctxFor(root));
    const pg = (p) => j.pages.find((x) => x.path === p);
    assert.deepEqual(j.pages.map((p) => p.path).sort(), ['/', '/contato', '/sobre.html']);
    assert.deepEqual(pg('/').links, ['/sobre.html'], 'link externo e arquivo de estilo não são páginas');
    assert.deepEqual(pg('/sobre.html').links, ['/contato']);
    assert.deepEqual(pg('/contato').links, []);
    assert.equal(pg('/contato').depth, 2);
  } finally { cleanup(root); }
});

test('jornada (HTML com scripts): a navegação e a sessão nos scripts locais da página contam; CDN não', () => {
  const root = makeProject({
    'public/index.html': '<a href="/painel.html">Painel</a>',
    'public/app/index.html': '<script src="app.js"></script>',
    'public/app/app.js': "const p = await apiFetch('/api/auth/perfil');\n",
    'public/painel.html': '<script src="https://cdn.example/x.js"></script><script src="/js/painel.js" defer></script>',
    'public/sala.html': '<p>sala</p>',
    'public/js/painel.js': "const t = localStorage.getItem('token');\nel('a', { href: '/' });\nwindow.location.href = '/sala.html?s=' + encodeURIComponent(id);\nfetch('/api/salas');\nfetch('/relatorio.html');\n",
    'public/relatorio.html': '<p>relatório</p>',
  });
  try {
    const j = D.discoverJourney(ctxFor(root));
    const pg = (p) => j.pages.find((x) => x.path === p);
    assert.deepEqual(pg('/painel.html').links.sort(), ['/', '/relatorio.html', '/sala.html'], 'href em objeto, location.href e fetch de .html no script');
    assert.deepEqual(pg('/painel.html').areas, ['/api/salas'], 'buscar um .html não é chamada à API');
    assert.equal(pg('/painel.html').who, 'logado', 'o script confere o token guardado');
    assert.equal(pg('/sala.html').depth, 2);
    assert.equal(pg('/').who, 'publico', 'a raiz sem checagem de sessão é pública');
    assert.equal(pg('/app').who, 'logado', 'script relativo da página; perfil pedido à API');
    assert.doesNotMatch(JSON.stringify(j), /s=|encodeURIComponent/);
  } finally { cleanup(root); }
});

test('jornada (Express): página servida em outro endereço (sendFile) e redirecionamento viram apelidos', () => {
  const root = makeProject({
    'src/app.js': "const PAINEL = path.join(__dirname, '..', 'public', 'painel.html');\napp.get('/login', (req, res) => {\n  res.sendFile(PAINEL);\n});\napp.get('/painel.html', (req, res) => res.redirect(302, '/login'));\n",
    'public/index.html': '<a href="/login">entrar</a>',
    'public/painel.html': "<script src=\"/js/p.js\"></script>",
    'public/js/p.js': "const r = await api('GET', '/api/auth/me');\nif (r.status === 401) location.href = '/';\n",
    'public/jogar.html': '<script src="/js/j.js"></script>',
    'public/js/j.js': "const r = await fetch('/api/jogo');\nif (r.status === 401) aviso('Sala encerrada');\n",
  });
  try {
    const j = D.discoverJourney(ctxFor(root));
    const pg = (p) => j.pages.find((x) => x.path === p);
    assert.deepEqual(pg('/painel.html').aliases, ['/login']);
    assert.deepEqual(pg('/').links, ['/painel.html'], 'o link para /login chega à página servida ali');
    assert.equal(pg('/painel.html').who, 'logado', 'pergunta à API quem está logado');
    assert.deepEqual(pg('/painel.html').areas, ['/api/auth'], 'api(MÉTODO, caminho) é chamada à API');
    assert.equal(pg('/jogar.html').who, 'nao-visto', 'tratar 401 não é checagem de login');
  } finally { cleanup(root); }
});

test('jornada (React Router): a rota aponta para o componente importado, e os links dele contam', () => {
  const root = makeProject({
    'src/App.jsx': "import Home from './pages/Home';\nimport Perfil from './pages/Perfil';\nexport default () => <Routes><Route path=\"/\" element={<Home />} /><Route path=\"/perfil\" element={<Perfil />} /></Routes>;\n",
    'src/pages/Home.jsx': "export default () => <Link to=\"/perfil\">perfil</Link>;\n",
    'src/pages/Perfil.jsx': "const { user } = useAuth();\nexport default () => null;\n",
  });
  try {
    const j = D.discoverJourney(ctxFor(root));
    const pg = (p) => j.pages.find((x) => x.path === p);
    assert.deepEqual(j.pages.map((p) => p.path).sort(), ['/', '/perfil'], 'sem Next.js, src/pages não vira rota do Pages Router');
    assert.equal(pg('/').file, 'src/pages/Home.jsx');
    assert.deepEqual(pg('/').links, ['/perfil']);
    assert.equal(pg('/perfil').who, 'logado', 'useAuth é checagem de sessão');
  } finally { cleanup(root); }
});

test('jornada: API sem interface não inventa páginas', () => {
  const root = makeProject({ 'src/server.js': "app.get('/api/x', (req, res) => res.json({}));\n" });
  try {
    const j = D.discoverJourney(ctxFor(root));
    assert.deepEqual(j.pages, []);
    assert.equal(j.edges, 0);
  } finally { cleanup(root); }
});

test('camadas: interface, API, serviços, dados, infraestrutura, CI e externos, só com nomes e caminhos', () => {
  const root = makeProject(NEXT_APP);
  try {
    const ctx = ctxFor(root);
    const disc = discover(ctx);
    const layers = D.buildLayers(ctx, disc, D.discoverJourney(ctx));
    const L = Object.fromEntries(layers.map((l) => [l.id, l]));
    assert.deepEqual(layers.map((l) => l.id), ['interface', 'api', 'servicos', 'dados', 'infra', 'ci', 'externos']);
    assert.match(L.interface.items.join(' | '), /6 página\(s\) \(Next\.js\)/);
    assert.match(L.api.items.join(' | '), /1 rota\(s\)/);
    assert.match(L.servicos.items.join(' | '), /lib\/services/);
    assert.match(L.dados.items.join(' | '), /1 tabela\(s\) ou modelo\(s\)/);
    assert.match(L.infra.items.join(' | '), /Dockerfile/);
    assert.match(L.infra.items.join(' | '), /Docker Compose \(serviços: web, db\)/);
    assert.match(L.infra.items.join(' | '), /aws_s3_bucket/);
    assert.match(L.ci.items.join(' | '), /GitHub Actions: 1 workflow\(s\), 1 job\(s\) \(test\)/);
    assert.match(L.externos.items.join(' | '), /Stripe/);
    assert.doesNotMatch(JSON.stringify(layers), /naoaparece|SENHA/, 'variável e valor do compose nunca entram');
  } finally { cleanup(root); }
});

test('camadas: repositório sem infraestrutura nem CI deixa as camadas vazias, sem inventar', () => {
  const root = makeProject({ 'src/a.js': 'module.exports = 1;\n' });
  try {
    const ctx = ctxFor(root);
    const layers = D.buildLayers(ctx, discover(ctx), D.discoverJourney(ctx));
    for (const id of ['interface', 'infra', 'ci', 'externos']) assert.deepEqual(layers.find((l) => l.id === id).items, [], id);
  } finally { cleanup(root); }
});

test('portal: a aba Desenho mostra a jornada e as camadas, sem script e com o texto escapado', async () => {
  const root = makeProject({
    ...NEXT_APP,
    '.lastro/profile.json': profileJson({ webApp: true, hasAuth: true }, { name: 'App <i>j</i>' }),
    "app/x&y'z/page.tsx": 'export default () => null;\n',
  });
  try {
    const report = await runCheck({ root, now: NOW });
    assert.ok(report.threatModel.discovery.journey.pages.length >= 6);
    assert.equal(report.threatModel.discovery.layers.length, 7);
    const pages = buildSite({ report, history: [], current: H.snapshot(report), playbook: buildPlaybook(report, loadCatalog(), {}), now: NOW });
    const html = pages['desenho.html'];
    for (const re of [/id="jornada"/, /A jornada do usuário/, /<svg role="img" aria-labelledby="jr-t jr-d"/, /Navegação global/, /sem caminho a partir de uma entrada/, /id="camadas"/, /A aplicação em camadas/, /Docker Compose \(serviços: web, db\)/]) assert.match(html, re);
    assert.match(html, /<code>\/x&amp;y&#39;z<\/code>/, 'caminho de página vindo do projeto sai escapado');
    assert.ok(!html.includes("/x&y'z"));
    assert.ok(!html.includes('<i>j</i>'), 'nome do perfil escapado');
    assert.doesNotMatch(html, /<script|abc123/);
    assert.deepEqual(badHrefs(html).filter((u) => !/^[a-z]+\.html(#[A-Za-z0-9-]+)?$/.test(u)), []);
  } finally { cleanup(root); }
});

test('funções puras: caminho de página, limpeza de link e serviços do compose', () => {
  assert.equal(D.routeOf('(loja)/produtos/[id]'), '/produtos/:id');
  assert.equal(D.routeOf('docs/[...slug]'), '/docs/*');
  assert.equal(D.routeOf(''), '/');
  assert.equal(D.cleanLink('/a/b/?x=1#y'), '/a/b');
  assert.equal(D.cleanLink('//cdn.example/x'), null);
  assert.equal(D.cleanLink('https://x.example/'), null);
  assert.equal(D.cleanLink('/logo.png'), null);
  assert.equal(D.cleanLink('/contas/${c.id}'), '/contas/:param');
  assert.equal(D.cleanLink('/api/avisos${qs ? '), '/api/avisos', 'interpolação cortada por aspas sai inteira');
  assert.deepEqual(D.composeServices('version: "3"\nservices:\n  api:\n    build: .\n  cache:\n    image: redis\nvolumes:\n  dados:\n'), ['api', 'cache']);
  assert.deepEqual(D.composeServices('sem servicos'), []);
});

// --- Angular, json-server e HttpClient (visto no Project_Angular, um app real) ---

const ANGULAR = {
  'package.json': JSON.stringify({ name: 'a', version: '1.0.0', dependencies: { '@angular/core': '15.0.0', '@angular/fire': '7.0.0' } }),
  'src/app/app-routing.module.ts': [
    "import { RouterModule, Routes } from '@angular/router';",
    "import { HomeComponent } from './views/home/home.component';",
    "import { ProductsComponent } from './views/products/products.component';",
    "import { ContaComponent } from './views/conta/conta.component';",
    "import { AuthGuard } from './auth.guard';",
    'const routes: Routes = [',
    '  { path: "", component: HomeComponent },',
    '  { path: "products", component: ProductsComponent },',
    '  { path: "conta", component: ContaComponent, canActivate: [AuthGuard] },',
    '  { path: "login/:redirectURL", component: HomeComponent },',
    "  { path: 'admin', loadChildren: () => import('./views/admin/admin.module').then( m => m.AdminModule ), canLoad: [AuthGuard] },",
    '  { path: "antiga", redirectTo: "products" },',
    '  { path: "**", redirectTo: "" },',
    '];',
    '@NgModule({ imports: [RouterModule.forRoot(routes)] }) export class AppRoutingModule { }',
  ].join('\n'),
  'src/app/views/home/home.component.ts': "@Component({ selector: 'a', templateUrl: './home.component.html' }) export class HomeComponent {}",
  'src/app/views/home/home.component.html': '<a routerLink="/products">Produtos</a> <a [routerLink]="[\'/conta\']">Conta</a> <a routerLink="https://externo.example">fora</a>',
  'src/app/views/products/products.component.ts': "export class ProductsComponent { constructor(private router: Router) {} voltar() { this.router.navigateByUrl('login/admin') } }",
  'src/app/views/conta/conta.component.ts': 'export class ContaComponent {}',
  'src/app/views/admin/admin.module.ts': 'export class AdminModule {}',
  'src/app/auth.guard.ts': 'export class AuthGuard {}',
};

test('jornada (Angular Router): caminho sem barra, component, loadChildren e guarda; redirecionamento e "**" não são páginas', () => {
  const root = makeProject(ANGULAR);
  try {
    const j = D.discoverJourney(ctxFor(root));
    const pg = (p) => j.pages.find((x) => x.path === p);
    assert.deepEqual(j.pages.map((p) => p.path).sort(), ['/', '/admin', '/conta', '/login/:redirectURL', '/products']);
    assert.deepEqual(j.kinds, ['Angular Router']);
    assert.equal(pg('/products').file, 'src/app/views/products/products.component.ts', 'o componente importado com chaves');
    assert.equal(pg('/admin').file, 'src/app/views/admin/admin.module.ts', 'loadChildren aponta para o módulo');
    assert.equal(pg('/conta').who, 'logado', 'canActivate é guarda (só no navegador)');
    assert.equal(pg('/admin').who, 'admin');
    assert.equal(pg('/').who, 'publico');
    assert.equal(pg('/products').who, 'nao-visto', 'sem guarda nem checagem de sessão vista');
    // O modelo .html do componente conta: routerLink com e sem lista; link externo não é página.
    assert.deepEqual([...pg('/').links].sort(), ['/conta', '/products']);
    // navigateByUrl sem a barra inicial casa com a rota de parâmetro.
    assert.deepEqual(pg('/products').links, ['/login/:redirectURL']);
    assert.equal(pg('/').depth, 0);
    assert.equal(pg('/products').depth, 1);
    assert.equal(pg('/admin').depth, null, 'nada leva até ela: pode ser menu que o kit não lê, ou página esquecida');
  } finally { cleanup(root); }
});

test('descoberta: json-server vira API sem autenticação (só os nomes das coleções), e o achado diz que é ferramenta de desenvolvimento', () => {
  const root = makeProject({
    'Backend/package.json': JSON.stringify({ name: 'b', scripts: { start: 'json-server --watch db.json --port 3001' }, dependencies: { 'json-server': '^0.17.0' } }),
    'Backend/db.json': JSON.stringify({ products: [{ id: 1, name: 'SEGREDO-NAO-APARECE', price: 3 }], profile: { email: 'x@y.z' } }),
  });
  try {
    const d = discover(ctxFor(root));
    assert.equal(d.routes.total, 9, 'coleção: 2 + 4 rotas; recurso único: 3');
    assert.equal(d.routes.byAuth['nao-vista'], 9);
    assert.ok(d.routes.unauthWrites.some((r) => r.method === 'DELETE' && r.path === '/products/:id' && r.via === 'json-server' && r.location === 'Backend/db.json:1'));
    assert.deepEqual(d.stores, ['json-server (arquivo db.json)']);
    assert.deepEqual(d.tables.map((t) => t.name).sort(), ['products', 'profile']);
    assert.ok(d.tables.find((t) => t.name === 'profile').categories.includes('contato'), 'categoria pelo NOME do campo (email)');
    assert.doesNotMatch(JSON.stringify(d), /SEGREDO-NAO-APARECE|x@y\.z/, 'nenhum valor do db.json é guardado');
    const f = require('../src/assist').unauthWriteRoutes(d).findings[0];
    assert.equal(f.severity, 'high');
    assert.match(f.message, /vem do db\.json do json-server, que não tem autenticação e serve só para desenvolvimento/);
    assert.match(f.message, /risco aceito/);
  } finally { cleanup(root); }
});

test('descoberta: db.json sem a dependência json-server não vira rota, e arquivo que não é objeto é ignorado', () => {
  const sem = makeProject({ 'package.json': JSON.stringify({ name: 'x', dependencies: {} }), 'db.json': JSON.stringify({ products: [] }) });
  const lista = makeProject({ 'package.json': JSON.stringify({ name: 'x', dependencies: { 'json-server': '1.0.0' } }), 'db.json': '[1,2,3]' });
  try {
    assert.equal(discover(ctxFor(sem)).routes.total, 0);
    assert.equal(discover(ctxFor(lista)).routes.total, 0);
  } finally { cleanup(sem); cleanup(lista); }
});

test('descoberta: chamada por HttpClient a um serviço de fora entra nos hosts externos; localhost não', () => {
  const root = makeProject({
    'src/app/cep.service.ts': 'export class CepService {\n  buscar(cep) { return this.httpClient.get(`https://viacep.com.br/ws/${cep}/json`) }\n  local() { return this.http.get<Product[]>(\'http://localhost:3001/products\') }\n  texto() { return \'https://nao-e-chamada.example/\' }\n}\n',
  });
  try {
    assert.deepEqual(discover(ctxFor(root)).externalHosts, ['viacep.com.br']);
  } finally { cleanup(root); }
});
