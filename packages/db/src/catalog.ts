// Startkatalog für den Maschinenbau: Klassen, Attribute, Einheiten und Wertelisten. Lässt sich ändern, erweitern oder ersetzen.
import type { Db } from '@plm/core/runtime';
import { readSnapshot, resolveClasses, writeSnapshot, type Snapshot } from '@plm/core';

type Attribute = Snapshot['attributes'][number];
type Class = Snapshot['classes'][number];
type Rule = Class['attributes'][number];

const slug = (text: string) => text.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const unit = (code: string, dimension: string, de: string, en: string, factor = 1, shift = 0) => ({ code, dimension, label: { de, en }, factor, shift });
/** Eintrag „Deutsch|English“ oder nur ein Text, der in beiden Sprachen gilt. Mit „=schlüssel“ am Ende liegt der Schlüssel fest. */
const list = (key: string, de: string, en: string, items: string[]) => ({ key, label: { de, en }, active: true, items: items.map((text, sort) => { const [label = '', fixed] = text.split('='), [d = '', e] = label.split('|'); return { key: fixed ?? slug(d), label: e ? { de: d, en: e } : { de: d }, sort, active: true }; }) });

const units = [
  unit('Stk', 'count', 'Stück', 'Pieces'),
  unit('mm', 'length', 'Millimeter', 'Millimetres', .001), unit('cm', 'length', 'Zentimeter', 'Centimetres', .01), unit('m', 'length', 'Meter', 'Metres'), unit('µm', 'length', 'Mikrometer', 'Micrometres', 1e-6), unit('in', 'length', 'Zoll', 'Inches', .0254),
  unit('kg', 'mass', 'Kilogramm', 'Kilograms'), unit('g', 'mass', 'Gramm', 'Grams', .001), unit('t', 'mass', 'Tonnen', 'Tonnes', 1000),
  unit('l', 'volume', 'Liter', 'Litres', .001), unit('ml', 'volume', 'Milliliter', 'Millilitres', 1e-6), unit('cm³', 'volume', 'Kubikzentimeter', 'Cubic centimetres', 1e-6),
  unit('m²', 'area', 'Quadratmeter', 'Square metres'), unit('g/cm³', 'density', 'Gramm je Kubikzentimeter', 'Grams per cubic centimetre', 1000),
  unit('°C', 'temperature', 'Grad Celsius', 'Degrees Celsius', 1, 273.15), unit('K', 'temperature', 'Kelvin', 'Kelvin'),
  unit('°', 'angle', 'Grad', 'Degrees', Math.PI / 180), unit('bar', 'pressure', 'Bar', 'Bar', 1e5), unit('kN', 'force', 'Kilonewton', 'Kilonewtons', 1000), unit('Nm', 'torque', 'Newtonmeter', 'Newton metres'),
  unit('kW', 'power', 'Kilowatt', 'Kilowatts', 1000), unit('1/min', 'speed', 'Umdrehungen je Minute', 'Revolutions per minute', 1 / 60),
  unit('min', 'time', 'Minuten', 'Minutes', 60), unit('h', 'time', 'Stunden', 'Hours', 3600), unit('d', 'time', 'Tage', 'Days', 86400), unit('HRC', 'hardness', 'Rockwell C', 'Rockwell C'),
];

