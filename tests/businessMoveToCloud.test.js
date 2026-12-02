jest.mock('../server/config/database', () => ({
  business: { findUnique: jest.fn(), update: jest.fn() },
  licenseEvent: { create: jest.fn() },
}));
jest.mock('../server/utils/audit', () => ({ recordAudit: jest.fn().mockResolvedValue(undefined) }));

const prisma = require('../server/config/database');
const ctrl = require('../server/controllers/businessController');

const MID = `${'a'.repeat(32)}.${'b'.repeat(32)}.${'c'.repeat(32)}`;
const future = new Date(Date.now() + 30 * 86400000).toISOString();
const run = (body, id = 3) => new Promise((resolve, reject) => {
  ctrl.moveToCloud({ params: { id: String(id) }, user: { id: 1, role: 'SUPER_ADMIN' }, body }, { json: resolve }, reject);
});

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.LOCAL_EDITION;
  prisma.business.update.mockImplementation(({ data }) => Promise.resolve({ id: 3, ...data }));
});

describe('businessController.moveToCloud', () => {
  test('flips a local installation to CLOUD, activates it, releases the Machine ID and logs it', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 3, name: 'Juan', deploymentType: 'LOCAL', machineId: MID, licenseStatus: 'ACTIVE' });
    const out = await run({ paidUntil: future, note: 'GCash 123' });
    const data = prisma.business.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ deploymentType: 'CLOUD', machineId: null, licenseStatus: 'ACTIVE', suspendAt: null });
    expect(data.paidUntil).toBeInstanceOf(Date);
    const ev = prisma.licenseEvent.create.mock.calls[0][0].data;
    expect(ev.eventType).toBe('MOVED_TO_CLOUD');
    expect(ev.note).toContain(MID);
    expect(ev.note).toContain('GCash 123');
    expect(out.deploymentType).toBe('CLOUD');
  });

  test('a business with a Machine ID and no explicit type counts as local', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 3, name: 'Juan', deploymentType: null, machineId: MID });
    await run({ paidUntil: future });
    expect(prisma.business.update).toHaveBeenCalled();
  });

  test('refuses a business that is already on the cloud', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 3, deploymentType: 'CLOUD', machineId: null });
    await expect(run({ paidUntil: future })).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.business.update).not.toHaveBeenCalled();
  });

  test('needs a paid-through date in the future', async () => {
    prisma.business.findUnique.mockResolvedValue({ id: 3, deploymentType: 'LOCAL', machineId: MID, paidUntil: null });
    await expect(run({})).rejects.toMatchObject({ statusCode: 400 });
    await expect(run({ paidUntil: '2020-01-01' })).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.business.update).not.toHaveBeenCalled();
  });

  test('is online-only', async () => {
    process.env.LOCAL_EDITION = '1';
    await expect(run({ paidUntil: future })).rejects.toMatchObject({ statusCode: 400 });
  });
});
