'use strict';

// TOTP (RFC 6238) para as contas de TESTE das sondas autenticadas. Sem dependências: só node:crypto.
//
// O que isto é: o mesmo cálculo que um aplicativo autenticador faz com o segredo que a conta de teste cadastrou.
// O que isto NÃO é: não adivinha código, não usa código de recuperação e não desliga nem contorna o MFA. O segredo
// vem de uma variável de ambiente (o perfil guarda só o NOME dela) e nunca aparece em resultado, aviso ou mensagem.

const crypto = require('node:crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const DIGITS = 6;

/** Texto Base32 (RFC 4648) em bytes. Aceita espaços, hífens e "=" no fim, como os aplicativos mostram o segredo. */
function base32Decode(text) {
  const clean = String(text).replace(/[\s-]+/g, '').replace(/=+$/, '').toUpperCase();
  let bits = '';
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    bits += v.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

/** Segredo plausível: Base32 válido, com ao menos 80 bits (o mínimo da RFC 4226) e até 1024. */
function validSecret(text) {
  if (typeof text !== 'string' || text.length === 0 || text.length > 512) return false;
  const key = base32Decode(text);
  return !!key && key.length >= 10 && key.length <= 128;
}

/** O número do passo de 30 s em que o instante cai. */
const stepOf = (atMs, stepSeconds = STEP_SECONDS) => Math.floor(atMs / 1000 / stepSeconds);

/** Código TOTP (HMAC-SHA1) de um passo. `digits` entre 6 e 8. */
function codeForStep(secretBase32, step, digits = DIGITS) {
  const key = base32Decode(secretBase32);
  if (!key) throw new Error('segredo TOTP inválido');
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', key).update(counter).digest(); // lastro-ignore weak-hash: HMAC-SHA1 é o padrão da RFC 6238 que os apps autenticadores usam; HMAC com chave, não hash de senha
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** Código TOTP de um instante (milissegundos). */
const totpAt = (secretBase32, atMs, digits = DIGITS) => codeForStep(secretBase32, stepOf(atMs), digits);

module.exports = { base32Decode, validSecret, stepOf, codeForStep, totpAt, STEP_SECONDS };
