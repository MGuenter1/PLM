// Erzeugt beliebig viele glaubhafte Teile mit Revisionen, Attributen und Stücklisten. Gleiche Angaben ergeben immer denselben Bestand.
import type { AttributeDef, Attrs, AttrValue, PartClass } from '@plm/contracts';
import { buildName, computeAttrs, readSnapshot } from '@plm/core';
import type { Db } from '@plm/core/runtime';
import { createLoader } from './loader.ts';
import { addPeople, uid } from './people.ts';

export interface GeneratorOptions { parts: number; seed?: number; /** erste Teilenummer */ from?: number; /** so viele Teile auf einmal schreiben */ batch?: number; onProgress?: (text: string) => void }
export interface Generated { parts: number; revisions: number; lines: number; assemblies: number; /** Teile der obersten Ebene */ tops: number[]; ms: number }

const CODES = 'ABCDEFGH', THREADS = [3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30, 36], STEEL = ['s235jr', 's355j2', 'c45', '42crmo4', 'x5crni18_10', 'en_aw_6060'], FASTENER = ['stahl', 'stahl', 'stahl', 'x5crni18_10'];
/** Werkstoffe, die zur Klasse passen. Alle anderen Klassen bekommen Stahl oder Aluminium. */
const MATERIAL: Record<string, string[]> = { zylinderschraube: FASTENER, sechskantschraube: FASTENER, mutter: FASTENER, scheibe: FASTENER, stift: ['c45_c', '100cr6'], lager: ['100cr6'], dichtung: ['nbr', 'fkm', 'ptfe'], zahnrad: ['16mncr5', '42crmo4'], gussteil: ['en_gjl_250', 'en_gjs_400'], kaufteil: ['pa66', 'pom', 'stahl'], betriebsstoff: ['mineraloel'] };
const STRENGTH: Record<string, string[]> = { mutter: ['8', '10'], default: ['8_8', '8_8', '10_9', '12_9', 'a2_70'] };
const NAMES: Record<string, string[]> = {
  baugruppe: ['Antrieb', 'Pumpe', 'Ventilblock', 'Greifer', 'Spindel', 'Förderband', 'Spannvorrichtung', 'Kupplung', 'Lagerung', 'Schlitten'], drehteil: ['Welle', 'Buchse', 'Flansch', 'Bolzen', 'Distanzhülse', 'Nabe', 'Laufrolle'], fraesteil: ['Grundplatte', 'Halter', 'Führungsleiste', 'Lagerbock', 'Klemmstück'],
  blechteil: ['Abdeckung', 'Haltewinkel', 'Schutzblech', 'Lasche', 'Konsole'], gussteil: ['Gehäuse', 'Lagerschild', 'Deckel', 'Fußplatte'], kaufteil: ['Schmiernippel', 'Endschalter', 'Näherungssensor', 'Kabelverschraubung', 'Schlauch', 'Griff'], software: ['Steuerungsprogramm', 'Parametersatz'],
};
/** Anteile der Klassen unter den Einzelteilen: viele Schrauben, wenige Motoren */
const MIX: [string, number][] = [['zylinderschraube', 18], ['sechskantschraube', 11], ['mutter', 7], ['scheibe', 8], ['stift', 5], ['lager', 6], ['dichtung', 7], ['drehteil', 13], ['fraesteil', 8], ['blechteil', 7], ['gussteil', 2], ['zahnrad', 2], ['kaufteil', 4], ['motor', 1], ['betriebsstoff', .5], ['software', .5]];

