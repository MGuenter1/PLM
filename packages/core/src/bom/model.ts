// Einbauorte einer Baugruppe aus der Design-BOM, so wie die EBOM sie sieht: Gliederung aufgelöst, Referenzgeometrie außen vor.
import type { Db } from '../runtime.ts';
import { push } from './sheet.ts';

export interface Place {
  /** Kennungen der Positionen ab der Baugruppe, mit „/“ verbunden */
  readonly path: string; readonly name: string; readonly designId: number;
  /** Bauteile, zu denen das Modell gehört, das führende zuerst. Leer = noch kein Bauteil. */
  readonly parts: readonly number[];
  /** Modellstand, den eine Freigabe an dieser Stelle festgehalten hat */
  readonly fixed?: number | null;
}
export interface Design { id: number; name: string; kind: 'part' | 'assembly'; areaId: number; latest: number; parts: number[] }
export interface Model { /** Modellstand, zu dem die Baugruppenrevision gehört */ id: number; places: Place[]; ignored: { path: string; name: string; designId: number }[] }
interface Position { parent: number; uid: string; name: string; design: number; fixed: number | null; reference: boolean }
const DEPTH_LIMIT = 60;

/** Liest Positionen und Modelle Ebene für Ebene und behält sie, damit eine Gliederung nur einmal gelesen wird. */
export class ModelReader {
  readonly designs = new Map<number, Design>();
  private readonly positions = new Map<number, Position[]>();
  private readonly db: Db;
  constructor(db: Db) { this.db = db; }

  private async load(models: Iterable<number>): Promise<Position[]> {
    const ids = [...new Set(models)].filter(id => !this.positions.has(id));
    if (!ids.length) return [];
    for (const id of ids) this.positions.set(id, []);
    const rows = await this.db.query<Position>('select parent_revision_id as parent, position_uid::text as uid, name, child_design_id as design, child_revision_id as fixed, is_reference as reference from design_position where parent_revision_id = any($1::bigint[]) order by parent_revision_id, sort, id', [ids]);
    for (const p of rows) this.positions.get(p.parent)!.push(p);
    const open = [...new Set(rows.map(p => p.design))].filter(id => !this.designs.has(id));
    if (open.length) {
      const [designs, links] = await Promise.all([
        this.db.query<Omit<Design, 'parts'>>('select id, name, kind, area_id as "areaId", latest_revision_id as latest from design where id = any($1::bigint[])', [open]),
        this.db.query<{ design: number; part: number }>(`select design_id as design, part_id as part from part_design where design_id = any($1::bigint[]) order by design_id, (role = 'primary') desc, part_id`, [open]),
      ]);
      for (const d of designs) this.designs.set(d.id, { ...d, parts: [] });
      for (const l of links) this.designs.get(l.design)!.parts.push(l.part);
    }
    return rows;
  }
  /** Eine Baugruppe ohne Bauteil gliedert nur, ihr Inhalt gehört zur Baugruppe darüber. */
  private isGroup(p: Position): boolean { const d = this.designs.get(p.design)!; return !d.parts.length && d.kind === 'assembly'; }
  /** Unter einem gesperrten Stand gilt der festgehaltene Modellstand, sonst der neueste. */
  private stateOf(p: Position, locked: boolean): number { return locked && p.fixed !== null ? p.fixed : this.designs.get(p.design)!.latest; }

  /** `roots`: Modellstand je Schlüssel, `locked` für freigegebene Stände */
  async read<K>(roots: ReadonlyMap<K, { id: number; locked: boolean }>): Promise<Map<K, Model>> {
    for (const locked of [false, true]) {
      let open = new Set([...roots.values()].filter(r => r.locked === locked).map(r => r.id)), seen = new Set<number>();
      for (let level = 0; open.size && level < DEPTH_LIMIT; level++) {
        await this.load(open);
        const next = new Set<number>();
        for (const id of open) { seen.add(id); for (const p of this.positions.get(id)!) if (!p.reference && this.isGroup(p)) next.add(this.stateOf(p, locked)); }
        open = new Set([...next].filter(id => !seen.has(id)));
      }
    }
    return new Map([...roots].map(([key, { id, locked }]) => {
      const model: Model = { id, places: [], ignored: [] };
      const walk = (state: number, prefix: string, above: readonly number[]) => {
        for (const p of this.positions.get(state) ?? []) {
          const path = prefix + p.uid;
          if (p.reference) model.ignored.push({ path, name: p.name, designId: p.design });
          else if (!this.isGroup(p)) model.places.push({ path, name: p.name, designId: p.design, parts: this.designs.get(p.design)!.parts, fixed: p.fixed });
          else if (!above.includes(p.design) && above.length < DEPTH_LIMIT) walk(this.stateOf(p, locked), `${path}/`, [...above, p.design]);
        }
      };
      walk(id, '', []);
      return [key, model];
    }));
  }
}

/** Modellstände der genannten Revisionen: der führende je Bauteil. Ohne 3D-Modell fehlt der Eintrag. */
export async function modelStates(db: Db, revisionIds: readonly number[]): Promise<Map<number, { id: number; locked: boolean }>> {
  const rows = await db.query<{ revision: number; id: number; locked: boolean }>(
    `select rd.revision_id as revision, dr.id, s.released or s.final as locked from revision_design rd join part_revision r on r.id = rd.revision_id join design_revision dr on dr.id = rd.design_revision_id
     join part_design pd on pd.design_id = dr.design_id and pd.part_id = r.part_id and pd.role = 'primary' join lifecycle_state s on s.key = r.state where rd.revision_id = any($1::bigint[]) order by dr.id`, [revisionIds]);
  return new Map(rows.map(r => [r.revision, { id: r.id, locked: r.locked }]));   // mehrere Stände: der neueste gewinnt
}

/** Einbauorte nach ihrer letzten Kennung, um umgehängte Teile wiederzuerkennen */
export const lastOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
export const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export function groupBy<T, K>(items: Iterable<T>, key: (item: T) => K): Map<K, T[]> { const out = new Map<K, T[]>(); for (const i of items) push(out, key(i), i); return out; }
