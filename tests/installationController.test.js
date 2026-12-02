jest.mock('../server/config/database', () => ({
  business: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
  licenseEvent: { create: jest.fn() },
  systemSetting: { findUnique: jest.fn() },
}));
jest.mock('../server/utils/licenseSchedule', () => ({ isDue: jest.fn(() => false), applyDueSuspension: jest.fn() }));

const prisma = require('../server/config/database');
const ctrl = require('../server/controllers/installationController');

const MID = `${'a'.repeat(32)}.${'b'.repeat(32)}.${'c'.repeat(32)}`;
const OTHER = `${'1'.repeat(32)}.${'2'.repeat(32)}.${'3'.repeat(32)}`;
const run = (fn, body, key = 'secret') => new Promise((resolve, reject) => {
  fn({ headers: { 'x-api-key': key }, body }, { json: resolve }, reject);
});

beforeEach(() => {
  jest.clearAllMocks();
  prisma.systemSetting.findUnique.mockResolvedValue(null);
  process.env.INSTALL_API_KEY = 'secret';
});

describe('installations — register', () => {
  test('rejects a wrong or missing API key', async () => {
    await expect(run(ctrl.register, { code: 'BIZ-0A7622', name: 'X', machineId: MID }, 'nope')).rejects.toMatchObject({ statusCode: 401 });
    delete process.env.INSTALL_API_KEY;
    await expect(run(ctrl.register, { code: 'BIZ-0A7622', name: 'X', machineId: MID })).rejects.toMatchObject({ statusCode: 503 });
  });

  test('creates a PENDING business carrying the Machine ID', async () => {
    prisma.business.findUnique.mockResolvedValue(null);
    prisma.business.create.mockImplementation(({ data }) => Promise.resolve({ id: 9, ...data }));
    const res = await run(ctrl.register, { code: 'biz-0a7622', name: 'Tindang Juan', machineId: MID, email: 'a@b.com' });
    expect(prisma.business.create.mock.calls[0][0].data).toMatchObject({ code: 'BIZ-0A7622', machineId: MID, licenseStatus: 'PENDING', email: 'a@b.com' });
    expect(prisma.licenseEvent.create).toHaveBeenCalled();
    expect(res).toMatchObject({ registered: true, valid: false, reason: 'PENDING' });
  });

  test('is idempotent on the same PC and refuses the same code on another PC', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 9, code: 'BIZ-0A7622', machineId: MID, licenseStatus: 'ACTIVE', paidUntil: null });
    const again = await run(ctrl.register, { code: 'BIZ-0A7622', name: 'X', machineId: MID });
    expect(again).toMatchObject({ valid: true });
    expect(prisma.business.create).not.toHaveBeenCalled();
    await expect(run(ctrl.register, { code: 'BIZ-0A7622', name: 'X', machineId: OTHER })).rejects.toMatchObject({ statusCode: 409 });
  });

  test('rejects a malformed code or Machine ID', async () => {
    await expect(run(ctrl.register, { code: '!', name: 'X', machineId: MID })).rejects.toMatchObject({ statusCode: 400 });
    await expect(run(ctrl.register, { code: 'BIZ-0A7622', name: 'X', machineId: 'abc' })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('installations — status', () => {
  test('ACTIVE is valid; PENDING and SUSPENDED are not', async () => {
    prisma.business.findUnique.mockResolvedValue({ code: 'BIZ-1', machineId: MID, licenseStatus: 'ACTIVE', paidUntil: null });
    expect(await run(ctrl.status, { code: 'BIZ-1', machineId: MID })).toMatchObject({ valid: true, licenseId: 'BIZ-1' });
    prisma.business.findUnique.mockResolvedValue({ code: 'BIZ-1', machineId: MID, licenseStatus: 'PENDING' });
    expect(await run(ctrl.status, { code: 'BIZ-1', machineId: MID })).toMatchObject({ valid: false, reason: 'PENDING' });
    prisma.business.findUnique.mockResolvedValue({ code: 'BIZ-1', machineId: MID, licenseStatus: 'SUSPENDED' });
    expect(await run(ctrl.status, { code: 'BIZ-1', machineId: MID })).toMatchObject({ valid: false, reason: 'SUSPENDED' });
  });

  test('unknown code is NOT_FOUND and another PC is MACHINE_MISMATCH', async () => {
    prisma.business.findUnique.mockResolvedValue(null);
    expect(await run(ctrl.status, { code: 'BIZ-1', machineId: MID })).toMatchObject({ valid: false, reason: 'NOT_FOUND' });
    prisma.business.findUnique.mockResolvedValue({ code: 'BIZ-1', machineId: OTHER, licenseStatus: 'ACTIVE' });
    expect(await run(ctrl.status, { code: 'BIZ-1', machineId: MID })).toMatchObject({ valid: false, reason: 'MACHINE_MISMATCH' });
  });
});

describe('installations — modules and details', () => {
  test('status carries the modules the operator turned off', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 5, code: 'BIZ-1', machineId: MID, licenseStatus: 'ACTIVE', paidUntil: null });
    prisma.systemSetting.findUnique.mockImplementation(async ({ where }) => (where.businessId_key.key === 'disabledModules' ? { value: '["payroll"]' } : null));
    const res = await run(ctrl.status, { code: 'BIZ-1', machineId: MID });
    expect(res.modules).toEqual({ disabled: ['payroll'], adminExempt: false });
  });

  test('registering again fills in the company type an earlier registration lacked', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 5, code: 'BIZ-1', machineId: MID, industry: null, licenseStatus: 'PENDING' });
    prisma.business.update.mockImplementation(({ data }) => Promise.resolve({ id: 5, code: 'BIZ-1', machineId: MID, licenseStatus: 'PENDING', ...data }));
    await run(ctrl.register, { code: 'BIZ-1', name: 'X', machineId: MID, industry: 'School' });
    expect(prisma.business.update.mock.calls[0][0].data).toMatchObject({ industry: 'School' });
  });
});

