import type { ParsedTable } from './types';

export function getLeadingProse(body: string): string {
  const idx = body.search(/^### /m);
  if (idx === -1) return body.trim();
  return body.slice(0, idx).trim();
}

export function parseMarkdownTableBlock(block: string): ParsedTable | null {
  const lines = block.trim().split('\n').filter((r) => r.trim());
  if (lines.length < 2) return null;

  const parseRow = (row: string) => row.trim().split('|').slice(1, -1).map((c) => c.trim());
  const isSeparator = (row: string) => /^\|[\s\-:|]+\|$/.test(row.trim());
  // Only position decides what is a header: a data row may be labelled "Swaps" or "Volume".
  // Some issues open a table with the separator and have no header row at all.
  const headers = isSeparator(lines[0]) ? [] : parseRow(lines[0]);
  const dataStart = isSeparator(lines[0]) ? 1 : isSeparator(lines[1]) ? 2 : 1;

  return { headers, rows: lines.slice(dataStart).map(parseRow) };
}

export type MarkdownBlock = { table: ParsedTable } | { prose: string };

/** Split markdown into tables and the prose around them, in source order, dropping nothing. */
export function splitMarkdownTables(text: string): MarkdownBlock[] {
  return text
    .split(/((?:^\|.+\|[ \t]*$\n?)+)/m)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const table = part.startsWith('|') ? parseMarkdownTableBlock(part) : null;
      return table && table.rows.length > 0 ? { table } : { prose: part };
    });
}

export function extractMarkdownTables(text: string): ParsedTable[] {
  const tables: ParsedTable[] = [];
  const regex = /((?:^\|.+\|$\n?)+)/gm;
  let match;

  while ((match = regex.exec(text)) !== null) {
    const parsed = parseMarkdownTableBlock(match[1]);
    if (parsed && parsed.rows.length > 0) tables.push(parsed);
  }

  return tables;
}
