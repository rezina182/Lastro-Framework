#!/usr/bin/env node
'use strict';

// CLI do LASTRO. Sem dependências externas.
// Códigos de saída: 0 aprovado | 1 falha (achado novo alto/crítico) | 2 incompleto | 3 erro de uso ou de configuração.

const fs = require('node:fs');
const path = require('node:path');
const { runCheck, ConfigError } = require('../src/engine');
const { loadCatalog, validateCatalog, DEFAULT_CATALOG_DIR } = require('../src/catalog');
const { registry } = require('../src/checks');
const { formatReport, formatMarkdown, redactReport, validateRedactTerms, threatMarkdown } = require('../src/report');
const TM = require('../src/threatmodel');
const BENCH = require('../src/bench');
const { analyzeGroup } = require('../src/group');
const { buildPlaybook, formatPlaybookMarkdown, formatPlaybookHtml } = require('../src/playbook');
const { formatGroupMarkdown, formatGroupHtml } = require('../src/group-report');
const { scopeNames, scopeControlIds, formatScope } = require('../src/scope');
const { installKiro, NAMES: ADAPTER_NAMES } = require('../src/adapter');
const { formatHtml, validateTheme } = require('../src/html');
const { loadProfile } = require('../src/engine');
const { loadTickets, planBacklog, writeTickets } = require('../src/backlog');
const { FLAGS } = require('../src/schema');
const { nowIso } = require('../src/util');

const asvsLib = require('../src/asvs');

const VALUE_FLAGS = new Set(['test-cmd', 'branch', 'commit-name', 'commit-email', 'pr-body', 'manifest', 'root', 'url', 'out', 'only', 'csv', 'level', 'delay', 'format', 'theme', 'redact', 'audit-file', 'test-results', 'name', 'repos', 'match', 'system', 'write-system', 'out-dir', 'scope', 'by', 'ref', 'note', 'days', 'validated-by', 'validation-ref', 'github-repo', 'declare', 'sarif', 'pr-comment', 'file', 'repo', 'pr', 'title', 'body-file', 'base', 'head', 'codeowner', 'controls', 'threats']);

function parseArgs(argv) {
  const pos = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const k = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      if (VALUE_FLAGS.has(k)) flags[k] = eq >= 0 ? a.slice(eq + 1) : argv[++i];
      else flags[k] = true;
    } else pos.push(a);
  }
  return { pos, flags };
}

