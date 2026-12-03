'use strict';

// Saída SARIF 2.1.0 do `lastro check`, para a aba Security (code scanning) do GitHub e outros painéis.
// Formato e campos lidos pelo GitHub: https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/sarif-support-for-code-scanning
// Regras:
//  - uma regra por controle que tem achado; um resultado por achado de controle que falhou;
//  - o GitHub só mostra resultado com localização. Achado sem arquivo (sonda HTTP, rota da aplicação, falta de um
//    arquivo) aponta para .lastro/profile.json, e a mensagem diz onde o problema está de fato;
//  - a identidade do alerta entre commits é a impressão digital do kit (não muda se a linha mudar);
//  - risco aceito vira supressão com o ID do risco; achado do baseline vem marcado como "unchanged";
//  - controle sem prova não vira resultado: SARIF descreve problema encontrado, não falta de prova.
//    O veredito "incompleto" continua no código de saída do check.

const SCHEMA = 'https://json.schemastore.org/sarif-2.1.0.json';
const INFO_URI = 'https://github.com/rezina182/Lastro-Framework';
const FALLBACK_URI = '.lastro/profile.json';
const LEVEL = { critical: 'error', high: 'error', medium: 'warning', low: 'note' };
// Escala do GitHub: acima de 9,0 crítico; 7,0 a 8,9 alto; 4,0 a 6,9 médio; 0,1 a 3,9 baixo.
const SECURITY_SEVERITY = { critical: '9.5', high: '8.0', medium: '5.5', low: '3.0' };
const MAX_TEXT = 1024;

const clip = (s, n = MAX_TEXT) => {
  const t = String(s == null ? '' : s).trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * Converte a localização de um achado em arquivo do repositório, ou null quando não é arquivo.
 * Aceita "caminho" e "caminho:linha". Recusa caminho absoluto, URL, rota HTTP ("/api/x") e "..".
 */
function fileLocation(location) {
  if (typeof location !== 'string' || !location.trim()) return null;
  let loc = location.trim().replace(/\\/g, '/');
  let line = null;
  const m = /^(.*?):(\d+)$/.exec(loc);
  if (m) { loc = m[1]; line = Number(m[2]); }
  if (!loc || loc.startsWith('/') || /^[A-Za-z]:/.test(loc) || /^[a-z][a-z0-9+.-]*:\/\//i.test(loc)) return null;
  const parts = loc.replace(/^\.\//, '').split('/');
  if (parts.some((p) => p === '..' || p === '')) return null;
  return { uri: parts.join('/'), line: line && line > 0 ? line : null };
}

function physical(uri, line) {
  const p = { artifactLocation: { uri, uriBaseId: '%SRCROOT%' } };
  if (line) p.region = { startLine: line };
  return { physicalLocation: p };
}

/** Monta o log SARIF a partir do relatório do `runCheck`. Não lê nem grava arquivo. */
function toSarif(report) {
  if (!report || !Array.isArray(report.controls)) throw new Error('relatório inválido para SARIF: falta a lista de controles');
  const rules = [];
  const ruleIndex = new Map();
  const results = [];
  for (const c of report.controls) {
    if (c.state !== 'failed' || !Array.isArray(c.findings) || c.findings.length === 0) continue;
    if (!ruleIndex.has(c.id)) {
      const sev = SECURITY_SEVERITY[c.severity] ? c.severity : 'medium';
      ruleIndex.set(c.id, rules.length);
      rules.push({
        id: c.id,
        name: c.id.replace(/[^A-Za-z0-9]/g, ''),
        shortDescription: { text: clip(c.title) },
        fullDescription: { text: clip(c.title) },
        defaultConfiguration: { level: LEVEL[sev] },
        help: { text: clip(c.remediation || c.title, 4000), markdown: clip(`**${c.id}**: ${c.remediation || c.title}`, 4000) },
        properties: { tags: ['security', 'lastro', `lastro/${c.pack}`], precision: 'high', 'security-severity': SECURITY_SEVERITY[sev] },
      });
    }
    for (const f of c.findings) {
      const sev = SECURITY_SEVERITY[f.severity] ? f.severity : (SECURITY_SEVERITY[c.severity] ? c.severity : 'medium');
      const file = fileLocation(f.location);
      const where = file ? '' : f.location ? ` (onde: ${clip(f.location, 200)}; sem arquivo no repositório, o alerta aponta para ${FALLBACK_URI})` : ` (sem arquivo no repositório; o alerta aponta para ${FALLBACK_URI})`;
      const r = {
        ruleId: c.id,
        ruleIndex: ruleIndex.get(c.id),
        level: LEVEL[sev],
        message: { text: clip(`${f.message}${where}`) },
        locations: [file ? physical(file.uri, file.line) : physical(FALLBACK_URI, 1)],
        partialFingerprints: { primaryLocationLineHash: `${f.fingerprint}:1`, 'lastro/v1': String(f.fingerprint) },
        baselineState: f.inBaseline ? 'unchanged' : 'new',
        properties: { severity: sev, blocking: !!f.blocking },
      };
      if (f.accepted) r.suppressions = [{ kind: 'external', status: 'accepted', justification: `Risco aceito ${f.riskId || ''}`.trim() }];
      results.push(r);
    }
  }
  const tool = report.tool || {};
  return {
    $schema: SCHEMA,
    version: '2.1.0',
    runs: [{
      tool: { driver: { name: 'LASTRO', ...(tool.version ? { semanticVersion: String(tool.version) } : {}), informationUri: INFO_URI, rules } },
      automationDetails: { id: 'lastro/' },
      results,
      properties: { verdict: report.verdict || null, catalogVersion: report.catalogVersion || null },
    }],
  };
}

module.exports = { toSarif, fileLocation, LEVEL, SECURITY_SEVERITY, FALLBACK_URI };
