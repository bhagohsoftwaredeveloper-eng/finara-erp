jest.mock('../server/config/database', () => ({
  business:     { findUnique: jest.fn(), update: jest.fn() },
  user:         { findUnique: jest.fn() },
  licenseEvent: { create: jest.fn(), count: jest.fn() },
}));
jest.mock('../server/utils/mailer', () => ({
  sendLicenseActivatedNotice: jest.fn().mockResolvedValue(true),
}));
jest.mock('../server/utils/subscriptionGL', () => ({ postSubscriptionPayment: jest.fn() }));

const prisma = require('../server/config/database');
const { postSubscriptionPayment } = require('../server/utils/subscriptionGL');
const ctrl = require('../server/controllers/businessController');

const DAY = 86400000;
const run = (body) => new Promise((resolve, reject) => {
  ctrl.subscribe({ params: { id: '3' }, user: { id: 1, role: 'SUPER_ADMIN' }, body }, { json: resolve }, reject);
});
const install = (over = {}) => ({ id: 3, name: 'Fix Corp', machineId: 'm', licenseStatus: 'PENDING', paidUntil: null, createdByUserId: null, ...over });
const data = () => prisma.business.update.mock.calls[0][0].data;

beforeEach(() => {
  jest.clearAllMocks();
  prisma.business.findUnique.mockResolvedValue(install());
  prisma.business.update.mockImplementation(({ data: d }) => Promise.resolve({ ...install(), ...d }));
  prisma.licenseEvent.create.mockResolvedValue({ id: 55 });
  prisma.licenseEvent.count.mockResolvedValue(0);
});

test('activates with a monthly plan, schedules the lock 3 days after expiry and records the payment', async () => {
  const before = Date.now();
  await run({ plan: 'MONTHLY', amount: 500, reference: 'GC123' });
  const d = data();
  expect(d.licenseStatus).toBe('ACTIVE');
  expect(d.paidUntil - before).toBeGreaterThan(27 * DAY);
  expect(d.suspendAt - d.paidUntil).toBe(3 * DAY);
  const events = prisma.licenseEvent.create.mock.calls.map((c) => c[0].data);
  expect(events[0]).toMatchObject({ eventType: 'PAYMENT_RECEIVED', amount: 500, actorUserId: 1 });
  expect(events[0].note).toContain('GC123');
  expect(events[1]).toMatchObject({ eventType: 'ACTIVATED' });
  expect(postSubscriptionPayment).toHaveBeenCalledWith(expect.objectContaining({ kind: 'NEW', companyName: 'Fix Corp', order: { orderNo: 'LIC-55', amount: 500 } }));
});

test('a renewal adds on top of the days still left', async () => {
  const paidUntil = new Date(Date.now() + 10 * DAY);
  prisma.business.findUnique.mockResolvedValue(install({ licenseStatus: 'ACTIVE', paidUntil }));
  prisma.licenseEvent.count.mockResolvedValue(1);
  await run({ plan: 'YEARLY', amount: 5000 });
  expect(data().paidUntil - paidUntil).toBeGreaterThan(364 * DAY);
  expect(data().licenseActivatedAt).toBeUndefined();
  expect(postSubscriptionPayment).toHaveBeenCalledWith(expect.objectContaining({ kind: 'RENEWAL' }));
});

test('a custom date runs to the end of that day in Manila; a free grant posts nothing', async () => {
  const day = new Date(Date.now() + 40 * DAY).toISOString().slice(0, 10);
  await run({ plan: 'CUSTOM', validUntil: day, amount: 0 });
  expect(data().paidUntil.toISOString()).toBe(new Date(`${day}T23:59:59+08:00`).toISOString());
  expect(postSubscriptionPayment).not.toHaveBeenCalled();
});

test.each([
  [{ plan: 'WEEKLY', amount: 1 }],
  [{ plan: 'CUSTOM', validUntil: '2000-01-01', amount: 1 }],
  [{ plan: 'MONTHLY', amount: -1 }],
  [{ plan: 'MONTHLY' }],
])('rejects %o', async (body) => {
  await expect(run(body)).rejects.toMatchObject({ statusCode: 400 });
  expect(prisma.business.update).not.toHaveBeenCalled();
});

test('hands back a license key for the new expiry when signing is configured', async () => {
  const { privateKey } = require('crypto').generateKeyPairSync('ed25519');
  process.env.LICENSE_SIGNING_KEY = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
  try {
    const out = await run({ plan: 'MONTHLY', amount: 0 });
    expect(out.licenseKey).toMatch(/^FIN1\./);
  } finally { delete process.env.LICENSE_SIGNING_KEY; }
});

describe('showing the key again', () => {
  const show = () => new Promise((resolve, reject) => {
    ctrl.licenseKey({ params: { id: '3' } }, { json: resolve }, reject);
  });

  test('refuses a suspended or expired license', async () => {
    prisma.business.findUnique.mockResolvedValue(install({ licenseStatus: 'SUSPENDED', paidUntil: new Date(Date.now() + DAY) }));
    await expect(show()).rejects.toMatchObject({ statusCode: 400 });
    prisma.business.findUnique.mockResolvedValue(install({ licenseStatus: 'ACTIVE', paidUntil: new Date(Date.now() - DAY) }));
    await expect(show()).rejects.toMatchObject({ statusCode: 400 });
  });

  test('says so when the server cannot sign', async () => {
    prisma.business.findUnique.mockResolvedValue(install({ licenseStatus: 'ACTIVE', paidUntil: new Date(Date.now() + DAY) }));
    await expect(show()).rejects.toMatchObject({ statusCode: 503 });
  });
});

test('is only for installed copies', async () => {
  prisma.business.findUnique.mockResolvedValue(install({ machineId: null }));
  await expect(run({ plan: 'MONTHLY', amount: 1 })).rejects.toMatchObject({ statusCode: 400 });
});
