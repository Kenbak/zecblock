/**
 * <zecblock-bonsai-try>: an embeddable "send a post-quantum transaction" card.
 *
 *   <script type="module" src="https://bonsai-testnet.zecblock.com/embed/bonsai-try.js"></script>
 *   <zecblock-bonsai-try></zecblock-bonsai-try>
 *
 * Attributes (all optional):
 *   api       API base. Default https://api.bonsai-testnet.zecblock.com
 *   explorer  Explorer base for links. Default https://bonsai-testnet.zecblock.com
 *   wasm      Folder holding bonsai.js and bonsai_bg.wasm. Default: the
 *             explorer's /wasm/bonsai/ next to this script.
 *   theme     "dark" (default) or "light".
 *
 * Style it with CSS custom properties on the element: --zb-bg, --zb-card,
 * --zb-border, --zb-text, --zb-muted, --zb-accent (post-quantum mint),
 * --zb-gold, --zb-radius, --zb-font, --zb-mono.
 *
 * The visitor's key lives only in this page's WebAssembly memory; the widget
 * talks only to `api`.
 */

import {
  BONSAI_SIGNATURE_BYTES, ECDSA_SIGNATURE_BYTES, createSession, formatZat, getConfig, loadBonsai,
  requestCoins, signAndSend, waitForCoins, waitForConfirmation,
  type BonsaiWasm, type ChainConfig, type Coin, type SentTransaction, type Session,
} from './core.js';

const DEFAULT_API = 'https://api.bonsai-testnet.zecblock.com';
const DEFAULT_EXPLORER = 'https://bonsai-testnet.zecblock.com';
const VIZOR_URL = 'https://github.com/chainapsis/vizor-wallet/releases/tag/release/v0.0.68-bonsai.7';

