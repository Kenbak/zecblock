import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { downloadFile } from '@/components/ExportButton';
import { exportAddressHistory, partialNotice } from '@/lib/address-history-export';
import { getApiUrl } from '@/lib/api-config';
import { CURRENCY, isMainnet } from '@/lib/config';
import { containDialogFocus } from '@/lib/dialog-focus';

export function HistoryDialog({ address, onClose }: { address: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const job = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    const abort = () => job.current?.abort();
    window.addEventListener('pagehide', abort);
    return () => {
      abort();
      panel.close();
      window.removeEventListener('pagehide', abort);
    };
  }, []);

  async function download(event: FormEvent) {
    event.preventDefault();
    if (job.current) return;
    job.current = new AbortController();
    const { signal } = job.current;
    cancel.current?.focus();
    setBusy(true);
    setStatus('Reading history…');
    try {
      const result = await exportAddressHistory({
        address, currency: CURRENCY, apiUrl: getApiUrl(), from, to, signal,
        progress: (read, total) => setStatus(`${read.toLocaleString()} of ${total.toLocaleString()} checked`),
      });
      signal.throwIfAborted();
      if (result.count || result.partial) downloadFile(result.csv, result.filename, 'text/csv;charset=utf-8');
      const summary = result.count ? `Downloaded ${result.count.toLocaleString()} transaction${result.count === 1 ? '' : 's'}.` : 'No matching transactions in the rows checked.';
      setStatus([result.partial && partialNotice, summary, result.pricesUnavailable && 'Prices unavailable.',
        result.balancesUnavailable && 'Balances unavailable.'].filter(Boolean).join(' '));
    } catch {
      if (!signal.aborted) setStatus('Couldn’t download history. Try again.');
    } finally {
      job.current = null;
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="history-title" onCancel={onClose} onKeyDown={containDialogFocus}
      className="modal-content m-auto w-[calc(100%-2rem)] max-w-sm p-5 text-primary backdrop:bg-black/50">
      <form onSubmit={download} className="space-y-4 text-sm">
        <h2 id="history-title" className="font-semibold text-base">Full history (CSV)</h2>
        <p className="text-secondary">Leave dates blank for all history. Checks the newest 10,000 transactions.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="min-w-0">From (UTC)
            <input type="date" disabled={busy} max={to} value={from} onChange={event => setFrom(event.target.value)}
              className="mt-1 w-full min-w-0 rounded-md border border-cipher-border bg-cipher-surface p-2 text-xs" />
          </label>
          <label className="min-w-0">To (UTC)
            <input type="date" disabled={busy} min={from} value={to} onChange={event => setTo(event.target.value)}
              className="mt-1 w-full min-w-0 rounded-md border border-cipher-border bg-cipher-surface p-2 text-xs" />
          </label>
        </div>
        <p className="text-xs text-muted">The first “Balance after” is the closing balance for the To date (UTC) when block times follow chain order.</p>
        {isMainnet && <p className="text-xs text-muted">Daily USD prices are blank for today and missing days.</p>}
        <p role="status" className="empty:hidden text-secondary">{status}</p>
        <div className="flex justify-end gap-2">
          <button ref={cancel} type="button" className="btn btn-md btn-secondary" onClick={onClose}>{busy ? 'Cancel' : 'Close'}</button>
          <button type="submit" disabled={busy} className="btn btn-md btn-primary">Download</button>
        </div>
      </form>
    </dialog>
  );
}