export async function generateParts(db: Db, { parts: total, seed = 42, from = 200_000, batch = 20_000, onProgress = () => {} }: GeneratorOptions): Promise<Generated> {
  const started = performance.now();
  let s = seed;
  const rnd = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const R = (n: number) => Math.floor(rnd() * n), pick = <T>(a: readonly T[]): T => a[R(a.length)]!, zipf = (n: number) => Math.min(n - 1, Math.floor(Math.pow(n, rnd()) - 1 + rnd()));
  const step = (min: number, max: number, by: number) => Math.round((min + rnd() * (max - min)) / by) * by;

  return db.tx(async tx => {
    const config = await readSnapshot(tx), load = createLoader(tx);
    await load.prepare();
    let [person] = await tx.query<{ id: number }>("select id from app_user where subject = 'dev:konstruktion'"), areas = await tx.query<{ id: number }>("select id from area where key in ('getriebe', 'normteile') order by key");
    if (!person || areas.length < 2) { const base = addPeople(load); await load.flush(); person = { id: base.user['dev:konstruktion'] }; areas = [{ id: base.area.getriebe }, { id: base.area.normteile }]; }
    const author = person.id, [own, standard] = areas.map(a => a.id) as [number, number];

    const defs = new Map(config.attributes.map(a => [a.key, a])), classes = new Map(config.classes.map(c => [c.key, c]));
    const items = new Map(config.lists.map(l => [l.key, l.items.filter(i => i.active).map(i => i.key)]));
    const plan = new Map<string, { cls: PartClass; fields: { def: AttributeDef; must: boolean; allowed: string[] }[] }>();
    const planOf = (key: string) => plan.get(key) ?? plan.set(key, (() => { const cls = classes.get(key)!; return { cls, fields: cls.attributes.flatMap(a => { const def = defs.get(a.attributeKey)!; return def.dataType === 'computed' ? [] : [{ def, must: a.requiredFrom !== undefined, allowed: a.allowed ?? items.get(def.listKey ?? '') ?? [] }]; }) }; })()).get(key)!;
    const NORM: Record<string, string[]> = { zylinderschraube: ['iso_4762'], sechskantschraube: ['iso_4014', 'iso_4017'], mutter: ['iso_4032'], scheibe: ['iso_7089'], stift: ['iso_8734', 'din_6885'], lager: ['din_625'], dichtung: ['iso_3601', 'iso_6194'] };
    const LENGTH = { min: 5, max: 400, by: 5 }, SIZES: Record<string, { min: number; max: number; by: number }> = { breite: { min: 4, max: 160, by: 2 }, hoehe: { min: 2, max: 120, by: 1 }, durchmesser: { min: 4, max: 200, by: 1 }, innendurchmesser: { min: 4, max: 80, by: 1 }, aussendurchmesser: { min: 85, max: 180, by: 1 }, blechdicke: { min: 1, max: 8, by: .5 }, laenge: LENGTH };
    const valueOf = (def: AttributeDef, allowed: string[], cls: string): AttrValue | undefined => {
      if (def.key === 'norm') return pick(NORM[cls] ?? ['iso_4762']);
      if (def.key === 'gewinde') return `m${pick(THREADS)}`;
      if (def.key === 'werkstoff') return pick(MATERIAL[cls] ?? STEEL);
      if (def.key === 'festigkeitsklasse') return pick(STRENGTH[cls] ?? STRENGTH['default']!);
      if (def.key === 'masse') return Math.round(Math.pow(10, -2.5 + rnd() * 3.5) * 1000) / 1000;
      if (def.key === 'modul') return pick([1, 1.5, 2, 2.5, 3, 4, 5]);
      if (def.key === 'zaehnezahl') return 12 + R(140);
      if (def.key === 'dichte') return 7.85;
      if (def.key === 'versionsnummer') return `${1 + R(4)}.${R(12)}.${R(30)}`;
      if (def.key === 'bestellnummer') return `${String.fromCharCode(65 + R(26))}${String.fromCharCode(65 + R(26))}-${10000 + R(90000)}`;
      if (def.key === 'bemerkung') return pick(['Vor der Montage entfetten', 'Kanten gebrochen 0,5', 'Siehe Prüfplan', 'Lieferung in Schutzfolie']);
      const size = SIZES[def.key];
      if (size) return step(size.min, cls.includes('schraube') ? 200 : size.max, size.by);
      switch (def.dataType) {
        case 'list': return allowed.length ? allowed[zipf(allowed.length)] : undefined;
        case 'multilist': return allowed.length ? [allowed[zipf(allowed.length)]!] : undefined;
        case 'boolean': return rnd() < .1;
        case 'date': return `20${26 + R(4)}-${String(1 + R(12)).padStart(2, '0')}-${String(1 + R(28)).padStart(2, '0')}`;
        case 'integer': return Math.round(step(Math.max(1, def.minValue ?? 1), Math.min(3000, def.maxValue ?? 3000), 10)) || 10;
        case 'number': return Math.round(step(Math.max(1, def.minValue ?? 1), Math.min(60, def.maxValue ?? 60), .5) * 100) / 100;
        case 'range': { const low = def.unit === '°C' ? -40 + R(4) * 10 : 28 + R(30); return { min: low, max: def.unit === '°C' ? 60 + R(10) * 10 : low + 4 }; }
        default: return undefined;   // Text ohne Vorgabe, Verweise und Links bleiben leer
      }
    };
    const RARE = new Set(['bemerkung', 'schichtdicke', 'zertifikat_bis', 'nachweise', 'sicherheitsrelevant', 'toleranz', 'volumen', 'dichte', 'schutzart']);
    const build = (cls: string): { revision: Attrs; part: Attrs; name: string } => {
      const { fields } = planOf(cls), revision: Attrs = {}, part: Attrs = {}, bought = (classes.get(cls)!.kind === 'standard') || ['kaufteil', 'motor', 'betriebsstoff'].includes(cls);
      for (const { def, must, allowed } of fields) {
        if (def.key === 'haerte' || def.key === 'haertetiefe') { const how = revision['waermebehandlung']; if (!how || how === 'keine' || (def.key === 'haertetiefe' && how === 'verguetet')) continue; }
        else if (def.key === 'schichtdicke' && (!revision['oberflaeche'] || revision['oberflaeche'] === 'blank')) continue;
        else if (def.key === 'beschaffung') { revision[def.key] = bought ? 'kaufteil' : 'eigenfertigung'; continue; }
        else if ((def.key === 'lieferant' || def.key === 'bestellnummer') && !bought) continue;
        else if (def.key === 'sap_nummer' || (!must && rnd() > (RARE.has(def.key) ? .15 : .7))) continue;
        const v = def.key === 'haertetiefe' ? Math.round((.3 + rnd() * 1.2) * 10) / 10 : valueOf(def, allowed, cls);
        if (v !== undefined) (def.scope.includes('part') ? part : revision)[def.key] = v;
      }
      if (cls === 'software') delete revision['masse'];
      const own = NAMES[cls], size = [revision['durchmesser'] !== undefined ? `Ø ${revision['durchmesser']}` : revision['laenge'], revision['breite'], revision['hoehe'], revision['durchmesser'] !== undefined ? revision['laenge'] : undefined].filter(v => v !== undefined).slice(0, 3).join('×');
      return { revision: computeAttrs(config, cls, revision), part, name: own ? cls === 'baugruppe' ? `${pick(own)} ${pick(['K', 'M', 'S', 'T'])}${10 + R(90)}-${R(1000)}, montiert` : `${pick(own)}${size ? ' ' + size.replace(/\./g, ',') : ` ${100 + R(900)}`}` : '' };
    };

    // ---------- Teile und Revisionen ----------
    const assemblies = Math.floor(total * .15), sizes = [Math.max(Math.min(20, assemblies), Math.floor(assemblies * .004)), Math.floor(assemblies * .05), Math.floor(assemblies * .22)];
    sizes.push(Math.max(0, assemblies - sizes[0]! - sizes[1]! - sizes[2]!));
    const start = [0]; sizes.forEach((n, i) => start.push(start[i]! + n));
    const levelOf = (i: number) => { let l = 0; while (l < 3 && i >= start[l + 1]!) l++; return l; };
    const mixTotal = MIX.reduce((sum, [, n]) => sum + n, 0);
    const leafClass = () => { let at = rnd() * mixTotal; for (const [key, n] of MIX) if ((at -= n) < 0) return key; return MIX[0]![0]; };
    const DAY = 86_400_000, BEGIN = Date.UTC(2019, 0, 7, 8), at = (days: number) => new Date(BEGIN + days * DAY).toISOString();
    /** Unterteile werden immer vor ihren Baugruppen freigegeben */
    const releaseDay = (i: number, k: number) => k * 300 + (i < assemblies ? 240 - levelOf(i) * 45 : (i * 7919) % 100);

    // Je Teil nur Zahlen merken, damit auch eine Million Teile in den Speicher passt
    const partIds = new Int32Array(total), firstRevision = new Int32Array(total), revisions = new Uint8Array(total), releasedIndex = new Int8Array(total), isOpen = new Uint8Array(total), baseUnits: string[] = [];
    let revisionCount = 0;
    for (let i = 0; i < total; i++) {
      const assembly = i < assemblies, cls = assembly ? 'baugruppe' : leafClass(), made = build(cls), name = made.name || buildName(config, cls, made.revision), count = Math.min(CODES.length, 1 + Math.floor(-Math.log(1 - rnd()) * .9));
      const state = pick(['released', 'released', 'released', 'released', 'in_work', 'in_review'] as const), open = state !== 'released', area = classes.get(cls)!.kind === 'standard' || cls === 'kaufteil' || cls === 'motor' ? standard : own;
      const unit = baseUnits[i] = classes.get(cls)!.defaultUnit ?? 'Stk', partId = partIds[i] = load.insert('part', { number: String(from + i), class_key: cls, base_unit: unit, area_id: area, usage_state: rnd() < .97 ? 'active' : rnd() < .7 ? 'phase_out' : 'blocked', replaced_by: null, predecessor_id: null, merged_into: null, latest_revision_id: null, released_revision_id: null, attrs: made.part, created_by: author, created_at: at(releaseDay(i, 0) - 60), version: 1 });
      revisions[i] = count; releasedIndex[i] = open ? count - 2 : count - 1; isOpen[i] = open ? 1 : 0;
      const ids: number[] = [];
      for (let k = 0; k < count; k++) {
        const latest = k === count - 1, st = latest ? state : k === count - 2 && open ? 'released' : 'superseded', was = st === 'released' || st === 'superseded', attrs = { ...made.revision };
        // Ein Teil der offenen Stände hat noch Lücken
        if (st === 'in_work' && rnd() < .5) for (const f of planOf(cls).fields) if (f.must && f.def.key !== 'norm' && planOf(cls).cls.attributes.find(a => a.attributeKey === f.def.key)?.requiredFrom === 'released') { delete attrs[f.def.key]; break; }
        ids.push(load.insert('part_revision', { part_id: partId, code: CODES[k], seq: k + 1, state: st, name, names: {}, attrs, reason: k ? pick(['Fertigung vereinfacht', 'Werkstoff geändert', 'Maß angepasst', 'Kosten gesenkt']) : 'Erste Ausführung', change_id: null, valid_from: null, released_at: was ? at(releaseDay(i, k)) : null, released_by: was ? author : null, superseded_at: st === 'superseded' ? at(releaseDay(i, k + 1)) : null, withdrawn_at: null, created_by: author, created_at: at(releaseDay(i, k) - 50), updated_at: at(releaseDay(i, k)), version: 1 }));
      }
      firstRevision[i] = ids[0]!; revisionCount += count;
      const row = load.rows('part').at(-1)!;
      row.latest_revision_id = ids.at(-1); row.released_revision_id = releasedIndex[i]! >= 0 ? ids[releasedIndex[i]!] : null;
      if (load.rows('part').length >= batch) { await load.flush(); onProgress(`${i + 1} von ${total} Teilen`); }
    }
    await load.flush();

    // ---------- Stücklisten: jede Revision hat eigene Zeilen ----------
    const leaves = total - assemblies;
    /** nächstes Teil ab `a` mit einer Freigabe, denn eine freigegebene Baugruppe enthält nur Freigegebenes */
    const usable = (a: number, low: number, high: number) => { for (let n = 0; n < high - low; n++) { const x = low + (a - low + n) % (high - low); if (releasedIndex[x]! >= 0) return x; } return -1; };
    let lineCount = 0;
    for (let i = 0; i < assemblies; i++) {
      const l = levelOf(i), lines: { child: number; quantity: number; key: string }[] = [], seen = new Set<number>();
      const put = (child: number, quantity: number) => { if (child < 0 || seen.has(child)) return; seen.add(child); lines.push({ child, quantity, key: uid(`gen|${from}|${i}|${child}`) }); };
      const below = l < 3 && sizes[l + 1]! > 0 ? [22, 12, 6][l]! + R(8) : 0;
      for (let k = 0; k < below; k++) put(usable(start[l + 1]! + R(sizes[l + 1]!), start[l + 1]!, start[l + 2]!), 1 + (rnd() < .2 ? R(4) : 0));
      for (let k = (l === 0 ? 10 : 8) + R(18); k > 0 && leaves > 0; k--) put(usable(assemblies + (rnd() < .5 ? zipf(leaves) : R(leaves)), assemblies, total), rnd() < .5 ? 1 : 1 + R(16));
      for (let k = 0; k < revisions[i]!; k++) {
        const latest = k === revisions[i]! - 1, frozen = !(latest && isOpen[i]);
        lines.forEach((line, j) => {
          if (!latest && j === k) return;   // jede neue Revision bringt eine Position dazu
          load.insert('ebom_line', { revision_id: firstRevision[i]! + k, line_uid: line.key, find_no: (j + 1) * 10, child_part_id: partIds[line.child], child_revision_id: frozen ? firstRevision[line.child]! + Math.min(k, releasedIndex[line.child]!) : null, quantity: line.quantity, as_required: false, unit: baseUnits[line.child], origin: 'manual', geometry_expected: false, attrs: {}, variant_condition: null, effective_from: null, effective_to: null, version: 1 });
          lineCount++;
        });
      }
      if (load.rows('ebom_line').length >= batch * 2) { await load.flush(); onProgress(`${i + 1} von ${assemblies} Stücklisten`); }
    }
    await load.flush();
    await tx.query("update number_scheme set next_value = greatest(next_value, $1) where key = 'part'", [from + total]);
    return { parts: total, revisions: revisionCount, lines: lineCount, assemblies, tops: [...partIds.slice(0, sizes[0])], ms: Math.round(performance.now() - started) };
  });
}
