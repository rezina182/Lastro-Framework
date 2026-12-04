'use strict';
// FALHA PLANTADA (UP-002): upload sem limite de tamanho. Um arquivo enorme enche o disco do servidor.
const multer = require('multer');

const upload = multer({ dest: 'uploads/' });

function routes(app) {
  app.post('/api/anexos', upload.single('arquivo'), (req, res) => res.status(201).json({ ok: true }));
}

module.exports = { routes };
