/** Zerlegte Ansichtsregel, siehe Vorgaben Abschnitt 5 */
export type ParsedRule = { kind: 'latest' | 'released' | 'as_released' } | { kind: 'date'; day: string } | { kind: 'baseline'; id: number };

export function parseRule(rule: string = 'latest'): ParsedRule {
  if (rule.startsWith('date:')) return { kind: 'date', day: rule.slice(5) };
  if (rule.startsWith('baseline:')) return { kind: 'baseline', id: Number(rule.slice(9)) };
  return { kind: rule === 'released' || rule === 'as_released' ? rule : 'latest' };
}

export interface RuleRevision { id: number; seq: number; releasedAt: string | null; validFrom: string | null; withdrawnAt: string | null }
/** Am Stichtag gültige Revision: jüngste, die bis dahin freigegeben, wirksam und nicht zurückgezogen war. Tage zählen in UTC. */
export function validOn<T extends RuleRevision>(revisions: readonly T[], day: string): T | undefined {
  return revisions.filter(r => r.releasedAt !== null && r.releasedAt.slice(0, 10) <= day && (r.validFrom === null || r.validFrom <= day) && (r.withdrawnAt === null || r.withdrawnAt.slice(0, 10) > day)).sort((a, b) => b.seq - a.seq)[0];
}
