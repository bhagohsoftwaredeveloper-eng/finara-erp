'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Pencil, Users, Check, X, Building2, Trash2, RotateCcw, AlertTriangle, ShieldCheck, ShieldOff, Link as LinkIcon, Copy, Mail, Blocks, Cloud } from 'lucide-react';
import toast from 'react-hot-toast';
import { businesses as bizApi, settings as settingsApi } from '@/lib/api';
import { getUser } from '@/lib/auth';
import InstallSubscription from '@/components/settings/InstallSubscription';
import { installStatus, timeAgo, INSTALL_FILTERS, matchesInstallFilter } from '@/lib/installStatus';

// ── helpers ──────────────────────────────────────────────────────
function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="bg-white dark:bg-gray-900 rounded-xl shadow-2xl w-full max-w-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-200 dark:border-gray-700">
          <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">{title}</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-gray-100 dark:hover:bg-gray-800">
            <X className="w-4 h-4 text-gray-400" />
          </button>
        </div>
        <div className="px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

// ── Main page ────────────────────────────────────────────────────
// A scheduled suspension: the license is still ACTIVE, with the date it will lock.
const fmtDay = (d) => new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });
const isoDay = (offsetDays) => new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400000).toISOString().slice(0, 10);
// The Windows/local build: the license is activated online by the operator, so here we only show the trial and the Machine ID.
const LOCAL = process.env.NEXT_PUBLIC_LOCAL_EDITION === '1';
const trialDaysLeft = (biz) => (biz.licenseIsTrial && biz.licenseExpiresAt
  ? Math.ceil((new Date(biz.licenseExpiresAt) - Date.now()) / 86400000) : null);
const licenseBadge = (biz) => (biz.licenseStatus === 'ACTIVE'
  ? (biz.suspendAt ? { cls: 'badge-yellow', text: `Active · suspends ${fmtDay(biz.suspendAt)}` } : { cls: 'badge-green', text: 'Active' })
  : biz.licenseStatus === 'SUSPENDED' ? { cls: 'badge-red', text: 'Suspended' } : { cls: 'badge-yellow', text: 'Pending' });