const HELP = `LASTRO - SDLC seguro para desenvolvimento assistido por IA

Uso:
  lastro fases [N]                           as fases do ciclo (0 apresentação a 8 painel), com os comandos e as
                                             páginas de cada uma; com N, o detalhe e o que ainda falta na fase
  lastro init [--root DIR] [--force] [--blank]
                                             cria .lastro/profile.json derivado do código (rascunho: diz o motivo
                                             de cada flag e pergunta o que o código não mostra); --blank, em branco
  lastro catalog validate                    valida o catálogo de controles do kit
  lastro check [opções]                      verifica o projeto e dá o veredito
  lastro app --name "App X" [--root PASTA] [--repos a,b] [--match 'app-x-*'] [--out ARQ.html|.md]
                                             aplicação com vários repositórios: o kit identifica sozinho o papel de
                                             cada um (frontend, backend, worker, infraestrutura...), verifica cada
                                             repositório (só leitura) e gera um relatório único com a arquitetura e os
                                             riscos. --root é a pasta onde os repositórios estão.
                                             --write-system ARQ grava o rascunho de system.json para você corrigir;
                                             --system ARQ usa o corrigido. --out-dir DIR grava também um relatório
                                             por repositório. Aceita --theme, --redact e --allow-external-repos.
  lastro processo [--declare ai-dlc|assistido|sem-ia] [--by NOME --write]
                                             o processo de desenvolvimento: spec, agente de IA e a fração das
                                             mudanças que passaram pela spec, comparados com o declarado no perfil.
                                             Com --write, grava o bloco "process" confirmado por uma pessoa
  lastro atestar ID --by NOME [--ref LINK] [--note TEXTO] [--days N] [--na] [--replace] [--write]
  lastro atestar ID --validated-by NOME [--validation-ref LINK] [--write]
                                             registra a atestação de um controle manual em .lastro/status.json, ou
                                             a validação de outra pessoa (vale inteira na Nota SSDLC; só de quem
                                             fez, vale metade). Sem --write, só mostra o trecho e os passos do PR.
                                             --na registra "não se aplica" e exige --note com o motivo
  lastro playbook [--scope auth] [--only ID,ID] [--all] [--out ARQ.md|.html]
                                             roteiro passo a passo para testar cada controle manual sem prova:
                                             o que preparar, passos, o que conferir, evidência, o que fazer se
                                             falhar e o trecho pronto para registrar a atestação. Aceita --theme
                                             e --redact.
  lastro history [--write]                   compara a execução de agora com o último registro de .lastro/history/;
                                             --write grava o registro (só números, IDs e estados de controle)
  lastro site --out PASTA [--theme ARQ.css] [--redact a,b]
                                             portal estático (sem script e sem servidor), uma aba por fase:
                                             apresentação (abre a interface no dashboard), dashboard, desenho,
                                             construção, diagnóstico, priorização, correção, validação, limites
                                             e referências, mais o relatório e o
                                             playbook. Só grava em pasta vazia, nova ou num portal gerado antes
                                             (nele, as páginas de versões anteriores são apagadas).
  lastro fix [--root DIR] [--only AG-003,CORE-001,CORE-005,CORE-006,CORE-010,CORE-011] [--write] [--allow-network] [--run-tests]
             [--codeowner @usuario] [--test-cmd "npm test"] [--branch lastro/nome] [--commit --commit-name N --commit-email E] [--pr-body ARQ.md]
                                             correções determinísticas numa BRANCH nova, para um PR que uma pessoa revisa.
                                             Sem --write só mostra o plano. Corrige: Actions por tag (CORE-006, com
                                             --allow-network), workflow sem permissions (CORE-010), SECURITY.md ausente
                                             (CORE-011, modelo a preencher) e CODEOWNERS dos arquivos de instrução
                                             (AG-003; o dono vem de --codeowner, senão fica a preencher). Nunca faz push, nunca abre PR e nunca
                                             mexe na branch atual. --run-tests executa o código do repositório (npm test);
                                             se falhar, tudo é desfeito. --pr-body grava a descrição do PR (fora do repo).
  lastro bench [--manifest ARQ.json] [--only P-001,D-004] [--json] [--out ARQ.json]
                                             mede o recall do kit contra o banco de falhas plantadas
                                             (fixtures/planted): quantas falhas ele pega, quantas viram pergunta e
                                             quantas perde, e os falsos positivos nas aplicações limpas. Sobe os
                                             servidores de teste só em 127.0.0.1. Sai com 1 se algo piorar.
  lastro gaps [--json]                       por que a nota está assim: o que está sem prova e por quê, o caminho de
                                             prova de cada controle manual (sonda, duas contas, código, plataforma ou
                                             pessoa), os indícios no código e o que provavelmente não se aplica
  lastro limites [--out ARQ.md] [--json] [opções do check]
                                             fase 7: o que o kit não mediu, o que você resolve hoje (rodar com
                                             --url, --active ou --auth, declarar rotas), o que o kit precisa
                                             evoluir (com o peso que cada evolução destravaria) e os limites de
                                             leitura nesta aplicação
  lastro scope <auth|web|pii|realtime|uploads|assets|agent|llm|core>
                                             só os controles de um assunto, com estado e o que fazer em cada um
  lastro adapter kiro [--write]              copia os arquivos de steering do Kiro para .kiro/steering do projeto
                                             (nunca sobrescreve um arquivo existente)
  lastro threat-model [--write] [--out ARQ.md]
                                             rascunho de modelo de ameaças (STRIDE por superfície) a partir do
                                             perfil, do catálogo e da leitura do código. Só lê o repositório.
                                             --write grava .lastro/threat-model.json (decisões preservadas).
  lastro baseline [--write] [opções]         registra os achados atuais como dívida conhecida
  lastro backlog [--write] [opções]          gera tickets P0-P3 a partir das lacunas
  lastro report [--out ARQUIVO] [--format md|html|csv] [--theme ARQUIVO.css]
                                             relatório legível: maturidade, achados, falta de prova e ASVS.
                                             Termina em .html? Gera HTML autocontido, sem scripts nem recursos
                                             externos. --theme aplica um CSS seu (só variáveis e estilos).
                                             Termina em .csv (ou --format csv)? Um controle por linha, para
                                             planilha, com proteção contra fórmula nas células.
                                             --redact termo1,termo2 troca esses termos por [omitido] em todo o
                                             relatório, para compartilhá-lo sem nomes de empresa ou produto.
  lastro adr [--json]                        decisões de arquitetura em .lastro/decisions: estado, quem decidiu e os
                                             controles ligados. A "aceita" vira prova parcial dos controles de desenho
  lastro adr novo "Título" --controls ID,ID [--threats TM-S-web] [--write]
                                             rascunho de decisão (status "proposta"). Sem --write, só mostra o texto
  lastro politica [--json]                   políticas estruturadas em .lastro/policies: modelos, estado e coerência
                                             com o código. Aprovada num PR por outra pessoa, vira prova parcial
  lastro politica novo ID [--write]          rascunho da política do controle, com o que o código já mostra.
                                             Sem --write, só mostra o texto; nunca sobrescreve
  lastro pr-open --title "Título" --body-file ARQ.md [--base main] [--head BRANCH]
                                             abre o PR da branch de trabalho pela API do GitHub (sem gh). Nunca a
                                             partir da branch principal; o merge é de uma pessoa. Token em
                                             LASTRO_GITHUB_TOKEN ou GITHUB_TOKEN, com Pull requests: write
  lastro pr-comment --file ARQ.md --repo DONO/NOME --pr N
                                             cria ou atualiza o comentário do LASTRO no PR (o gravado por
                                             check --pr-comment), pela API do GitHub. Token em GITHUB_TOKEN, com
                                             pull-requests: write. Usado pela Action
  lastro asvs [--level 1|2|3] [--state]      cobertura do ASVS 5.0 por capítulo (--state mostra o estado no projeto)
  lastro asvs verify --csv ARQUIVO           confere o mapa do kit contra o CSV oficial do ASVS
  lastro asvs sync --csv ARQUIVO [--write]   regenera catalog/asvs-map.json a partir do CSV oficial

Opções de check, baseline e backlog:
  --root DIR           pasta do projeto (padrão: a pasta atual)
  --url URL            também verifica a aplicação em execução (somente GET, ritmo controlado, teto de 120 requisições).
                       Prefira staging ou homologação.
  --delay MS           intervalo mínimo entre requisições à aplicação (padrão 150, mínimo 50)
  --active             liga sondas ativas (TRACE, OPTIONS com Origin falsa, JSON malformado).
                       Exige --url e --confirm-non-production, e é recusada contra a URL de produção do perfil.
  --auth               liga as sondas autenticadas (cookie de sessão, acesso por objeto entre duas contas, CSRF, logout).
                       Exige --url, --confirm-non-production e o bloco authProbes no perfil. As contas de teste vêm de
                       variáveis de ambiente; o perfil só guarda os nomes delas. Recusada contra a URL de produção.
  --confirm-non-production   confirma que o alvo é staging ou homologação sob seu controle
  --fresh              não usa a prova guardada das sondas (.lastro/probes.json). Sem esta opção, o que a execução
                       não mede (sem --url, --active ou --auth) usa a última medida, por até 30 dias, com a data à vista
  --no-save-probes     com --url, não grava a prova destas sondas em .lastro/probes.json
  --github             lê a configuração do repositório no GitHub (só GET em api.github.com): proteção da branch
                       padrão (CORE-014), aprovação de outra pessoa nos PRs mesclados (CORE-018) e alertas do
                       Dependabot críticos e altos abertos há mais de 30 dias (CORE-053). Token só de leitura em
                       LASTRO_GITHUB_TOKEN (sem ele, só repositório público). Passar vira prova parcial.
  --github-repo D/N    repositório no GitHub, quando o remoto origin do Git não diz
  --test-results ARQ   resultado JUnit dos testes do CI. Teste marcado com [LASTRO <ID>] de um controle manual,
                       com caso negativo e revisado no PR (com --github), prova o controle; o que falhou o derruba.
                       Veja docs/TESTE-COMO-PROVA.md.
  --audit-file ARQ     resultado de "npm audit --json" gerado por você (o kit não consulta a internet). Traz as
                       vulnerabilidades conhecidas das dependências (GHSA, CWE, CVSS) para a análise de risco.
  --allow-external-repos
                       permite ler, só leitura, os repositórios de .lastro/system.json que ficam FORA da pasta
                       analisada. Sem a opção, só repositórios dentro da pasta são lidos.
  --only ID,ID         limita a alguns controles
  --json               saída em JSON
  --out ARQUIVO        grava o relatório JSON
  --sarif ARQUIVO      (só check) grava os achados em SARIF 2.1.0, para a aba Security do GitHub (code scanning).
                       Achado sem arquivo aponta para .lastro/profile.json; risco aceito sai como supressão
  --pr-comment ARQ.md  (só check) grava o comentário do PR: o que é novo desde o baseline, a dívida, os riscos
                       aceitos e o que falta provar. Só informa; o portão continua sendo o código de saída
  --allow-incomplete   exit 0 quando o veredito for "incompleto"

Saída: 0 aprovado | 1 falha | 2 incompleto | 3 erro de uso ou configuração.`;

/** Opções de segurança das verificações HTTP, repassadas ao motor. */
function httpOptions(flags) {
  const opts = { url: flags.url, active: !!flags.active, auth: !!flags.auth, confirmNonProduction: !!flags['confirm-non-production'] };
  if (flags.delay !== undefined) opts.delayMs = Number(flags.delay);
  if (flags['audit-file'] && flags['audit-file'] !== true) opts.auditFile = flags['audit-file'];
  if (flags['test-results'] !== undefined) {
    if (flags['test-results'] === true) throw new ConfigError('--test-results exige o caminho do arquivo JUnit gerado pelo CI.');
    opts.testResults = flags['test-results'];
  }
  if (flags['allow-external-repos']) opts.allowExternalRepos = true;
  // Prova guardada das sondas (.lastro/probes.json): --fresh ignora a guardada; --no-save-probes não grava a de agora.
  if (flags.fresh) opts.reuseProbes = false;
  if (flags['no-save-probes']) opts.saveProbes = false;
  // Leitura do GitHub (só GET em api.github.com, token só de leitura em LASTRO_GITHUB_TOKEN).
  if (flags.github) opts.github = true;
  if (flags['github-repo'] && flags['github-repo'] !== true) opts.githubRepo = String(flags['github-repo']);
  return opts;
}