describe('installations — check-in tracking', () => {
  test('register stamps installedAt, lastSeenAt and the reported version on a new business', async () => {
    prisma.business.findUnique.mockResolvedValue(null);
    prisma.business.create.mockImplementation(({ data }) => Promise.resolve({ id: 9, ...data }));
    await run(ctrl.register, { code: 'BIZ-0A7622', name: 'X', machineId: MID, appVersion: '1.1.2' });
    const data = prisma.business.create.mock.calls[0][0].data;
    expect(data.installedAt).toBeInstanceOf(Date);
    expect(data.lastSeenAt).toBeInstanceOf(Date);
    expect(data.localVersion).toBe('1.1.2');
  });

  test('status updates lastSeenAt/version but keeps the first installedAt', async () => {
    const first = new Date('2026-01-01');
    prisma.business.findUnique.mockResolvedValue({ id: 4, code: 'BIZ-1', machineId: MID, licenseStatus: 'ACTIVE', installedAt: first, localVersion: '1.0.0' });
    prisma.business.update.mockResolvedValue({});
    expect(await run(ctrl.status, { code: 'BIZ-1', machineId: MID, appVersion: '1.1.2' })).toMatchObject({ valid: true });
    const data = prisma.business.update.mock.calls[0][0].data;
    expect(data.lastSeenAt).toBeInstanceOf(Date);
    expect(data.localVersion).toBe('1.1.2');
    expect(data).not.toHaveProperty('installedAt');
  });

  test('a junk appVersion is ignored, and a failed tracking write does not break the answer', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 4, code: 'BIZ-1', machineId: MID, licenseStatus: 'ACTIVE', installedAt: new Date() });
    prisma.business.update.mockRejectedValue(new Error('db down'));
    expect(await run(ctrl.status, { code: 'BIZ-1', machineId: MID, appVersion: '<script>' })).toMatchObject({ valid: true });
    expect(prisma.business.update.mock.calls[0][0].data).not.toHaveProperty('localVersion');
  });

  test('a PC that does not match gets no check-in recorded', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 4, code: 'BIZ-1', machineId: OTHER, licenseStatus: 'ACTIVE' });
    await run(ctrl.status, { code: 'BIZ-1', machineId: MID });
    expect(prisma.business.update).not.toHaveBeenCalled();
  });
});

describe('installations — deployment type', () => {
  test('a business registered from an installed copy is marked LOCAL', async () => {
    prisma.business.findUnique.mockResolvedValue(null);
    prisma.business.create.mockImplementation(({ data }) => Promise.resolve({ id: 9, ...data }));
    await run(ctrl.register, { code: 'BIZ-0A7622', name: 'X', machineId: MID });
    expect(prisma.business.create.mock.calls[0][0].data.deploymentType).toBe('LOCAL');
  });
});

describe('installations — moved to the cloud', () => {
  test('status tells an installed copy of a CLOUD business that it moved, with where to go', async () => {
    process.env.APP_URL = 'https://finara.example.com/';
    prisma.business.findUnique.mockResolvedValue({ id: 4, code: 'BIZ-1', machineId: null, deploymentType: 'CLOUD', licenseStatus: 'ACTIVE' });
    expect(await run(ctrl.status, { code: 'BIZ-1', machineId: MID }))
      .toMatchObject({ valid: false, reason: 'MOVED_TO_CLOUD', cloudUrl: 'https://finara.example.com' });
    delete process.env.APP_URL;
  });

  test('register does not bind a PC to a CLOUD business', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 4, code: 'BIZ-1', machineId: null, deploymentType: 'CLOUD', licenseStatus: 'ACTIVE' });
    prisma.business.update.mockResolvedValue(null);
    const res = await run(ctrl.register, { code: 'BIZ-1', name: 'X', machineId: MID });
    expect(prisma.business.update.mock.calls[0][0].data).not.toHaveProperty('machineId');
    expect(res).toMatchObject({ valid: false, reason: 'MOVED_TO_CLOUD' });
  });
});
