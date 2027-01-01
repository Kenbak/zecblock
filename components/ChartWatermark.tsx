import { BrandLogo } from '@/components/BrandLogo';

export type WatermarkSize = 'sm' | 'md' | 'lg' | 'map';

/**
 * Attribution shown only in image captures: the logotype and the site address.
 * Pass `logo={false}` where a BrandLogo already sits next to it.
 */
export function ChartWatermark({className='',label='zecblock.com',size,logo=true}: {className?:string;label?:string;size?:WatermarkSize;logo?:boolean}) {
  const position = size==='map'?'absolute bottom-3 right-3 z-10 pointer-events-none rounded bg-cipher-surface/90 px-2 py-1':'';
  const text = <div aria-hidden="true" className={`chart-signature ${logo?'!p-0':`${position} ${className}`}`}>{label}</div>;
  if (!logo) return text;
  return <div aria-hidden="true" className={`chart-export-attribution items-center justify-end gap-2 ${position||'pt-3'} ${className}`}><BrandLogo compact/>{text}</div>;
}
