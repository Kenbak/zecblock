import { Badge, type BadgeColor } from '@/components/ui/Badge';

const GRADE_COLORS: Readonly<Record<string, BadgeColor>> = {
  A: 'green',
  B: 'gold',
  C: 'amber',
  D: 'orange',
  F: 'danger',
};

/** zcashmining.net letter grade; partial pools are labelled, not graded as complete. */
export function PoolGradeBadge({ grade, partial = false }: { grade: string; partial?: boolean }) {
  if (partial) return <Badge color="muted">{grade} · partial</Badge>;
  return <Badge color={GRADE_COLORS[grade] ?? 'muted'}>{grade}</Badge>;
}
