import { CrosslinkLearn } from '@/components/CrosslinkLearn';
import { buildPageMetadata } from '@/lib/seo';

export const metadata = buildPageMetadata({
  title: 'Learn Crosslink: PoW+PoS Finality and Staking | ZecBlock',
  description: 'How Zcash Crosslink works: proof-of-work blocks made final by Trailing Finality Certificates (TFCs), finalizers, delegation bonds and staking periods.',
  keywords: ['crosslink', 'zcash crosslink', 'proof of stake', 'finality', 'trailing finality certificate', 'staking', 'finalizer', 'cTAZ', 'zcash staking'],
  path: '/learn/crosslink',
  index: false,
});

export default function CrosslinkLearnPage() {
  return <CrosslinkLearn />;
}
