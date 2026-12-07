'use strict';

// FALHA PLANTADA (P-028, CORE-025, CWE-778): o login recusa a senha errada sem registrar o evento; força bruta passa sem ninguém ver.
function routes(app) {
  app.post('/api/sessao/entrar', async (req, res) => {
    const conta = await req.app.locals.contas.conferir(String(req.body.email || ''), String(req.body.senha || ''));
    if (!conta) return res.status(401).json({ erro: 'E-mail ou senha inválidos' });
    res.json({ ok: true });
  });
}

module.exports = { routes };
