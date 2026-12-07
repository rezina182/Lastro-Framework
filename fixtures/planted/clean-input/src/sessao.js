'use strict';

// Gêmea limpa de P-028: o login registra o resultado, o e-mail tentado e a origem, sem a senha.
const logger = require('pino')();

function routes(app) {
  app.post('/api/sessao/entrar', async (req, res) => {
    const email = String(req.body.email || '');
    const conta = await req.app.locals.contas.conferir(email, String(req.body.senha || ''));
    logger.warn({ evento: conta ? 'login_ok' : 'login_falhou', email, origem: req.ip });
    if (!conta) return res.status(401).json({ erro: 'E-mail ou senha inválidos' });
    res.json({ ok: true });
  });
}

module.exports = { routes };
