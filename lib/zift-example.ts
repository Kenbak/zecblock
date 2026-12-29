/** One worked question for the Zift page. A finished month, so the answer does not go stale. */
export const ZIFT_EXAMPLE = {
  question: 'How many Zcash transactions were shielded in November 2026?',
  answer: '145,471 of 236,857 transactions, or 61.4%, used a shielded pool. Block rewards are not counted.',
  sql: `SELECT sum(transactions) AS transactions,
       sum(shielded_transactions) AS shielded_transactions,
       round(100.0 * sum(shielded_transactions) / sum(transactions), 1) AS shielded_percent
FROM activity_daily
WHERE date >= DATE '2026-11-01' AND date < DATE '2026-12-01'`,
  source: 'Source: the activity_daily dataset in Zift, built from every canonical block of November 2026 (UTC). Checked December 29, 2026.',
} as const;

export function ziftExampleMarkdown(): string {
  const { question, answer, sql, source } = ZIFT_EXAMPLE;
  return [`## Example: ${question}`, '', answer, '', '```sql', sql, '```', '', source].join('\n');
}
