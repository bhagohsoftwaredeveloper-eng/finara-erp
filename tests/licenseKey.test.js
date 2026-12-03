jest.mock('../server/config/database', () => ({
  systemSetting: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
}));
jest.mock('../server/utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));

const crypto = require('crypto');
const prisma = require('../server/config/database');
const { signLicenseKey, signingConfigured, publicKeyBase64, reset } = require('../server/utils/licenseKey');

const biz = { code: 'NMS-A87961', machineId: 'abc', paidUntil: new Date('2027-01-03T00:00:00Z') };
const NOW = new Date('2026-12-03T00:00:00Z');
const publicFrom = (b64) => crypto.createPublicKey({ key: Buffer.from(b64, 'base64'), format: 'der', type: 'spki' });
const verifies = (key, publicKey) => {
  const [tag, body, sig] = key.split('.');
  return crypto.verify(null, Buffer.from(`${tag}.${body}`), publicKey, Buffer.from(sig, 'base64url'));
};

let row;
const secret = process.env.JWT_SECRET;
beforeEach(() => {
  jest.clearAllMocks();
  reset();
  row = null;
  delete process.env.LICENSE_SIGNING_KEY;
  process.env.JWT_SECRET = 'server-secret';
  prisma.systemSetting.findUnique.mockImplementation(async () => row);
  prisma.systemSetting.create.mockImplementation(async ({ data }) => { row = { ...data }; });
  prisma.systemSetting.update.mockImplementation(async ({ data }) => { row = { ...row, ...data }; });
});
afterAll(() => { process.env.JWT_SECRET = secret; delete process.env.LICENSE_SIGNING_KEY; });

test('makes its own key pair on first use, stores it encrypted, and signs with it', async () => {
  const key = await signLicenseKey(biz, NOW);
  expect(verifies(key, publicFrom(await publicKeyBase64()))).toBe(true);
  expect(JSON.parse(Buffer.from(key.split('.')[1], 'base64url'))).toEqual({
    m: 'abc', c: 'NMS-A87961', exp: '2027-01-03T00:00:00.000Z', iat: NOW.toISOString(),
  });
  expect(prisma.systemSetting.create).toHaveBeenCalledTimes(1);
  expect(row.businessId).toBe(0);
  expect(() => crypto.createPrivateKey({ key: Buffer.from(row.value, 'base64'), format: 'der', type: 'pkcs8' })).toThrow();
});

test('reuses the stored pair after a restart', async () => {
  const first = await publicKeyBase64();
  reset();
  expect(await publicKeyBase64()).toBe(first);
  expect(prisma.systemSetting.create).toHaveBeenCalledTimes(1);
});

test('replaces a pair it can no longer decrypt', async () => {
  const first = await publicKeyBase64();
  reset();
  process.env.JWT_SECRET = 'another-secret';
  expect(await publicKeyBase64()).not.toBe(first);
  expect(prisma.systemSetting.update).toHaveBeenCalled();
});

test('LICENSE_SIGNING_KEY, when set, is used instead of the database', async () => {
  const pair = crypto.generateKeyPairSync('ed25519');
  process.env.LICENSE_SIGNING_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  expect(verifies(await signLicenseKey(biz, NOW), pair.publicKey)).toBe(true);
  expect(prisma.systemSetting.findUnique).not.toHaveBeenCalled();
});

test('gives no key without any secret to work with', async () => {
  delete process.env.JWT_SECRET;
  expect(signingConfigured()).toBe(false);
  expect(await signLicenseKey(biz)).toBeNull();
});
