'use strict';

// A Action reutilizável (action.yml na raiz) segue as regras que o próprio kit cobra dos workflows:
// Action fixada por SHA, nenhum valor de entrada colado no script e o portão aplicado no fim, falhando fechado.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '..', '..', 'action.yml');
const read = () => fs.readFileSync(FILE, 'utf8').replace(/\r\n/g, '\n');

/** Blocos "run: |" do YAML: o texto de cada script, pelo recuo. */
function runBlocks(text) {
  const lines = text.split(/\r?\n/);
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (!/^[|>]/.test(m[2])) { blocks.push(m[2]); continue; }
    const indent = m[1].length;
    const body = [];
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j];
      if (l.trim() && l.length - l.trimStart().length <= indent) break;
      body.push(l);
    }
    blocks.push(body.join('\n'));
  }
  return blocks;
}

/** Valores de "uses:" do arquivo. */
const usesOf = (text) => [...text.matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm)].map((m) => ({ ref: m[1], rest: m[2] }));

test('action.yml: composite, com as entradas e saídas documentadas', () => {
  const t = read();
  assert.match(t, /^\s+using:\s*composite\s*$/m);
  for (const input of ['root', 'sarif', 'upload-sarif', 'allow-incomplete', 'category', 'node-version', 'pr-comment', 'token', 'portal', 'portal-redact', 'portal-retention-days', 'test-results', 'review-check']) assert.match(t, new RegExp(`^  ${input}:\\n    description:`, 'm'), input);
  for (const output of ['verdict', 'exit-code', 'sarif', 'comment', 'portal']) assert.match(t, new RegExp(`^  ${output}:\\n    description:`, 'm'), output);
  assert.match(t, /allow-incomplete:\n(?:.*\n){2}\s+default: 'false'/, 'por padrão, incompleto falha o job');
});

test('action.yml: toda Action usada está fixada por SHA de 40 caracteres, com a versão em comentário', () => {
  const t = read();
  const uses = usesOf(t);
  assert.ok(uses.length >= 2);
  for (const u of uses) {
    assert.match(u.ref, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `não fixada por SHA: ${u.ref}`);
    assert.match(u.rest, /#\s*v\d+\.\d+\.\d+/, `sem versão em comentário: ${u.ref}`);
  }
  assert.ok(uses.some((u) => u.ref.startsWith('github/codeql-action/upload-sarif@')), 'envia o SARIF pela Action oficial');
});

test('action.yml: nenhum ${{ }} dentro de script (as entradas passam por variável de ambiente)', () => {
  const t = read();
  const blocks = runBlocks(t);
  assert.ok(blocks.length >= 2);
  for (const b of blocks) assert.ok(!b.includes('${{'), `expressão dentro do script:\n${b}`);
  // O detector pega o caso ruim.
  assert.ok(runBlocks('steps:\n  - run: |\n      echo "${{ inputs.root }}"\n').some((b) => b.includes('${{')));
  assert.ok(runBlocks('steps:\n  - run: echo ${{ github.event.issue.title }}\n').some((b) => b.includes('${{')));
});

test('action.yml: o portão roda sempre, por último, e falha fechado sem código de saída', () => {
  const t = read();
  const blocks = runBlocks(t);
  const gate = blocks[blocks.length - 1];
  assert.match(t, /- name: Portão do LASTRO\n\s+if: \$\{\{ always\(\) \}\}/);
  assert.match(gate, /\*\) exit 3 ;;/, 'código ausente ou desconhecido vira erro');
  assert.match(gate, /0\) exit 0 ;;/);
  // A validação das entradas booleanas recusa valor fora de true/false.
  assert.match(blocks[0], /true\|false\) ;;/);
  // O SARIF só sobe se o check rodou nesta execução.
  assert.match(blocks[0], /"\$code" -le 2/);
  assert.ok(t.indexOf('upload-sarif@') < t.indexOf('Portão do LASTRO'), 'o envio vem antes do portão, para o painel receber os achados mesmo quando o portão falha');
  assert.ok(!/pull_request_target|write-all/.test(t));
  // Comentário no PR: desligado por padrão, só em pull_request, e falhar no envio não derruba o job.
  assert.match(t, /pr-comment:\n(?:.*\n){2}\s+default: 'false'/);
  assert.match(t, /inputs\.pr-comment == 'true' && github\.event_name == 'pull_request'/);
  assert.match(t, /if ! node .*pr-comment/);
  assert.ok(t.indexOf('Comentário no PR') < t.indexOf('Portão do LASTRO'));
  // Portal: desligado por padrão, não roda quando o check deu erro, prazo validado e falha só avisa.
  assert.match(t, /portal:\n(?:.*\n){2}\s+default: 'false'/);
  assert.match(t, /inputs\.portal == 'true' && steps\.check\.outputs\.verdict != 'error'/);
  const portal = blocks.find((b) => b.includes('site --root'));
  assert.ok(portal, 'o passo do portal chama lastro site');
  assert.match(portal, /\*\[!0-9\]\*\) echo "::error::portal-retention-days/);
  assert.match(portal, /-gt 90/);
  assert.match(portal, /::warning::LASTRO: o portal não foi gerado/);
  assert.match(t, /name: lastro-portal\n\s+path: \$\{\{ steps\.portal\.outputs\.dir \}\}/);
  // Entrada inválida do portal falha o job, como as outras: o check valida antes de rodar.
  assert.match(blocks[0], /"portal=\$LASTRO_PORTAL"/);
  assert.match(blocks[0], /Entrada portal-retention-days deve ser um número de 1 a 90/);
});
