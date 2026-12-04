'use strict';
// FALHA PLANTADA (CORE-036): SSRF. A pré-visualização busca qualquer URL, inclusive http://169.254.169.254/.

function routes(app) {
  app.post('/api/preview', async (req, res) => {
    const resposta = await fetch(req.body.url);
    res.json({ titulo: (await resposta.text()).slice(0, 80) });
  });
}

module.exports = { routes };
