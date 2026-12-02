// Online server: does this client run in the cloud (our hosted copy) or on a local installation on
// their own PC — and, for a local one, is it still checking in? The operator sets the choice per
// business (Settings > Businesses > Edit > Deployment). Where it was never set, a business that
// registered a Machine ID is a local installation and anything else is cloud.
// An installation re-checks with the online server every few hours, so a long silence means it is
// off, closed or cut off from the internet — it does not mean the license is bad.
const OFFLINE_AFTER_HOURS = 24;
const DEPLOYMENT_TYPES = ['CLOUD', 'LOCAL'];

const HOUR_MS = 3600000;

// -> { kind: 'cloud' | 'local-online' | 'local-offline' | 'local-new', label, cls }
function installStatus(biz, now = Date.now()) {
  const isLocal = biz && (biz.deploymentType === 'LOCAL' || (biz.deploymentType !== 'CLOUD' && !!biz.machineId));
  if (!isLocal) return { kind: 'cloud', label: 'Cloud', cls: 'badge-blue' };
  if (!biz.lastSeenAt) return { kind: 'local-new', label: 'Local · not seen yet', cls: 'badge-yellow' };
  const hours = (now - new Date(biz.lastSeenAt).getTime()) / HOUR_MS;
  return hours <= OFFLINE_AFTER_HOURS
    ? { kind: 'local-online', label: 'Local · online', cls: 'badge-green' }
    : { kind: 'local-offline', label: 'Local · offline', cls: 'badge-red' };
}

// "just now", "5 min ago", "3 h ago", "4 d ago"
function timeAgo(date, now = Date.now()) {
  if (!date) return '—';
  const min = Math.max(0, Math.round((now - new Date(date).getTime()) / 60000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} d ago`;
}

const INSTALL_FILTERS = [
  { value: '',              label: 'All' },
  { value: 'cloud',         label: 'Cloud' },
  { value: 'local',         label: 'Local (installed)' },
  { value: 'local-offline', label: 'Local · offline' },
];

function matchesInstallFilter(biz, filter, now = Date.now()) {
  if (!filter) return true;
  const { kind } = installStatus(biz, now);
  if (filter === 'local') return kind.startsWith('local');
  return kind === filter;
}

module.exports = { OFFLINE_AFTER_HOURS, DEPLOYMENT_TYPES, installStatus, timeAgo, INSTALL_FILTERS, matchesInstallFilter };