const CSS = `
:host { display: block; --zb-bg: #0B0C0E; --zb-card: #111316; --zb-border: #24272D; --zb-text: #F2F3F5; --zb-muted: #8B9099;
  --zb-accent: #34E0A1; --zb-gold: #F8BC21; --zb-danger: #F26D6D; --zb-radius: 16px;
  --zb-font: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif; --zb-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--zb-text); font-family: var(--zb-font); max-width: 560px; }
:host([theme="light"]) { --zb-bg: #F6F7F9; --zb-card: #FFFFFF; --zb-border: #E2E8F0; --zb-text: #0B0C0E; --zb-muted: #5B6270; --zb-accent: #0FA372; --zb-gold: #B58300; }
* { box-sizing: border-box; }
.card { position: relative; overflow: hidden; background: var(--zb-card); border: 1px solid var(--zb-border); border-radius: var(--zb-radius); padding: 22px 22px 18px; }
.glow { position: absolute; inset: -40% -30% auto auto; width: 70%; aspect-ratio: 1; border-radius: 50%; background: radial-gradient(circle, color-mix(in srgb, var(--zb-accent) 22%, transparent), transparent 65%); pointer-events: none; }
.head { position: relative; display: flex; gap: 14px; align-items: center; }
.eyebrow { font: 500 11px/1.4 var(--zb-mono); letter-spacing: .06em; text-transform: uppercase; color: var(--zb-accent); margin: 0 0 4px; }
.title { margin: 0; font-size: 19px; font-weight: 600; letter-spacing: -.01em; }
.title b { font-weight: 600; color: var(--zb-accent); }
.sub { margin: 2px 0 0; color: var(--zb-muted); font-size: 13px; }
ol { list-style: none; margin: 16px 0 0; padding: 0; position: relative; }
li { display: flex; gap: 12px; padding: 12px 0; border-top: 1px solid var(--zb-border); transition: opacity .35s ease; }
li.pending { opacity: .42; }
.dot { flex: none; width: 28px; height: 28px; border-radius: 50%; border: 1px solid var(--zb-border); display: grid; place-items: center; font: 12px var(--zb-mono); color: var(--zb-muted); transition: all .3s ease; }
li.active .dot { border-color: var(--zb-gold); color: var(--zb-gold); }
li.busy .dot { border-color: var(--zb-gold); color: var(--zb-gold); }
li.busy .dot svg { animation: spin .9s linear infinite; }
li.done .dot { border-color: color-mix(in srgb, var(--zb-accent) 50%, transparent); background: color-mix(in srgb, var(--zb-accent) 12%, transparent); color: var(--zb-accent); }
li.error .dot { border-color: var(--zb-danger); color: var(--zb-danger); }
.name { margin: 3px 0 0; font-size: 14px; font-weight: 500; }
.detail { margin: 2px 0 0; font: 12px/1.5 var(--zb-mono); color: var(--zb-muted); word-break: break-all; }
.detail a { color: var(--zb-text); }
.err { color: var(--zb-danger); }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 14px; position: relative; }
button, .btn { appearance: none; font: 500 14px var(--zb-font); border-radius: 10px; padding: 9px 16px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; transition: transform .15s ease, opacity .2s ease, background .2s ease; }
button:active { transform: scale(.98); }
button:disabled { opacity: .6; cursor: default; }
.primary { background: var(--zb-text); color: var(--zb-bg); border: 1px solid var(--zb-text); }
.secondary { background: transparent; color: var(--zb-text); border: 1px solid var(--zb-border); }
.logo { width: 18px; height: 18px; border-radius: 4px; }
.ghost { background: transparent; color: var(--zb-muted); border: 1px solid transparent; }
.hint { font-size: 12px; color: var(--zb-muted); }
.result { margin-top: 16px; padding: 14px; border-radius: 12px; border: 1px solid color-mix(in srgb, var(--zb-accent) 35%, transparent); background: color-mix(in srgb, var(--zb-accent) 5%, transparent); animation: rise .5s cubic-bezier(.2,.8,.2,1) both; }
.result .top { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
.label { font: 500 11px var(--zb-mono); text-transform: uppercase; letter-spacing: .06em; color: var(--zb-accent); }
.height { font: 20px var(--zb-mono); color: var(--zb-text); text-decoration: none; }
.txid { display: block; margin-top: 6px; font: 12px var(--zb-mono); color: var(--zb-muted); word-break: break-all; text-decoration: none; }
.bars { margin-top: 12px; display: grid; gap: 6px; }
.bar { display: grid; grid-template-columns: 84px 1fr 64px; gap: 10px; align-items: center; font-size: 12px; color: var(--zb-muted); }
.track { display: block; height: 7px; border-radius: 99px; background: color-mix(in srgb, var(--zb-border) 60%, transparent); overflow: hidden; }
.fill { display: block; height: 100%; border-radius: 99px; background: var(--zb-border); transform-origin: left; animation: grow 1.1s cubic-bezier(.2,.8,.2,1) .15s both; }
.fill.pq { background: var(--zb-accent); }
.num { font-family: var(--zb-mono); text-align: right; color: var(--zb-text); }
.foot { margin: 14px 0 0; font-size: 11px; color: var(--zb-muted); position: relative; }
.foot a { color: var(--zb-muted); }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes rise { from { opacity: 0; transform: translateY(6px); } }
@keyframes grow { from { transform: scaleX(0); } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }
`;

const HEX = '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z" stroke="var(--zb-accent)" stroke-width="1.5" stroke-linejoin="round"/><path d="M12 8.2l3.3 1.9v3.8L12 15.8l-3.3-1.9v-3.8z" fill="var(--zb-accent)"/></svg>';
const CHECK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SPIN = '<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>';