export default function BusinessesPanel() {
  const [list,    setList]    = useState([]);
  const [users,   setUsers]   = useState([]);     // all system users
  const [loading, setLoading] = useState(true);

  // Modal state
  const [editBiz,    setEditBiz]    = useState(null);   // business object or 'new'
  const [manageId,   setManageId]   = useState(null);   // businessId for user mgmt
  const [bizUsers,   setBizUsers]   = useState([]);     // users in manageId business
  const [form,       setForm]       = useState({ code:'', name:'', tin:'', address:'', phone:'', email:'', companyType:'', taxType:'', booksStartDate:'', deploymentType:'' });
  const [resetBiz,    setResetBiz]    = useState(null);   // business object mid-confirm
  const [resetPhrase, setResetPhrase] = useState('');
  const [resetting,   setResetting]   = useState(false);

  const [moveBiz,   setMoveBiz]   = useState(null);   // local installation being moved to the cloud
  const [movePaidUntil, setMovePaidUntil] = useState('');
  const [moveNote,  setMoveNote]  = useState('');
  const [moving,    setMoving]    = useState(false);
  const [search,        setSearch]        = useState('');     // matches code, name or Machine ID
  const [installFilter, setInstallFilter] = useState('');     // '' | 'hosted' | 'local' | 'local-offline' (online server only)
  const [machineInput,  setMachineInput]  = useState('');       // Machine ID typed to activate/suspend an installed copy
  const [licenseBiz,    setLicenseBiz]    = useState(null);   // business object for the license panel
  const [licenseAction, setLicenseAction] = useState(null);   // 'activate' | 'suspend'
  const [licenseNote,   setLicenseNote]   = useState('');
  const [suspendMode,   setSuspendMode]   = useState('date');   // 'now' | 'date': suspend at once, or give time to pay
  const [suspendDate,   setSuspendDate]   = useState(isoDay(14));
  const [linkAmount,      setLinkAmount]      = useState('');
  const [linkDescription, setLinkDescription] = useState('');
  const [generatingLink,  setGeneratingLink]  = useState(false);
  const [savingLicense,   setSavingLicense]   = useState(false);

  const me = getUser();
  const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(me?.role);
  const isSuperAdmin = me?.role === 'SUPER_ADMIN';
  const router = useRouter();

  async function load() {
    try {
      const [bRes, uRes] = await Promise.all([
        // SUPER_ADMIN manages every company's license here; client companies
        // come back flagged isOwned:false and offer no data-level actions.
        bizApi.list(isSuperAdmin ? { scope: 'manage' } : undefined),
        settingsApi.listUsers(),
      ]);
      setList(bRes.data);
      setUsers(uRes.data);
    } catch { toast.error('Failed to load data'); }
    finally  { setLoading(false); }
  }

  // Non-admins have their own page; don't fire the admin-only calls at all.
  useEffect(() => {
    if (!isAdmin) { router.replace('/my-businesses'); return; }
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Business create/update ──────────────────────────────────
  function openCreate() {
    setForm({ code:'', name:'', tin:'', address:'', phone:'', email:'', companyType:'', taxType:'', booksStartDate:'', deploymentType: LOCAL ? '' : 'CLOUD' });
    setEditBiz('new');
  }

  function openEdit(biz) {
    setForm({ code: biz.code, name: biz.name, tin: biz.tin||'', address: biz.address||'', phone: biz.phone||'', email: biz.email||'', taxType: biz.taxType||'', booksStartDate: biz.booksStartDate?.split('T')[0] || '', deploymentType: biz.deploymentType||'' });
    setEditBiz(biz);
  }

  async function saveBiz(e) {
    e.preventDefault();
    try {
      if (editBiz === 'new') {
        await bizApi.create(form);
        toast.success('Business created — pending license activation');
      } else {
        await bizApi.update(editBiz.id, form);
        toast.success('Business updated');
      }
      setEditBiz(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Save failed');
    }
  }

  // ── License ──────────────────────────────────────────────────
  async function confirmLicenseAction() {
    setSavingLicense(true);
    try {
      const status = licenseAction === 'activate' ? 'ACTIVE' : 'SUSPENDED';
      const scheduled = status === 'SUSPENDED' && suspendMode === 'date';
      const { data } = await bizApi.updateLicense(licenseBiz.id, {
        status, note: licenseNote || undefined, ...(scheduled && { effectiveDate: suspendDate }),
      });
      toast.success(status === 'ACTIVE' ? 'License activated'
        : scheduled ? `Suspension scheduled for ${fmtDay(data.suspendAt)}` : 'License suspended');
      setLicenseBiz((b) => ({ ...b, ...data }));
      setLicenseAction(null);
      setLicenseNote('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update license');
    } finally {
      setSavingLicense(false);
    }
  }

  // Installed copies are activated or suspended by confirming their Machine ID (the server checks it too).
  async function machineLicenseAction(status, rebind = false) {
    setSavingLicense(true);
    try {
      const { data } = await bizApi.updateLicense(licenseBiz.id, { status, machineId: machineInput.trim(), ...(rebind && { rebind: true }) });
      toast.success(status === 'ACTIVE' ? 'License activated' : 'License suspended');
      setLicenseBiz((b) => ({ ...b, ...data }));
      setMachineInput('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update license');
    } finally {
      setSavingLicense(false);
    }
  }

  function copyText(text) {
    navigator.clipboard?.writeText(text).then(() => toast.success('Copied'), () => toast.error('Could not copy'));
  }

  useEffect(() => { setMachineInput(''); }, [licenseBiz?.id]);

  async function confirmMoveToCloud() {
    setMoving(true);
    try {
      await bizApi.moveToCloud(moveBiz.id, { paidUntil: movePaidUntil || undefined, note: moveNote || undefined });
      toast.success(`${moveBiz.name} is now a cloud business. The installed copy will lock on its next check.`);
      setMoveBiz(null);
      load();
    } catch (err) { toast.error(err.response?.data?.error || 'Could not move to the cloud'); }
    finally { setMoving(false); }
  }

  async function cancelScheduledSuspension() {
    if (!confirm(`Cancel the scheduled suspension of ${licenseBiz.name}?`)) return;
    setSavingLicense(true);
    try {
      const { data } = await bizApi.cancelScheduledSuspension(licenseBiz.id, licenseNote || undefined);
      toast.success('Scheduled suspension cancelled');
      setLicenseBiz((b) => ({ ...b, ...data }));
      setLicenseNote('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to cancel the suspension');
    } finally {
      setSavingLicense(false);
    }
  }

  async function generatePaymentLink() {
    setGeneratingLink(true);
    try {
      const { data } = await bizApi.generatePaymentLink(licenseBiz.id, {
        amount: Number(linkAmount),
        description: linkDescription || undefined,
      });
      toast.success('Payment link generated');
      setLicenseBiz((b) => ({ ...b, paymentLinkUrl: data.paymentLinkUrl }));
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to generate payment link');
    } finally {
      setGeneratingLink(false);
    }
  }

  function copyPaymentLink(url) {
    navigator.clipboard.writeText(url);
    toast.success('Link copied');
  }

  // ── Demo data reset ────────────────────────────────────────────
  async function confirmResetDemo() {
    if (resetPhrase !== 'RESET DEMO') return;
    setResetting(true);
    try {
      const { data } = await bizApi.resetDemo();
      toast.success(data.message || 'Demo account reset');
      setResetBiz(null);
      setResetPhrase('');
      load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Reset failed');
    } finally {
      setResetting(false);
    }
  }

  // ── User access management ──────────────────────────────────
  async function openManage(bizId) {
    setManageId(bizId);
    try {
      const { data } = await bizApi.listUsers(bizId);
      setBizUsers(data);
    } catch { toast.error('Failed to load users'); }
  }

  const bizUserIds = new Set(bizUsers.map((u) => u.id));

  async function toggleUser(userId) {
    try {
      if (bizUserIds.has(userId)) {
        await bizApi.revokeUser(manageId, userId);
        toast.success('Access revoked');
      } else {
        await bizApi.grantUser(manageId, userId);
        toast.success('Access granted');
      }
      const { data } = await bizApi.listUsers(manageId);
      setBizUsers(data);
      // The business switcher is loaded once per page load: reload so your own change shows in it.
      if (userId === me?.id) setTimeout(() => window.location.reload(), 700);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Failed to update access');
    }
  }

  // ── Render ──────────────────────────────────────────────────
  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-gray-400 gap-2">
        <Building2 className="w-10 h-10" />
        <p className="text-sm">Admin access required</p>
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Businesses</h1>
          <p className="page-subtitle">Manage businesses and user access for multi-business mode</p>
        </div>
        <button className="btn-primary flex items-center gap-2" onClick={openCreate}>
          <Plus className="w-4 h-4" /> New Business
        </button>
      </div>

      {isSuperAdmin && list.some((b) => b.activationRequestedAt) && (
        <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          <p className="font-semibold">Activation requests</p>
          <ul className="mt-1 space-y-0.5">
            {list.filter((b) => b.activationRequestedAt).map((b) => (
              <li key={b.id}>
                <strong>{b.name}</strong> ({b.licenseStatus === 'SUSPENDED' ? 'suspended' : 'pending'}) · {b.activationRequestedBy || 'client'} · {fmtDay(b.activationRequestedAt)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {isSuperAdmin && (
        <div className="flex flex-wrap gap-2 mb-3">
          <input
            className="input max-w-md flex-1 min-w-[14rem]"
            placeholder="Search code, name or Machine ID (e.g. BIZ-0A7622)"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {!LOCAL && (
            <select className="input w-auto" value={installFilter} onChange={(e) => setInstallFilter(e.target.value)} aria-label="Installation type">
              {INSTALL_FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
            </select>
          )}
        </div>
      )}

      {loading ? (
        <div className="card card-body text-center text-gray-400 py-16">Loading…</div>
      ) : (
        <div className="card">
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100 dark:border-gray-800">
                {['Code','Name','Type','TIN','Status','License', ...(LOCAL ? [] : ['Install']), 'Actions'].map((h) => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50 dark:divide-gray-800">
              {list.filter((biz) => {
                const q = search.trim().toLowerCase();
                return (!q || [biz.code, biz.name, biz.machineId].some((v) => String(v || '').toLowerCase().includes(q)))
                  && (LOCAL || matchesInstallFilter(biz, installFilter));
              }).map((biz) => (
                <tr key={biz.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">{biz.code}</td>
                  <td className="px-4 py-3 font-medium text-gray-900 dark:text-gray-100">
                    {biz.name}
                    {biz.machineId && <div className="font-mono text-[10px] font-normal text-gray-400 break-all" title="Machine ID of the installed PC">{biz.machineId}</div>}
                  </td>
                  <td className="px-4 py-3 text-gray-500 dark:text-gray-400">{biz.industry || '—'}</td>
                  <td className="px-4 py-3 text-gray-500 dark:text-gray-400">{biz.tin || '—'}</td>
                  <td className="px-4 py-3">
                    <span className={`badge ${biz.isActive ? 'badge-green' : 'badge-red'}`}>
                      {biz.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`badge ${licenseBadge(biz).cls}`}>{licenseBadge(biz).text}</span>
                    {biz.activationRequestedAt && (
                      <span className="badge badge-blue ml-1.5" title={`Requested by ${biz.activationRequestedBy || 'the client'} on ${fmtDay(biz.activationRequestedAt)}`}>Activation requested</span>
                    )}
                  </td>
                  {!LOCAL && (() => {
                    const inst = installStatus(biz);
                    return (
                      <td className="px-4 py-3">
                        <span className={`badge ${inst.cls}`}>{inst.label}</span>
                        {inst.kind.startsWith('local') && (
                          <div className="text-[10px] text-gray-400 mt-1"
                            title={biz.installedAt ? `Installed ${fmtDay(biz.installedAt)}` : undefined}>
                            {biz.lastSeenAt ? `last seen ${timeAgo(biz.lastSeenAt)}` : 'no check-in yet'}
                            {biz.localVersion ? ` · v${biz.localVersion}` : ''}
                          </div>
                        )}
                      </td>
                    );
                  })()}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {/* A client's company is private to its owners: the operator
                          manages its license/subscription, not its profile or staff. */}
                      {biz.isOwned !== false && (
                        <>
                          <button onClick={() => openEdit(biz)} className="btn-secondary py-1 px-2 text-xs flex items-center gap-1">
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                        </>
                      )}
                      {/* Staff access is administered by the operator for every business. */}
                      {(biz.isOwned !== false || isSuperAdmin) && (
                        <button onClick={() => openManage(biz.id)} className="btn-secondary py-1 px-2 text-xs flex items-center gap-1">
                          <Users className="w-3 h-3" /> Users
                        </button>
                      )}
                      {/* Manage mode: switch into this business's context and open
                          Settings → Modules (SUPER_ADMIN only). */}
                      {isSuperAdmin && (
                        <button
                          onClick={() => { localStorage.setItem('activeBusinessId', biz.id); window.location.href = '/settings?tab=modules'; }}
                          className="btn-secondary py-1 px-2 text-xs flex items-center gap-1"
                          title="Open this business's module settings (manage mode)"
                        >
                          <Blocks className="w-3 h-3" /> Modules
                        </button>
                      )}
                      <button onClick={() => { setLicenseBiz(biz); setLicenseAction(null); setLicenseNote(''); setLinkAmount(''); setLinkDescription(''); }} className="btn-secondary py-1 px-2 text-xs flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" /> License
                      </button>
                      {isSuperAdmin && !LOCAL && installStatus(biz).kind.startsWith('local') && (
                        <button onClick={() => { setMoveBiz(biz); setMovePaidUntil(biz.paidUntil ? biz.paidUntil.split('T')[0] : ''); setMoveNote(''); }}
                          className="btn-secondary py-1 px-2 text-xs flex items-center gap-1" title="The client wants the hosted Finara instead of their installed copy">
                          <Cloud className="w-3 h-3" /> Move to cloud
                        </button>
                      )}
                      {biz.code === 'DEMO' && (
                        <button
                          onClick={() => setResetBiz(biz)}
                          className="py-1 px-2 text-xs flex items-center gap-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:hover:bg-red-900/20"
                          title="Wipe demo transactions and reseed a clean baseline"
                        >
                          <RotateCcw className="w-3 h-3" /> Reset Demo Data
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!list.length && (
                <tr><td colSpan={LOCAL ? 7 : 8} className="px-4 py-12 text-center text-gray-400">No businesses found</td></tr>
              )}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Move a local installation to the cloud (operator) */}
      {moveBiz && (
        <Modal title={`Move to cloud — ${moveBiz.name}`} onClose={() => setMoveBiz(null)}>
          <div className="space-y-4">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              The client will use the hosted Finara instead of their installed copy. The installed copy locks itself on its
              next check and shows where to continue. This step does <strong>not</strong> copy the client&apos;s data over.
            </p>
            <div>
              <label className="label">Cloud plan paid through *</label>
              <input className="input" type="date" min={isoDay(1)} value={movePaidUntil} onChange={(e) => setMovePaidUntil(e.target.value)} />
            </div>
            <div>
              <label className="label">Note (optional)</label>
              <textarea className="input" rows={2} value={moveNote} onChange={(e) => setMoveNote(e.target.value)} placeholder="e.g. GCash ref #12345" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button className="btn-secondary" onClick={() => setMoveBiz(null)}>Cancel</button>
              <button className="btn-primary" disabled={moving || !movePaidUntil} onClick={confirmMoveToCloud}>{moving ? 'Moving…' : 'Move to cloud'}</button>
            </div>
          </div>
        </Modal>
      )}

      {/* Create / Edit modal */}
      {editBiz !== null && (
        <Modal title={editBiz === 'new' ? 'New Business' : `Edit — ${editBiz.name}`} onClose={() => setEditBiz(null)}>
          <form onSubmit={saveBiz} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="label">Code *</label>
                <input className="input" placeholder="e.g. BIZ-A" value={form.code} onChange={e => setForm(f => ({ ...f, code: e.target.value }))}
                  disabled={editBiz !== 'new'} required />
              </div>
              <div>
                <label className="label">Name *</label>
                <input className="input" placeholder="Business name" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} required />
              </div>
              <div>
                <label className="label">TIN</label>
                <input className="input" placeholder="000-000-000-000" value={form.tin} onChange={e => setForm(f => ({ ...f, tin: e.target.value }))} />
              </div>
              <div>
                <label className="label">Email</label>
                <input className="input" type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
              </div>
              <div>
                <label className="label">Phone</label>
                <input className="input" value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
              </div>
              <div>
                <label className="label">Address</label>
                <input className="input" value={form.address} onChange={e => setForm(f => ({ ...f, address: e.target.value }))} />
              </div>
              {editBiz === 'new' && (
                <div>
                  <label className="label">Company Type *</label>
                  <select className="input" required value={form.companyType}
                    onChange={e => setForm(f => ({ ...f, companyType: e.target.value }))}>
                    <option value="">Select a type…</option>
                    <option value="SCHOOL">School</option>
                    <option value="SERVICES">Services / Agency</option>
                    <option value="TRADING">Retail / Trading</option>
                    <option value="OTHER">Other</option>
                  </select>
                  <p className="text-[11px] text-gray-500 mt-1">
                    A School gets the school chart of accounts, fee types, grade levels and payment
                    schemes. Any other type has the School module hidden. This can&apos;t be changed later.
                  </p>
                </div>
              )}
              <div>
                <label className="label">Tax Registration</label>
                <select className="input" value={form.taxType}
                  onChange={e => setForm(f => ({ ...f, taxType: e.target.value }))}>
                  <option value="">Not specified</option>
                  <option value="VAT">VAT-registered</option>
                  <option value="NON_VAT">Non-VAT (percentage tax)</option>
                </select>
              </div>
              {isSuperAdmin && !LOCAL && (
                <div>
                  <label className="label">Deployment</label>
                  <select className="input" value={form.deploymentType}
                    onChange={e => setForm(f => ({ ...f, deploymentType: e.target.value }))}>
                    <option value="">Not specified</option>
                    <option value="CLOUD">Cloud — the client uses our hosted Finara</option>
                    <option value="LOCAL">Local — installed on the client&apos;s PC</option>
                  </select>
                  <p className="text-[11px] text-gray-500 mt-1">
                    What this client asked for. A local installation reports back here when it checks
                    in, so you can see whether it is online.
                  </p>
                </div>
              )}
              <div>
                <label className="label">Books Start Date</label>
                <input className="input" type="date" value={form.booksStartDate}
                  onChange={e => setForm(f => ({ ...f, booksStartDate: e.target.value }))} />
                <p className="text-[11px] text-gray-500 mt-1">
                  The first day this business keeps its books in Finara. Documents dated before
                  it are recorded for history only and never post to the general ledger —
                  leave blank if you have no cutover.
                </p>
              </div>
            </div>
            {editBiz === 'new' && (
              <p className="text-xs text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 rounded-lg px-3 py-2">
                The full Chart of Accounts will be automatically cloned from the default business.
              </p>
            )}
            <div className="flex justify-end gap-3 pt-2">
              <button type="button" className="btn-secondary" onClick={() => setEditBiz(null)}>Cancel</button>
              <button type="submit" className="btn-primary">Save Business</button>
            </div>
          </form>
        </Modal>
      )}

      {/* User access modal */}
      {manageId !== null && (
        <Modal title={`User Access — ${list.find(b => b.id === manageId)?.name}`} onClose={() => setManageId(null)}>
          <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">Toggle to grant or revoke access for each user. The person who created the business always has access.</p>
          <div className="space-y-1 max-h-72 overflow-y-auto pr-1">
            {users.map((u) => {
              // Admins are tenants like everyone else: they open only what they created or were granted.
              const isForced  = u.id === list.find((b) => b.id === manageId)?.createdByUserId;
              const hasAccess = isForced || bizUserIds.has(u.id);
              return (
                <div key={u.id} className="flex items-center justify-between px-3 py-2 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800">
                  <div>
                    <p className="text-sm font-medium text-gray-800 dark:text-gray-200">{u.firstName} {u.lastName}</p>
                    <p className="text-xs text-gray-400">{u.email} · {u.role}</p>
                  </div>
                  <button
                    onClick={() => !isForced && toggleUser(u.id)}
                    disabled={isForced}
                    className={`w-8 h-5 rounded-full transition-colors relative ${hasAccess ? 'bg-blue-500' : 'bg-gray-300 dark:bg-gray-600'} ${isForced ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                    title={isForced ? 'Created this business' : (hasAccess ? 'Revoke access' : 'Grant access')}
                  >
                    <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${hasAccess ? 'translate-x-3' : ''}`} />
                  </button>
                </div>
              );
            })}
          </div>
          <div className="flex justify-end pt-4">
            <button className="btn-secondary" onClick={() => setManageId(null)}>Done</button>
          </div>
        </Modal>
      )}

      {/* Reset demo data modal */}
      {resetBiz !== null && (
        <Modal title={`Reset Demo Data — ${resetBiz.name}`} onClose={() => { setResetBiz(null); setResetPhrase(''); }}>
          <div className="flex items-start gap-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-3 mb-4">
            <AlertTriangle className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5" />
            <p className="text-xs text-red-700 dark:text-red-300">
              This permanently deletes every invoice, bill, journal entry, expense voucher, and
              daily remittance in <b>{resetBiz.name}</b>, then rebuilds it with a fresh Chart of
              Accounts and sample customers/vendors/employees — <b>AR and AP will be empty</b>,
              ready for a live demo. This only ever affects the demo business — no other business
              is touched.
            </p>
          </div>
          <label className="label">Type <span className="font-mono font-semibold">RESET DEMO</span> to confirm</label>
          <input
            className="input font-mono"
            value={resetPhrase}
            onChange={(e) => setResetPhrase(e.target.value)}
            placeholder="RESET DEMO"
            autoFocus
          />
          <div className="flex justify-end gap-3 pt-4">
            <button className="btn-secondary" onClick={() => { setResetBiz(null); setResetPhrase(''); }}>Cancel</button>
            <button
              className="btn-danger"
              disabled={resetPhrase !== 'RESET DEMO' || resetting}
              onClick={confirmResetDemo}
            >
              {resetting ? 'Resetting…' : 'Reset Demo Data'}
            </button>
          </div>
        </Modal>
      )}

      {/* License modal */}
      {licenseBiz !== null && (
        <Modal title={`License — ${licenseBiz.name}`} onClose={() => { setLicenseBiz(null); setLicenseAction(null); setLicenseNote(''); }}>
          <div className="mb-4">
            <span className={`badge ${licenseBadge(licenseBiz).cls}`}>{licenseBadge(licenseBiz).text}</span>
            {licenseBiz.activationRequestedAt && (
              <p className="text-sm text-blue-700 mt-2">
                Activation requested by <strong>{licenseBiz.activationRequestedBy || 'the client'}</strong> on {fmtDay(licenseBiz.activationRequestedAt)}.
              </p>
            )}
          </div>

          {LOCAL && (
            <div className="mb-4 border border-gray-200 dark:border-gray-700 rounded-lg p-4 space-y-3">
              {licenseBiz.licenseIsTrial && licenseBiz.licenseExpiresAt && (
                <p className="text-sm text-gray-800 dark:text-gray-200">
                  30-day trial ends <strong>{fmtDay(licenseBiz.licenseExpiresAt)}</strong>
                  {trialDaysLeft(licenseBiz) > 0 ? ` (${trialDaysLeft(licenseBiz)} day${trialDaysLeft(licenseBiz) === 1 ? '' : 's'} left)` : ' (ended)'}.
                </p>
              )}
              {licenseBiz.machineId && (
                <div>
                  <label className="label">Machine ID</label>
                  <p className="text-xs text-gray-500 mb-1">Send this to Finara to activate your license after the trial.</p>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 text-[11px] break-all bg-gray-50 dark:bg-gray-800 rounded-lg px-3 py-2 select-all">{licenseBiz.machineId}</code>
                    <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => copyText(licenseBiz.machineId)}>
                      <Copy className="w-3 h-3" /> Copy
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Both license-administration panels are SUPER_ADMIN-only — only a
              SUPER_ADMIN can see a non-ACTIVE business in this list at all, and the
              payment-link + manual-activation routes are both SUPER_ADMIN-gated. */}
          {isSuperAdmin && !LOCAL && licenseBiz.machineId && (
            <InstallSubscription key={licenseBiz.id} business={licenseBiz}
              onSaved={(data) => { setLicenseBiz((b) => ({ ...b, ...data })); load(); }} />
          )}

          {isSuperAdmin && !LOCAL && licenseBiz.machineId && (
            <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-4">
              <p className="text-sm font-medium text-gray-800 dark:text-gray-200 mb-3">Installed copy &mdash; activate by Machine ID</p>
              <p className="text-xs text-gray-500 mb-1">Registered Machine ID</p>
              <div className="flex items-center gap-2 mb-3">
                <code className="flex-1 text-[11px] break-all bg-gray-50 dark:bg-gray-800 rounded-lg px-3 py-2 select-all">{licenseBiz.machineId}</code>
                <button className="btn-secondary text-xs flex items-center gap-1" onClick={() => copyText(licenseBiz.machineId)}>
                  <Copy className="w-3 h-3" /> Copy
                </button>
              </div>
              <label className="label">Machine ID</label>
              <input className="input font-mono text-xs" value={machineInput} onChange={(e) => setMachineInput(e.target.value)}
                placeholder="Paste the Machine ID to confirm" spellCheck={false} />
              {machineInput.trim() && machineInput.trim().toLowerCase() !== licenseBiz.machineId.toLowerCase() && (
                <p className="text-xs text-red-600 mt-1">Does not match this installation&apos;s Machine ID.</p>
              )}
              {(() => {
                const matches = machineInput.trim().toLowerCase() === licenseBiz.machineId.toLowerCase();
                return (
                  <div className="flex gap-2 pt-3">
                    <button className="btn-primary text-xs flex items-center gap-1" disabled={!matches || savingLicense || licenseBiz.licenseStatus === 'ACTIVE'}
                      onClick={() => machineLicenseAction('ACTIVE')}>
                      <ShieldCheck className="w-3 h-3" /> Activate
                    </button>
                    <button className="btn-danger text-xs flex items-center gap-1" disabled={!matches || savingLicense || licenseBiz.licenseStatus !== 'ACTIVE'}
                      onClick={() => machineLicenseAction('SUSPENDED')}>
                      <ShieldOff className="w-3 h-3" /> Suspend
                    </button>
                    {!matches && /^[0-9a-f]{32}\.[0-9a-f]{32}\.[0-9a-f]{32}$/i.test(machineInput.trim()) && licenseBiz.licenseStatus !== 'ACTIVE' && (
                      <button className="btn-secondary text-xs" disabled={savingLicense}
                        onClick={() => { if (window.confirm('Re-bind this license to the pasted Machine ID and activate? Only do this if it is the same PC.')) machineLicenseAction('ACTIVE', true); }}>
                        Re-bind &amp; Activate
                      </button>
                    )}
                  </div>
                );
              })()}
            </div>
          )}

          {isSuperAdmin && !LOCAL && !licenseBiz.machineId && (
            <>
              {licenseBiz.licenseStatus !== 'ACTIVE' && (
                <div className="mb-5 border border-gray-200 dark:border-gray-700 rounded-lg p-4">
                  <p className="text-sm font-medium text-gray-800 dark:text-gray-200 mb-3 flex items-center gap-2">
                    <LinkIcon className="w-4 h-4" /> Generate Payment Link
                  </p>
                  <div className="grid grid-cols-2 gap-3 mb-3">
                    <div>
                      <label className="label">Amount (PHP)</label>
                      <input className="input" type="number" min="1" step="0.01" value={linkAmount}
                        onChange={(e) => setLinkAmount(e.target.value)} placeholder="15000" />
                    </div>
                    <div>
                      <label className="label">Description</label>
                      <input className="input" value={linkDescription}
                        onChange={(e) => setLinkDescription(e.target.value)} placeholder="Optional" />
                    </div>
                  </div>
                  <button className="btn-secondary text-xs" disabled={!linkAmount || generatingLink} onClick={generatePaymentLink}>
                    {generatingLink ? 'Generating…' : 'Generate Link'}
                  </button>
                  {licenseBiz.paymentLinkUrl && (
                    <div className="mt-3 flex items-center gap-2 text-xs bg-gray-50 dark:bg-gray-800 rounded-lg px-3 py-2">
                      <span className="truncate flex-1">{licenseBiz.paymentLinkUrl}</span>
                      <button className="text-blue-600 hover:underline flex items-center gap-1" onClick={() => copyPaymentLink(licenseBiz.paymentLinkUrl)}>
                        <Copy className="w-3 h-3" /> Copy
                      </button>
                      {licenseBiz.email && (
                        <a className="text-blue-600 hover:underline flex items-center gap-1"
                          href={`mailto:${licenseBiz.email}?subject=${encodeURIComponent(`Finara license payment — ${licenseBiz.name}`)}&body=${encodeURIComponent(licenseBiz.paymentLinkUrl)}`}>
                          <Mail className="w-3 h-3" /> Send
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="border border-gray-200 dark:border-gray-700 rounded-lg p-4">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-200 mb-3">Manual Activation (offline payment)</p>
                {licenseAction === null ? (
                  <div className="flex gap-2">
                    {licenseBiz.licenseStatus !== 'ACTIVE' && (
                      <button className="btn-primary text-xs flex items-center gap-1" onClick={() => setLicenseAction('activate')}>
                        <ShieldCheck className="w-3 h-3" /> Activate License
                      </button>
                    )}
                    {licenseBiz.licenseStatus === 'ACTIVE' && (
                      <button className="btn-danger text-xs flex items-center gap-1"
                        onClick={() => {
                          setSuspendMode('date');
                          setSuspendDate(licenseBiz.suspendAt ? new Date(licenseBiz.suspendAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) : isoDay(14));
                          setLicenseAction('suspend');
                        }}>
                        <ShieldOff className="w-3 h-3" /> {licenseBiz.suspendAt ? 'Change suspension date' : 'Suspend'}
                      </button>
                    )}
                    {licenseBiz.licenseStatus === 'ACTIVE' && licenseBiz.suspendAt && (
                      <button className="btn-secondary text-xs" disabled={savingLicense} onClick={cancelScheduledSuspension}>
                        Cancel scheduled suspension
                      </button>
                    )}
                  </div>
                ) : (
                  <div>
                    {licenseAction === 'suspend' && (
                      <div className="mb-4 space-y-2">
                        <label className="flex items-center gap-2 text-sm cursor-pointer">
                          <input type="radio" name="suspendMode" checked={suspendMode === 'date'} onChange={() => setSuspendMode('date')} />
                          Suspend on a date, so they have time to pay
                        </label>
                        {suspendMode === 'date' && (
                          <div className="ml-6 space-y-1">
                            <input type="date" className="input w-48" value={suspendDate} min={isoDay(1)} max={isoDay(365)}
                              onChange={(e) => e.target.value && setSuspendDate(e.target.value)} />
                            <p className="text-xs text-gray-500">
                              They keep full access, and see a reminder, until midnight (Manila time) at the start of this date. A payment received before then cancels it, and you can cancel it any time.
                            </p>
                          </div>
                        )}
                        <label className="flex items-center gap-2 text-sm cursor-pointer">
                          <input type="radio" name="suspendMode" checked={suspendMode === 'now'} onChange={() => setSuspendMode('now')} />
                          Suspend now
                        </label>
                      </div>
                    )}
                    <label className="label">Note (optional)</label>
                    <textarea className="input" rows={2} value={licenseNote} onChange={(e) => setLicenseNote(e.target.value)}
                      placeholder="e.g. GCash ref #12345, PHP 15,000, paid 2026-09-11" />
                    <div className="flex justify-end gap-2 pt-3">
                      <button className="btn-secondary text-xs" onClick={() => { setLicenseAction(null); setLicenseNote(''); }}>Cancel</button>
                      <button className="btn-primary text-xs" disabled={savingLicense} onClick={confirmLicenseAction}>
                        {savingLicense ? 'Saving…' : licenseAction === 'activate' ? 'Confirm Activate' : suspendMode === 'date' ? 'Schedule suspension' : 'Suspend now'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          <div className="flex justify-end pt-4">
            <button className="btn-secondary" onClick={() => { setLicenseBiz(null); setLicenseAction(null); setLicenseNote(''); }}>Close</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