const lists = [
  list('werkstoffe', 'Werkstoffe', 'Materials', ['S235JR', 'S355J2', 'C15E', 'C45', 'C45+C', '42CrMo4', '16MnCr5', '100Cr6', 'X5CrNi18-10', 'X6CrNiMoTi17-12-2', 'EN AW-6060', 'EN AW-7075', 'EN-GJL-250', 'EN-GJS-400', 'CuSn8', 'Stahl|Steel', 'NBR', 'FKM', 'PA66', 'POM', 'PTFE', 'Mineralöl|Mineral oil', 'Anaerober Klebstoff|Anaerobic adhesive', 'Aluminium']),
  list('beschaffung', 'Beschaffung', 'Sourcing', ['Eigenfertigung|In-house', 'Kaufteil|Purchased', 'Lohnfertigung|Contract manufacturing']),
  list('lieferanten', 'Lieferanten', 'Suppliers', Array.from({ length: 24 }, (_, i) => `Musterlieferant ${String(i + 1).padStart(2, '0')}|Sample supplier ${String(i + 1).padStart(2, '0')}`)),
  list('reach', 'REACH-Status', 'REACH status', ['konform|compliant', 'nicht geprüft|not checked', 'nicht konform|not compliant']),
  list('normen', 'Normen', 'Standards', ['ISO 4762', 'ISO 4014', 'ISO 4017', 'ISO 4032', 'ISO 7089', 'ISO 8734', 'DIN 6885', 'DIN 580', 'DIN 625', 'DIN 471', 'DIN 908', 'ISO 3601', 'ISO 6194']),
  list('festigkeit', 'Festigkeitsklassen', 'Property classes', ['5.8', '8.8', '10.9', '12.9', 'A2-70', 'A4-80', '8', '10']),
  list('oberflaechen', 'Oberflächen', 'Surface finishes', ['blank|plain', 'verzinkt|zinc plated', 'Zinklamelle|Zinc flake', 'brüniert|black oxide', 'eloxiert|anodised', 'pulverbeschichtet|powder coated', 'phosphatiert|phosphated', 'vernickelt|nickel plated', 'lackiert|painted']),
  list('gewinde', 'Gewinde', 'Threads', [3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30, 36].map(d => `M${d}`).concat('G3/8')),
  list('waermebehandlung', 'Wärmebehandlung', 'Heat treatment', ['keine|none', 'vergütet|quenched and tempered', 'einsatzgehärtet|case hardened', 'induktiv gehärtet|induction hardened', 'nitriert|nitrided']),
  list('verzahnungsqualitaet', 'Verzahnungsqualität', 'Gear quality', ['DIN 5', 'DIN 6', 'DIN 7', 'DIN 8', 'DIN 9']),
  list('toleranz', 'Allgemeintoleranzen', 'General tolerances', ['ISO 2768-fH', 'ISO 2768-mK', 'ISO 2768-cL']),
  list('abdichtung', 'Abdichtung', 'Sealing', ['offen|open', '2RS', '2Z']),
  list('dichtungsbauform', 'Bauformen für Dichtungen', 'Seal types', ['O-Ring', 'Radialwellendichtring|Rotary shaft seal', 'Flachdichtung|Gasket', 'Usit-Ring|Bonded seal']),
  list('schutzart', 'Schutzarten', 'Ingress protection', ['IP54', 'IP55', 'IP65', 'IP67', 'IP69K']),
  list('spannung', 'Spannungen', 'Voltages', ['24 V DC', '230 V AC', '400 V AC', '690 V AC']),
  list('viskositaet', 'Viskositätsklassen', 'Viscosity grades', ['ISO VG 46', 'ISO VG 68', 'ISO VG 100', 'ISO VG 150', 'ISO VG 220', 'ISO VG 320', 'ISO VG 460']),
  list('nachweise', 'Nachweise', 'Certificates', ['CE-Kennzeichnung|CE marking', 'Abnahmeprüfzeugnis 3.1|Inspection certificate 3.1', 'Werkszeugnis 2.2|Test report 2.2', 'ATEX', 'UL']),
  list('aenderungsgrund', 'Änderungsgründe', 'Reasons for change', ['Fehlerbehebung|Correction', 'Verbesserung|Improvement', 'Kosten|Cost', 'Kundenwunsch|Customer request', 'Abkündigung|Discontinuation', 'Vorschrift|Regulation']),
];

const groups = [['allgemein', 'Allgemein', 'General'], ['abmessungen', 'Abmessungen', 'Dimensions'], ['verzahnung', 'Verzahnung', 'Gearing'], ['waerme', 'Wärmebehandlung', 'Heat treatment'], ['oberflaeche', 'Oberfläche', 'Surface'], ['leistung', 'Leistung und Einsatz', 'Performance and use'], ['beschaffung', 'Beschaffung', 'Sourcing'], ['nachweise', 'Nachweise', 'Certificates']].map(([key, de, en], i) => ({ key: key!, label: { de: de!, en: en! }, sort: (i + 1) * 10 }));

