import { NextRequest, NextResponse } from 'next/server';
import { resolveZnsName } from '@/lib/zns';
import { isValidName, normalizeName } from '@/lib/name-validation';

/**
 * API Route: Get name by ZNS lookup
 * GET /api/name/[name]
 *
 * CACHE STRATEGY:
 * - Registered names: 60 seconds cache (on-chain, rarely changes)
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
    const result = await resolveZnsName(name, AbortSignal.timeout(5_000));

    if (!result) {
      // Same unregistered shape as /v1/names/{name}; the resolver no longer publishes pricing.
      return NextResponse.json({ pricing: null }, { status: 200 });
    }

    return NextResponse.json(result, {
      headers: {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=120',
        'CDN-Cache-Control': 'public, s-maxage=60',
        'Vercel-CDN-Cache-Control': 'public, s-maxage=60',
        'X-Cache-Duration': '60s',
        'X-Data-Source': 'zns-indexer',
      },
    });
  } catch (error) {
    console.error('Error fetching name:', error);
    return NextResponse.json(
      { error: 'Failed to fetch name' },
      { status: 502 }
    );
  }
}