type Phase = 'idle' | 'loading' | 'keyed' | 'funding' | 'confirming' | 'funded' | 'signing' | 'sent' | 'confirmed';
const ORDER: Phase[] = ['idle', 'loading', 'keyed', 'funding', 'confirming', 'funded', 'signing', 'sent', 'confirmed'];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export class ZecBlockBonsaiTry extends HTMLElement {
  static observedAttributes = ['api', 'explorer', 'wasm', 'theme'];
  private root: ShadowRoot;
  private phase: Phase = 'idle';
  private error: { step: number; message: string } | null = null;
  private config: ChainConfig | null = null;
  private configError: string | null = null;
  private wasm: BonsaiWasm | null = null;
  private session: Session | null = null;
  private coins: Coin[] = [];
  private fundTxid: string | null = null;
  private sent: SentTransaction | null = null;
  private height: number | null = null;
  private abort: AbortController | null = null;

  constructor() {
    super();
    this.root = this.attachShadow({ mode: 'open' });
  }

  private get api() { return this.getAttribute('api') || DEFAULT_API; }
  private get explorer() { return (this.getAttribute('explorer') || DEFAULT_EXPLORER).replace(/\/$/, ''); }
  private get wasmBase() { return this.getAttribute('wasm') || new URL('../wasm/bonsai/', import.meta.url).href; }

  connectedCallback() {
    this.render();
    getConfig(this.api)
      .then((c) => { this.config = c; this.render(); })
      .catch((e) => { this.configError = e?.message || 'The faucet is unavailable.'; this.render(); });
  }

  disconnectedCallback() { this.abort?.abort(); }

  private set(phase: Phase) { this.phase = phase; this.render(); }

  private async run(step: number, fn: () => Promise<void>, fallback: Phase) {
    this.error = null;
    try {
      await fn();
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
      this.error = { step, message: (e as Error)?.message || 'Something went wrong.' };
      this.phase = fallback;
      this.render();
    }
  }

  private next = () => {
    const c = this.config;
    if (!c) return;
    if (this.phase === 'idle') {
      this.run(1, async () => {
        this.set('loading');
        this.wasm = this.wasm || await loadBonsai(this.wasmBase);
        this.session = createSession(this.wasm, c.network);
        this.set('keyed');
      }, 'idle');
    } else if (this.phase === 'keyed') {
      this.run(2, async () => {
        this.set('funding');
        this.abort = new AbortController();
        const paid = await requestCoins(this.api, this.session!.address);
        this.fundTxid = paid.txid;
        this.set('confirming');
        this.coins = await waitForCoins(this.api, this.session!.address, { signal: this.abort.signal });
        this.set('funded');
      }, 'keyed');
    } else if (this.phase === 'funded') {
      this.run(3, async () => {
        this.set('signing');
        await new Promise((r) => setTimeout(r, 300));
        this.sent = await signAndSend(this.wasm!, this.api, c, this.session!, this.coins);
        this.set('sent');
        this.abort = new AbortController();
        this.height = await waitForConfirmation(this.api, this.sent.txid, { signal: this.abort.signal });
        this.set('confirmed');
      }, this.sent ? 'sent' : 'funded');
    }
  };

  private reset = () => {
    this.abort?.abort();
    this.session = null; this.coins = []; this.sent = null; this.fundTxid = null; this.height = null; this.error = null;
    this.set('idle');
  };

  /** A post on X, opened only when the visitor clicks. */
  private shareUrl(sent: SentTransaction) {
    const ms = Math.max(1, Math.round(sent.signMs));
    const text = `I just sent my first post-quantum transaction on Zcash, signed in my browser with a Bonsai hash-based signature in ${ms} ms.\n\nTry it on Bonsai Testnet, via @zecblock:`;
    return esc(`https://x.com/intent/post?${new URLSearchParams({ text, url: `${this.explorer}/try-post-quantum` })}`);
  }

  private state(step: number) {
    if (this.error?.step === step) return 'error';
    const at = ORDER.indexOf(this.phase);
    const [start, busy, done] = step === 1 ? [0, 1, 2] : step === 2 ? [2, 3, 5] : [5, 6, 8];
    return at >= done ? 'done' : at >= busy ? 'busy' : at >= start ? 'active' : 'pending';
  }

  private dot(step: number) {
    const s = this.state(step);
    return s === 'done' ? CHECK : s === 'busy' ? SPIN : s === 'error' ? '!' : String(step);
  }

  private render() {
    const c = this.config;
    const unit = c?.network === 'main' ? 'ZEC' : 'TAZ';
    const drip = c ? formatZat(c.faucet.dripZat) : '…';
    const e = this.error;
    const short = (a: string) => `${a.slice(0, 14)}…${a.slice(-8)}`;
    const total = this.coins.reduce((s, x) => s + BigInt(x.valueZat), BigInt(0));
    const busy = ['loading', 'funding', 'confirming', 'signing', 'sent'].includes(this.phase);
    const label: Record<Phase, string> = {
      idle: 'Create a quantum-safe key', loading: 'Growing key…', keyed: `Get ${drip} ${unit}`, funding: 'Asking the faucet…',
      confirming: 'Waiting for a block…', funded: 'Sign and send', signing: 'Signing…', sent: 'Waiting for a block…', confirmed: '',
    };
    const d1 = e?.step === 1 ? `<span class="err">${esc(e.message)}</span>`
      : this.session ? esc(short(this.session.address)) : 'Hash-based, made in this page. It never leaves your browser.';
    const d2 = e?.step === 2 ? `<span class="err">${esc(e.message)}</span>`
      : this.coins.length ? `+${formatZat(total)} ${unit} · confirmed in block #${this.coins[0].height.toLocaleString('en-US')}`
      : this.phase === 'confirming' && this.fundTxid ? `Sent · <a href="${this.explorer}/tx/${this.fundTxid}" target="_blank" rel="noopener">${this.fundTxid.slice(0, 10)}…</a> · about 25 s`
      : 'Test coins with no value, from the ZecBlock faucet.';
    const d3 = e?.step === 3 ? `<span class="err">${esc(e.message)}</span>`
      : this.sent ? `Signed in ${Math.max(1, Math.round(this.sent.signMs))} ms · ${this.sent.size.toLocaleString('en-US')} bytes · back to the faucet`
      : `One Bonsai signature, ${BONSAI_SIGNATURE_BYTES.toLocaleString('en-US')} bytes.`;
    const s = this.sent;
    const result = s ? `
      <div class="result" role="status">
        <div class="top"><span class="label">${this.phase === 'confirmed' ? 'Confirmed on-chain' : 'In the mempool'}</span>
          ${this.height ? `<a class="height" href="${this.explorer}/block/${this.height}" target="_blank" rel="noopener">#${this.height.toLocaleString('en-US')}</a>` : ''}</div>
        <a class="txid" href="${this.explorer}/tx/${s.txid}" target="_blank" rel="noopener">${s.txid}</a>
        <div class="bars">
          <div class="bar"><span>ECDSA today</span><span class="track"><span class="fill" style="width:1%"></span></span><span class="num">${ECDSA_SIGNATURE_BYTES} B</span></div>
          <div class="bar"><span>Bonsai</span><span class="track"><span class="fill pq" style="width:100%"></span></span><span class="num">${BONSAI_SIGNATURE_BYTES.toLocaleString('en-US')} B</span></div>
        </div>
        <div class="row">
          <a class="btn primary" href="${this.explorer}/tx/${s.txid}" target="_blank" rel="noopener">View transaction</a>
          <a class="btn secondary" href="${VIZOR_URL}" target="_blank" rel="noopener"><img class="logo" src="${this.explorer}/brands/vizor.png" alt="" width="18" height="18">Try it in Vizor ↗</a>
          ${this.phase === 'confirmed' ? `<a class="btn secondary" href="${this.shareUrl(s)}" target="_blank" rel="noopener"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>Share on X</a><button class="ghost" data-act="reset">Do it again</button>` : ''}
        </div>
      </div>` : '';
    const hint = this.configError ? `<span class="hint err">${esc(this.configError)}</span>`
      : c && !c.active ? '<span class="hint err">Post-quantum payments are not active on this network yet.</span>'
      : c ? '<span class="hint">Bonsai Testnet · about a minute</span>' : '<span class="hint">Connecting…</span>';

    this.root.innerHTML = `<style>${CSS}</style>
      <section class="card" aria-label="Send a post-quantum transaction">
        <div class="glow"></div>
        <div class="head">${HEX}<div>
          <p class="eyebrow">Bonsai · post-quantum</p>
          <p class="title">Send a <b>post-quantum</b> transaction</p>
          <p class="sub">Signed in your browser with a hash-based key.</p></div></div>
        <ol aria-live="polite">
          <li class="${this.state(1)}"><span class="dot">${this.dot(1)}</span><div><p class="name">Create a quantum-safe key</p><p class="detail">${d1}</p></div></li>
          <li class="${this.state(2)}"><span class="dot">${this.dot(2)}</span><div><p class="name">Get ${drip} ${unit} from the faucet</p><p class="detail">${d2}</p></div></li>
          <li class="${this.state(3)}"><span class="dot">${this.dot(3)}</span><div><p class="name">Sign and send</p><p class="detail">${d3}</p></div></li>
        </ol>
        ${this.phase !== 'confirmed' ? `<div class="row">
          <button class="primary" data-act="next" ${!c || busy || (c && !c.active) ? 'disabled' : ''}>${label[this.phase]}</button>
          ${hint}
          ${this.session && !busy ? '<button class="ghost" data-act="reset">Start over</button>' : ''}
        </div>` : ''}
        ${result}
        <p class="foot">Powered by <a href="${this.explorer}/try-post-quantum" target="_blank" rel="noopener">ZecBlock</a>. Test coins only; Bonsai is research software.</p>
      </section>`;
    this.root.querySelector('[data-act="next"]')?.addEventListener('click', this.next);
    this.root.querySelectorAll('[data-act="reset"]').forEach((b) => b.addEventListener('click', this.reset));
  }
}

if (!customElements.get('zecblock-bonsai-try')) customElements.define('zecblock-bonsai-try', ZecBlockBonsaiTry);
