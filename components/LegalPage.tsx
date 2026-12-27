import Link from 'next/link';
import { PageHeader } from '@/components/ui/SectionHeader';
import type { LegalDocument, LegalLine } from '@/lib/llms/legal';
import { getBaseUrl } from '@/lib/seo';

function renderLine(line: LegalLine) {
  return line.map((part, i) => {
    if (typeof part === 'string') return part;
    if ('strong' in part) return <strong key={i} className="text-primary">{part.strong}</strong>;
    return part.href.startsWith('/')
      ? <Link key={i} href={part.href} className="legal-link">{part.text}</Link>
      : <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="legal-link">{part.text}</a>;
  });
}

export function LegalPage({ document }: { document: LegalDocument }) {
  const base = getBaseUrl();
  const url = base + document.path;
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-16">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify({
        '@context': 'https://schema.org', '@type': 'WebPage',
        '@id': `${url}#webpage`, url,
        name: document.name, isPartOf: { '@id': `${base}/#website` },
        publisher: { '@id': 'https://zecblock.com/#organization' },
      }) }} />
      <PageHeader
        eyebrow="LEGAL"
        title={document.name}
        subtitle={<span className="font-mono">Last updated: {document.updated}</span>}
      />
      <div className="prose-legal space-y-8 text-sm text-secondary leading-relaxed">
        {document.sections.map(({ heading, paragraph, items }) => (
          <section key={heading}>
            <h2 className="text-lg font-semibold text-primary mb-3">{heading}</h2>
            {paragraph && <p className={items ? 'mb-3' : undefined}>{renderLine(paragraph)}</p>}
            {items && (
              <ul className="list-disc pl-5 space-y-1.5">
                {items.map((item, i) => <li key={i}>{renderLine(item)}</li>)}
              </ul>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