const attr = (groupKey: string, key: string, de: string, en: string, dataType: Attribute['dataType'], more: Partial<Attribute> = {}): Attribute =>
  ({ key, label: { de, en }, groupKey, sort: 0, scope: ['revision'], dataType, isUnique: false, filterable: true, facet: dataType === 'list' || dataType === 'multilist' || dataType === 'boolean', editableAfterRelease: false, origin: dataType === 'computed' ? 'computed' : 'manual', state: 'active', ...more });
const mm = (key: string, de: string, en: string, more: Partial<Attribute> = {}) => attr('abmessungen', key, de, en, 'number', { unit: 'mm', decimals: 3, minValue: 0, facet: true, ...more });
/** Gehört zum Bauteil statt zur Revision und bleibt nach der Freigabe pflegbar */
const care: Partial<Attribute> = { scope: ['part'], editableAfterRelease: true };

const attributes: Attribute[] = [
  attr('allgemein', 'werkstoff', 'Werkstoff', 'Material', 'list', { listKey: 'werkstoffe' }),
  attr('allgemein', 'masse', 'Masse', 'Mass', 'number', { unit: 'kg', decimals: 4, minValue: 0, facet: true, help: { de: 'Masse eines Stücks. Bei Baugruppen rechnet das System sie aus der EBOM.', en: 'Mass of one piece. For assemblies it is calculated from the EBOM.' } }),
  attr('allgemein', 'volumen', 'Volumen', 'Volume', 'number', { unit: 'cm³', decimals: 3, minValue: 0, origin: 'cad', help: { de: 'Kommt aus dem 3D-Modell.', en: 'Comes from the 3D model.' } }),
  attr('allgemein', 'dichte', 'Dichte', 'Density', 'number', { unit: 'g/cm³', decimals: 3, minValue: 0, maxValue: 25 }),
  attr('allgemein', 'masse_berechnet', 'Masse aus Volumen', 'Mass from volume', 'computed', { unit: 'kg', decimals: 4, formula: 'volumen * dichte / 1000' }),
  attr('allgemein', 'norm', 'Norm', 'Standard', 'list', { listKey: 'normen' }),
  attr('allgemein', 'festigkeitsklasse', 'Festigkeitsklasse', 'Property class', 'list', { listKey: 'festigkeit' }),
  attr('allgemein', 'toleranz', 'Allgemeintoleranz', 'General tolerance', 'list', { listKey: 'toleranz' }),
  attr('allgemein', 'sicherheitsrelevant', 'Sicherheitsrelevant', 'Safety relevant', 'boolean'),
  attr('allgemein', 'ansprechpartner', 'Ansprechperson', 'Contact', 'reference', { refTarget: 'user', ...care }),
  attr('allgemein', 'versionsnummer', 'Version', 'Version', 'text', { maxLength: 40, pattern: '\\d+(\\.\\d+){0,3}([-+][0-9A-Za-z.-]+)?' }),
  attr('allgemein', 'bemerkung', 'Bemerkung', 'Remark', 'longtext', { maxLength: 2000, sort: 900 }),
  attr('abmessungen', 'gewinde', 'Gewinde', 'Thread', 'list', { listKey: 'gewinde' }),
  mm('laenge', 'Länge', 'Length'), mm('breite', 'Breite', 'Width'), mm('hoehe', 'Höhe', 'Height'), mm('durchmesser', 'Durchmesser', 'Diameter'), mm('innendurchmesser', 'Innendurchmesser', 'Inner diameter'), mm('aussendurchmesser', 'Außendurchmesser', 'Outer diameter'),
  mm('blechdicke', 'Blechdicke', 'Sheet thickness', { maxValue: 50 }),
  attr('verzahnung', 'zaehnezahl', 'Zähnezahl', 'Number of teeth', 'integer', { minValue: 5, maxValue: 1000, facet: true }),
  attr('verzahnung', 'modul', 'Modul', 'Module', 'number', { unit: 'mm', decimals: 3, minValue: .05, maxValue: 100, facet: true }),
  attr('verzahnung', 'teilkreis', 'Teilkreisdurchmesser', 'Pitch diameter', 'computed', { unit: 'mm', decimals: 3, formula: 'zaehnezahl * modul' }),
  attr('verzahnung', 'schraegungswinkel', 'Schrägungswinkel', 'Helix angle', 'number', { unit: '°', decimals: 3, minValue: 0, maxValue: 60 }),
  attr('verzahnung', 'verzahnungsqualitaet', 'Qualität', 'Quality', 'list', { listKey: 'verzahnungsqualitaet' }),
  attr('waerme', 'waermebehandlung', 'Verfahren', 'Process', 'list', { listKey: 'waermebehandlung' }),
  attr('waerme', 'haerte', 'Härte', 'Hardness', 'range', { unit: 'HRC', decimals: 1, minValue: 0, maxValue: 70, visibleIf: "waermebehandlung != null and waermebehandlung != 'keine'" }),
  attr('waerme', 'haertetiefe', 'Härtetiefe', 'Case depth', 'number', { unit: 'mm', decimals: 2, minValue: 0, maxValue: 20, visibleIf: "waermebehandlung = 'einsatzgehaertet' or waermebehandlung = 'induktiv_gehaertet' or waermebehandlung = 'nitriert'" }),
  attr('oberflaeche', 'oberflaeche', 'Oberfläche', 'Surface finish', 'list', { listKey: 'oberflaechen' }),
  attr('oberflaeche', 'schichtdicke', 'Schichtdicke', 'Coating thickness', 'number', { unit: 'µm', decimals: 1, minValue: 0, maxValue: 5000, visibleIf: "oberflaeche != null and oberflaeche != 'blank'" }),
  attr('leistung', 'tragzahl', 'Dynamische Tragzahl', 'Dynamic load rating', 'number', { unit: 'kN', decimals: 2, minValue: 0, facet: true }),
  attr('leistung', 'grenzdrehzahl', 'Grenzdrehzahl', 'Limiting speed', 'integer', { unit: '1/min', minValue: 0 }),
  attr('leistung', 'abdichtung', 'Abdichtung', 'Sealing', 'list', { listKey: 'abdichtung' }),
  attr('leistung', 'dichtungsbauform', 'Bauform', 'Type', 'list', { listKey: 'dichtungsbauform' }),
  attr('leistung', 'einsatztemperatur', 'Einsatztemperatur', 'Operating temperature', 'range', { unit: '°C', decimals: 1, minValue: -273.15, maxValue: 2000, facet: true }),
  attr('leistung', 'leistung', 'Nennleistung', 'Rated power', 'number', { unit: 'kW', decimals: 3, minValue: 0, facet: true }),
  attr('leistung', 'drehzahl', 'Nenndrehzahl', 'Rated speed', 'integer', { unit: '1/min', minValue: 0, maxValue: 200000 }),
  attr('leistung', 'nenndrehmoment', 'Nenndrehmoment', 'Rated torque', 'number', { unit: 'Nm', decimals: 2, minValue: 0 }),
  attr('leistung', 'uebersetzung', 'Übersetzung', 'Gear ratio', 'number', { decimals: 4, minValue: 0 }),
  attr('leistung', 'spannung', 'Spannung', 'Voltage', 'list', { listKey: 'spannung' }),
  attr('leistung', 'schutzart', 'Schutzart', 'Ingress protection', 'list', { listKey: 'schutzart' }),
  attr('leistung', 'viskositaet', 'Viskositätsklasse', 'Viscosity grade', 'list', { listKey: 'viskositaet' }),
  attr('beschaffung', 'beschaffung', 'Beschaffung', 'Sourcing', 'list', { listKey: 'beschaffung' }),
  attr('beschaffung', 'lieferant', 'Lieferant', 'Supplier', 'list', { listKey: 'lieferanten', ...care }),
  attr('beschaffung', 'bestellnummer', 'Bestellnummer', 'Order number', 'text', { maxLength: 60, ...care }),
  attr('beschaffung', 'sap_nummer', 'SAP-Nummer', 'SAP number', 'text', { maxLength: 18, pattern: '[0-9A-Z-]+', isUnique: true, ...care }),
  attr('beschaffung', 'lieferzeit', 'Lieferzeit', 'Lead time', 'integer', { unit: 'd', minValue: 0, maxValue: 1000, ...care }),
  attr('nachweise', 'reach', 'REACH-Status', 'REACH status', 'list', { listKey: 'reach', ...care }),
  attr('nachweise', 'nachweise', 'Nachweise', 'Certificates', 'multilist', { listKey: 'nachweise' }),
  attr('nachweise', 'zertifikat_bis', 'Zertifikat gültig bis', 'Certificate valid until', 'date', { remindDays: 60, ...care }),
  attr('nachweise', 'datenblatt', 'Datenblatt', 'Data sheet', 'link', { filterable: false, ...care }),
].map((a, i) => ({ ...a, sort: a.sort || (i + 1) * 10 }));

