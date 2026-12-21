import { NextRequest, NextResponse } from 'next/server';
import { getZnsNameEvents } from '@/lib/zns';
import { isValidName, normalizeName } from '@/lib/name-validation';

/**
 * API Route: Get event history for a ZNS name
 * GET /api/name/[name]/events
 *
 * CACHE STRATEGY:
 * - Events: 30 seconds cache (new events are infrequent but should appear promptly)
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ name: string }> }
) {
  try {
    const { name: rawName } = await params;
    const name = normalizeName(rawName);
    if (!isValidName(name)) {
      return NextResponse.json({ error: 'Invalid name' }, { status: 400 });
    }
    const result = await getZnsNameEvents(name, AbortSignal.timeout(5_000));

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
        'CDN-Cache-Control': 'public, s-maxage=30',
        'Vercel-CDN-Cache-Control': 'public, s-maxage=30',
        'X-Cache-Duration': '30s',
        'X-Data-Source': 'zns-indexer',
      },
    });
  } catch (error) {
    console.error('Error fetching name events:', error);
    return NextResponse.json(
      { error: 'Failed to fetch name events' },
      { status: 502 }
    );
  }
}
