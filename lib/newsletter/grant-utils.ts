/** Strip grant status blocks, leaving trailing prose (e.g. CTA links). */

const ZCG_ISSUE_BASE = 'https://github.com/ZcashCommunityGrants/zcashcommunitygrants/issues';

/** Turn `#312 — Title` (optionally bold) into a markdown link if not already linked. */
export function linkifyGrantItem(item: string): string {
  if (/\]\(https?:\/\//.test(item)) return item;

  const bare = item.replace(/^\*\*(.+)\*\*$/, '$1').trim();
  const match = bare.match(/^#(\d+)\s*(—|–|-)\s*(.+)$/);
  if (!match) return item;

  const [, id, sep, title] = match;
  return `[#${id} ${sep} ${title}](${ZCG_ISSUE_BASE}/${id})`;
}

/** Labels that open a grant status group, e.g. `**Approved:**` or `**New this week:**`. */
const GRANT_LABEL =
  '(Approved[^*]*|Under [Rr]eview[^*]*|Declined[^*]*|Closed[^*]*|New(?:ly [Ff]iled)?[^*]*|Previously [Aa]pproved[^*]*|Recently [Dd]eclined[^*]*)';

/** Same line only: a label followed by text on that line. */
export const GRANT_INLINE_LABEL = new RegExp(`^\\*\\*${GRANT_LABEL}\\*\\*:?[ \\t]+(.+)$`);
/** A label alone on its line, followed by its items on the next lines. */
export const GRANT_BLOCK_LABEL = new RegExp(`^\\*\\*${GRANT_LABEL}\\*\\*:?[ \\t]*$`);

export interface GrantGroupSpan {
  label: string;
  inline: boolean;
  inlineContent: string;
  /** Item lines of a block label, without list markers. */
  items: string[];
  /** Whether a block label's lines are list items (`- …`). */
  listed: boolean;
  /** Line indexes the group occupies (label and its items). */
  lines: number[];
}

/**
 * Find grant groups line by line. A block label owns the consecutive non-blank
 * lines that follow it (after optional blank lines), up to the next blank line
 * or label; anything after that stays ordinary prose.
 */
export function findGrantGroups(body: string): GrantGroupSpan[] {
  const lines = body.split('\n');
  const spans: GrantGroupSpan[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const inline = line.match(GRANT_INLINE_LABEL);
    if (inline) {
      spans.push({ label: inline[1].trim(), inline: true, inlineContent: inline[2].trim(), items: [], listed: false, lines: [i] });
      continue;
    }
    const block = line.match(GRANT_BLOCK_LABEL);
    if (!block) continue;
    const owned = [i];
    const items: string[] = [];
    let listed = false;
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === '') j++;
    for (; j < lines.length; j++) {
      const next = lines[j];
      if (next.trim() === '' || GRANT_INLINE_LABEL.test(next) || GRANT_BLOCK_LABEL.test(next)) break;
      owned.push(j);
      if (/^[\-\*]\s+/.test(next)) listed = true;
      items.push(next.replace(/^[\-\*]\s+/, '').trim());
    }
    spans.push({ label: block[1].trim(), inline: false, inlineContent: '', items, listed, lines: owned });
    i = j - 1;
  }
  return spans;
}

export function stripGrantGroupsFromBody(body: string): string {
  const owned = new Set(findGrantGroups(body).flatMap((g) => g.lines));
  return body
    .split('\n')
    .filter((_, i) => !owned.has(i))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
