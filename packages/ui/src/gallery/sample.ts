// Beispieldaten der Vorschauseite. Alles erfunden und jedes Mal gleich.
import type { AttributeDef, AttrValue, Config } from '@plm/contracts';
import type { References } from '../attribute.tsx';
import type { Option } from '../select.tsx';

const text = (de: string, en = de) => ({ de, en });
const attribute = (key: string, dataType: AttributeDef['dataType'], label: string, more: Partial<AttributeDef> = {}): AttributeDef => ({ key, label: text(label), dataType, sort: 0, scope: ['part'], isUnique: false, filterable: true, facet: false, editableAfterRelease: false, origin: 'manual', state: 'active', ...more });
const item = (key: string, label: string, sort: number, more = {}) => ({ key, label: text(label), sort, active: true, ...more });

/** Je Datentyp des Vertrags ein Attribut */
export const TYPES: { def: AttributeDef; value: AttrValue }[] = [
  { def: attribute('pruefvorschrift', 'text', 'Prüfvorschrift'), value: 'WN 4711-2' }, { def: attribute('bemerkung', 'longtext', 'Bemerkung'), value: 'Zahnflanken nach dem Härten schleifen.\nKanten gratfrei.' },
  { def: attribute('breite', 'number', 'Breite', { unit: 'mm', minValue: 0, maxValue: 400 }), value: 30.5 }, { def: attribute('zaehnezahl', 'integer', 'Zähnezahl', { minValue: 6, maxValue: 400 }), value: 54 },
  { def: attribute('sicherheit', 'boolean', 'Sicherheitsrelevant'), value: true }, { def: attribute('gueltig', 'date', 'Zertifikat gültig bis'), value: '2027-06-30' },
  { def: attribute('beschichtung', 'list', 'Beschichtung', { listKey: 'beschichtung' }), value: 'verzinkt' }, { def: attribute('verfahren', 'multilist', 'Fertigungsverfahren', { listKey: 'verfahren' }), value: ['drehen', 'schleifen'] },
  { def: attribute('ersatz', 'reference', 'Vorgängerteil', { refTarget: 'part' }), value: 104512 }, { def: attribute('datenblatt', 'link', 'Datenblatt des Herstellers'), value: 'https://example.com/datenblatt' },
  { def: attribute('temperatur', 'range', 'Einsatztemperatur', { unit: '°C' }), value: { min: -20, max: 80 } }, { def: attribute('masse', 'computed', 'Masse', { unit: 'kg', decimals: 2 }), value: 2.26 },
];
export const CONFIG: Pick<Config, 'units' | 'lists' | 'groups' | 'attributes' | 'classes' | 'numberSchemes' | 'revisionSchemes' | 'states' | 'transitions'> = {
  units: [], groups: [], classes: [], numberSchemes: [], revisionSchemes: [], states: [], transitions: [], attributes: TYPES.map(t => t.def),
  lists: [
    { key: 'beschichtung', label: text('Beschichtung'), active: true, items: [item('blank', 'Blank', 1, { color: '#8b9099' }), item('verzinkt', 'Verzinkt', 2, { color: '#9fb8c8' }), item('zinklamelle', 'Zinklamelle', 3, { color: '#b9c0c4' }), item('phosphatiert', 'Phosphatiert', 4, { color: '#4a4d52' }), item('vernickelt', 'Vernickelt', 5, { color: '#d8cfae' })] },
    { key: 'verfahren', label: text('Fertigungsverfahren'), active: true, items: ['Drehen', 'Fräsen', 'Bohren', 'Schleifen', 'Honen', 'Wälzfräsen', 'Laserschneiden', 'Abkanten', 'Schweißen', 'Gießen', 'Schmieden'].map((l, i) => item(l.toLowerCase(), l, i)) },
  ],
};

const HEADS = ['M5', 'M6', 'M8', 'M10', 'M12', 'M16'], GRADES = ['8.8', '10.9', '12.9'], STATES = ['released', 'released', 'released', 'in_work', 'released', 'in_review', 'superseded'] as const, COATS = ['Verzinkt', 'Zinklamelle', 'Blank', 'Phosphatiert'];
export const STATE_NAMES: Record<string, string> = { in_work: 'In Arbeit', in_review: 'In Prüfung', released: 'Freigegeben', superseded: 'Abgelöst', withdrawn: 'Zurückgezogen' };
export interface Screw { number: string; name: string; revision: string; state: string; coating: string; length: number; mass: number }
export const screw = (i: number): Screw => { const size = HEADS[i % 6]!, length = 10 + (i * 7) % 90; return { number: String(104512 + i), name: `Zylinderschraube ISO 4762 ${size}×${length} – ${GRADES[i % 3]}`, revision: 'ABC'[i % 11 === 0 ? 2 : i % 4 === 0 ? 1 : 0]!, state: STATES[i % 7]!, coating: COATS[i % 4]!, length, mass: length * (i % 6 + 2) / 1000 }; };

const wait = (ms: number) => new Promise(done => setTimeout(done, ms));
export const REFERENCES: References = {
  async find(_, wanted) { await wait(150); const out: Option<number>[] = []; for (let i = 0; i < 4000 && out.length < 30; i++) { const s = screw(i); if (`${s.number} ${s.name}`.toLowerCase().includes(wanted.toLowerCase())) out.push({ value: 104512 + i, label: s.name, hint: s.number }); } return out; },
  async name(_, id) { await wait(50); return `${id} ${screw(id - 104512).name}`; },
};
export const SUPPLIERS: Option[] = Array.from({ length: 340 }, (_, i) => ({ value: `l${i}`, label: `Lieferant ${String(i + 1).padStart(3, '0')}`, hint: ['Augsburg', 'Bielefeld', 'Chemnitz', 'Dortmund'][i % 4]! }));

/** Baum mit 50.000 Zeilen als flache Felder, so wie ihn die Route `ebomTree` liefert */
export function bigTree(size: number): { parent: Int32Array; level: Uint8Array; children: Uint32Array } {
  const parent = new Int32Array(size), level = new Uint8Array(size), children = new Uint32Array(size), stack = [-1];
  for (let i = 0; i < size; i++) {
    while (stack.length > 1 && (i * 2654435761 >>> 0) % 9 === 0) stack.pop();
    const up = stack.at(-1)!;
    parent[i] = up; level[i] = stack.length;
    if (up >= 0) children[up]!++;
    if (stack.length < 7 && (i * 40503 >>> 3) % 6 === 0) stack.push(i);
  }
  return { parent, level, children };
}
