// The HTML and Markdown pages share this copy, including the original revision dates.
export type LegalLine = (string | { text: string; href: string } | { strong: string })[];
export interface LegalDocument {
  path: '/privacy-policy' | '/terms';
  name: string;
  description: string;
  updated: string;
  sections: { heading: string; paragraph?: LegalLine; items?: LegalLine[] }[];
}

const contact: LegalLine = ["Questions? Reach us on ", { text: "X / Twitter", href: "https://x.com/zecblock" }, " or open an issue on ", { text: "GitHub", href: "https://github.com/Kenbak/zecblock" }, "."];

export const privacyPolicy: LegalDocument = {
  path: "/privacy-policy",
  name: "Privacy Policy",
  description: "Read how ZecBlock handles analytics, logs, local browser data, and public Zcash blockchain information while protecting visitor privacy.",
  updated: "October 30, 2026",
  sections: [
    {
      heading: "1. Who We Are",
      paragraph: ["ZecBlock (", { text: "zecblock.com", href: "/" }, ") is an open-source Zcash blockchain explorer operated by Atmosphere Labs (“we”, “us”, “our”)."],
    },
    {
      heading: "2. Information We Collect",
      paragraph: ["You can browse without creating an account. The information processed depends on the pages and tools you use."],
      items: [
        [{ strong: "Requests and diagnostics:" }, " Our hosting, API and security services process connection information such as IP addresses, requested URLs and browser headers to deliver responses, limit abuse and diagnose failures. Infrastructure providers may retain operational logs; we do not promise that requests are unlogged."],
        [{ strong: "Explorer lookups:" }, " Looking up an address, transaction or block sends that public identifier to our services. Public chain data and derived observations are indexed for the explorer. Shielded addresses, amounts and memos cannot be read from public chain data without the required keys or a voluntary disclosure."],
        [{ strong: "Viewing keys:" }, " The memo and inbox tools process viewing keys in your browser. The application does not send those keys to our API. It requests blockchain data and matching transaction data, which can reveal requested ranges or transaction identifiers to the services supplying them. Keep viewing keys, recovery phrases and private keys out of search fields, Ask and support messages."],
        [{ strong: "Zift answer ratings:" }, " When you rate an answer, we add one to daily counters for the vote (useful or not useful), any reason you pick from a fixed list, the type of answer (for example SQL result, chart, explanation, decline or clarifying question), whether a fallback summary was used, the answer language and the page. These counters contain no questions, answers, SQL, addresses, IP addresses or user identifiers and expire 30 days after their last update. If you also tick Share, we keep that question, Zift’s answer and any SQL it ran, together with the same rating details and a random ID created in your browser for that one answer (not linked to you or your other answers) so a later change can replace or withdraw it. Shared answers are stored without your IP address, are read only by the ZecBlock team to fix answers, are capped per day and expire 30 days after they were shared. Unticking Share within 24 hours deletes the copy. Ratings are rate-limited per connection in server memory only. They do not automatically train the AI."],
        [{ strong: "Research counters:" }, " Where research is enabled, we count query outcomes, duration bands, public dataset names and query features in daily aggregates. These counters contain no questions, SQL, query fingerprints, addresses, IP addresses or user identifiers, and expire 30 days after their last update. They do not automatically train the AI. Queued SQL and results are temporary execution state with a one-hour expiry; result caches expire after 30 seconds. Analyses you choose to save stay in your browser or downloaded file."],
        [{ strong: "Swaps and support:" }, " Swap providers process the addresses and transaction details you supply. If you contact us, the contact service receives the information you submit. Do not post private keys or other secrets in public issues or social messages."],
      ],
    },
    {
      heading: "3. Third-Party Services",
      paragraph: ["We integrate with third-party services that have their own privacy policies:"],
      items: [
        [{ strong: "Hosting and analytics:" }, " Vercel hosts the frontend. We use Vercel Web Analytics for aggregate visits to selected public landing pages. Our analytics filter removes query strings and fragments and excludes individual address, transaction and block pages, Ask, and sensitive tools. See ", { text: "Vercel’s analytics privacy documentation", href: "https://vercel.com/docs/analytics/privacy-policy" }, "."],
        [{ strong: "Zift (formerly Ask):" }, " Free-form questions, recent conversation context and relevant public data are sent to our API and, when AI is enabled, its configured provider (OpenAI or Anthropic). The OpenAI integration disables optional response storage; this does not guarantee zero provider retention. Public-data explanations may be cached briefly. Zift and its MCP server store no IP addresses or identifiers derived from them, hashed or otherwise: their usage limits are site-wide counters shared by all visitors. A short-lived in-memory limiter uses your IP address only to count requests in the past minute and keeps nothing after that. Cloudflare Turnstile can process browser and connection information for abuse prevention. Do not submit confidential or personal information to Ask."],
        [{ strong: "NEAR Intents (1-Click Swap):" }, " Cross-chain swap quotes and execution. When you initiate a swap, your transaction data is shared with NEAR Intents to facilitate the exchange."],
        [{ strong: "Fiat on-ramp providers:" }, " If you purchase cryptocurrency with a credit card through an embedded widget, you interact directly with the provider (e.g. MoonPay). They may require identity verification (KYC). We do not receive or store your payment information."],
      ],
    },
    {
      heading: "4. Cookies & Tracking",
      paragraph: ["The app uses local or session storage for preferences such as theme, currency, feed layout, custom address labels and dismissed announcements. You can remove these through your browser’s site-data controls; doing so also removes saved preferences and labels. Vercel Web Analytics is cookieless. We disable Vercel Web Analytics when the browser sends Do Not Track or Global Privacy Control. External swap, purchase and security providers follow their own storage and privacy policies."],
    },
    {
      heading: "5. Data Sharing",
      paragraph: ["We do not sell, rent, or share your personal information with third parties for marketing purposes. We may disclose information if required by law or to protect the security of our service."],
    },
    {
      heading: "6. Data Security",
      paragraph: ["We use HTTPS encryption for all connections. Our servers are secured with standard industry practices. However, no method of transmission over the internet is 100% secure."],
    },
    {
      heading: "7. Retention & Your Choices",
      paragraph: ["Public blockchain records are permanent and cannot be removed from the blockchain by us. Browser preferences remain until cleared or expired by your browser. Operational, provider and correspondence retention depends on the service and applicable requirements. Depending on your location, you may have rights to access, correct or delete personal information, or object to its processing. Contact us to make a request; do not include sensitive information in a public post."],
    },
    {
      heading: "8. Changes",
      paragraph: ["We may update this policy from time to time. Changes will be posted on this page with a revised “last updated” date."],
    },
    {
      heading: "9. Contact",
      paragraph: contact,
    },
  ],
};

