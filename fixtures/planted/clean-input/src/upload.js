'use strict';
// Gêmea limpa de vuln-input/src/upload.js: limite de tamanho e de quantidade de arquivos.
const multer = require('multer');

const upload = multer({
  dest: 'uploads/',
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

function routes(app) {
  app.post('/api/anexos', upload.single('arquivo'), (req, res) => res.status(201).json({ ok: true }));
}

module.exports = { routes };
