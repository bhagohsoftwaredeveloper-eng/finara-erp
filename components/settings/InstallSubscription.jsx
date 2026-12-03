'use client';
import { useEffect, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { businesses as bizApi, orders as ordersApi } from '@/lib/api';

const PLANS = [
  { key: 'MONTHLY', label: 'Monthly' },
  { key: 'YEARLY',  label: 'Yearly' },
  { key: 'CUSTOM',  label: 'Custom date' },
];
const TYPE_BY_INDUSTRY = { School: 'SCHOOL', 'Services / Agency': 'SERVICES', 'Retail / Trading': 'TRADING' };
const fmtDay = (d) => new Date(d).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Asia/Manila' });

// Same rule as the server (utils/orderPricing.computePaidUntil), for the preview only.
function addPeriod(from, plan) {
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (plan === 'YEARLY' ? 12 : 1));
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d;
}

// Plan + payment for an installed copy, applied together with its license.
export default function InstallSubscription({ business, onSaved }) {
  const [plan, setPlan] = useState('MONTHLY');
  const [validUntil, setValidUntil] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [prices, setPrices] = useState([]);
  const [busy, setBusy] = useState(false);
  const [licenseKey, setLicenseKey] = useState('');

  const showKey = async () => {
    try {
      const { data } = await bizApi.licenseKey(business.id);
      setLicenseKey(data.licenseKey);
    } catch (err) { toast.error(err.response?.data?.error || 'Could not get the license key'); }
  };

  const copyKey = async () => {
    try { await navigator.clipboard.writeText(licenseKey); toast.success('License key copied'); }
    catch { toast.error('Select the key and copy it manually'); }
  };

  useEffect(() => {
    ordersApi.admin.prices().then(({ data }) => setPrices(Array.isArray(data) ? data : data.prices || [])).catch(() => {});
  }, []);

  // Suggest the list price; the operator can overwrite it.
  useEffect(() => {
    const type = TYPE_BY_INDUSTRY[business.industry] || 'OTHER';
    const price = prices.find((p) => p.companyType === type && p.period === plan);
    setAmount(price ? String(Number(price.amount)) : '');
  }, [prices, plan, business.industry]);

  const running = business.paidUntil && new Date(business.paidUntil) > new Date();
  const preview = plan === 'CUSTOM'
    ? (validUntil ? new Date(`${validUntil}T23:59:59+08:00`) : null)
    : addPeriod(running ? business.paidUntil : new Date(), plan);
  const tomorrow = new Date(Date.now() + 32 * 3600 * 1000).toISOString().slice(0, 10);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await bizApi.subscribe(business.id, {
        plan, amount: Number(amount), reference: reference.trim() || undefined,
        ...(plan === 'CUSTOM' && { validUntil }),
      });
      toast.success(`Valid until ${fmtDay(data.paidUntil)}`);
      setReference('');
      const { licenseKey: key, ...saved } = data;
      setLicenseKey(key || '');
      onSaved(saved);
    } catch (err) {
      toast.error(err.response?.data?.error || 'Could not save the subscription');
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="mb-5 border border-gray-200 dark:border-gray-700 rounded-lg p-4 space-y-3">
      <p className="text-sm font-medium text-gray-800 dark:text-gray-200">Subscription</p>
      {business.paidUntil && (
        <p className="text-xs text-gray-500">Current expiry: <strong>{fmtDay(business.paidUntil)}</strong>{running ? '' : ' (expired)'}</p>
      )}
      <div className="grid grid-cols-3 gap-2">
        {PLANS.map((p) => (
          <label key={p.key} className={`border rounded-lg p-2 cursor-pointer text-xs text-center font-semibold ${plan === p.key ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30' : 'border-gray-200 dark:border-gray-700'}`}>
            <input type="radio" className="sr-only" checked={plan === p.key} onChange={() => setPlan(p.key)} />
            {p.label}
          </label>
        ))}
      </div>
      {plan === 'CUSTOM' && (
        <div><label className="label">Valid until</label>
          <input type="date" className="input" required min={tomorrow} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div><label className="label">Amount (PHP)</label>
          <input type="number" min="0" step="0.01" className="input" required value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div><label className="label">Reference</label>
          <input className="input" maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. GCash ref no." /></div>
      </div>
      {preview && <p className="text-xs text-gray-500">Will be valid until <strong>{fmtDay(preview)}</strong>, then 3 days grace before it locks.</p>}
      <button type="submit" className="btn-primary text-xs flex items-center gap-1" disabled={busy}>
        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldCheck className="w-3 h-3" />}
        {business.licenseStatus === 'ACTIVE' ? 'Renew' : 'Activate'}
      </button>
      {licenseKey ? (
        <div>
          <label className="label">License key (paste into the installation)</label>
          <textarea className="input font-mono text-[11px] break-all" rows={4} readOnly value={licenseKey} onFocus={(e) => e.target.select()} />
          <button type="button" className="btn-secondary text-xs mt-2" onClick={copyKey}>Copy key</button>
        </div>
      ) : business.licenseStatus === 'ACTIVE' && running && (
        <button type="button" className="text-xs text-blue-600 hover:underline block" onClick={showKey}>Show license key</button>
      )}
    </form>
  );
}
