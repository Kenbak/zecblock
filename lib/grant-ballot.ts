import type { GrantCategory, GrantProposal } from './grant-rounds';

/** What a grant ballot row shows next to its tally. */
export type GrantBallotInfo = {
  title: string;
  applicant: string | null;
  requestedUsd: number | null;
  category: GrantCategory | null;
  /** FPF program issue number, the number organizers and voters use. */
  github: number | null;
  summary: string | null;
  ownApplication: boolean;
};

const CATEGORY_BY_LABEL: Record<string, GrantCategory> = {
  'security & vulnerability disclosures': 'security',
  'core protocol, nodes & voting infrastructure': 'core',
  'wallets & hardware signing': 'wallets',
  'payments, swaps & integrations': 'payments',
  'explorers, developer & privacy tools': 'tools',
  'community, media & mining': 'community',
  'program administration (2027)': 'admin',
};

const usd = (text: string) => {
  const n = Number(text.replace(/,/g, ''));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/**
 * Splits a registered ballot title. Two organizer formats are in use:
 * "Title — Applicant — $520,000 USD" (Q4 2026) and "Title — $3,050 USD (Applicant)" (Q3 2026).
 * Anything else keeps the whole title and no applicant or amount.
 */
export function parseBallotTitle(raw: string): { title: string; applicant: string | null; requestedUsd: number | null } {
  const title = raw.trim();
  const q4 = /^(.+?) — (.+) — \$([\d,]+) USD$/.exec(title);
  if (q4 && usd(q4[3])) return { title: q4[1].trim(), applicant: q4[2].trim(), requestedUsd: usd(q4[3]) };
  const q3 = /^(.+?) — \$([\d,]+) USD \((.+)\)$/.exec(title);
  if (q3 && usd(q3[2])) return { title: q3[1].trim(), applicant: q3[3].trim(), requestedUsd: usd(q3[2]) };
  return { title, applicant: null, requestedUsd: null };
}

/** The FPF issue number and category stated in a ballot description, when present exactly once. */
export function parseBallotDescription(description: string): { github: number | null; category: GrantCategory | null } {
  const issues = [...description.matchAll(/ZcashCoinholderGrantsProgram\/issues\/(\d+)\b/g)].map(m => Number(m[1]));
  const unique = [...new Set(issues)];
  const category = /^- Category: (.+)$/m.exec(description)?.[1].trim().toLowerCase();
  return { github: unique.length === 1 ? unique[0] : null, category: (category && CATEGORY_BY_LABEL[category]) || null };
}

/**
 * Joins a ballot proposal to the reviewed proposal list by its FPF issue number only.
 * Ballot text is the fallback; a curated entry never matches on title alone.
 */
export function grantBallotInfo(proposal: { title: string; description: string }, curated: readonly GrantProposal[] = []): GrantBallotInfo {
  const parsed = parseBallotTitle(proposal.title);
  const { github, category } = parseBallotDescription(proposal.description);
  const matches = github === null ? [] : curated.filter(c => c.github === github);
  const match = matches.length === 1 ? matches[0] : null;
  return {
    title: match?.title ?? parsed.title,
    applicant: match?.applicant ?? parsed.applicant,
    requestedUsd: match?.requestedUsd ?? parsed.requestedUsd,
    category: match?.category ?? category,
    github,
    summary: match?.summary ?? null,
    ownApplication: Boolean(match?.ownApplication),
  };
}
