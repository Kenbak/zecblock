import Link from 'next/link';

export interface ResearchBreadcrumbItem {
  label: string;
  href?: string;
}

export function ResearchBreadcrumb({ items }: { items: ResearchBreadcrumbItem[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-6">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono text-muted">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`} className="flex items-center gap-2 min-w-0">
              {index > 0 && <span aria-hidden="true">/</span>}
              {item.href && !isLast ? (
                <Link
                  href={item.href}
                  className="rounded-sm py-1 text-secondary underline decoration-cipher-border underline-offset-4 transition-colors hover:text-primary hover:decoration-current"
                >
                  {item.label}
                </Link>
              ) : (
                <span aria-current="page" className="text-primary truncate max-w-[26ch] sm:max-w-[48ch]">
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
