'use strict';

// Gêmea limpa de P-001, P-002 e P-003: valores vão como parâmetros do driver.
function listOrders(db, req, res) {
  return db.query('SELECT * FROM orders WHERE owner_id = $1', [req.user.id]).then((rows) => res.json(rows));
}

function findUser(db, req, res) {
  return db.query('SELECT * FROM users WHERE name = $1', [req.query.name]).then((rows) => res.json(rows));
}

// Lição L-B18: número interpolado (const numérico do arquivo) e ternário de texto fixo não são injeção.
const limpezaMs = Math.max(1, Math.trunc(Number(process.env.LIMPEZA_MS)));
function purge(db, travar) {
  return db.query(`DELETE FROM sessions WHERE seen < now() - interval '${limpezaMs} milliseconds' ${travar ? 'RETURNING id' : ''}`);
}

module.exports = { listOrders, findUser, purge };
