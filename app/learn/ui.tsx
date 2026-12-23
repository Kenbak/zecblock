import Link from 'next/link';
import Image from 'next/image';
import type { ReactNode } from 'react';
import type { Resource } from '@/lib/learn-resources';
import styles from './learn.module.css';

export function Arrow({ external = false }: { external?: boolean }) {
  return <span aria-hidden="true">{external ? '↗' : '→'}</span>;
}
export function Destination({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return href.startsWith('/')
    ? <Link href={href} className={className}>{children}</Link>
    : <a href={href} className={className} target="_blank" rel="noopener noreferrer">{children}<span className="sr-only"> (opens in a new tab)</span></a>;
}
export function ResourceList({ items }: { items: (Resource & { icon?: ReactNode })[] }) {
  return <ul className={styles.resourceList}>{items.map(item => <li key={item.href}>
    <Destination href={item.href} className={styles.resource}>
      <span className={styles.resourceName}>
        {item.logo && <Image src={item.logo} alt="" width={28} height={28} className={styles.resourceLogo} />}
        {item.icon && <span className={styles.resourceIcon}>{item.icon}</span>}
        <span><strong>{item.name}</strong>{item.status && <span className={styles.status}>{item.status}</span>}<span className={styles.description}>{item.description}</span></span>
      </span>
      <Arrow external={!item.href.startsWith('/')} />
    </Destination>
  </li>)}</ul>;
}
export function SectionTitle({ number, title, description }: { number: string; title: string; description: string }) {
  return <div className={styles.sectionTitle}><span className={styles.number}>{number}</span><div><h2>{title}</h2><p>{description}</p></div></div>;
}
export function SectionTransition({ href, label }: { href: string; label: string }) {
  return <div className={styles.sectionTransition}>
    <svg viewBox="0 0 800 44" preserveAspectRatio="none" aria-hidden="true"><path d="M2 2v8q0 12 20 12h280q20 0 32 10t32 10h432" /><circle cx="2" cy="2" r="2" /><circle cx="798" cy="42" r="2" /></svg>
    <a href={href}><span className={styles.meta}>Continue</span> {label} <Arrow /></a>
  </div>;
}