export const terms: LegalDocument = {
  path: "/terms",
  name: "Terms of Service",
  description: "Review the terms for using ZecBlock's Zcash explorer, APIs, privacy tools, and blockchain data, including availability and liability limits.",
  updated: "September 29, 2026",
  sections: [
    {
      heading: "1. Acceptance",
      paragraph: ["By accessing or using ZecBlock (", { text: "zecblock.com", href: "/" }, "), you agree to these Terms of Service. If you do not agree, do not use the service. Our ", { text: "Privacy Policy", href: "/privacy-policy" }, " explains how information is processed. ZecBlock is operated by Atmosphere Labs (“we”, “us”, “our”)."],
    },
    {
      heading: "2. Description of Service",
      paragraph: ["ZecBlock is a free, open-source Zcash blockchain explorer. We provide tools to browse publicly available blockchain data, decode transactions, check privacy metrics, swap cryptocurrency, view charts and anomaly signals, use Ask, and access developer APIs. The service is provided “as is” without warranty."],
    },
    {
      heading: "3. No Financial Advice",
      paragraph: ["Nothing on ZecBlock constitutes financial, investment, legal, or tax advice. Blockchain data, price information, and swap quotes are provided for informational purposes only. You are solely responsible for your financial decisions. Statistical alerts and transfers to labeled services do not establish fair value, a sale, intent, ownership or wallet identity. Ask can make mistakes; verify its sources before relying on an answer."],
    },
    {
      heading: "4. Swap & On-Ramp Services",
      paragraph: ["ZecBlock integrates third-party services to facilitate cross-chain swaps and fiat-to-crypto purchases. When using these features:"],
      items: [
        ["Swaps are executed by ", { strong: "NEAR Intents" }, ". We act as an interface only and do not custody, control, or guarantee any swap transaction."],
        ["Fiat purchases are processed by third-party providers (e.g. MoonPay). You interact directly with these providers, who may require identity verification and are subject to their own terms."],
        ["Cryptocurrency transactions are irreversible. Double-check all addresses and amounts before confirming."],
        ["We are not responsible for failed, delayed, or incorrect swaps. If a swap fails, refunds are handled by the swap provider to your specified refund address."],
      ],
    },
    {
      heading: "5. User Responsibilities",
      items: [
        ["You are responsible for the security of your wallet, private keys, and viewing keys. Only enter viewing keys in the dedicated browser-side decryption tools. Never submit private keys, recovery phrases or other secrets to Ask or support."],
        ["You must comply with all applicable laws in your jurisdiction, including those related to cryptocurrency and financial regulations."],
        ["You agree not to use ZecBlock for any unlawful purpose, including money laundering, fraud, or sanctions evasion."],
        ["You agree not to abuse our API or infrastructure (e.g. excessive automated requests)."],
      ],
    },
    {
      heading: "6. Intellectual Property",
      paragraph: ["ZecBlock is open-source software. The source code is available on ", { text: "GitHub", href: "https://github.com/Kenbak/zecblock" }, " under its respective license. The ZecBlock name, logo, and branding are trademarks of Atmosphere Labs."],
    },
    {
      heading: "7. Limitation of Liability",
      paragraph: ["To the maximum extent permitted by law, ZecBlock and Atmosphere Labs shall not be liable for any indirect, incidental, special, consequential, or punitive damages, including loss of funds, arising from your use of the service. Our total liability is limited to the amount you paid us (which is zero — the service is free)."],
    },
    {
      heading: "8. Availability",
      paragraph: ["We strive to keep ZecBlock available 24/7 but do not guarantee uninterrupted access. We may modify, suspend, or discontinue any part of the service at any time without notice. Indexed data may be delayed, incomplete or revised after a reorganization. Estimates and third-party labels are not guarantees. Testnet and Crosslink data describe separate networks and must not be treated as mainnet balances."],
    },
    {
      heading: "9. Changes",
      paragraph: ["We may update these terms from time to time. Continued use of ZecBlock after changes constitutes acceptance of the revised terms."],
    },
    {
      heading: "10. Contact",
      paragraph: contact,
    },
  ],
};

function markdownLine(line: LegalLine, site: string): string {
  return line.map(part => {
    if (typeof part === 'string') return part;
    if ('strong' in part) return `**${part.strong}**`;
    return `[${part.text}](${new URL(part.href, site).href})`;
  }).join('');
}

export function legalMarkdown(document: LegalDocument, site: string): string {
  return [
    `Last updated: ${document.updated}`,
    ...document.sections.flatMap(({ heading, paragraph, items }) => [
      '', `## ${heading}`,
      ...(paragraph ? ['', markdownLine(paragraph, site)] : []),
      ...(items ? ['', ...items.map(item => `- ${markdownLine(item, site)}`)] : []),
    ]),
  ].join('\n');
}
