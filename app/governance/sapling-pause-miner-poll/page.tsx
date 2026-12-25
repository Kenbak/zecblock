import Link from 'next/link';
import { notFound } from 'next/navigation';
import { buildPageMetadata, getNetwork } from '@/lib/seo';
import { fetchMinerTally } from '@/lib/miner-poll-data';
import { SAPLING_PAUSE_POLL as poll } from '@/lib/miner-poll';
import { MinerPollView } from '../MinerPollView';

export const revalidate = 30;

const description = 'Live tally of Zcash miner ballots on pausing Sapling withdrawals from January 12, 2027, read from the coinbase of every block from 3,722,500 to 3,753,600, by mining pool.';

export function generateMetadata() {
  if (getNetwork() !== 'mainnet') {
    return { title: 'Page Not Found | ZecBlock', description: 'The Sapling pause miner poll is only available on mainnet.', robots: { index: false, follow: false } };
  }
  return buildPageMetadata({
    title: `${poll.title}: Live Tally by Pool | ZecBlock`,
    description,
    keywords: ['Zcash miner poll', 'Sapling pause', 'Sapling withdrawals', 'miner sentiment', 'Zcash governance', 'coinbase ballot', 'ZCAP poll'],
    path: poll.path,
    index: true,
    imageAlt: 'ZecBlock Sapling pause miner poll tally',
    networks: ['mainnet'],
  });
}

export default async function MinerPollPage() {
  if (getNetwork() !== 'mainnet') notFound();
  return (
    <MinerPollView
      poll={poll}
      tally={await fetchMinerTally(poll)}
      description={description}
      action={<a href={poll.links.zcapPoll} className="hover:underline">About the ZCAP poll ↗</a>}
      context={<p className="text-sm leading-relaxed text-secondary">The <a className="text-brand-gold hover:underline" href="https://forum.zcashcommunity.com/t/60414">proposal</a> would pause the older Sapling pool, including withdrawals, until quantum recovery is live. The poll is advisory: it does not change the network, and miners would still need to adopt the pause. Ironwood is not affected. <Link className="text-brand-gold hover:underline" href="/pools">See the shielded pools →</Link></p>}
      runBy={<>Run by the Zcash Foundation alongside the <a className="text-brand-gold hover:underline" href={poll.links.zcapPoll}>ZCAP poll on the same question</a>.</>}
    />
  );
}
