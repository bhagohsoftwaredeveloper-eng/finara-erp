// Machine-to-machine API for locally installed copies of Finara. An installation registers its
// business here (it then shows up in Settings > Businesses as a PENDING license) and asks for its
// status; the operator activates it with the normal License button. Authenticated by a shared
// secret (INSTALL_API_KEY) in `x-api-key`, not by a user login.
const { timingSafeEqual } = require('crypto');
const prisma = require('../config/database');
const { createError } = require('../middleware/errorHandler');
const { isDue, applyDueSuspension } = require('../utils/licenseSchedule');
const { readModules } = require('./permissionsController');
const { publicKeyBase64 } = require('../utils/licenseKey');

const CODE_RE = /^[A-Z0-9][A-Z0-9-]{2,19}$/;
const MACHINE_RE = /^[0-9a-f]{32}\.[0-9a-f]{32}\.[0-9a-f]{32}$/i;

function requireApiKey(req) {
  const expected = process.env.INSTALL_API_KEY;
  if (!expected) throw createError('Installation licensing is not configured on this server.', 503);
  const given = Buffer.from(String(req.headers['x-api-key'] || ''));
  const want = Buffer.from(expected);
  if (given.length !== want.length || !timingSafeEqual(given, want)) throw createError('Invalid API key', 401);
}

function readIdentity(body) {
  const code = String(body.code || '').trim().toUpperCase();
  const machineId = String(body.machineId || '').trim().toLowerCase();
  if (!CODE_RE.test(code)) throw createError('A valid business code is required', 400);
  if (!MACHINE_RE.test(machineId)) throw createError('A valid machineId is required', 400);
  return { code, machineId };
}

// Check-in bookkeeping the online operator sees in Settings > Businesses: first seen, last seen, app version.
const VERSION_RE = /^[0-9A-Za-z.+-]{1,30}$/;
function seenFields(biz, body, now = new Date()) {
  const v = String(body.appVersion || '').trim();
  return {
    lastSeenAt: now,
    ...(!biz.installedAt && { installedAt: now }),
    ...(VERSION_RE.test(v) && v !== biz.localVersion && { localVersion: v }),
  };
}

// What the installation needs to know: is it licensed right now? It also gets the public key
// that verifies pasted license keys, so nothing has to be configured on its side.
async function statusOf(biz) {
  const licensePublicKey = await publicKeyBase64().catch(() => null);
  return { ...(await licenseOf(biz)), ...(licensePublicKey && { licensePublicKey }) };
}

async function licenseOf(biz) {
  if (isDue(biz) && (await applyDueSuspension(biz).catch(() => false))) biz = { ...biz, licenseStatus: 'SUSPENDED' };
  // The operator controls the installed copy's modules from Settings > Businesses here; it applies them on its next check.
  const modules = await readModules(biz.id).catch(() => undefined);
  // The client moved to the hosted Finara: the installed copy locks itself and shows where to go.
  if (biz.deploymentType === 'CLOUD') {
    const url = (process.env.APP_URL || process.env.FRONTEND_URL || '').replace(/\/+$/, '');
    return { valid: false, reason: 'MOVED_TO_CLOUD', ...(url && { cloudUrl: url }), modules };
  }
  if (biz.licenseStatus === 'ACTIVE') {
    return { valid: true, licenseId: biz.code, isTrial: false, expiresAt: biz.paidUntil || null, modules };
  }
  return { valid: false, reason: biz.licenseStatus === 'SUSPENDED' ? 'SUSPENDED' : 'PENDING', modules };
}

// Idempotent: a reinstall on the same PC returns the existing record; a code already bound to a
// different machine is refused.
exports.register = async (req, res, next) => {
  try {
    requireApiKey(req);
    const { code, machineId } = readIdentity(req.body);
    const name = String(req.body.name || '').trim();
    if (!name) throw createError('Company name is required', 400);

    let biz = await prisma.business.findUnique({ where: { code } });
    if (biz) {
      if (biz.machineId && biz.machineId !== machineId) throw createError('This business code is already registered on another computer.', 409);
      // Fill in what an earlier registration left out (e.g. the company type).
      const optional = (k, max) => (req.body[k] ? String(req.body[k]).trim().slice(0, max) : null);
      const fill = seenFields(biz, req.body);
      if (!biz.deploymentType) fill.deploymentType = 'LOCAL'; // it registered from an installed copy
      if (!biz.machineId && biz.deploymentType !== 'CLOUD') fill.machineId = machineId; // a business moved to the cloud is not re-bound to a PC
      for (const [k, max] of [['industry', 80], ['taxType', 20], ['tin', 30], ['email', 150], ['phone', 30], ['address', 2000]]) {
        if (!biz[k] && optional(k, max)) fill[k] = optional(k, max);
      }
      biz = (await prisma.business.update({ where: { id: biz.id }, data: fill })) || { ...biz, ...fill };
    } else {
      const optional = (k, max) => (req.body[k] ? String(req.body[k]).trim().slice(0, max) : null);
      biz = await prisma.business.create({
        data: {
          code, name: name.slice(0, 150), machineId, licenseStatus: 'PENDING',
          tin: optional('tin', 30), email: optional('email', 150), phone: optional('phone', 30), address: optional('address', 2000),
          industry: optional('industry', 80), taxType: optional('taxType', 20),
          deploymentType: 'LOCAL', // registered from an installed copy
          ...seenFields({}, req.body),
        },
      });
      await prisma.licenseEvent.create({
        data: { businessId: biz.id, eventType: 'CREATED', note: 'Registered from a local installation' },
      });
    }
    res.json({ registered: true, ...(await statusOf(biz)) });
  } catch (err) { next(err); }
};

exports.status = async (req, res, next) => {
  try {
    requireApiKey(req);
    const { code, machineId } = readIdentity(req.body);
    const biz = await prisma.business.findUnique({ where: { code } });
    if (!biz) return res.json({ valid: false, reason: 'NOT_FOUND' });
    if (biz.machineId && biz.machineId !== machineId) return res.json({ valid: false, reason: 'MACHINE_MISMATCH' });
    // Not fatal: a failed bookkeeping write must never block the license answer.
    await Promise.resolve(prisma.business.update({ where: { id: biz.id }, data: seenFields(biz, req.body) })).catch(() => {});
    res.json(await statusOf(biz));
  } catch (err) { next(err); }
};
