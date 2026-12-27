import { PageAbout } from '@/components/HomeAbout';

export default function MempoolLayout({ children }: { children: React.ReactNode }) {
  return <>{children}<PageAbout path="/mempool" /></>;
}
