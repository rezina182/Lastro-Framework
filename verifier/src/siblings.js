'use strict';

// Irmão automático: o controle automático que prova, por inteiro, um pedaço de um controle manual (os dois cobrem o
// mesmo requisito do ASVS). Quando o automático passa nesta execução, o manual ganha prova parcial da máquina, com a
// nota do que falta. Regras:
//  - nunca verifica o manual: a varredura ou a sonda do irmão não vê tudo o que o manual pede;
//  - irmão que falhou não dá crédito e não derruba o manual (a mesma falha não conta duas vezes); a nota aponta o irmão;
//  - irmão que não rodou não muda nada;
//  - só vale para manual sem prova e sem outra prova parcial.
// A tabela é escrita à mão, com o motivo: compartilhar um requisito do ASVS não basta. O AUTH-044 (a rota exige login)
// não prova o AUTH-027 (a conta B não lê o objeto da conta A), e o AUTH-040 (limite por IP) não prova o AUTH-005 (o
// bloqueio não pune a rede inteira). O teste confere que cada par compartilha ao menos um requisito.

const SIBLINGS = {
  'CORE-031': { from: ['CORE-059'], rest: 'consultas montadas fora do padrão que a varredura reconhece (outras linguagens, construtores de consulta, procedimentos no banco)' },
  'CORE-032': { from: ['CORE-008'], rest: 'chamadas ao sistema montadas por outros caminhos e a lista de argumentos permitidos' },
  'CORE-037': { from: ['CORE-008'], rest: 'execução dinâmica indireta (templates, interpretadores, plugins) e a limpeza do dado perigoso antes do uso' },
  'CORE-030': { from: ['CORE-009'], rest: 'a codificação em URL, em JavaScript e em atributos, e o que o servidor monta' },
  'CORE-022': { from: ['CORE-001', 'CORE-062'], rest: 'os segredos nos artefatos de build e nas imagens, o cofre e o privilégio mínimo de cada segredo' },
  'CORE-046': { from: ['CORE-061'], rest: 'a derivação de chave a partir de senha e os parâmetros de custo' },
  'CORE-047': { from: ['CORE-060'], rest: 'a geração de chaves com algoritmos aprovados e o tamanho de cada segredo' },
  'AUTH-002': { from: ['AUTH-042'], rest: 'o tamanho mínimo e máximo da senha e a lista de senhas vazadas' },
  'AUTH-011': { from: ['AUTH-041', 'AUTH-043'], rest: 'as contas de serviço e de suporte, e a troca obrigatória da senha inicial' },
  'AUTH-012': { from: ['AUTH-043'], rest: 'a entrega por canal separado e a validade curta do segredo inicial' },
  'AUTH-016': { from: ['AUTH-040'], rest: 'o limite por conta, não só por endereço, e o aviso ao usuário' },
  'AUTH-028': { from: ['AUTH-045'], rest: 'os campos devolvidos na resposta e as rotas que gravam por outros caminhos' },
  'WEB-016': { from: ['WEB-022'], rest: 'as rotas próprias da aplicação que não estão na lista do kit' },
  'WEB-018': { from: ['WEB-023'], rest: 'os cabeçalhos definidos pelo intermediário (X-Forwarded-*) protegidos contra o usuário' },
  'CORE-053': { from: ['CORE-017'], rest: 'os prazos de correção e a origem confiável de cada componente' },
};

const NOTE = 'Prova parcial da máquina:';
// Achado só em arquivo de teste (a gravidade já vem limitada a baixa): o código de produção passou.
const testOnly = (c) => c.findings.length > 0 && c.findings.every((f) => /arquivo de teste/.test(f.message || ''));

/**
 * Aplica a prova dos irmãos automáticos sobre os controles do relatório (altera os objetos). Devolve a lista dos
 * manuais que ganharam prova parcial.
 */
function applySiblings(controls) {
  const byId = new Map(controls.map((c) => [c.id, c]));
  const credited = [];
  for (const c of controls) {
    const s = SIBLINGS[c.id];
    if (!s || c.checkType !== 'manual' || c.state !== 'unverified' || c.partial) continue;
    const sibs = s.from.map((id) => byId.get(id)).filter((x) => x && x.checkType === 'automated');
    // Falha só em arquivo de teste: o código de produção passou (a mesma regra da Nota SSDLC, ssdlc.js).
    const prodOk = (x) => x.state === 'verified' || (x.state === 'failed' && testOnly(x));
    const failed = sibs.filter((x) => x.state === 'failed' && !testOnly(x));
    if (failed.length) {
      c.notes = [`O controle automático ${failed.map((x) => x.id).join(' e ')} falhou nesta execução e cobre parte deste: corrija lá primeiro. Enquanto ele falhar, este não ganha prova parcial.`, ...c.notes];
      continue;
    }
    const passed = sibs.filter(prodOk);
    if (!passed.length || passed.length < sibs.length) continue;
    const inTests = passed.filter((x) => x.state === 'failed');
    c.partial = { source: 'verifier-sibling', from: passed.map((x) => x.id) };
    c.notes = [`${NOTE} o controle automático ${passed.map((x) => x.id).join(' e ')} passou nesta execução no código de produção${inTests.length ? ` (${inTests.map((x) => x.id).join(' e ')} só acusou arquivo de teste)` : ''} e cobre parte deste. Falta conferir ${s.rest}.`, ...c.notes];
    credited.push(c.id);
  }
  return credited;
}

module.exports = { SIBLINGS, applySiblings };
