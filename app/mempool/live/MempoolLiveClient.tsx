'use client';

import { readApiData } from '@/lib/api-client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { summarizeMempool } from '@/lib/mempool-summary';
import { getApiUrl } from '@/lib/api-config';
import { useWebSocket } from '@/hooks/useWebSocket';
import { MempoolBubbles } from '@/components/MempoolBubbles';
import { MempoolTreemap } from '@/components/MempoolTreemap';

interface MempoolTransaction {
  txid: string;
  size: number;
  type: 'transparent' | 'shielded' | 'mixed' | 'bonsai';
  /** NU8 post-quantum (Bonsai) entries (pqvin/pqvout). */
  hasBonsai?: boolean;
  time: number;
  vin: number;
  vout: number;
  vShieldedSpend: number;
  vShieldedOutput: number;
  orchardActions?: number;
  ironwoodActions?: number;
  totalOutput?: number;
}

export default function MempoolLiveClient() {
  const [transactions, setTransactions] = useState<MempoolTransaction[]>([]);
  const [stats, setStats] = useState<{ total: number; shieldedPct: number }>({ total: 0, shieldedPct: 0 });
  const [blockPulse, setBlockPulse] = useState(0);
  const router = useRouter();
  // ?view=treemap so the screensaver opens in whichever visualization the
  // visitor was already looking at, and so the choice is linkable.
  const searchParams = useSearchParams();
  const view = searchParams.get('view') === 'treemap' ? 'treemap' : 'bubbles';

  // ESC returns to the regular mempool page
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') router.push('/mempool');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router]);

  const fetchMempool = async () => {
    try {
      const apiUrl = `${getApiUrl()}/v1/mempool`;
      const response = await fetch(apiUrl);
      if (!response.ok) return;
      const result = await readApiData(response);
      if (result) {
        // Post-quantum (Bonsai) transactions draw apart from ordinary transparent ones.
        setTransactions(result.transactions.map((tx: MempoolTransaction) =>
          tx.type === 'transparent' && tx.hasBonsai ? { ...tx, type: 'bonsai' as const } : tx));
        setStats({
          total: result.count,
          shieldedPct: Math.round(result.stats?.shieldedPercentage ?? 0),
        });
      }
    } catch {}
  };

  const handleWsMessage = useCallback((msg: any) => {
    if (msg.type === 'mempool_tx' && msg.data?.txid) {
      setTransactions(prev => {
        const hasShielded = msg.data.hasOrchard || msg.data.hasSapling || msg.data.hasIronwood;
        const hasTransparent = (msg.data.inputCount || 0) > 0 || (msg.data.outputCount || 0) > 0;
        const type = hasShielded && hasTransparent ? 'mixed' : hasShielded ? 'shielded' : msg.data.hasBonsai ? 'bonsai' : 'transparent';
        const newTx: MempoolTransaction = {
          txid: msg.data.txid,
          size: msg.data.size || 0,
          type: type as any,
          time: msg.data.time || Math.floor(Date.now() / 1000),
          vin: msg.data.inputCount || 0,
          vout: msg.data.outputCount || 0,
          vShieldedSpend: 0,
          vShieldedOutput: 0,
          orchardActions: msg.data.orchardActions || 0,
          ironwoodActions: msg.data.ironwoodActions || 0,
          totalOutput: msg.data.totalOutput,
        };
        const txs = [newTx, ...prev.filter(t => t.txid !== msg.data.txid)];
        setStats(s => ({ ...s, total: txs.length }));
        return txs;
      });
    } else if (msg.type === 'mempool_removed' && msg.data?.txid) {
      setTransactions(prev => {
        const txs = prev.filter(t => t.txid !== msg.data.txid);
        setStats(s => ({ ...s, total: txs.length }));
        return txs;
      });
    } else if (msg.type === 'new_block') {
      setBlockPulse(p => p + 1);
    }
  }, []);

  useWebSocket({ onMessage: handleWsMessage });

  useEffect(() => {
    fetchMempool();
    const interval = setInterval(fetchMempool, 30000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = ''; };
  }, []);

  return (
    <div className="mempool-visualization fixed inset-0 z-[9999] bg-cipher-bg-dark group/live" data-immersive="true">
      {view === 'treemap' ? (
        <MempoolTreemap transactions={transactions} className="h-full" ambient />
      ) : (
        <MempoolBubbles
          transactions={transactions}
          className="h-full"
          ambient
          stats={{ total: stats.total, shieldedPct: summarizeMempool(transactions).shieldedShare ?? 0 }}
          blockPulse={blockPulse}
        />
      )}

      {/* Back to mempool — HUD style, visible on mouse movement */}
      <Link
        href="/mempool"
        className="absolute top-5 left-5 z-50 flex items-center gap-2 px-3 py-1.5 rounded font-mono text-caption tracking-[0.25em] text-cipher-gold/70 border border-cipher-gold/25 bg-cipher-bg-dark/80 backdrop-blur-sm hover:text-primary hover:border-cipher-gold/60 hover:bg-brand-gold/10 transition duration-300 opacity-100 sm:opacity-0 sm:group-hover/live:opacity-100 focus-visible:opacity-100"
      >
        [ EXIT ]
        <kbd className="px-1 py-px rounded border border-white/15 text-caption text-white/40 tracking-normal">ESC</kbd>
      </Link>

      <Link
        href={view === 'treemap' ? '/mempool/live' : '/mempool/live?view=treemap'}
        className="absolute top-5 right-5 z-50 flex items-center gap-2 px-3 py-1.5 rounded font-mono text-caption tracking-[0.25em] text-cipher-gold/70 border border-cipher-gold/25 bg-cipher-bg-dark/80 backdrop-blur-sm hover:text-primary hover:border-cipher-gold/60 hover:bg-brand-gold/10 transition duration-300 opacity-100 sm:opacity-0 sm:group-hover/live:opacity-100 focus-visible:opacity-100"
      >
        [ {view === 'treemap' ? 'BUBBLES' : 'TREEMAP'} ]
      </Link>
    </div>
  );
}
