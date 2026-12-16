import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { buildPageMetadata, truncateHash } from '@/lib/seo';
import { finalizerKeyFromAddress, isFinalizerAddress } from '@/lib/finalizer-address';
import { isCrosslink } from '@/lib/config';

type Props = {
  params: Promise<{ pubkey: string }>;
  children: React.ReactNode;
};

export async function generateMetadata({ params }: Pick<Props, 'params'>): Promise<Metadata> {
  const { pubkey } = await params;
  // A zfinv1 address redirects to its key (see the layout); describe the key.
  const fromAddress = isCrosslink ? finalizerKeyFromAddress(pubkey) : null;
  const normalizedPubkey = fromAddress ?? pubkey.toLowerCase();
  const validPubkey = /^[a-f0-9]{64}$/.test(normalizedPubkey);

  return buildPageMetadata({
    title: validPubkey
      ? `Crosslink Finalizer ${truncateHash(normalizedPubkey)} | ZecBlock`
      : 'Invalid Crosslink Finalizer | ZecBlock',
    description: validPubkey
      ? `View Crosslink finalizer ${normalizedPubkey}, including stake, voting participation, and recent staking activity.`
      : 'This finalizer identifier is not a valid 64-character public key or zfinv1 finalizer address.',
    path: `/finalizer/${encodeURIComponent(normalizedPubkey)}`,
    index: false,
    canonical: validPubkey,
    networks: ['crosslink-testnet'],
    imageAlt: validPubkey
      ? `ZecBlock Crosslink finalizer ${truncateHash(normalizedPubkey)}`
      : 'ZecBlock Crosslink finalizer lookup',
  });
}

export default async function FinalizerLayout({ params, children }: Props) {
  const { pubkey } = await params;
  // zfinv1 addresses are base64url, so they need no URL decoding.
  // A zfinv1 address carries the finalizer's raw key, so it resolves without
  // a roster lookup. The key URL is canonical; the page reports unknown keys.
  if (isCrosslink && isFinalizerAddress(pubkey)) {
    permanentRedirect(`/finalizer/${finalizerKeyFromAddress(pubkey)}`);
  }
  // Something shaped like a finalizer address that does not decode is not one.
  if (isCrosslink && /^zfinv/i.test(pubkey)) notFound();
  return children;
}
