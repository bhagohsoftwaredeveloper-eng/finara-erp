#!/usr/bin/env node
// Optional: the main Finara makes and stores its own pair. Use this only to supply a fixed pair
// (e.g. for an installation that can never reach the server). Keep the private half secret.
// Replacing the pair invalidates every license key issued with the old one.
const crypto = require('crypto');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const der = (key, type) => key.export({ type, format: 'der' }).toString('base64');

console.log('Main Finara only (secret):');
console.log(`LICENSE_SIGNING_KEY=${der(privateKey, 'pkcs8')}`);
console.log('\nEvery installation:');
console.log(`LICENSE_PUBLIC_KEY=${der(publicKey, 'spki')}`);
