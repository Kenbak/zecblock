'use client';

import { useMemo } from 'react';
import styles from './try.module.css';

export type TreeStage = 'idle' | 'growing' | 'grown' | 'funded' | 'signing' | 'signed' | 'confirmed';

const gold = 'rgb(var(--color-gold-rgb))';
const pq = 'rgb(var(--color-pq-rgb))';

const WIDTH = 420;
const BASE = 360;
const LEVELS = 6;
const RISE = 58;

interface Node { x: number; y: number; level: number; index: number }

/**
 * A Bonsai key drawn as what it is: a tree of hashes. The leaves stand for
 * one-time keys, which key creation computes; a signature reveals one leaf
 * and the hashes on its path to the root, which is the public key.
 */
export function BonsaiTreeLive({ stage, leaf }: { stage: TreeStage; leaf: number }) {
  const { nodes, edges } = useMemo(() => {
    const nodes: Node[] = [];
    for (let level = 0; level < LEVELS; level++) {
      const count = 2 ** level;
      const spread = 24 + level * 74;
      for (let index = 0; index < count; index++) {
        const x = WIDTH / 2 + (count === 1 ? 0 : (index / (count - 1) - 0.5) * spread);
        const lift = level === LEVELS - 1 ? (index % 2) * 12 : 0;
        nodes.push({ x, y: BASE - level * RISE - lift, level, index });
      }
    }
    const at = (level: number, index: number) => nodes.find((n) => n.level === level && n.index === index)!;
    const edges = nodes.filter((n) => n.level > 0).map((child) => ({ child, parent: at(child.level - 1, Math.floor(child.index / 2)) }));
    return { nodes, edges };
  }, []);

  const leafCount = 2 ** (LEVELS - 1);
  const signLeaf = ((leaf % leafCount) + leafCount) % leafCount;
  // Indices on the signing path, per level: leaf up to the root.
  const onPath = (level: number, index: number) => index === signLeaf >> (LEVELS - 1 - level);
  const grown = stage !== 'idle';
  const pathLit = stage === 'signing' || stage === 'signed' || stage === 'confirmed';
  const coin = stage === 'funded' || stage === 'signing';
  const done = stage === 'confirmed';
  // While the transaction is signed and travelling, a pulse runs from the
  // signing leaf down its path to the root and into the trunk, on a loop.
  const sending = stage === 'signing' || stage === 'signed';
  const at = (level: number, index: number) => nodes.find((n) => n.level === level && n.index === index)!;
  let packet = '';
  if (sending) {
    let child = at(LEVELS - 1, signLeaf);
    packet = `M ${child.x} ${child.y}`;
    for (let level = LEVELS - 2; level >= 0; level--) {
      const parent = at(level, signLeaf >> (LEVELS - 1 - level));
      packet += ` C ${child.x} ${child.y + RISE * 0.45}, ${parent.x} ${parent.y - RISE * 0.55}, ${parent.x} ${parent.y}`;
      child = parent;
    }
    packet += ` L ${WIDTH / 2} ${BASE + 28}`;
  }

  return (
    <svg viewBox={`0 0 ${WIDTH} 400`} className={`w-full h-auto ${styles.tree} ${done ? styles.treeDone : ''}`} role="img"
      aria-label={grown ? 'A hash tree of one-time keys. A signature reveals one leaf and its path to the root.' : 'A hash tree, not yet grown.'}>
      <defs>
        <linearGradient id="try-branch" x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor={gold} stopOpacity="0.95" />
          <stop offset="100%" stopColor={gold} stopOpacity="0.3" />
        </linearGradient>
        <radialGradient id="try-glow">
          <stop offset="0%" stopColor={pq} stopOpacity="0.9" />
          <stop offset="100%" stopColor={pq} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="try-leaf">
          <stop offset="0%" stopColor={gold} stopOpacity="0.9" />
          <stop offset="100%" stopColor={gold} stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Pot and trunk. */}
      <path d={`M ${WIDTH / 2 - 84} ${BASE + 30} Q ${WIDTH / 2} ${BASE + 22} ${WIDTH / 2 + 84} ${BASE + 30}`} stroke={gold} strokeOpacity="0.3" strokeWidth="1.5" fill="none" />
      <path d={`M ${WIDTH / 2} ${BASE + 28} L ${WIDTH / 2} ${BASE}`} stroke={grown ? gold : 'rgb(var(--color-border-rgb))'} strokeWidth="3" strokeLinecap="round" className={styles.trunk} />

      {edges.map(({ child, parent }) => {
        const lit = pathLit && onPath(child.level, child.index);
        return (
          <path key={`e-${child.level}-${child.index}`} pathLength={1}
            d={`M ${parent.x} ${parent.y} C ${parent.x} ${parent.y - RISE * 0.55}, ${child.x} ${child.y + RISE * 0.45}, ${child.x} ${child.y}`}
            stroke={lit ? pq : grown ? 'url(#try-branch)' : 'rgb(var(--color-border-rgb))'}
            strokeWidth={Math.max(3.4 - child.level * 0.55, 0.8) + (lit ? 0.8 : 0)}
            fill="none" strokeLinecap="round"
            className={`${styles.branch} ${grown ? styles.branchGrow : ''} ${lit ? styles.branchLit : ''}`}
            style={{
              animationDelay: grown && !lit ? `${child.level * 0.18}s` : lit ? `${(LEVELS - 1 - child.level) * 0.16}s` : undefined,
            }} />
        );
      })}

      {nodes.filter((n) => n.level < LEVELS - 1).map((n) => {
        const lit = pathLit && onPath(n.level, n.index);
        return (
          <rect key={`n-${n.level}-${n.index}`} x={n.x - 3.5} y={n.y - 3.5} width="7" height="7" rx="1.5"
            fill="var(--color-bg)" stroke={lit ? pq : grown ? gold : 'rgb(var(--color-border-rgb))'} strokeWidth={lit ? 1.6 : 1.2}
            className={`${styles.node} ${grown ? styles.nodeGrow : ''}`}
            style={{ animationDelay: grown ? `${0.1 + n.level * 0.18}s` : undefined }} />
        );
      })}

      {nodes.filter((n) => n.level === LEVELS - 1).map((n) => {
        const signing = pathLit && n.index === signLeaf;
        return (
          <g key={`l-${n.index}`} className={`${styles.leaf} ${grown ? styles.leafGrow : ''}`}
            style={{ animationDelay: grown ? `${1 + (n.index % 8) * 0.07 + Math.floor(n.index / 8) * 0.05}s` : undefined }}>
            {grown && (
              <circle cx={n.x} cy={n.y} r={signing ? 15 : 10} fill={signing ? 'url(#try-glow)' : 'url(#try-leaf)'} className={styles.leafHalo}
                style={{ animationDelay: `${(n.index * 0.37) % 3}s` }} />
            )}
            <circle cx={n.x} cy={n.y} r={signing ? 4 : 2.6} fill={signing ? pq : grown ? gold : 'rgb(var(--color-border-rgb))'} />
          </g>
        );
      })}

      {/* The coin waiting at the root: a post-quantum hexagon. */}
      {sending && (
        <>
          <path d={packet} pathLength={1} stroke={pq} strokeWidth={3.2} fill="none" strokeLinecap="round" className={styles.packet} />
          <circle cx={WIDTH / 2} cy={BASE} r="9" fill="none" stroke={pq} strokeWidth="1.5" className={styles.ripple} />
        </>
      )}

      {/* The SVG translate sits on an outer group: the CSS drop animation's transform would replace it. */}
      <g transform={`translate(${WIDTH / 2} ${BASE - 2})`}>
        <g className={`${styles.coin} ${coin ? styles.coinIn : ''}`}>
          <circle r="22" fill="url(#try-glow)" opacity="0.55" className={styles.coinPulse} />
          <path d="M0 -12l10.4 6v12L0 12l-10.4-6v-12z" fill="var(--color-bg)" stroke={pq} strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M0 -5l4.3 2.5v5L0 5l-4.3-2.5v-5z" fill={pq} />
        </g>
      </g>
    </svg>
  );
}