/** `werkstoff` = freiwillig, `werkstoff!` = Pflicht ab der Freigabe, `werkstoff!!` = Pflicht ab der Anlage */
const cls = (key: string, parentKey: string | undefined, de: string, en: string, kind: Class['kind'], fields: string, more: Partial<Class> = {}): Class => ({
  key, label: { de, en }, sort: 0, kind, selectable: true, numberScheme: 'part', revisionScheme: 'letters', active: true, defaultUnit: 'Stk', ...(parentKey && { parentKey }), ...more,
  attributes: fields.split(' ').filter(Boolean).map((text): Rule => { const attributeKey = text.replace(/!/g, ''), def = attributes.find(a => a.key === attributeKey); if (!def) throw new Error(`Startkatalog: Attribut ${attributeKey} fehlt`); return { attributeKey, sort: def.sort, ...(text.endsWith('!!') ? { requiredFrom: 'in_work' as const } : text.endsWith('!') ? { requiredFrom: 'released' as const } : {}) }; }),
});
const std = "concat($class, ' ', norm";
const classes: Class[] = [
  cls('bauteil', undefined, 'Alle Bauteile', 'All parts', 'component', 'werkstoff masse beschaffung lieferant bestellnummer sap_nummer lieferzeit reach ansprechpartner sicherheitsrelevant nachweise zertifikat_bis datenblatt bemerkung', { selectable: false }),
  cls('baugruppe', 'bauteil', 'Baugruppe', 'Assembly', 'assembly', 'nenndrehmoment uebersetzung drehzahl einsatztemperatur schutzart laenge breite hoehe'),
  cls('fertigungsteil', 'bauteil', 'Fertigungsteil', 'Manufactured part', 'component', 'werkstoff! masse! volumen dichte masse_berechnet toleranz oberflaeche schichtdicke waermebehandlung haerte haertetiefe'),
  cls('drehteil', 'fertigungsteil', 'Drehteil', 'Turned part', 'component', 'durchmesser! laenge! innendurchmesser'),
  cls('fraesteil', 'fertigungsteil', 'Frästeil', 'Milled part', 'component', 'laenge! breite! hoehe!'),
  cls('blechteil', 'fertigungsteil', 'Blechteil', 'Sheet metal part', 'component', 'blechdicke! laenge breite'),
  cls('gussteil', 'fertigungsteil', 'Gussteil', 'Casting', 'component', 'laenge breite hoehe'),
  cls('zahnrad', 'fertigungsteil', 'Zahnrad', 'Gear', 'component', 'zaehnezahl!! modul!! teilkreis schraegungswinkel verzahnungsqualitaet! breite! innendurchmesser haerte! haertetiefe!', { nameRule: "concat($class, ' z', zaehnezahl, ' m', modul, ' – ', werkstoff)" }),
  cls('normteil', 'bauteil', 'Normteil', 'Standard part', 'standard', 'norm! festigkeitsklasse oberflaeche schichtdicke'),
  cls('zylinderschraube', 'normteil', 'Zylinderschraube', 'Socket head screw', 'standard', 'norm!! gewinde!! laenge!! festigkeitsklasse!', { nameRule: `${std}, ' ', gewinde, '×', laenge, ' – ', festigkeitsklasse)` }),
  cls('sechskantschraube', 'normteil', 'Sechskantschraube', 'Hexagon bolt', 'standard', 'norm!! gewinde!! laenge!! festigkeitsklasse!', { nameRule: `${std}, ' ', gewinde, '×', laenge, ' – ', festigkeitsklasse)` }),
  cls('mutter', 'normteil', 'Sechskantmutter', 'Hexagon nut', 'standard', 'norm!! gewinde!! festigkeitsklasse!', { nameRule: `${std}, ' ', gewinde, ' – ', festigkeitsklasse)` }),
  cls('scheibe', 'normteil', 'Scheibe', 'Washer', 'standard', 'norm!! gewinde!! aussendurchmesser hoehe', { nameRule: `${std}, ' ', gewinde)` }),
  cls('stift', 'normteil', 'Stift oder Passfeder', 'Pin or key', 'standard', 'norm!! durchmesser breite hoehe laenge!!'),
  cls('lager', 'normteil', 'Wälzlager', 'Rolling bearing', 'standard', 'norm!! innendurchmesser!! aussendurchmesser!! breite!! tragzahl! grenzdrehzahl abdichtung einsatztemperatur', { nameRule: `${std}, ' ', innendurchmesser, '×', aussendurchmesser, '×', breite, ' – ', abdichtung)` }),
  cls('dichtung', 'normteil', 'Dichtung', 'Seal', 'standard', 'dichtungsbauform!! werkstoff! innendurchmesser!! aussendurchmesser breite einsatztemperatur!', { nameRule: "concat(dichtungsbauform, ' ', innendurchmesser, '×', aussendurchmesser, '×', breite, ' – ', werkstoff)" }),
  cls('kaufteil', 'bauteil', 'Kaufteil', 'Purchased part', 'component', 'laenge breite hoehe'),
  cls('motor', 'kaufteil', 'Motor', 'Motor', 'component', 'leistung!! drehzahl!! spannung!! schutzart nenndrehmoment einsatztemperatur', { nameRule: "concat($class, ' ', leistung, ' kW ', drehzahl, ' 1/min ', spannung)" }),
  cls('rohmaterial', 'bauteil', 'Rohmaterial', 'Raw material', 'raw', 'werkstoff!! norm durchmesser breite hoehe', { defaultUnit: 'm' }),
  cls('betriebsstoff', 'bauteil', 'Betriebsstoff', 'Consumable', 'consumable', 'viskositaet dichte einsatztemperatur', { defaultUnit: 'l' }),
  cls('software', 'bauteil', 'Software', 'Software', 'software', 'versionsnummer!'),
].map((c, i) => ({ ...c, sort: (i + 1) * 10 }));