/** Aviso antes de qualquer requisição à aplicação. Vai para stderr para não sujar a saída em JSON. */
function printHttpNotice(root, flags) {
  if (flags.github) {
    const tok = process.env.LASTRO_GITHUB_TOKEN ? 'com o token de LASTRO_GITHUB_TOKEN (use um token só de leitura)' : 'sem token (só repositório público; defina LASTRO_GITHUB_TOKEN, só de leitura, para os privados)';
    console.error(`AVISO: leitura da configuração do repositório no GitHub (api.github.com), só GET, até 40 requisições, ${tok}. O token nunca é gravado nem mostrado.`);
  }
  if (!flags.url || flags.url === true) return;
  let origin = String(flags.url);
  try { origin = new URL(flags.url).origin; } catch (e) { /* o motor recusa URL inválida */ }
  let prod = null;
  try { prod = (loadProfile(root).urls || {}).production || null; } catch (e) { /* o motor reporta o perfil inválido */ }
  const lines = [`AVISO: verificação HTTP em ${origin}`];
  if (prod && new URL(prod).origin === origin) {
    lines.push('- O alvo é a URL de PRODUÇÃO do perfil. Só rodam sondas passivas (GET); as ativas são recusadas. Prefira o staging.');
  } else {
    lines.push('- Prefira o ambiente de staging ou de homologação. Evite apontar para produção sem necessidade.');
  }
  lines.push('- Modo passivo: requisições GET (cerca de 30), 1 a cada 150 ms por padrão, com teto de 120 no total.');
  if (flags.active) lines.push('- SONDAS ATIVAS LIGADAS (TRACE, OPTIONS com Origin falsa, JSON malformado). Use só em staging que você controla.');
  if (flags.auth) lines.push('- SONDAS AUTENTICADAS LIGADAS: entram com duas contas de TESTE (variáveis de ambiente nomeadas em authProbes), fazem login, logout e requisições de escrita nas rotas declaradas no perfil. Use só em staging ou local, com contas descartáveis.');
  if (flags.auth) {
    let idle = null;
    try { idle = ((loadProfile(root).authProbes || {}).idleTimeout || {}).seconds || null; } catch (e) { idle = null; }
    if (idle) lines.push(`- ESPERA POR INATIVIDADE (AUTH-024): a rodada vai parar cerca de ${Math.min(idle, 1800) + Math.max(5, Math.round(Math.min(idle, 1800) / 10))} s com a sessão da conta b sem uso, para ver se o servidor a encerra.`);
  }
  console.error(lines.join('\n'));
}

function profileTemplate(name) {
  const flags = {};
  for (const f of FLAGS) flags[f] = false;
  flags.aiCodingAgents = true;
  return { schemaVersion: 1, name, flags, paths: { health: '/health' } };
}

