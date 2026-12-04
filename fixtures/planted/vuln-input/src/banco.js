'use strict';

// FALHA PLANTADA (P-026, CORE-049, CWE-319): a conexão com o banco desliga o TLS, e a senha passa em texto puro.
const { Pool } = require('pg');

const pool = new Pool({ connectionString: 'postgres://app@db.interno:5432/app?sslmode=disable' });

module.exports = { pool };
