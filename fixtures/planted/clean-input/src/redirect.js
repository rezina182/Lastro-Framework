'use strict';
// Gêmea limpa de vuln-input/src/redirect.js: só aceita caminho interno ("/painel"), nunca "//outro-site" nem URL.

function routes(app) {
  app.get('/entrar', (req, res) => {
    const next = String(req.query.next || '');
    const interno = next.startsWith('/') && !next.startsWith('//') && !next.includes('\\');
    res.redirect(interno ? next : '/');
  });
}

module.exports = { routes };
