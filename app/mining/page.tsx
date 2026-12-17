import MiningPageClient from './MiningPageClient';
import { getPoolQuality } from '@/lib/zcashmining-server';
import { metadata } from './layout';
import { MiningPageSchema } from './mining-page-schema';

export const revalidate = 300;

/** Server wrapper: zcashmining.net is read here, never from the visitor's browser. */
export default async function MiningPage() {
  const quality = await getPoolQuality();
  return <>
    <MiningPageSchema path="/mining" name={String(metadata.title)} description={String(metadata.description)} />
    <MiningPageClient quality={quality} />
  </>;
}
