#!/usr/bin/env node
'use strict';

// Hook do Kiro (PreToolUse, ferramenta de terminal): controla os comandos que PUBLICAM vindos do agente.
//
//  - PERGUNTA (a pessoa aprova ou recusa no Kiro): o push de UMA branch de trabalho, pelo nome, sem force, e a
//    abertura do PR (lastro pr-open ou gh pr create). Assim o agente sobe a branch e abre o PR quando a pessoa deixa,
//    e quem aceita o PR é a pessoa, no GitHub.
//  - BLOQUEIA: push para a branch principal (main, master, develop, release, produção), push sem branch explícita,
//    force push, apagar branch, --all, --mirror, --tags, comando de push encadeado com outros, merge, aprovação ou
//    "ready" de PR, release e publicação de pacote.
//
// Formato do Kiro: saída 0 com {"hookSpecificOutput":{"permissionDecision":"ask",...}} pede confirmação; saída 2
// bloqueia, com o motivo em stderr. Sem dependências e sem rede. Entrada que não é JSON ainda é conferida como texto.
// Se este script falhar, o Kiro segue: a trava de verdade é a proteção de branch do repositório (AG-009, conferida
// pelo lastro check --github), e a regra também está no steering e nas permissões do agente LASTRO.

const BLOCK = [
  { re: /\bgh\s+pr\s+(merge|review|ready)\b/i, what: 'merge, aprovação ou "ready" de PR' },
  { re: /\bgh\s+release\s+create\b/i, what: 'gh release create' },
  { re: /\bgh\s+api\b[^\n]*\b(merges|releases|pulls\/\d+\/(merge|reviews))\b/i, what: 'gh api (merge, aprovação ou release)' },
  { re: /\bgh\s+api\b[^\n]*\bpulls\b/i, what: 'gh api pulls (use lastro pr-open)' },
  { re: /\b(npm|pnpm|yarn)\s+publish\b/i, what: 'publicação de pacote' },
];
// "git push", inclusive com opções globais antes (git -c x=y push, git -C dir push); "git stash push" não publica.
const PUSH = /\bgit\s+(?:(?:-c|-C)\s+\S+\s+|--?[\w-]+(?:=\S+)?\s+)*push\b/i;
const PR_OPEN = /\b(?:lastro(?:\.js)?["']?\s+pr-open\b|gh\s+pr\s+create\b)/i;
// Branch principal ou de entrega: nunca recebe push do agente.
const PROTECTED = /^(?:HEAD|main|master|develop|development|trunk|prod|production|producao|produção|release(?:[/-].*)?|stable|gh-pages)$/i;
const BRANCH = /^[A-Za-z0-9][\w./-]{0,120}$/;
const CHAINED = /&&|\|\||[;|`\n]|\$\(/;

/** Decide o push: { ask: branch } ou { block: motivo }. Só "git push [-u|--set-upstream] origin <branch>". */
function pushDecision(cmd) {
  const c = cmd.trim();
  if (CHAINED.test(c)) return { block: 'push encadeado com outros comandos: rode o push sozinho, para a confirmação mostrar só ele' };
  const m = /^git\s+(?:(?:-c|-C)\s+\S+\s+)*push\s+(.*)$/i.exec(c);
  if (!m) return { block: 'push sem o formato "git push origin <branch>"' };
  const args = m[1].trim().split(/\s+/).filter(Boolean);
  const opts = args.filter((a) => a.startsWith('-'));
  const pos = args.filter((a) => !a.startsWith('-'));
  if (opts.some((o) => !/^(?:-u|--set-upstream)$/.test(o))) return { block: `opção não permitida no push do agente (${opts.find((o) => !/^(?:-u|--set-upstream)$/.test(o))}): force, delete, --all, --mirror e --tags nunca` };
  if (pos.length !== 2) return { block: 'push sem remoto e branch explícitos (use "git push origin <branch>")' };
  const [remote, refspec] = pos;
  if (!/^[\w.-]{1,40}$/.test(remote)) return { block: 'remoto inválido' };
  if (refspec.startsWith(':') || refspec.startsWith('+')) return { block: 'apagar branch ou forçar o push nunca' };
  const parts = refspec.split(':');
  if (parts.length > 2) return { block: 'refspec inválido' };
  const dest = (parts[1] || parts[0]).replace(/^refs\/heads\//, '');
  if (!BRANCH.test(dest) || dest.includes('..')) return { block: 'nome de branch inválido' };
  if (PROTECTED.test(dest)) return { block: `push direto na branch ${dest}: ela só muda por PR aprovado por uma pessoa` };
  return { ask: dest, remote };
}

/** Decide o comando: { block }, { ask, reason } ou null (deixa passar). */
function decide(cmd) {
  const hit = BLOCK.find((p) => p.re.test(cmd));
  if (hit) return { block: `o agente não publica (${hit.what}). Quem aceita o PR é uma pessoa, no GitHub` };
  if (PUSH.test(cmd)) {
    const d = pushDecision(cmd);
    if (d.block) return { block: `o agente não faz este push: ${d.block}` };
    return { ask: `LASTRO: o agente quer publicar a branch "${d.ask}" em ${d.remote}. Revise o diff e a descrição do PR e confirme. A branch principal continua só mudando por PR aprovado por uma pessoa.` };
  }
  if (PR_OPEN.test(cmd)) {
    if (CHAINED.test(cmd.trim())) return { block: 'o agente não abre PR encadeado com outros comandos: rode a abertura do PR sozinha' };
    return { ask: 'LASTRO: o agente quer abrir um PR. Confira o título, a branch e a descrição e confirme. O merge continua sendo seu, no GitHub.' };
  }
  return null;
}

function commandOf(input) {
  try {
    const j = JSON.parse(input);
    const ti = j && j.tool_input;
    if (ti && typeof ti === 'object') return [ti.command, ti.cmd, ti.script].filter((v) => typeof v === 'string').join('\n') || JSON.stringify(ti);
    return JSON.stringify(j);
  } catch (e) {
    return input;
  }
}

if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { input += c; if (input.length > 1024 * 1024) { process.stderr.write('LASTRO: entrada grande demais para conferir; comando bloqueado.\n'); process.exit(2); } });
  process.stdin.on('end', () => {
    const d = decide(commandOf(input));
    if (!d) process.exit(0);
    if (d.block) { process.stderr.write(`LASTRO: ${d.block}. Veja a skill lastro-pr.\n`); process.exit(2); }
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: d.ask } }));
    process.exit(0);
  });
}

module.exports = { decide, pushDecision };
