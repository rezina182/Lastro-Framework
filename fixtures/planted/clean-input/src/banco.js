'use strict';

// Gêmea limpa de P-026: a conexão vem do ambiente e exige TLS com o certificado do banco conferido.
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { ca: process.env.DB_CA, rejectUnauthorized: true } });

module.exports = { pool };
