'use strict';

// Gêmea limpa de P-025: o log registra só quem tentou e o resultado, nunca o corpo nem a senha.
function entrar(req, res) {
  console.log('login recusado', { usuario: req.body.usuario, motivo: 'senha inválida' });
  res.status(401).json({ erro: 'Usuário ou senha inválidos' });
}

module.exports = { entrar };
