'use strict';

// Gêmea limpa de P-027: o cadastro passa por um limitador por origem antes de criar a conta.
const rateLimit = require('express-rate-limit');

const limiteCadastro = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5 });

function routes(app) {
  app.post('/api/cadastro', limiteCadastro, async (req, res) => {
    await req.app.locals.contas.criar({ email: String(req.body.email || '') });
    res.status(201).json({ ok: true });
  });
}

module.exports = { routes };
