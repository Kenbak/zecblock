import { loadFactCard } from '@/lib/fact-cards-server';
import { factCardResponse } from '@/lib/fact-card-response';
import { NU7_CARDS, type Nu7CardId } from '@/lib/nu7-cards';
import { NU8_CARDS, type Nu8CardId } from '@/lib/nu8-cards';
import { getNetwork } from '@/lib/seo';

export const runtime = 'nodejs';

/** NU7 (`countdown`) and NU8 (`nu8-countdown`) share cards, drawn by the shared /cards template. */
export async function GET(_request: Request, { params }: { params: Promise<{ card: string }> }) {
  const { card: id } = await params;
  const network = getNetwork();
  if (network === 'crosslink-testnet') return new Response('Not found', { status: 404 });
  if (NU7_CARDS.includes(id as Nu7CardId)) return factCardResponse(await loadFactCard(`nu7-${id}`, network), network);
  if (id.startsWith('nu8-') && NU8_CARDS.includes(id.slice(4) as Nu8CardId)) return factCardResponse(await loadFactCard(id, network), network);
  return new Response('Not found', { status: 404 });
}
