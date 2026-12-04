'use strict';

// FALHA PLANTADA (P-024, CORE-045, CWE-327): dado cifrado em modo ECB, que repete o padrão do texto e não protege a integridade.
const crypto = require('crypto');

function cifrar(chave, texto) {
  const c = crypto.createCipheriv('aes-128-ecb', chave, null);
  return Buffer.concat([c.update(texto, 'utf8'), c.final()]).toString('base64');
}

module.exports = { cifrar };
