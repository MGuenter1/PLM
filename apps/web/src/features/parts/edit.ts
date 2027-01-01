// Speichern im Datenblatt. Jede Angabe hat einen Schlüssel: den des Attributs oder $name, $reason, $valid_from, $usage, $area, $replaced_by, $class.
// Mehrere Personen dürfen dasselbe Teil bearbeiten. Nur wenn zwei dieselbe Angabe geändert haben, muss jemand entscheiden.
import type { AttrValue, Client, Config, Input, Output } from '@plm/contracts';
import { entriesOf, isEmpty, isPartValue } from '@plm/core/attributes';
import { ClientError } from '../../client/error.ts';

export type Detail = Output<'partGet'>;
export type Value = AttrValue | null;
export type Values = Record<string, Value>;
type RevisionBody = Input<'revisionPatch'>['body'];
type PartBody = Input<'partPatch'>['body'];

export const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Werte von Bauteil und Revision zusammen */
export const attrsOf = (d: Detail) => ({ ...d.part.attrs, ...d.revision.attrs });
export function valueOf(d: Detail, key: string): Value {
  switch (key) {
    case '$name': return d.revision.name;
    case '$reason': return d.revision.reason ?? null;
    case '$valid_from': return d.revision.validFrom ?? null;
    case '$usage': return d.part.usage;
    case '$area': return d.part.areaId;
    case '$replaced_by': return d.part.replacedBy ?? null;
    case '$class': return d.part.classKey;
    default: { const attrs = attrsOf(d); return Object.hasOwn(attrs, key) ? attrs[key]! : null; }
  }
}
const pick = (d: Detail, keys: readonly string[]): Values => Object.fromEntries(keys.map(k => [k, valueOf(d, k)]));

/** Verteilt Änderungen auf die beiden Aufrufe für Revision und Bauteil. */
export function split(config: Config, d: Detail, changes: Values): { revision?: Omit<RevisionBody, 'version'>; part?: Omit<PartBody, 'version'> } {
  const revision: Omit<RevisionBody, 'version'> = {}, part: Omit<PartBody, 'version'> = {};
  for (const [key, value] of Object.entries(changes)) switch (key) {
    case '$name': revision.name = String(value ?? ''); break;
    case '$reason': revision.reason = String(value ?? ''); break;
    case '$valid_from': revision.validFrom = value as string | null; break;
    case '$usage': part.usage = value as Detail['part']['usage']; break;
    case '$area': part.areaId = value as number; break;
    case '$replaced_by': part.replacedBy = value as number | null; break;
    case '$class': part.classKey = value as string; break;
    default: { const side = isPartValue(config, key, d.part.attrs) ? part : revision; side.set = { ...side.set, [key]: value }; }
  }
  return { ...(Object.keys(revision).length && { revision }), ...(Object.keys(part).length && { part }) };
}

export type Saved = { detail: Detail; /** Angaben, die inzwischen jemand anders geändert hat. Dann ist nichts davon gespeichert. */ clash?: string[] };
/**
 * Speichert Änderungen. `seen` sind die Werte, die die Person beim Bearbeiten vor sich hatte.
 * Hat inzwischen jemand eine andere Angabe geändert, läuft das Speichern einfach weiter. Hat jemand dieselbe geändert, kommt `clash`.
 */
export async function saveValues(client: Pick<Client, 'call'>, config: Config, detail: Detail, changes: Values, seen: Values): Promise<Saved> {
  const id = detail.part.id, revisionId = detail.revision.id, load = () => client.call('partGet', { id, revision: revisionId, body: {} });
  // Was dieser Aufruf selbst schon gespeichert hat, ist keine fremde Änderung
  let now = detail, mine: Values = {};
  for (let round = 0; ; round++) {
    const keys = Object.keys(changes).filter(k => !same(valueOf(now, k), changes[k])), clash = keys.filter(k => !same(valueOf(now, k), Object.hasOwn(mine, k) ? mine[k] : seen[k]));
    if (clash.length) return { detail: now, clash };
    const { revision, part } = split(config, now, pickFrom(changes, keys));
    if (!revision && !part) return { detail: now };
    try {
      if (revision) { now = await client.call('revisionPatch', { id: revisionId, body: { ...revision, version: now.revision.version } }); mine = { ...mine, ...pick(now, keys) }; if (!part) return { detail: now }; }
      const answer = await client.call('partPatch', { id, body: { ...part!, version: now.part.version } });
      return { detail: answer.revision.id === revisionId ? answer : await load() };
    } catch (error) {
      if (!(error instanceof ClientError) || error.problem.code !== 'conflict' || round >= 4) throw error;
      now = await load();
    }
  }
}
const pickFrom = (values: Values, keys: readonly string[]): Values => Object.fromEntries(keys.map(k => [k, values[k]!]));

/** Alles, was sich zwischen zwei Ständen an Angaben von Hand geändert hat. Zurückgesetzt wird damit auch, was von selbst weggefallen ist, etwa die Härte ohne Wärmebehandlung. */
export function restore(config: Config, before: Detail, after: Detail, keys: readonly string[]): { changes: Values; seen: Values } {
  const manual = entriesOf(config, before.part.classKey).filter(e => e.def.dataType !== 'computed' && e.def.origin === 'manual').map(e => e.def.key);
  const changed = [...new Set([...keys, ...manual])].filter(k => !same(valueOf(before, k), valueOf(after, k)));
  return { changes: pick(before, changed), seen: pick(after, changed) };
}

export interface Editable { /** Angaben der Revision */ revision: boolean; /** Angaben des Bauteils */ part: boolean; attribute(key: string): boolean }
/** Was sich in diesem Stand ändern lässt. Der Server prüft dasselbe noch einmal, hier geht es nur darum, keine Eingabe anzubieten, die nicht geht. */
export function editable(config: Config, { part, revision }: Detail): Editable {
  const may = part.may.includes('part.edit') && part.mergedInto === undefined, open = config.states.find(s => s.key === revision.state)?.editable ?? false, released = part.revisions.some(r => r.releasedAt !== undefined);
  const byKey = new Map(entriesOf(config, part.classKey).map(e => [e.def.key, e.def])), current = revision.id === part.latestRevisionId || revision.id === part.releasedRevisionId;
  return {
    revision: may && open, part: may,
    attribute(key) { const def = byKey.get(key); return may && !!def && def.dataType !== 'computed' && def.origin === 'manual' && (def.editableAfterRelease ? current : open && !(released && isPartValue(config, key, part.attrs))); },
  };
}
/** Leere Auswahl, leerer Text und fehlender Wert sind dasselbe. */
export const clean = (value: Value): Value => { const v = typeof value === 'string' ? value.trim() : value; return isEmpty(v) ? null : v; };
/** Adresse eines Vergleichs: `links` und `rechts` sind Revisionen, `von` und `nach` ihre Bauteile */
export const comparePlace = (left: { part: number; revision: number }, right: { part: number; revision: number }) => ({ path: ['bauteile', 'vergleich'], query: { links: String(left.revision), rechts: String(right.revision), von: String(left.part), nach: String(right.part) } });