const numberSchemes = [
  { key: 'part', label: { de: 'Bauteile', en: 'Parts' }, pattern: '{seq:6}', nextValue: 100000 },
  { key: 'design', label: { de: '3D-Modelle', en: '3D models' }, pattern: 'M-{seq:6}', nextValue: 100000 },
  { key: 'change', label: { de: 'Änderungen', en: 'Changes' }, pattern: 'Ä-{seq:4}', nextValue: 1 },
];

/** Richtet den Startkatalog ein und veröffentlicht ihn als ersten Stand. Gibt es schon einen, passiert nichts. */
export async function installCatalog(db: Db): Promise<boolean> {
  return db.tx(async tx => {
    await tx.query('select pg_advisory_xact_lock(7462)');   // zwei Serverprozesse starten gleichzeitig: nur einer richtet ein
    if ((await tx.query("select 1 as ok from config_release where state = 'published' limit 1")).length) return false;
    const base = await readSnapshot(tx);   // Lebenszyklus und Revisionsschemata bringt das Grundschema mit
    await writeSnapshot(tx, { ...base, units, lists, groups, attributes, classes: resolveClasses(classes), numberSchemes });
    await tx.query("insert into config_release (state, note, snapshot, published_at) values ('published', 'Startkatalog Maschinenbau', $1::jsonb, now())", [JSON.stringify(await readSnapshot(tx))]);
    return true;
  });
}
