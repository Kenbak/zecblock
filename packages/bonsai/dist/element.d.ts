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
export declare class ZecBlockBonsaiTry extends HTMLElement {
    static observedAttributes: string[];
    private root;
    private phase;
    private error;
    private config;
    private configError;
    private wasm;
    private session;
    private coins;
    private fundTxid;
    private sent;
    private height;
    private abort;
    constructor();
    private get api();
    private get explorer();
    private get wasmBase();
    connectedCallback(): void;
    disconnectedCallback(): void;
    private set;
    private run;
    private next;
    private reset;
    /** A post on X, opened only when the visitor clicks. */
    private shareUrl;
    private state;
    private dot;
    private render;
}
