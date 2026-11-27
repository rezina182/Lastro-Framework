'use strict';

// Modelos das correções determinísticas que não são de workflow: o bloco do .gitignore (CORE-001) e a configuração do
// Dependabot (CORE-005). Só texto montado a partir de uma lista fechada; nada vem do conteúdo do repositório, e os
// diretórios entram só se forem caminhos simples (letras, números, ponto, hífen, sublinhado e barra).

const path = require('node:path');

const GITIGNORE_MARK = '# LASTRO (CORE-001)';

const GITIGNORE_BLOCK = [
  `${GITIGNORE_MARK}: arquivos de ambiente e chaves privadas nunca vão para o repositório.`,
  '# Mantenha um .env.example, sem valores, para documentar as variáveis.',
  '.env',
  '.env.*',
  '!.env.example',
  '!.env.sample',
  '!.env.template',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  'id_rsa',
  'id_ed25519',
  '',
].join('\n');

const SKIP = /(^|\/)(node_modules|vendor|dist|build|coverage|\.venv|venv|\.git)\//;
const SIMPLE_DIR = /^\/[\w./@-]*$/;
// Ecossistemas em que a atualização menor e a correção podem vir agrupadas num PR só. Nos demais (Docker), cada
// atualização abre o seu PR, o que já mantém as maiores separadas.
const GROUPED = new Set(['npm', 'pip', 'gomod', 'cargo', 'github-actions']);

/** Entradas { eco, dir } do Dependabot, pelos arquivos que o repositório tem. Até 12, sem repetir. */
function dependabotEntries(files) {
  const entries = [];
  const seen = new Set();
  const add = (eco, dirPath) => {
    const dir = dirPath === '.' || dirPath === '' ? '/' : `/${dirPath}`;
    const key = `${eco}:${dir}`;
    if (seen.has(key) || entries.length >= 12 || !SIMPLE_DIR.test(dir)) return;
    seen.add(key);
    entries.push({ eco, dir });
  };
  for (const f of files.filter((x) => !SKIP.test(x) && x.split('/').length <= 4)) {
    const dir = path.posix.dirname(f);
    const base = path.posix.basename(f);
    if (base === 'package.json') add('npm', dir);
    else if (/^requirements[\w.-]*\.txt$/.test(base) || base === 'pyproject.toml' || base === 'Pipfile') add('pip', dir);
    else if (base === 'Dockerfile' || /^Dockerfile\.[\w-]+$/.test(base)) add('docker', dir);
    else if (base === 'go.mod') add('gomod', dir);
    else if (base === 'Cargo.toml') add('cargo', dir);
  }
  if (files.some((f) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f))) add('github-actions', '.');
  return entries;
}

/** Texto do .github/dependabot.yml, ou null quando nenhum gerenciador de pacotes é reconhecido. */
function dependabotConfig(files) {
  const entries = dependabotEntries(files);
  if (!entries.length) return null;
  const out = ['# Gerado pelo LASTRO (CORE-005). Revise os diretórios e o intervalo antes de aceitar.', '# Atualizações menores e correções vêm agrupadas; cada atualização maior abre o seu próprio PR.', 'version: 2', 'updates:'];
  for (const e of entries) {
    out.push(`  - package-ecosystem: "${e.eco}"`, `    directory: "${e.dir}"`, '    schedule:', '      interval: "weekly"');
    if (GROUPED.has(e.eco)) out.push('    groups:', '      menores-e-correcoes:', '        update-types:', '          - "minor"', '          - "patch"');
  }
  return { text: `${out.join('\n')}\n`, entries };
}

module.exports = { GITIGNORE_BLOCK, GITIGNORE_MARK, dependabotConfig, dependabotEntries };
