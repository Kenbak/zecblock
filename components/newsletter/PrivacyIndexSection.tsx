import type { ParsedSection } from '@/lib/newsletter';
import { inlineMarkdown, splitMarkdownTables } from '@/lib/newsletter';
import { ProseHtml } from './ProseHtml';
import { StatGrid } from './StatGrid';

/** Tables as stat cards and everything else as prose, in source order. */
function IndexBlocks({ markdown }: { markdown: string }) {
  return splitMarkdownTables(markdown).map((block, i) =>
    'table' in block ? (
      <StatGrid key={i} tables={[block.table]} />
    ) : (
      <ProseHtml key={i} markdown={block.prose} className="nl-prose nl-prose--compact" />
    )
  );
}

export function PrivacyIndexSection({ section }: { section: ParsedSection }) {
  const proseParts = section.prose.split(/\n\n+/).filter(Boolean);
  const intro = proseParts.find((p) => p.startsWith('*Powered by')) ?? '';
  const editorial = proseParts.filter((p) => p !== intro).join('\n\n');

  return (
    <div className="nl-privacy-index">
      {intro && (
        <p
          className="nl-powered-by"
          dangerouslySetInnerHTML={{ __html: inlineMarkdown(intro.replace(/^\*|\*$/g, '')) }}
        />
      )}
      {section.lead && (
        <div className="nl-privacy-index-lead">
          <IndexBlocks markdown={section.lead} />
        </div>
      )}
      {section.subsections.map((sub, i) => (
        <div key={i} className="nl-privacy-index-group">
          <h4 className="nl-subsection-title">{sub.title}</h4>
          <IndexBlocks markdown={sub.body} />
        </div>
      ))}
      {editorial && (
        <div className="nl-editorial">
          <ProseHtml markdown={editorial} className="nl-prose nl-prose--compact" />
        </div>
      )}
    </div>
  );
}
