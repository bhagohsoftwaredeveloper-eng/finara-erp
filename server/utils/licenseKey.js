// Offline license keys for installed copies: FIN1.<payload>.<Ed25519 signature>, bound to the
// copy's Machine ID. This server makes its own key pair on first use and keeps the private half
// in the database, encrypted with a secret that lives only in the environment. Installations get
// the public half with every license check. LICENSE_SIGNING_KEY (base64 PKCS8) overrides it.
const crypto = require('crypto');
const prisma = require('../config/database');
const logger = require('./logger');

const PREFIX = 'FIN1';
const WHERE = { businessId_key: { businessId: 0, key: 'licenseSigningKey' } };

let cache = null;

const signingConfigured = () => !!(process.env.LICENSE_SIGNING_KEY || process.env.JWT_SECRET);
const fromDer = (der) => crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
const wrappingKey = () => crypto.createHash('sha256').update(`license-signing:${process.env.JWT_SECRET}`).digest();

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', wrappingKey(), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

function decrypt(value) {
  const [iv, tag, data] = value.split('.').map((s) => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', wrappingKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

async function storedKey() {
  if (cache?.secret === process.env.JWT_SECRET) return cache.key;
  const remember = (key) => { cache = { key, secret: process.env.JWT_SECRET }; return key; };
  const row = await prisma.systemSetting.findUnique({ where: WHERE });
  if (row) {
    try { return remember(fromDer(decrypt(row.value))); }
    catch { logger.warn('[license-key] stored signing key cannot be decrypted (was JWT_SECRET changed?); making a new pair'); }
  }
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const value = encrypt(privateKey.export({ type: 'pkcs8', format: 'der' }));
  if (row) {
    await prisma.systemSetting.update({ where: WHERE, data: { value } });
  } else {
    try { await prisma.systemSetting.create({ data: { ...WHERE.businessId_key, value } }); }
    catch (err) { if (err.code === 'P2002') return storedKey(); throw err; } // another request created it first
  }
  return remember(privateKey);
}

async function privateKey() {
  if (!signingConfigured()) return null;
  return process.env.LICENSE_SIGNING_KEY ? fromDer(Buffer.from(process.env.LICENSE_SIGNING_KEY, 'base64')) : storedKey();
}

async function publicKeyBase64() {
  const key = await privateKey();
  return key ? crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64') : null;
}

async function signLicenseKey(biz, now = new Date()) {
  const key = await privateKey();
  if (!key) return null;
  const payload = { m: biz.machineId, c: biz.code, exp: new Date(biz.paidUntil).toISOString(), iat: now.toISOString() };
  const signed = `${PREFIX}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  return `${signed}.${crypto.sign(null, Buffer.from(signed), key).toString('base64url')}`;
}

const reset = () => { cache = null; };

module.exports = { signLicenseKey, publicKeyBase64, signingConfigured, reset };
