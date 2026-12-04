'use strict';
// Gêmea limpa de vuln-input/src/preview.js: só busca URL https de um host da lista fixa.

const PERMITIDOS = new Set(['www.exemplo.test', 'blog.exemplo.test']);

function routes(app) {
  app.post('/api/preview', async (req, res) => {
    let alvo;
    try { alvo = new URL(String(req.body.url || '')); } catch { return res.status(400).json({ erro: 'url' }); }
    if (alvo.protocol !== 'https:' || !PERMITIDOS.has(alvo.hostname)) return res.status(400).json({ erro: 'destino' });
    const resposta = await fetch(alvo.href, { redirect: 'error' });
    res.json({ titulo: (await resposta.text()).slice(0, 80) });
  });
}

module.exports = { routes };