async function main(argv) {
  const { pos, flags } = parseArgs(argv);
  const cmd = pos[0];
  const root = path.resolve(flags.root || process.cwd());

  if (!cmd || cmd === 'help' || flags.help) {
    console.log(HELP);
    return 0;
  }

  if (cmd === 'catalog' && pos[1] === 'validate') {
    const cat = loadCatalog();
    const errors = validateCatalog(cat, new Set(registry.keys()));
    if (errors.length) {
      console.error(`Catálogo inválido (${errors.length} erro(s)):\n- ${errors.join('\n- ')}`);
      return 3;
    }
    console.log(`Catálogo ${cat.version} válido: ${cat.controls.length} controles, ${cat.lessons.length} lições, ${registry.size} verificações automáticas.`);
    return 0;
  }

  if (cmd === 'asvs') {
    const sub = pos[1];
    if (sub === 'sync' || sub === 'verify') {
      if (!flags.csv || flags.csv === true) {
        console.error(`Informe --csv ARQUIVO (CSV oficial do ASVS ${asvsLib.ASVS_VERSION}). O CSV não é versionado neste repositório.`);
        return 3;
      }
      let reqs;
      try {
        reqs = asvsLib.requirementsFromCsv(fs.readFileSync(path.resolve(flags.csv), 'utf8'));
      } catch (e) {
        console.error(`CSV inválido: ${e.message}`);
        return 3;
      }
      const loaded = asvsLib.loadAsvsMap(DEFAULT_CATALOG_DIR);
      if (sub === 'verify') {
        if (!loaded.ok) { console.error(loaded.error); return 3; }
        const errs = asvsLib.verifyMap(loaded.value, reqs);
        if (errs.length) {
          console.error(`Mapa diverge do CSV oficial (${errs.length}):\n- ${errs.slice(0, 30).join('\n- ')}`);
          return 3;
        }
        console.log(`Mapa confere com o CSV oficial: ${Object.keys(reqs).length} requisitos, níveis iguais.`);
        return 0;
      }
      const next = asvsLib.buildMap(reqs, loaded.ok ? loaded.value : null);
      const text = `${JSON.stringify(next, null, 2)}\n`;
      if (!flags.write) {
        console.log(`Mapa gerado com ${Object.keys(next.requirements).length} requisitos. Rode com --write para gravar catalog/asvs-map.json.`);
        return 0;
      }
      fs.writeFileSync(loaded.file, text);
      console.log(`Gravado ${loaded.file} (${Object.keys(next.requirements).length} requisitos).`);
      return 0;
    }
    if (sub !== undefined) {
      console.error(`Subcomando desconhecido: asvs ${sub}`);
      return 3;
    }
    const level = flags.level === undefined ? 2 : Number(flags.level);
    if (![1, 2, 3].includes(level)) {
      console.error('--level deve ser 1, 2 ou 3.');
      return 3;
    }
    const cat = loadCatalog();
    const errors = validateCatalog(cat, new Set(registry.keys()));
    if (errors.length) {
      console.error(`Catálogo inválido:\n- ${errors.slice(0, 15).join('\n- ')}`);
      return 3;
    }
    let states = null;
    if (flags.state) {
      printHttpNotice(root, flags);
      const rep = await runCheck({ root, ...httpOptions(flags) });
      states = new Map(rep.controls.map((c) => [c.id, c.state]));
    }
    const cov = asvsLib.coverage(cat.controls, cat.asvsMap, { level, states });
    if (flags.out) fs.writeFileSync(path.resolve(flags.out), `${JSON.stringify(cov, null, 2)}\n`);
    console.log(flags.json ? JSON.stringify(cov, null, 2) : asvsLib.formatCoverage(cov));
    return 0;
  }

  if (cmd === 'report') {
    // Formato e tema são validados antes de qualquer requisição à aplicação.
    const outFile = flags.out && flags.out !== true ? flags.out : null;
    const format = flags.format && flags.format !== true ? String(flags.format) : (outFile && /\.html?$/i.test(outFile) ? 'html' : outFile && /\.csv$/i.test(outFile) ? 'csv' : 'md');
    if (!['md', 'html', 'csv'].includes(format)) {
      console.error('--format deve ser md, html ou csv.');
      return 3;
    }
    let theme = null;
    if (flags.theme) {
      if (format !== 'html') {
        console.error('--theme só vale com --format html (ou com --out terminando em .html).');
        return 3;
      }
      let css;
      try {
        css = fs.readFileSync(path.resolve(String(flags.theme)), 'utf8');
      } catch (e) {
        console.error(`Não foi possível ler o tema: ${e.message}`);
        return 3;
      }
      const themeErrors = validateTheme(css);
      if (themeErrors.length) {
        console.error(`Tema recusado:\n- ${themeErrors.join('\n- ')}`);
        return 3;
      }
      theme = css;
    }
    let redact = null;
    if ('redact' in flags) {
      redact = typeof flags.redact === 'string' ? flags.redact.split(',').map((t) => t.trim()).filter(Boolean) : [];
      const redactErrors = validateRedactTerms(redact);
      if (redactErrors.length) {
        console.error(`--redact recusado:\n- ${redactErrors.join('\n- ')}`);
        return 3;
      }
    }
    printHttpNotice(root, flags);
    const rawReport = await runCheck({ root, ...httpOptions(flags) });
    const report = redact ? redactReport(rawReport, redact) : rawReport;
    const cat = loadCatalog();
    const states = new Map(report.controls.map((c) => [c.id, c.state]));
    const coverage = asvsLib.coverage(cat.controls, cat.asvsMap, { level: 2, states });
    const text = format === 'html' ? formatHtml(report, { coverage, theme })
      : format === 'csv' ? require('../src/dimensions').controlsCsv(report, { riskMap: cat.riskMap })
        : `${formatMarkdown(report, { coverage })}\n`;
    if (flags.out && flags.out !== true) {
      const file = path.resolve(flags.out);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
      console.log(`Relatório gravado em ${file}`);
    } else {
      console.log(text);
    }
    return 0;
  }

  if (cmd === 'app') {
    const name = flags.name && flags.name !== true ? String(flags.name) : null;
    if (!name) {
      console.error('Informe o nome da aplicação: lastro app --name "App X" [--root PASTA_DOS_REPOSITORIOS]');
      return 3;
    }
    const outFile = flags.out && flags.out !== true ? path.resolve(String(flags.out)) : null;
    const format = outFile && /\.html?$/i.test(outFile) ? 'html' : 'md';
    let theme = null;
    if (flags.theme) {
      if (format !== 'html' && !flags['out-dir']) { console.error('--theme só vale com saída em HTML.'); return 3; }
      try { theme = fs.readFileSync(path.resolve(String(flags.theme)), 'utf8'); } catch (e) { console.error(`Não foi possível ler o tema: ${e.message}`); return 3; }
      const te = validateTheme(theme);
      if (te.length) { console.error(`Tema recusado:\n- ${te.join('\n- ')}`); return 3; }
    }
    let redact = null;
    if ('redact' in flags) {
      redact = typeof flags.redact === 'string' ? flags.redact.split(',').map((t) => t.trim()).filter(Boolean) : [];
      const re = validateRedactTerms(redact);
      if (re.length) { console.error(`--redact recusado:\n- ${re.join('\n- ')}`); return 3; }
    }
    let system = null;
    if (flags.system && flags.system !== true) {
      try { system = JSON.parse(require('../src/util').stripBom(fs.readFileSync(path.resolve(String(flags.system)), 'utf8'))); } catch (e) { console.error(`system ilegível: ${e.message}`); return 3; }
    }
    const repos = flags.repos && flags.repos !== true ? String(flags.repos).split(',').map((s) => s.trim()).filter(Boolean) : null;
    const { group, reports } = await analyzeGroup({ dir: root, name, repos, match: flags.match && flags.match !== true ? String(flags.match) : null, system, allowExternal: !!flags['allow-external-repos'] });

    console.log(`Aplicação "${name}": ${group.totals.analyzed} repositório(s) analisado(s) em ${root}`);
    for (const r of group.repos) {
      console.log(`  ${r.name}: ${r.role}${r.fullstack ? ' (full stack)' : ''}, confiança ${r.confidence} | perfil ${r.profile} | ${r.error ? `ERRO ${r.error}` : `portão ${r.verdict}, risco confirmado ${r.confirmed.critical} crítico, ${r.confirmed.high} alto, ${r.confirmed.medium} médio`}`);
    }
    console.log(`Risco confirmado na aplicação: ${group.totals.confirmed.critical} crítico, ${group.totals.confirmed.high} alto, ${group.totals.confirmed.medium} médio, ${group.totals.confirmed.low} baixo | ameaças expostas: ${group.totals.threatsExposed} de ${group.totals.threats}`);
    for (const w of group.warnings.slice(0, 8)) console.log(`AVISO: ${w}`);
    if (group.warnings.length > 8) console.log(`... e mais ${group.warnings.length - 8} aviso(s) no relatório.`);

    if (flags['write-system'] && flags['write-system'] !== true) {
      const file = path.resolve(String(flags['write-system']));
      if (fs.existsSync(file)) { console.error(`${file} já existe: não sobrescrevo.`); return 3; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify(group.system, null, 2)}\n`);
      console.log(`Rascunho do system.json gravado em ${file}. Corrija os papéis e as ligações e rode de novo com --system.`);
    }
    const shown = redact ? redactReport(group, redact) : group;
    if (outFile) {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, format === 'html' ? formatGroupHtml(shown, { theme }) : formatGroupMarkdown(shown));
      console.log(`Relatório da aplicação gravado em ${outFile}`);
    } else if (!flags['out-dir']) {
      console.log('Use --out relatorio.html (ou .md) para gravar o relatório da aplicação.');
    }
    if (flags['out-dir'] && flags['out-dir'] !== true) {
      const dir = path.resolve(String(flags['out-dir']));
      fs.mkdirSync(dir, { recursive: true });
      for (const { name: repo, report } of reports) {
        const rep = redact ? redactReport(report, redact) : report;
        const states = new Map(rep.controls.map((c) => [c.id, c.state]));
        const cov = asvsLib.coverage(loadCatalog().controls, loadCatalog().asvsMap, { level: 2, states });
        const base = String(repo).replace(/[^A-Za-z0-9._-]+/g, '_');
        fs.writeFileSync(path.join(dir, `${base}.html`), formatHtml(rep, { coverage: cov, theme }));
      }
      console.log(`Relatórios por repositório gravados em ${dir}`);
    }
    return 0;
  }

  if (cmd === 'processo') {
    // O processo de desenvolvimento: o que o repositório mostra, o que o perfil declara, e o bloco para uma pessoa confirmar.
    const schema = require('../src/schema');
    const report = await runCheck({ root, saveProbes: false });
    const p = report.ssdlc && report.ssdlc.process;
    if (!p) { console.error('Sem dados de processo.'); return 3; }
    const detected = { 'ai-dlc': 'ai-dlc', assistido: 'assistido', 'sem-sinais': 'sem-ia' }[p.kind];
    console.log(`Processo no repositório: ${p.label}.`);
    console.log(`- Spec com requisitos e desenho (.kiro/specs): ${p.specs.length ? p.specs.join(', ') : 'nenhuma'}`);
    console.log(`- Arquivos de instrução de agente de IA: ${p.agentFiles}`);
    console.log(`- Mudanças de código dos últimos ${p.aidlc ? p.aidlc.days : 90} dias que passaram pela spec: ${p.aidlc ? (p.aidlc.recent ? `${p.aidlc.withSpec} de ${p.aidlc.recent}` : 'nenhuma mudança de código') : 'desconhecido (sem histórico do Git)'}`);
    console.log(`- Declarado no perfil: ${p.declared ? `${p.declared.kind}, por ${p.declared.by} em ${p.declared.at}` : 'nada'}${p.confirmed ? ' (confere com o repositório)' : ''}`);
    if (p.contradiction) console.log(`\nATENÇÃO: ${p.contradiction}`);
    const declare = flags.declare && flags.declare !== true ? String(flags.declare) : detected;
    const by = flags.by && flags.by !== true ? String(flags.by) : null;
    if (!schema.PROCESS_KINDS.includes(declare)) { console.error(`--declare: use ${schema.PROCESS_KINDS.join(', ')}.`); return 3; }
    const block = { declared: declare, confirmedBy: by || 'NOME DE QUEM CONFIRMA', confirmedAt: new Date().toISOString().slice(0, 10) };
    console.log('\nO que cada um quer dizer: ai-dlc = as mudanças passam por requisitos e desenho (spec) antes do código; assistido = usa agente de IA, sem spec; sem-ia = ninguém usa IA para escrever código (o kit não consegue provar isso: ele só vê o repositório).');
    console.log('Na dúvida, vale o mais exigente. Bloco para o perfil (.lastro/profile.json):\n');
    console.log(JSON.stringify({ process: block }, null, 2));
    if (!flags.write) { console.log('\nNada foi gravado. Uma pessoa confere e grava com --by "NOME" --write (e --declare, se for diferente do detectado).'); return 0; }
    if (!by) { console.error('--write exige --by com o nome de quem confirma.'); return 3; }
    const file = path.join(root, '.lastro', 'profile.json');
    const prof = loadProfile(root);
    const next = { ...prof, process: block };
    const errs = schema.validateProfile(next);
    if (errs.length) { console.error(`Perfil inválido: ${errs[0]}`); return 3; }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
    fs.renameSync(tmp, file);
    console.log(`\nGravado em .lastro/profile.json. O que muda: o dashboard mostra o processo como confirmado quando ele confere com o repositório. O que não muda: a conta usa o que o repositório mostra; declarar não sobe a nota.`);
    return 0;
  }

  if (cmd === 'atestar') {
    const AT = require('../src/attest');
    const id = String(pos[1] || '').toUpperCase();
    if (!/^[A-Z]+-\d{3}$/.test(id)) { console.error('Informe o controle: lastro atestar AUTH-027 --by "NOME" --ref "LINK" [--write]'); return 3; }
    const str = (k) => (flags[k] && flags[k] !== true ? String(flags[k]) : undefined);
    try {
      const status = AT.loadStatus(root);
      const plan = AT.planAttestation(loadCatalog(), status, {
        id, by: str('by'), ref: str('ref'), note: str('note'), days: str('days') === undefined ? undefined : Number(str('days')),
        na: !!flags.na, validatedBy: str('validated-by'), validationRef: str('validation-ref'), replace: !!flags.replace,
      });
      const title = { nova: 'Atestação nova', troca: 'Atestação trocada', validacao: 'Validação por outra pessoa' }[plan.mode];
      console.log(`${title} de ${id} (${plan.control.title}):\n`);
      console.log(JSON.stringify({ [id]: plan.entry }, null, 2));
      for (const w of plan.warnings) console.log(`\nATENÇÃO: ${w}`);
      if (!flags.write) {
        console.log(`\nNada foi gravado. Para gravar em ${AT.FILE}, rode de novo com --write. Depois:`);
      } else {
        console.log(`\nGravado em ${AT.writeStatus(root, plan.status)}. Próximos passos:`);
      }
      for (const s of AT.nextSteps(plan)) console.log(`- ${s}`);
      return 0;
    } catch (e) {
      if (e instanceof AT.AttestError) { console.error(e.message); return 3; }
      throw e;
    }
  }

  if (cmd === 'playbook') {
    const cat = loadCatalog();
    const scope = flags.scope && flags.scope !== true ? String(flags.scope) : null;
    if (scope && !scopeNames(cat).includes(scope)) { console.error(`Escopo desconhecido: ${scope}. Use ${scopeNames(cat).join('|')}.`); return 3; }
    const only = flags.only && flags.only !== true ? String(flags.only).split(',').map((s) => s.trim()).filter(Boolean) : null;
    const outFile = flags.out && flags.out !== true ? path.resolve(String(flags.out)) : null;
    const isHtml = outFile && /\.html?$/i.test(outFile);
    let theme = null;
    if (flags.theme) {
      if (!isHtml) { console.error('--theme só vale com --out terminando em .html.'); return 3; }
      try { theme = fs.readFileSync(path.resolve(String(flags.theme)), 'utf8'); } catch (e) { console.error(`Não foi possível ler o tema: ${e.message}`); return 3; }
      const te = validateTheme(theme);
      if (te.length) { console.error(`Tema recusado:\n- ${te.join('\n- ')}`); return 3; }
    }
    let redact = null;
    if ('redact' in flags) {
      redact = typeof flags.redact === 'string' ? flags.redact.split(',').map((t) => t.trim()).filter(Boolean) : [];
      const re = validateRedactTerms(redact);
      if (re.length) { console.error(`--redact recusado:\n- ${re.join('\n- ')}`); return 3; }
    }
    const raw = await runCheck({ root });
    const report = redact ? redactReport(raw, redact) : raw;
    const pb = buildPlaybook(report, cat, { only, scope, all: !!flags.all });
    console.log(`Playbook de "${report.profile.name}": ${pb.total} controle(s) manual(is) a testar (${pb.byKind.security || 0} de segurança, ${pb.byKind.practice || 0} de boa prática, ${pb.byKind.quality || 0} de qualidade).`);
    const text = isHtml ? formatPlaybookHtml(pb, { theme }) : formatPlaybookMarkdown(pb);
    if (outFile) {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, text);
      console.log(`Playbook gravado em ${outFile}`);
    } else console.log(text);
    return 0;
  }

  if (cmd === 'history') {
    const HIST = require('../src/history');
    printHttpNotice(root, flags);
    const report = await runCheck({ root, ...httpOptions(flags) });
    const snap = HIST.snapshot(report);
    const { items, warnings } = HIST.loadHistory(root);
    for (const w of warnings) console.error(`AVISO: ${w}`);
    const prev = items.length ? items[items.length - 1] : null;
    const d = HIST.diff(prev, snap);
    console.log(`Agora: portão ${report.verdict}, nota ${String(snap.grade).replace('.', ',')} de 10, provado ${snap.provenPct}%, falhando ${snap.failedPct}%, ${snap.summary.blocking} bloqueante(s). Histórico: ${items.length} registro(s).`);
    if (prev) console.log(`Desde ${prev.generatedAt.slice(0, 10)}: ${d.improved.length} controle(s) melhoraram, ${d.worsened.length} pioraram, ${d.added.length} entraram, ${d.removed.length} saíram.${d.worsened.length ? ` Pioraram: ${d.worsened.map((x) => x.id).join(', ')}.` : ''}`);
    if (!flags.write) { console.log(`Rode com --write para gravar o registro em ${HIST.DIR}/ (só números, IDs e estados; nada de caminho nem mensagem).`); return 0; }
    console.log(`Registro gravado em ${HIST.writeSnapshot(root, snap)}.`);
    return 0;
  }

  if (cmd === 'site') {
    const HIST = require('../src/history');
    const { buildSite, writeSite } = require('../src/site');
    const outDir = flags.out && flags.out !== true ? String(flags.out) : null;
    if (!outDir) { console.error('Informe a pasta do portal: lastro site --out PASTA (vazia, nova ou um portal gerado antes).'); return 3; }
    let theme = null;
    if (flags.theme) {
      try { theme = fs.readFileSync(path.resolve(String(flags.theme)), 'utf8'); } catch (e) { console.error(`Não foi possível ler o tema: ${e.message}`); return 3; }
      const te = validateTheme(theme);
      if (te.length) { console.error(`Tema recusado:\n- ${te.join('\n- ')}`); return 3; }
    }
    let redact = null;
    if ('redact' in flags) {
      redact = typeof flags.redact === 'string' ? flags.redact.split(',').map((t) => t.trim()).filter(Boolean) : [];
      const re = validateRedactTerms(redact);
      if (re.length) { console.error(`--redact recusado:\n- ${re.join('\n- ')}`); return 3; }
    }
    printHttpNotice(root, flags);
    const raw = await runCheck({ root, ...httpOptions(flags) });
    const report = redact ? redactReport(raw, redact) : raw;
    const { items, warnings } = HIST.loadHistory(root);
    for (const w of warnings) console.error(`AVISO: ${w}`);
    const history = redact ? items.map((s) => redactReport(s, redact)) : items;
    const current = HIST.snapshot(report);
    const cat = loadCatalog();
    const states = new Map(report.controls.map((c) => [c.id, c.state]));
    const coverage = asvsLib.coverage(cat.controls, cat.asvsMap, { level: 2, states });
    const playbook = buildPlaybook(report, cat, {});
    const { tickets } = loadTickets(root);
    const pages = buildSite({ report, history, current, playbook, tickets, coverage, theme, catalog: cat });
    let target;
    try { target = writeSite(outDir, pages); } catch (e) { console.error(e.message); return 3; }
    console.log(`Portal gravado em ${target} (${Object.keys(pages).length} páginas, sem script e sem servidor). Abra index.html no navegador.`);
    if (!items.length) console.log('Dica: grave o histórico a cada versão (lastro history --write) para o portal mostrar a evolução.');
    return 0;
  }

  if (cmd === 'fix') {
    const { runFix, FixError } = require('../src/fix');
    const { FIXABLE } = require('../src/fix/plan');
    const { formatResult, formatPrBody } = require('../src/fix/format');
    const { makeGitResolver } = require('../src/fix/resolve');
    const str = (k) => (flags[k] && flags[k] !== true ? String(flags[k]) : null);
    const only = str('only') ? str('only').split(',').map((s) => s.trim()).filter(Boolean) : null;
    const unknown = (only || []).filter((id) => !FIXABLE.includes(id));
    if (unknown.length) { console.error(`Sem correção automática para: ${unknown.join(', ')}. Corrigíveis: ${FIXABLE.join(', ')}.`); return 3; }
    if ((flags['run-tests'] || str('test-cmd')) && !flags.write) { console.error('--run-tests e --test-cmd só valem com --write.'); return 3; }
    if (str('test-cmd') && !flags['run-tests']) { console.error('--test-cmd exige --run-tests.'); return 3; }
    let commit = null;
    if (flags.commit) {
      if (!flags.write) { console.error('--commit só vale com --write.'); return 3; }
      if (!str('commit-name') || !/^[^<>\s@]+@[^<>\s@]+\.[^<>\s@]+$/.test(str('commit-email') || '')) { console.error('--commit exige --commit-name e --commit-email válidos (o git do repositório não é alterado).'); return 3; }
      commit = { name: str('commit-name'), email: str('commit-email') };
    }
    let prFile = null;
    if (str('pr-body')) {
      prFile = path.resolve(str('pr-body'));
      const rel = path.relative(root, prFile);
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) { console.error('--pr-body deve apontar para fora do repositório: a descrição do PR não deve ir para dentro dele.'); return 3; }
    }
    const codeowner = str('codeowner');
    if ('codeowner' in flags) {
      try { require('../src/fix/codeowners').checkOwner(codeowner); } catch (e) { console.error(e.message); return 3; }
    }
    if (flags['allow-network']) console.error('AVISO: --allow-network consulta o github.com (git ls-remote, repositórios públicos) para achar o SHA de cada tag de Action.');
    if (flags['run-tests']) console.error('AVISO: --run-tests EXECUTA o código deste repositório (o script de teste dele). Use só em repositório em que você confia.');
    let res;
    try {
      res = await runFix({ root, write: !!flags.write, only, allowNetwork: !!flags['allow-network'], resolve: flags['allow-network'] ? makeGitResolver() : null, runTests: !!flags['run-tests'], testCmd: str('test-cmd'), branch: str('branch'), commit, codeowner });
    } catch (e) {
      if (e instanceof FixError || e instanceof ConfigError) { console.error(e.message); return 3; }
      throw e;
    }
    console.log(formatResult(res));
    if (prFile) {
      fs.mkdirSync(path.dirname(prFile), { recursive: true });
      fs.writeFileSync(prFile, formatPrBody(res));
      console.log(`Descrição do PR gravada em ${prFile}. Abrir o PR é uma decisão sua: o LASTRO não faz push nem abre PR.`);
    }
    return res.rolledBack ? 1 : 0;
  }

  if (cmd === 'bench') {
    // Só roda código do próprio kit (fixtures/planted ou um manifesto que você aponta). Nada vai à rede além de 127.0.0.1.
    const only = flags.only && flags.only !== true ? String(flags.only).split(',').map((s) => s.trim()).filter(Boolean) : null;
    const manifestFile = flags.manifest && flags.manifest !== true ? path.resolve(String(flags.manifest)) : BENCH.DEFAULT_MANIFEST;
    let res;
    try {
      res = await BENCH.runBench({ manifestFile, only });
    } catch (e) {
      console.error(`bench: ${e.message}`);
      return 3;
    }
    if (flags.out && flags.out !== true) {
      const file = path.resolve(String(flags.out));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify(res, null, 2)}\n`);
    }
    console.log(flags.json ? JSON.stringify(res, null, 2) : BENCH.formatBench(res));
    return res.summary.regressed > 0 ? 1 : 0;
  }

  if (cmd === 'scope') {
    const cat = loadCatalog();
    const names = scopeNames(cat);
    const name = pos[1];
    if (!name || !names.includes(name)) {
      console.error(`Informe o escopo: lastro scope <${names.join('|')}>`);
      return 3;
    }
    const profile = loadProfile(root);
    const report = await runCheck({ root, only: scopeControlIds(cat, name) });
    console.log(formatScope(report, cat, name, profile.flags));
    return 0;
  }

  if (cmd === 'gaps') {
    // Só leitura: explica as lacunas e o caminho de prova de cada controle manual. Não muda estado nenhum.
    const PM = require('../src/proofmap');
    const report = await runCheck({ root });
    const g = PM.analyzeGaps(report);
    console.log(flags.json ? JSON.stringify(g, null, 2) : PM.formatGaps(g, { name: report.profile.name }));
    return 0;
  }

  if (cmd === 'limites') {
    // Só leitura: fase 7. O que o kit não mediu, o que se resolve hoje e o que o kit precisa evoluir.
    // Aceita as mesmas opções de execução do check (--url, --active, --auth), com as mesmas travas.
    const LIM = require('../src/limits');
    printHttpNotice(root, flags);
    const report = await runCheck({ root, ...httpOptions(flags) });
    const L = LIM.buildLimits(report);
    const text = flags.json ? `${JSON.stringify(L, null, 2)}\n` : LIM.formatLimits(report, L);
    if (flags.out && flags.out !== true) {
      const file = path.resolve(String(flags.out));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
      console.log(`Limites gravados em ${file}`);
    } else process.stdout.write(text);
    return 0;
  }

  if (cmd === 'fases') {
    // Só leitura: o mapa das fases do ciclo, com os comandos e as páginas de cada uma.
    const { formatPhases } = require('../src/phases');
    const text = formatPhases(pos[1] === undefined ? null : pos[1]);
    if (text === null) { console.error('Fase inexistente. Use um número de 0 a 8 (lastro fases).'); return 3; }
    console.log(text);
    return 0;
  }

  if (cmd === 'adapter') {
    if (pos[1] !== 'kiro') {
      console.error(`Informe o adaptador: lastro adapter <${ADAPTER_NAMES.join('|')}> [--write]`);
      return 3;
    }
    const r = installKiro(root, { write: !!flags.write });
    for (const n of r.created) console.log(`${flags.write ? 'criado' : 'seria criado'}: ${path.join(r.target, n)}`);
    for (const n of r.skipped) console.log(`já existe, mantido: ${path.join(r.target, n)}`);
    if (!flags.write && r.created.length) console.log('Rode com --write para criar os arquivos. Nenhum arquivo existente é sobrescrito.');
    // O hook lastro-stop acha o kit pela variável LASTRO_CLI (ou pelo pacote no projeto). Sem ela, ele não faz nada
    // e não avisa: diga como configurar, com o caminho deste kit. O caminho não é gravado em nenhum arquivo.
    const cliPath = path.resolve(__dirname, 'lastro.js');
    let viaPackage = false;
    try { require.resolve('lastro-framework/verifier/bin/lastro.js', { paths: [root] }); viaPackage = true; } catch (e) { viaPackage = false; }
    if (!process.env.LASTRO_CLI && !viaPackage) {
      console.log('\nATENÇÃO: o hook lastro-stop (roda o check quando o agente termina) precisa saber onde está o kit, e hoje não sabe.');
      console.log('Defina a variável de ambiente LASTRO_CLI para a sua conta (não vai para o repositório):');
      console.log(`  Windows (PowerShell): [Environment]::SetEnvironmentVariable('LASTRO_CLI', '${cliPath}', 'User')`);
      console.log(`  macOS e Linux: export LASTRO_CLI="${cliPath}" no ~/.bashrc ou ~/.zshrc`);
      console.log('Depois, reabra o Kiro. Sem ela, o hook sai sem fazer nada: ele lembra, não é o portão (o portão é o check no CI).');
    }
    return 0;
  }

  if (cmd === 'threat-model') {
    // Só leitura do repositório: nada é executado nem acessado pela rede. Grava apenas com --write.
    const raw = TM.loadFile(root);
    let persisted = null;
    if (raw) {
      if (!raw.ok) { console.error(`${TM.FILE} ilegível (${raw.error}). Corrija ou remova antes de continuar.`); return 3; }
      const errs = TM.validateModel(raw.value);
      if (errs.length) { console.error(`${TM.FILE} inválido:\n- ${errs.slice(0, 10).join('\n- ')}`); return 3; }
      persisted = raw.value;
    }
    const report = await runCheck({ root, allowExternalRepos: !!flags['allow-external-repos'] });
    const t = report.threatModel;
    console.log(`Modelo de ameaças de "${report.profile.name}": ${t.counts.threats} ameaça(s) (${t.counts.exposed} exposta(s), ${t.counts.unproven} sem prova, ${t.counts.mitigated} mitigada(s)), ${t.counts.pending} sem decisão.`);
    console.log(`Descoberta: ${t.discovery.routes.total} rota(s), ${t.discovery.routes.byAuth['nao-vista']} sem autenticação vista; armazenamento: ${t.discovery.stores.join(', ') || 'nenhum encontrado'}; tempo real: ${t.discovery.realtime.join(', ') || 'não'}; uploads: ${t.discovery.uploads.join(', ') || 'não'}; LLM: ${(t.discovery.llm || []).join(', ') || 'não'}.`);
    for (const h of t.discovery.dataHints.filter((x) => x.sensitive)) console.log(`ATENÇÃO: indício de ${h.name} em ${h.files.slice(0, 2).join(', ')}. Confirme e, se for o caso, declare context.sensitiveData no perfil.`);
    // Com --write, grava primeiro: o Markdown de --out descreve o modelo já gravado, e não um rascunho.
    if (flags.write) {
      const content = TM.serialize(t, persisted, new Date());
      const bad = TM.validateModel(content);
      if (bad.length) { console.error(`Erro interno ao montar o modelo:\n- ${bad.slice(0, 5).join('\n- ')}`); return 3; }
      TM.writeModel(root, content);
      t.persisted = true;
      console.log(`Gravado ${TM.FILE} com ${content.threats.length} ameaça(s). As decisões já existentes foram preservadas.`);
    }
    if (flags.out && flags.out !== true) {
      const file = path.resolve(flags.out);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${threatMarkdown(report).join('\n')}\n`);
      console.log(`Modelo de ameaças em Markdown gravado em ${file}`);
    }
    if (!flags.write) console.log(t.persisted ? `Modelo em ${TM.FILE}. Rode com --write para acrescentar ameaças novas (as decisões são preservadas).` : `Rascunho não gravado. Rode com --write para criar ${TM.FILE}; depois decida cada ameaça (mitigate, accept ou not_applicable) e registre reviewedBy e reviewedAt.`);
    return 0;
  }

  if (cmd === 'init') {
    const dir = path.join(root, '.lastro');
    const file = path.join(dir, 'profile.json');
    if (fs.existsSync(file) && !flags.force) {
      console.error('.lastro/profile.json já existe (use --force para sobrescrever).');
      return 3;
    }
    fs.mkdirSync(dir, { recursive: true });
    // Por padrão o perfil sai derivado do código (rascunho para revisar); --blank mantém o modelo antigo, tudo desligado.
    if (flags.blank) {
      fs.writeFileSync(file, `${JSON.stringify(profileTemplate(path.basename(root)), null, 2)}\n`);
      console.log('Criado .lastro/profile.json em branco. Edite os "flags" para descrever a aplicação (ex.: webApp, hasAuth, uploads).');
    } else {
      const { deriveProfile, formatDerived } = require('../src/init');
      const d = deriveProfile(root);
      fs.writeFileSync(file, `${JSON.stringify(d.profile, null, 2)}\n`);
      console.log(`Criado .lastro/profile.json.\n${formatDerived(d)}`);
    }
    console.log('Controles só se aplicam quando o perfil os ativa; um perfil honesto é a base de tudo.');
    return 0;
  }

  if (cmd === 'adr') {
    // Decisões de arquitetura (.lastro/decisions). Só lê, ou grava um RASCUNHO ("proposta") com --write.
    const ADR = require('../src/adr');
    const cat = loadCatalog();
    const catalogIds = new Set(cat.controls.map((c) => c.id));
    const loaded = ADR.loadAdrs(root, { catalogIds });
    if (pos[1] === undefined) { console.log(flags.json ? JSON.stringify(loaded, null, 2) : ADR.formatAdrs(loaded)); return 0; }
    if (pos[1] !== 'novo') { console.error(`Subcomando desconhecido: adr ${pos[1]}. Use "lastro adr" ou "lastro adr novo \"Título\" --controls ID,ID".`); return 3; }
    const title = pos[2] ? String(pos[2]).trim() : '';
    const controls = flags.controls && flags.controls !== true ? String(flags.controls).split(',').map((s) => s.trim()).filter(Boolean) : [];
    const threats = flags.threats && flags.threats !== true ? String(flags.threats).split(',').map((s) => s.trim()).filter(Boolean) : [];
    if (title.length < 3) { console.error('Informe o título: lastro adr novo "Sessão no servidor" --controls AUTH-003,AUTH-022'); return 3; }
    const bad = controls.filter((c) => !catalogIds.has(c));
    if (!controls.length || bad.length) { console.error(bad.length ? `Controle(s) fora do catálogo: ${bad.join(', ')}` : 'Informe os controles que a decisão atende: --controls AUTH-003,AUTH-022'); return 3; }
    const id = ADR.nextId(loaded.items);
    const today = nowIso().slice(0, 10);
    const text = ADR.draftAdr({ id, title, controls, threats, today });
    const errs = ADR.validateAdr(ADR.parseAdr(text), { file: `${id}-x.md`, catalogIds });
    if (errs.length) { console.error(`Rascunho inválido:\n- ${errs.join('\n- ')}`); return 3; }
    const rel = `${ADR.DIR}/${id}-${ADR.slug(title)}.md`;
    if (!flags.write) {
      console.log(`Rascunho de ${rel} (rode com --write para gravar):\n\n${text}`);
      return 0;
    }
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { fs.writeFileSync(file, text, { flag: 'wx' }); } catch (e) { console.error(`${rel} já existe: não sobrescrevo.`); return 3; }
    console.log(`Rascunho gravado em ${rel}, com status "proposta". Preencha o texto, e quem decidir muda para "aceita" e põe o nome em decidiuPor, no PR.`);
    return 0;
  }

  if (cmd === 'politica') {
    // Políticas estruturadas (.lastro/policies). Só lê, ou grava um RASCUNHO com --write (nunca sobrescreve).
    const POL = require('../src/policy');
    const U = require('../src/util');
    const files = U.listFiles(root);
    const set = new Set(files);
    const cache = new Map();
    const repo = { files, has: (rel) => set.has(rel), read: (rel) => { if (!cache.has(rel)) cache.set(rel, U.readText(root, rel)); return cache.get(rel); } };
    // As rotas de entrada do código (AUTH-015): a mesma descoberta do check. Se ela falhar, a política fica sem essa conferência.
    try { repo.routes = (require('../src/discover').discover({ ...repo, root, excludePrefixes: [] }).routes || {}).authEvents || []; } catch (e) { repo.routes = []; }
    const loaded = POL.loadPolicies(root, { repo });
    if (pos[1] === undefined) { console.log(flags.json ? JSON.stringify(loaded, null, 2) : POL.formatPolicies(loaded)); return 0; }
    if (pos[1] !== 'novo') { console.error(`Subcomando desconhecido: politica ${pos[1]}. Use "lastro politica" ou "lastro politica novo CORE-023".`); return 3; }
    const id = String(pos[2] || '').trim().toUpperCase();
    if (!POL.TEMPLATES[id]) { console.error(`Sem modelo de política para "${id.slice(0, 20)}". Modelos: ${Object.keys(POL.TEMPLATES).join(', ')}.`); return 3; }
    const text = `${JSON.stringify(POL.draftPolicy(id, repo, nowIso().slice(0, 10)), null, 2)}\n`;
    const rel = `${POL.DIR}/${id}.json`;
    if (!flags.write) { console.log(`Rascunho de ${rel} (rode com --write para gravar):\n\n${text}`); return 0; }
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { fs.writeFileSync(file, text, { flag: 'wx' }); } catch (e) { console.error(`${rel} já existe: não sobrescrevo.`); return 3; }
    console.log(`Rascunho gravado em ${rel}. Troque cada ${POL.MARKER} pelo que vale nesta aplicação e confira o que o kit tirou do código. A política conta depois que outra pessoa aprova o PR (lastro check --github).`);
    return 0;
  }

  if (cmd === 'pr-open') {
    // Abre o PR da branch atual (ou --head) pela API do GitHub. O hook lastro-publish pede a confirmação da pessoa.
    const { openPr } = require('../src/propen');
    const { repoFromGit } = require('../src/github');
    const { execFileSync } = require('node:child_process');
    const str = (k) => (flags[k] && flags[k] !== true ? String(flags[k]) : null);
    const file = str('body-file');
    const title = str('title');
    if (!file || !title) { console.error('Uso: lastro pr-open --title "Título" --body-file descricao.md [--base main] [--head branch] [--repo dono/nome] (token em LASTRO_GITHUB_TOKEN ou GITHUB_TOKEN)'); return 3; }
    let body;
    try { body = fs.readFileSync(path.resolve(file), 'utf8'); } catch (e) { console.error(`Não foi possível ler ${file}.`); return 3; }
    let head = str('head');
    if (!head) { try { head = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch (e) { head = null; } }
    const repo = str('repo') || repoFromGit(root);
    try {
      const pr = await openPr({ repo, head, base: str('base') || 'main', title, body, token: process.env.LASTRO_GITHUB_TOKEN || process.env.GITHUB_TOKEN || null });
      console.log(`${pr.existed ? 'PR já aberto' : 'PR aberto'}: #${pr.number} ${pr.url}`);
      console.log('Quem aceita o PR é uma pessoa, no GitHub, depois do CI verde e da revisão.');
      return 0;
    } catch (e) {
      console.error(`PR não aberto: ${e.message}`);
      return 3;
    }
  }

  if (cmd === 'pr-comment') {
    // Envia (cria ou atualiza) o comentário gravado por "check --pr-comment". Token só em GITHUB_TOKEN; nunca é mostrado.
    const { postPrComment } = require('../src/prcomment');
    const file = flags.file && flags.file !== true ? path.resolve(String(flags.file)) : null;
    const repo = flags.repo && flags.repo !== true ? String(flags.repo) : null;
    const pr = flags.pr && flags.pr !== true ? String(flags.pr) : null;
    if (!file || !repo || !pr) { console.error('Uso: lastro pr-comment --file comentario.md --repo dono/nome --pr N (token em GITHUB_TOKEN)'); return 3; }
    let body;
    try { body = fs.readFileSync(file, 'utf8'); } catch (e) { console.error(`Não foi possível ler ${file}.`); return 3; }
    try {
      const r = await postPrComment({ repo, pr, body, token: process.env.GITHUB_TOKEN || '' });
      console.log(`Comentário do LASTRO ${r.action === 'updated' ? 'atualizado' : 'criado'} no PR #${pr}.`);
      return 0;
    } catch (e) {
      console.error(`Comentário não enviado: ${e.message}`);
      return 3;
    }
  }

  if (['check', 'baseline', 'backlog'].includes(cmd)) {
    const only = flags.only ? String(flags.only).split(',').map((s) => s.trim()).filter(Boolean) : null;
    // Validado antes de qualquer requisição à aplicação.
    for (const opt of ['sarif', 'pr-comment']) {
      if (opt in flags && (cmd !== 'check' || !flags[opt] || flags[opt] === true || String(flags[opt]).startsWith('--'))) {
        console.error(cmd !== 'check' ? `--${opt} só vale com lastro check.` : `Informe o arquivo: --${opt} ${opt === 'sarif' ? 'lastro.sarif' : 'comentario.md'}`);
        return 3;
      }
    }
    printHttpNotice(root, flags);
    const report = await runCheck({ root, ...httpOptions(flags), only });

    if (cmd === 'check') {
      if (flags.out) fs.writeFileSync(path.resolve(flags.out), `${JSON.stringify(report, null, 2)}\n`);
      if ('sarif' in flags) {
        const file = path.resolve(String(flags.sarif));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${JSON.stringify(require('../src/sarif').toSarif(report), null, 2)}\n`);
        console.error(`SARIF gravado em ${file}`);
      }
      if ('pr-comment' in flags) {
        const file = path.resolve(String(flags['pr-comment']));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, require('../src/prcomment').formatPrComment(report));
        console.error(`Comentário do PR gravado em ${file}`);
      }
      console.log(flags.json ? JSON.stringify(report, null, 2) : formatReport(report));
      if (report.verdict === 'fail') return 1;
      if (report.verdict === 'incomplete') return flags['allow-incomplete'] ? 0 : 2;
      return 0;
    }

    if (cmd === 'baseline') {
      const fps = [...new Set(report.controls.filter((c) => c.state === 'failed').flatMap((c) => c.findings.filter((f) => !f.accepted).map((f) => f.fingerprint)))];
      if (!flags.write) {
        console.log(`${fps.length} achado(s) entrariam no baseline. Rode com --write para gravar .lastro/baseline.json.`);
        console.log('O baseline registra dívida conhecida: o portão passa a bloquear só achados NOVOS. Revise antes de gravar.');
        return 0;
      }
      const dir = path.join(root, '.lastro');
      fs.mkdirSync(dir, { recursive: true });
      const body = { schemaVersion: 1, generatedAt: nowIso(), fingerprints: fps.sort(), note: 'Dívida conhecida. Cada item deve virar ticket em .lastro/backlog ou risco aceito com validade.' };
      fs.writeFileSync(path.join(dir, 'baseline.json'), `${JSON.stringify(body, null, 2)}\n`);
      console.log(`Baseline gravado com ${fps.length} achado(s).`);
      return 0;
    }

    // backlog
    const profile = loadProfile(root);
    const { tickets, errors } = loadTickets(root);
    if (errors.length) {
      console.error(`Tickets inválidos em .lastro/backlog:\n- ${errors.join('\n- ')}`);
      return 3;
    }
    const planned = planBacklog(report, profile, tickets);
    if (planned.length === 0) {
      console.log('Nenhuma lacuna nova: todo controle falho ou não verificado já tem ticket aberto, ou não há lacunas.');
      return 0;
    }
    for (const t of planned) console.log(`${t.id} ${t.priority} [${t.control}] ${t.type === 'fix' ? 'corrigir' : 'verificar'}: ${t.title.replace(/^[^:]+: /, '')}`);
    if (!flags.write) {
      console.log(`\n${planned.length} ticket(s) planejado(s). Rode com --write para criar os arquivos em .lastro/backlog.`);
      return 0;
    }
    writeTickets(root, planned);
    console.log(`\n${planned.length} ticket(s) criado(s) em .lastro/backlog.`);
    return 0;
  }

  console.error(`Comando desconhecido: ${cmd}\n`);
  console.error(HELP);
  return 3;
}

main(process.argv.slice(2))
  .then((code) => { process.exitCode = code; })
  .catch((e) => {
    if (e instanceof ConfigError) console.error(`Erro de configuração: ${e.message}`);
    else console.error(`Erro inesperado: ${e && e.message ? e.message : e}`);
    process.exitCode = 3;
  });
