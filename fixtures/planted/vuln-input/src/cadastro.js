'use strict';

// FALHA PLANTADA (P-027, WEB-017, CWE-799): o cadastro aceita quantas contas alguém quiser criar, sem limite nem desafio.
function routes(app) {
  app.post('/api/cadastro', async (req, res) => {
    await req.app.locals.contas.criar({ email: String(req.body.email || '') });
    res.status(201).json({ ok: true });
  });
}

module.exports = { routes };
