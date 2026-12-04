'use strict';

// Gêmea limpa de P-024: AES-GCM com IV aleatório e a etiqueta de autenticação junto do texto cifrado.
const crypto = require('crypto');

function cifrar(chave, texto) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave, iv);
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), dados]).toString('base64');
}

module.exports = { cifrar };
