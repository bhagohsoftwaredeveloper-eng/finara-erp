jest.mock('../server/config/database', () => ({
  business: { findUnique: jest.fn(), update: jest.fn() },
}));
jest.mock('../server/utils/businessAccess', () => ({
  ...jest.requireActual('../server/utils/businessAccess'),
  assertBusinessDataAccess: jest.fn().mockResolvedValue(undefined),
}));

const prisma = require('../server/config/database');
const ctrl = require('../server/controllers/businessController');

const run = (user, body) => new Promise((resolve, reject) => {
  ctrl.update({ params: { id: '3' }, user, body }, { json: resolve }, reject);
});

beforeEach(() => { jest.clearAllMocks(); prisma.business.update.mockResolvedValue({ id: 3 }); });

describe('businessController.update — deployment type', () => {
  test('the operator (SUPER_ADMIN) can set CLOUD or LOCAL, and clear it with an empty value', async () => {
    await run({ id: 1, role: 'SUPER_ADMIN' }, { deploymentType: 'LOCAL' });
    expect(prisma.business.update.mock.calls[0][0].data.deploymentType).toBe('LOCAL');
    await run({ id: 1, role: 'SUPER_ADMIN' }, { deploymentType: '' });
    expect(prisma.business.update.mock.calls[1][0].data.deploymentType).toBeNull();
  });

  test('leaves it alone when not sent', async () => {
    await run({ id: 1, role: 'SUPER_ADMIN' }, { name: 'X' });
    expect(prisma.business.update.mock.calls[0][0].data).not.toHaveProperty('deploymentType');
  });

  test('a non-operator cannot change it', async () => {
    await run({ id: 2, role: 'ADMIN' }, { deploymentType: 'CLOUD' });
    expect(prisma.business.update.mock.calls[0][0].data).not.toHaveProperty('deploymentType');
  });

  test('rejects an unknown value', async () => {
    await expect(run({ id: 1, role: 'SUPER_ADMIN' }, { deploymentType: 'MOON' })).rejects.toMatchObject({ statusCode: 400 });
    expect(prisma.business.update).not.toHaveBeenCalled();
  });
});
