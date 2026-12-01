'use strict';

// As fases do LASTRO: o ciclo de desenvolvimento seguro organizado em etapas, cada uma com a pergunta que responde,
// os comandos e as páginas do portal que a cobrem hoje, e o que ainda falta construir. É a fonte única para a CLI
// (lastro fases), o portal (uma aba por fase) e a documentação (docs/FASES.md).
// "situação": pronta (a fase funciona de ponta a ponta), parcial (funciona, com lacunas listadas em "falta").

const PHASES = [
  {
    n: 0, id: 'apresentacao', title: 'Apresentação',
    question: 'O que é o LASTRO, para que serve e como usar',
    does: ['Página de apresentação e README: o problema, os passos, os números do kit e como começar.'],
    commands: [], pages: ['index.html'], status: 'pronta',
    missing: [],
  },
  {
    n: 1, id: 'desenho', title: 'Desenho',
    question: 'Como a aplicação é, e como deveria ser',
    does: [
      'Lê o código e descobre rotas, áreas, dados, defesas, serviços externos e jobs do CI, sem executar nada.',
      'Desenha a arquitetura com as fronteiras de confiança e o fluxo de dados.',
      'Monta o mapa da aplicação para quem não é técnico: quem usa, as áreas, os dados e o impacto de uma mudança.',
      'Lê a jornada do usuário: as páginas, para onde cada uma leva, quem vê cada uma e que área da API ela chama.',
      'Mostra a aplicação em camadas: interface, API, serviços, dados, infraestrutura, CI e serviços externos, com onde cada uma aparece no código.',
      'Gera o rascunho do modelo de ameaças (STRIDE por superfície), para uma pessoa revisar e decidir.',
    ],
    commands: ['lastro init', 'lastro threat-model', 'lastro app --name "App X"'],
    pages: ['desenho.html'], status: 'parcial',
    missing: ['Jornada de outros frameworks de interface (Angular, SvelteKit, Nuxt, páginas renderizadas pelo servidor) e de menus montados por dados.', 'Ligar cada controle e cada ameaça à camada que ele protege.'],
  },
  {
    n: 2, id: 'construcao', title: 'Construção',
    question: 'Como fazer certo desde o início, ou refazer',
    does: [
      'Lista os requisitos de cada escopo (autenticação, dados, web, upload, tempo real...) antes de escrever o código.',
      'No Kiro, a skill de requisitos entrega decisões de arquitetura, ameaças e os testes que provam cada requisito, e o steering de cada assunto orienta o agente enquanto ele escreve.',
    ],
    commands: ['lastro scope auth', 'lastro adapter kiro --write'],
    pages: ['construcao.html'], status: 'parcial',
    missing: ['Modelos de boas práticas prontos por escopo.', 'Escopo de infraestrutura.', 'Escopo de aplicação que usa LLM (OWASP Top 10 para LLM).'],
  },
  {
    n: 3, id: 'diagnostico', title: 'Diagnóstico',
    question: 'O que a aplicação faz bem, o que não faz e o que falta provar',
    does: [
      'Verifica o repositório e, em local ou staging, a aplicação rodando: sondas passivas, ativas e com duas contas de teste.',
      'Explica por que a nota está assim e qual é o caminho de prova de cada controle.',
      'Mede a cobertura do ASVS 5.0.',
    ],
    commands: ['lastro check', 'lastro check --url ... --active --confirm-non-production', 'lastro check --url ... --auth --confirm-non-production', 'lastro gaps', 'lastro asvs --state'],
    pages: ['diagnostico.html', 'relatorio.html'], status: 'parcial',
    missing: ['Separar qualidade (QA: testes integrados e demais testes) de segurança no resultado.'],
  },
  {
    n: 4, id: 'priorizacao', title: 'Priorização',
    question: 'O que fazer primeiro, e por quê',
    does: [
      'Análise de risco: probabilidade x impacto, pilares afetados, CWE e o que toca a LGPD.',
      'Ordem de prioridade: o que bloqueia, o que falha, o que é alto ou crítico e está sem prova.',
      'Backlog de tickets P0 a P3 e a dívida conhecida no baseline.',
    ],
    commands: ['lastro backlog --write', 'lastro baseline --write', 'lastro report'],
    pages: ['priorizacao.html'], status: 'parcial',
    missing: ['Uma ordem única que junte risco, esforço e bloqueio.'],
  },
  {
    n: 5, id: 'correcao', title: 'Correção automática',
    question: 'O que a máquina já corrige, para alguém aceitar no PR',
    does: [
      'Gera as correções previsíveis numa branch própria (lastro/fix-...), roda os testes do projeto e desfaz tudo se eles falharem.',
      'Prepara a descrição do PR. O responsável revisa e aceita; o kit nunca faz push nem abre PR.',
      'No Kiro, a skill de testes transforma controles do playbook em testes automatizados no projeto.',
    ],
    commands: ['lastro fix', 'lastro fix --write --run-tests --pr-body ../pr.md'],
    pages: ['correcao.html'], status: 'parcial',
    missing: ['Mais correções de qualidade e documentação (CODEOWNERS, Dependabot, .gitignore de .env*, rascunho do THREAT-MODEL.md).', 'Gerar os testes integrados que faltam, não só os de segurança.'],
  },
  {
    n: 6, id: 'validacao', title: 'Validação humana',
    question: 'O que uma pessoa precisa conferir, e como',
    does: [
      'Playbook passo a passo de cada controle que a máquina não prova sozinha, com o que ela já testou e a atestação pronta.',
      'Registro de decisões: atestações com prazo, riscos aceitos com dono e decisões de ameaça.',
      'Com o tempo, cada item do playbook que dá para automatizar vira sonda ou teste e sai daqui.',
    ],
    commands: ['lastro playbook', 'lastro playbook --only ID'],
    pages: ['validacao.html', 'playbook.html'], status: 'parcial',
    missing: ['Cada item do playbook como tarefa com dono e prazo.'],
  },
  {
    n: 7, id: 'limites', title: 'Limites do LASTRO',
    question: 'O que o kit ainda não cobre nesta aplicação',
    does: [
      'Mostra o que não foi medido nesta execução e por quê: verificação automática que não rodou, sonda sem rota para testar, controle que só uma pessoa confere.',
      'Cada lacuna é uma candidata à evolução do kit; as lições de cada aplicação alimentam o catálogo.',
      'Relatório próprio (lastro limites e a aba Limites): o que você resolve hoje, o que o kit precisa evoluir, com o peso de nota que cada evolução destravaria, o que fica com uma pessoa e os limites de leitura nesta aplicação.',
    ],
    commands: ['lastro limites', 'lastro gaps', 'lastro bench'],
    pages: ['limites.html'], status: 'parcial',
    missing: ['Juntar os limites de várias aplicações numa fila única de evolução do kit.', 'Acompanhar no histórico quanto do peso cada evolução já destravou.'],
  },
  {
    n: 8, id: 'dashboard', title: 'Dashboard',
    question: 'Quão aderente ao ciclo seguro está a aplicação, com quanta prova, e o que fazer primeiro',
    does: [
      'Nota SSDLC de 0 a 10: o quanto a aplicação segue o ciclo de desenvolvimento seguro, fase por fase e por escopo, no que foi comprovado, sempre junto do comprovado e da meta pelo risco.',
      'A fila do que fazer, do maior risco para o menor: corrigir o que falha, comprovar o que falta (automação ou playbook) e criar as práticas que faltam no ciclo.',
      'A evolução no histórico e o relatório para exportar. O alcance do LASTRO (o quanto o kit provou do catálogo) fica na aba Limites.',
      'Notas separadas por dimensão: segurança, qualidade (QA), boas práticas, maturidade do SSDLC e conformidade com o catálogo.',
      'Exportação em CSV (controles e notas) para planilha, com proteção contra fórmula; PDF pela impressão do navegador.',
    ],
    commands: ['lastro site --out ../portal', 'lastro history --write', 'lastro report --out relatorio.html', 'lastro report --format csv --out controles.csv'],
    pages: ['dashboard.html'], status: 'parcial',
    missing: ['PDF gerado pelo próprio kit, sem depender da impressão do navegador.', 'Nota de QA que conte também os testes do projeto (hoje os fatos de engenharia não entram em nota).', 'Evolução de cada dimensão no histórico.'],
  },
];

