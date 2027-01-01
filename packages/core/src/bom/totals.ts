// Mengenübersicht und Masse über alle Ebenen. Jede Baugruppe wird nur einmal aufgelöst, auch wenn sie hundertmal verbaut ist.
import { unreadableKeys } from '../access/redact.ts';
import type { Output, TotalsRow } from '@plm/contracts';
import { lookup } from '../config/attributes.ts';
import type { Ctx } from '../runtime.ts';
import { loadParts, rowsOf } from './sheet.ts';

interface Child { id: number; quantity: number | null; unit: string }
interface Node { partId: number; classKey: string; hidden: boolean; children: Child[] }
/** Masse eines Stücks oder einer Grundeinheit in kg. `complete` = kein Unterteil ohne Masse. */
interface Mass { kg: number | null; estimated: boolean; complete: boolean }

export async function readTotals(ctx: Ctx, rootId: number, rootPartId: number, rule = 'latest'): Promise<Output<'ebomTotals'>> {
  const { actor, config, structure } = ctx, nodes = new Map<number, Node>([[rootId, { partId: rootPartId, classKey: '', hidden: false, children: [] }]]);
  for (const [id, node] of nodes) {   // die Schleife läuft auch über alles, was sie selbst anhängt
    if (node.hidden) continue;
    const { parts: p, nodes: n } = structure.explode(id, rule, actor, 1), hidden = new Set(p.hidden);
    n.part.forEach((slot, i) => {
      const child = p.revisionId[slot]!;
      node.children.push({ id: child, quantity: n.quantity[i]!, unit: n.unit[i]! });
      if (!nodes.has(child)) nodes.set(child, { partId: p.id[slot]!, classKey: p.classKey[slot]!, hidden: hidden.has(slot), children: [] });
    });
  }
  // Unterteile stehen vor ihren Baugruppen. Ein Kreis kann nicht entstehen, zur Sicherheit endet er hier.
  const order: number[] = [], state = new Map<number, 'open' | 'done'>();
  const visit = (id: number) => { state.set(id, 'open'); const node = nodes.get(id)!; node.children = node.children.filter(c => state.get(c.id) !== 'open'); for (const c of node.children) if (!state.has(c.id)) visit(c.id); state.set(id, 'done'); order.push(id); };
  visit(rootId);

  const infos = await loadParts(ctx.db, [...nodes.values()].map(n => n.partId)), units = new Map(config.units.map(u => [u.code, u])), factor = (unit: string) => units.get(unit)?.factor ?? 1;
  const inBase = (c: Child) => c.quantity === null ? null : c.quantity * factor(c.unit) / factor(infos.get(nodes.get(c.id)!.partId)!.baseUnit);

  const total = new Map<number, { quantity: number; asRequired: boolean }>([[rootId, { quantity: 1, asRequired: false }]]);
  for (const id of [...order].reverse()) {
    const own = total.get(id)!;
    for (const c of nodes.get(id)!.children) {
      const sum = total.get(c.id) ?? { quantity: 0, asRequired: false }, q = inBase(c);
      total.set(c.id, { quantity: sum.quantity + own.quantity * (q ?? 0), asRequired: sum.asRequired || own.asRequired || q === null });
    }
  }

  // Werte in SI-Einheiten: Masse in kg, Dichte in kg/m³
  const look = lookup(config), closed = unreadableKeys(config, actor), given = (key: string) => { if (closed.has(key)) return new Map<number, number | null>(); const f = factor(look.defs.get(key)?.unit ?? ''), values = ctx.parts.values(order, key, actor); return new Map(order.map((id, i) => [id, typeof values[i] === 'number' ? values[i] * f : null])); };
  const stated = given('masse'), computed = given('masse_berechnet'), density = given('dichte'), mass = new Map<number, Mass>();
  for (const id of order) {
    const { partId, classKey, children } = nodes.get(id)!, base = units.get(infos.get(partId)!.baseUnit), own = stated.get(id) ?? null;
    if (children.length) {
      let kg = 0, estimated = false, complete = true, any = false;
      for (const c of children) {
        const m = mass.get(c.id)!, q = inBase(c);
        if (q === null) { estimated = true; continue; }   // nach Bedarf: die Menge fehlt, nicht die Masse
        if (m.kg !== null) { kg += m.kg * q; any = true; }
        estimated ||= m.estimated; complete &&= m.complete;
      }
      // Fehlt unten etwas, ist eine eigene Angabe an der Baugruppe besser als eine zu kleine Summe
      mass.set(id, complete || own === null ? { kg: any ? kg : null, estimated, complete } : { kg: own, estimated: true, complete: true });
    } else if (look.classes.get(classKey)?.kind === 'software') mass.set(id, { kg: 0, estimated: false, complete: true });
    else if (base?.dimension === 'mass') mass.set(id, { kg: base.factor, estimated: false, complete: true });
    else if (own !== null) mass.set(id, { kg: own, estimated: false, complete: true });
    else {
      const volume = base?.dimension === 'volume' && density.get(id) != null ? base.factor * density.get(id)! : computed.get(id) ?? null;
      mass.set(id, { kg: volume, estimated: volume !== null, complete: volume !== null });
    }
  }
  const missing = new Set<number>(), looked = new Set<number>();
  const search = (id: number) => { if (looked.has(id)) return; looked.add(id); const m = mass.get(id)!, { children } = nodes.get(id)!; if (m.complete) return; if (!children.length) missing.add(id); for (const c of children) if (c.quantity !== null) search(c.id); };
  search(rootId);

  const round = (v: number) => Number(v.toPrecision(12)), top = mass.get(rootId)!, ids = order.filter(id => id !== rootId), rows = await rowsOf(ctx, ids);
  return {
    massKg: top.kg === null ? null : round(top.kg), massEstimated: top.estimated, massMissing: missing.size,
    rows: ids.map((id): TotalsRow => {
      const { quantity, asRequired } = total.get(id)!, m = mass.get(id)!;
      return { part: rows.get(id)!, quantity: round(quantity), unit: infos.get(nodes.get(id)!.partId)!.baseUnit, ...(asRequired && { asRequired }), ...(m.kg !== null && { mass: round(m.kg * quantity) }), ...((m.estimated || (m.kg !== null && !m.complete)) && { massEstimated: true }) };
    }).sort((a, b) => a.part.number.localeCompare(b.part.number) || a.part.revisionId - b.part.revisionId),
  };
}
