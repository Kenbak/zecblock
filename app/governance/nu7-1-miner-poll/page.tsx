import Link from 'next/link';
import { notFound } from 'next/navigation';
import { buildPageMetadata, getNetwork } from '@/lib/seo';
import { fetchMinerTally } from '@/lib/miner-poll-data';
import { MINER_POLL as poll } from '@/lib/miner-poll';
import { NU7_1_ROUND_ID } from '@/lib/nu7-1-poll';
import { MinerPollView } from '../MinerPollView';

export const revalidate = 30;

const description = 'Live tally of Zcash miner ballots on the five NU7.1 questions, read from the coinbase of every block from 3,591,200 to 3,629,650, with a breakdown by mining pool.';

export function generateMetadata() {
  if (getNetwork() !== 'mainnet') {
    return { title: 'Page Not Found | ZecBlock', description: 'The NU7.1 miner poll is only available on mainnet.', robots: { index: false, follow: false } };
  }
  return buildPageMetadata({
    title: `${poll.title}: Live Tally by Pool | ZecBlock`,
    description,
    keywords: ['Zcash miner poll', 'NU7.1', 'miner sentiment', 'Zcash governance', 'coinbase ballot', 'Zcash Community Grants', 'ZCAP poll'],
    path: poll.path,
    index: true,
    imageAlt: 'ZecBlock NU7.1 miner sentiment poll tally',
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
      action={<Link href={`/governance/${NU7_1_ROUND_ID}`} className="hover:underline">Coinholders &amp; panels →</Link>}
      runBy={<>Run by the Zcash Foundation alongside the <a className="text-brand-gold hover:underline" href={poll.links.zcapPoll}>ZCAP NU7.1 poll</a>.</>}
    />
  );
}