const CROSS = [
  { title: 'Glossário e referências', does: 'Siglas, termos (sonda, CODEOWNERS, playbook...), estados e os links oficiais (CWE, CVE, GHSA, ASVS, LGPD): a aba Referências do portal (referencias.html), a legenda de cada relatório e docs/GLOSSARIO.md.', missing: '' },
  { title: 'Atualização das normas', does: 'O mapa do ASVS confere e regenera a partir do CSV oficial (lastro asvs verify e sync).', missing: 'Conferir novas versões do OWASP Top 10, do Top 10 para LLM, do SSDF e afins, e preparar a atualização do catálogo para uma pessoa revisar.' },
  { title: 'Base de conhecimento', does: 'As lições de cada aplicação ligadas aos controles, e o banco de falhas plantadas que mede a efetividade do kit.', missing: 'O que o kit aprendeu com cada tecnologia, numa página.' },
  { title: 'Adaptadores', does: 'Agente, skills, steering e hooks para o Kiro.', missing: 'Outras ferramentas de IA e um modo sem IA (só CLI e CI).' },
  { title: 'Governança', does: 'Atestações com prazo, riscos aceitos com dono e validade, e quem decidiu cada ameaça.', missing: '' },
];

const byN = (n) => PHASES.find((p) => p.n === Number(n)) || null;

/** Texto da CLI: todas as fases em resumo, ou uma em detalhe. */
function formatPhases(n = null) {
  if (n !== null) {
    const p = byN(n);
    if (!p) return null;
    const out = [`Fase ${p.n}. ${p.title}: ${p.question}.`, `Situação: ${p.status}.`, '', 'O que faz:', ...p.does.map((d) => `  - ${d}`)];
    if (p.commands.length) out.push('', 'Comandos:', ...p.commands.map((c) => `  ${c}`));
    if (p.pages.length) out.push('', `No portal: ${p.pages.join(', ')}`);
    if (p.missing.length) out.push('', 'Ainda falta:', ...p.missing.map((m) => `  - ${m}`));
    return out.join('\n');
  }
  const out = ['As fases do LASTRO (lastro fases N mostra o detalhe):', ''];
  for (const p of PHASES) out.push(`  ${p.n}. ${p.title.padEnd(20)} ${p.question}${p.status === 'pronta' ? '' : ' (parcial)'}`);
  out.push('', 'Valem para todas: glossário e referências, atualização das normas, base de conhecimento, adaptadores e governança.', 'Detalhes em docs/FASES.md.');
  return out.join('\n');
}

module.exports = { PHASES, CROSS, byN, formatPhases };
