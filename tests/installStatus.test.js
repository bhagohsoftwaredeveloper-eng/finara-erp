const m = require('../lib/installStatus');

const NOW = Date.parse('2026-12-02T10:00:00Z');
const ago = (h) => new Date(NOW - h * 3600000).toISOString();

describe('installStatus', () => {
  test('nothing set and no machineId is a cloud business', () => {
    expect(m.installStatus({ machineId: null }, NOW).kind).toBe('cloud');
  });
  test('the operator choice wins over the Machine ID', () => {
    expect(m.installStatus({ deploymentType: 'CLOUD', machineId: 'x', lastSeenAt: ago(1) }, NOW).kind).toBe('cloud');
    expect(m.installStatus({ deploymentType: 'LOCAL', machineId: null }, NOW).kind).toBe('local-new');
  });
  test('a registered local installation that never checked in', () => {
    expect(m.installStatus({ machineId: 'x' }, NOW).kind).toBe('local-new');
  });
  test('checked in within 24h is online, older is offline', () => {
    expect(m.installStatus({ machineId: 'x', lastSeenAt: ago(23) }, NOW).kind).toBe('local-online');
    expect(m.installStatus({ deploymentType: 'LOCAL', lastSeenAt: ago(25) }, NOW).kind).toBe('local-offline');
  });
});

describe('timeAgo', () => {
  test('formats minutes, hours and days', () => {
    expect(m.timeAgo(null, NOW)).toBe('—');
    expect(m.timeAgo(ago(0), NOW)).toBe('just now');
    expect(m.timeAgo(ago(0.5), NOW)).toBe('30 min ago');
    expect(m.timeAgo(ago(3), NOW)).toBe('3 h ago');
    expect(m.timeAgo(ago(96), NOW)).toBe('4 d ago');
  });
});

describe('matchesInstallFilter', () => {
  const cloud = { machineId: null };
  const online = { machineId: 'x', lastSeenAt: ago(1) };
  const offline = { deploymentType: 'LOCAL', lastSeenAt: ago(50) };
  const all = [cloud, online, offline];
  test('filters by kind', () => {
    expect(all.filter((b) => m.matchesInstallFilter(b, '', NOW))).toHaveLength(3);
    expect(all.filter((b) => m.matchesInstallFilter(b, 'cloud', NOW))).toEqual([cloud]);
    expect(all.filter((b) => m.matchesInstallFilter(b, 'local', NOW))).toEqual([online, offline]);
    expect(all.filter((b) => m.matchesInstallFilter(b, 'local-offline', NOW))).toEqual([offline]);
  });
});
