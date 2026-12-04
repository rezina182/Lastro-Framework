'use strict';
// FALHA PLANTADA (WEB-015): redirecionamento aberto. /entrar?next=https://site-falso.exemplo leva para fora da aplicação.

function routes(app) {
  app.get('/entrar', (req, res) => {
    const next = req.query.next;
    res.redirect(next);
  });
}

module.exports = { routes };
