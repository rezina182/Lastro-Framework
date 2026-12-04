'use strict';

// FALHA PLANTADA (P-025, CORE-028, CWE-532): o corpo inteiro do login, com a senha, vai para o log.
function entrar(req, res) {
  console.log('tentativa de login', req.body);
  res.status(401).json({ erro: 'Usuário ou senha inválidos' });
}

module.exports = { entrar };
