'use client';

import { useId, useMemo, useState } from 'react';
import Link from 'next/link';

export interface SearchableResearchItem {
  slug: string;
  title: string;
  summary: string;
  categoryLabel?: string;
  tags?: string[];
  dateLabel: string;
  isFinding: boolean;
}

export function ResearchSearch({ items }: { items: SearchableResearchItem[] }) {
  const [query, setQuery] = useState('');
  const inputId = useId();
  const normalized = query.trim().toLowerCase();

  const matches = useMemo(() => {
    if (!normalized) return [];
    const terms = normalized.split(/\s+/).filter(Boolean);
    return items.filter(item => {
      const haystack = `${item.title} ${item.summary} ${item.categoryLabel ?? ''} ${(item.tags ?? []).join(' ')}`.toLowerCase();
      return terms.every(term => haystack.includes(term));
    });
  }, [items, normalized]);

  if (items.length < 2) return null;

  return (
    <div className="w-full">
      <div className="relative w-full sm:max-w-sm">
        <label htmlFor={inputId} className="sr-only">Filter research articles</label>
        <svg
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          viewBox="0 0 24 24"
        >
          <circle cx="11" cy="11" r="7" />
          <path strokeLinecap="round" d="m20 20-3.5-3.5" />
        </svg>
        <input
          id={inputId}
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape' && query) setQuery('');
          }}
          placeholder={`Filter ${items.length} articles…`}
          className="w-full min-h-11 rounded-lg border border-cipher-border bg-cipher-surface pl-9 pr-16 py-2 text-sm text-primary placeholder:text-muted focus-visible:border-cipher-gold focus-visible:outline-none"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear filter"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-caption font-mono text-muted hover:text-primary"
          >
            Clear
          </button>
        )}
      </div>

      {normalized && (
        <div className="mt-4 rounded-xl border border-cipher-border bg-cipher-surface p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-cipher-border-subtle">
            <p role="status" aria-live="polite" className="text-xs font-mono text-muted">
              {matches.length === 0
                ? `No articles matching “${query.trim()}”`
                : `${matches.length} ${matches.length === 1 ? 'article' : 'articles'} matching “${query.trim()}”`}
            </p>
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-xs font-mono text-secondary underline decoration-cipher-border underline-offset-4 hover:text-primary"
            >
              Show all sections
            </button>
          </div>
          {matches.length > 0 ? (
            <ul className="mt-3 divide-y divide-cipher-border-subtle">
              {matches.map(item => (
                <li key={item.slug} className="py-3 first:pt-1 last:pb-1">
                  <Link
                    href={`/research/${item.slug}`}
                    className="group flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1.5 rounded-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm sm:text-base font-medium text-primary group-hover:text-cipher-gold transition-colors">
                          {item.title}
                        </span>
                        {item.categoryLabel && (
                          <span className="badge badge-muted">{item.categoryLabel}</span>
                        )}
                        {item.isFinding && (
                          <span className="badge badge-shielded">Finding</span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-secondary line-clamp-1">{item.summary}</p>
                    </div>
                    <span className="shrink-0 text-caption font-mono text-muted">{item.dateLabel}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-secondary">
              Try a broader term such as <span className="font-mono text-primary">mempool</span>,{' '}
              <span className="font-mono text-primary">shielded</span>,{' '}
              <span className="font-mono text-primary">mining</span>, or{' '}
              <span className="font-mono text-primary">API</span>.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
