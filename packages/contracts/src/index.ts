// PLM-System: gemeinsamer Vertrag zwischen Oberfläche, Server, Browser-Vorschau und Schnittstelle (Fassung 2).
// Ziel im Repository: packages/contracts/src/index.ts. Jede Änderung hier ist eine eigene, kleine Pull Request.
// Regeln: Datenbank snake_case, Vertrag camelCase. Fehlender Schlüssel = leer, null in "set" löscht den Wert.
// Zahlen stehen immer in der am Attribut hinterlegten Einheit, umgerechnet wird nur zur Anzeige.
// Pfad- und Abfrageparameter kommen über HTTP als Text an: vor der Prüfung mit Value.Convert umwandeln.
import { Type as T, type Static, type TSchema } from '@sinclair/typebox';

// ---------- Grundtypen ----------
export const Id = T.Integer({ minimum: 1 });
export const Uid = T.String({ pattern: '^[0-9a-f-]{36}$' });
export const Key = T.String({ pattern: '^[$a-z][a-z0-9_]{0,63}$' });
export const Sha256 = T.String({ pattern: '^[0-9a-f]{64}$' });
export const Day = T.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' });
export const Instant = T.String({ description: 'ISO 8601 in UTC' });
export const Label = T.Object({ de: T.String(), en: T.Optional(T.String()) });
export type Label = Static<typeof Label>;
const Null = <S extends TSchema>(s: S) => T.Union([s, T.Null()]);
const Enum = <const V extends string[]>(...v: V) => T.Unsafe<V[number]>(T.Union(v.map(x => T.Literal(x))));

export const Range = T.Object({ min: T.Optional(T.Number()), max: T.Optional(T.Number()) });
/** text, longtext, link, date, list = string · number, integer, reference = number · boolean · multilist = string[] · range = {min,max} */
export const AttrValue = T.Union([T.String(), T.Number(), T.Boolean(), T.Array(T.String()), Range]);
export type AttrValue = Static<typeof AttrValue>;
export const Attrs = T.Record(T.String(), AttrValue);
export type Attrs = Static<typeof Attrs>;
export const AttrPatch = T.Record(T.String(), Null(AttrValue));

/** Ansichtsregel: latest | released | as_released | date:2027-03-01 | baseline:17 */
export const Rule = T.String({ pattern: '^(latest|released|as_released|date:\\d{4}-\\d{2}-\\d{2}|baseline:\\d+)$', default: 'latest' });

export const ErrorCode = Enum('validation', 'conflict', 'locked', 'transition', 'checks_failed', 'cycle', 'duplicate', 'forbidden', 'unauthenticated', 'not_found', 'too_large', 'too_many', 'unavailable', 'internal');
export const FieldError = T.Object({ path: T.String(), code: T.String(), message: Label });
/** Antwort bei jedem Fehler. conflict: current = aktueller Stand zum Zusammenführen. */
export const Problem = T.Object({ code: ErrorCode, status: T.Integer(), message: Label, fields: T.Optional(T.Array(FieldError)), current: T.Optional(T.Unknown()), requestId: T.String() });
export type Problem = Static<typeof Problem>;

// ---------- Konfiguration ----------
export const DataType = Enum('text', 'longtext', 'number', 'integer', 'boolean', 'date', 'list', 'multilist', 'reference', 'link', 'range', 'computed');
export const Scope = Enum('part', 'revision', 'design', 'ebom_line', 'change');
export const StateKey = Enum('in_work', 'in_review', 'released', 'superseded', 'withdrawn');
export const Permission = Enum('read', 'comment', 'part.edit', 'design.edit', 'ebom.edit', 'revision.submit', 'revision.release', 'change.edit', 'change.approve', 'config.manage', 'user.manage', 'system.operate');
export type Permission = Static<typeof Permission>;
export const Unit = T.Object({ code: T.String(), dimension: T.String(), label: Label, factor: T.Number(), shift: T.Number() });
export const ValueItem = T.Object({ key: T.String(), label: Label, sort: T.Integer(), parentKey: T.Optional(T.String()), color: T.Optional(T.String()), active: T.Boolean() });
export const ValueList = T.Object({ key: Key, label: Label, active: T.Boolean(), items: T.Array(ValueItem) });
export const AttributeDef = T.Object({
  key: Key, label: Label, help: T.Optional(Label), groupKey: T.Optional(Key), sort: T.Integer(), scope: T.Array(Scope, { minItems: 1 }), dataType: DataType,
  listKey: T.Optional(Key), refTarget: T.Optional(Enum('part', 'design', 'user')), unit: T.Optional(T.String()), decimals: T.Optional(T.Integer({ minimum: 0, maximum: 10 })),
  minValue: T.Optional(T.Number()), maxValue: T.Optional(T.Number()), maxLength: T.Optional(T.Integer()), pattern: T.Optional(T.String()),
  isUnique: T.Boolean(), filterable: T.Boolean(), facet: T.Boolean(), editableAfterRelease: T.Boolean(), origin: Enum('manual', 'cad', 'erp', 'computed'),
  formula: T.Optional(T.String()), visibleIf: T.Optional(T.String()), readRoles: T.Optional(T.Array(T.String())), writeRoles: T.Optional(T.Array(T.String())), remindDays: T.Optional(T.Integer()),
  state: Enum('draft', 'active', 'retired'),
});
export type AttributeDef = Static<typeof AttributeDef>;
export const ClassAttribute = T.Object({ attributeKey: Key, requiredFrom: T.Optional(StateKey), defaultValue: T.Optional(AttrValue), allowed: T.Optional(T.Array(T.String())), minValue: T.Optional(T.Number()), maxValue: T.Optional(T.Number()), sort: T.Integer(), inheritedFrom: T.Optional(Key) });
export const PartClass = T.Object({
  key: Key, parentKey: T.Optional(Key), label: Label, icon: T.Optional(T.String()), sort: T.Integer(), kind: Enum('component', 'assembly', 'standard', 'raw', 'consumable', 'software'), selectable: T.Boolean(),
  defaultUnit: T.Optional(T.String()), nameRule: T.Optional(T.String()), numberScheme: Key, revisionScheme: Key, active: T.Boolean(),
  attributes: T.Array(ClassAttribute, { description: 'eigene und geerbte Attribute, fertig aufgelöst' }),
});
export type PartClass = Static<typeof PartClass>;
export const LifecycleState = T.Object({ key: StateKey, label: Label, color: T.String(), sort: T.Integer(), editable: T.Boolean(), released: T.Boolean(), final: T.Boolean() });
export const Transition = T.Object({ from: StateKey, to: StateKey, label: Label, permission: T.String(), commentRequired: T.Boolean(), secondPerson: T.Boolean(), signature: T.Boolean(), checks: T.Array(T.String()) });
export const Area = T.Object({ id: Id, key: T.String(), name: Label, parentId: T.Optional(Id), restricted: T.Boolean(), singlePerson: T.Optional(T.Boolean({ description: 'Freigabe ohne zweite Person erlaubt, gilt auch für alle Bereiche darunter' })), active: T.Boolean() });
export const Role = T.Object({ key: Key, label: Label, permissions: T.Array(Permission) });
export const RevisionScheme = T.Object({ key: Key, label: Label, alphabet: T.String({ description: 'erlaubte Zeichen in Reihenfolge, z. B. ABCDEFGHJKLMNPRTUVWY' }) });
export const NumberScheme = T.Object({ key: Key, label: Label, pattern: T.String({ description: 'z. B. {seq:6}' }), nextValue: T.Integer() });
/** Vollständige, übertragbare Konfiguration. Entwurf, veröffentlichter Stand, Ausgabe und Einlesen haben dieselbe Form. */
export const ConfigSnapshot = T.Object({ units: T.Array(Unit), lists: T.Array(ValueList), groups: T.Array(T.Object({ key: Key, label: Label, sort: T.Integer() })), attributes: T.Array(AttributeDef), classes: T.Array(PartClass), numberSchemes: T.Array(NumberScheme), revisionSchemes: T.Array(RevisionScheme), states: T.Array(LifecycleState), transitions: T.Array(Transition) });
export const Me = T.Object({ id: Id, displayName: T.String(), locale: Enum('de', 'en'), settings: T.Record(T.String(), T.Unknown()), grants: T.Array(T.Object({ areaId: Null(Id), permissions: T.Array(Permission) }), { description: 'areaId null = alle Bereiche' }) });
export const Config = T.Composite([ConfigSnapshot, T.Object({ release: T.Integer(), areas: T.Array(Area), roles: T.Array(Role), me: Me })]);
export type Config = Static<typeof Config>;
/**
 * Ergebnis des Probelaufs. `error` verhindert das Veröffentlichen, `warning` muss vorher angezeigt worden sein. `code` ist stabil, zum Beispiel für ein Symbol.
 * `count` zählt Bauteile (bei Positionen, Modellen und Änderungen diese), 0 = betrifft nur die Konfiguration. `values` ist der Umwandlungsbericht: häufigste Werte zuerst, `to` null = lässt sich nicht umwandeln und bleibt stehen.
 */
export const ConfigCheck = T.Object({
  ok: T.Boolean(), checked: T.Integer({ description: 'geprüfte Bauteile, 0 = der Entwurf berührt keine vorhandenen Werte' }), added: T.Integer(), changed: T.Integer(), retired: T.Integer(),
  findings: T.Array(T.Object({ severity: Enum('error', 'warning'), code: T.String(), attributeKey: T.Optional(Key), classKey: T.Optional(Key), message: Label, count: T.Integer(), samplePartIds: T.Array(Id), values: T.Optional(T.Array(T.Object({ from: AttrValue, to: Null(AttrValue), count: T.Integer() }))) })),
});
export type ConfigCheck = Static<typeof ConfigCheck>;
export const ConfigRelease = T.Object({ id: Id, state: Enum('draft', 'published'), note: T.String(), publishedAt: T.Optional(Instant), publishedBy: T.Optional(Id) });

// ---------- Bauteile und Revisionen ----------
export const PartRow = T.Object({
  id: Id, number: T.String(), revisionId: Id, revision: T.String(), state: StateKey, name: T.String(), classKey: Key, areaId: Id, usage: Enum('active', 'phase_out', 'blocked'),
  thumbnail: T.Optional(Sha256), missing: T.Integer({ description: 'fehlende Angaben bis zur nächsten Stufe' }), updatedAt: Instant, hidden: T.Optional(T.Boolean({ description: 'nicht einsehbar: Nummer und Name sind leer' })), attrs: Attrs,
});
export type PartRow = Static<typeof PartRow>;
/** Schlüssel eines Attributs oder Systemfeld: $class $state $area $usage $revision $updated_at $created_by $has_geometry $used $missing $open_change */
export const Filter = T.Object({ key: Key, op: Enum('in', 'not_in', 'range', 'contains', 'empty', 'not_empty'), values: T.Optional(T.Array(T.Union([T.String(), T.Number(), T.Boolean()]))), min: T.Optional(T.Number()), max: T.Optional(T.Number()), text: T.Optional(T.String()) });
/**
 * Verschiedene Schlüssel gelten als „und“. Beim selben Schlüssel gelten in, range, contains und empty als „oder“, not_in und not_empty kommen als „und“ dazu.
 * `within` ohne `rule` liefert genau die Revisionen, die in der Struktur stehen, mit `rule` die Revisionen dieser Regel von allen Teilen der Struktur.
 */
export const PartSelection = T.Object({ text: T.Optional(T.String({ maxLength: 200 })), filters: T.Array(Filter), within: T.Optional(T.Object({ partId: Id, rule: Rule })), rule: T.Optional(Enum('latest', 'released')) });
export const PartsQuery = T.Composite([PartSelection, T.Object({ sort: T.Array(T.Object({ key: Key, dir: Enum('asc', 'desc') })), columns: T.Array(Key), facets: T.Array(Key), offset: T.Integer({ minimum: 0 }), limit: T.Integer({ minimum: 0, maximum: 500 }) })]);
export type PartsQuery = Static<typeof PartsQuery>;
export const Facet = T.Union([
  T.Object({ kind: T.Literal('values'), items: T.Array(T.Object({ value: T.Union([T.String(), T.Number(), T.Boolean()]), count: T.Integer() })), more: T.Integer(), empty: T.Integer() }),
  T.Object({ kind: T.Literal('range'), min: Null(T.Number()), max: Null(T.Number()), histogram: T.Array(T.Integer()), empty: T.Integer() }),
]);
export const PartsResult = T.Object({ total: T.Integer(), rows: T.Array(PartRow), facets: T.Record(T.String(), Facet), tookMs: T.Number(), indexVersion: T.Integer() });
export type PartsResult = Static<typeof PartsResult>;

export const MissingItem = T.Object({ check: Enum('required_attributes', 'children_released', 'alignment_clean'), message: Label, attributeKey: T.Optional(Key), partId: T.Optional(Id), revisionId: T.Optional(Id) });
export const RevisionHead = T.Object({ id: Id, code: T.String(), seq: T.Integer(), state: StateKey, name: T.String(), reason: T.Optional(T.String()), changeId: T.Optional(Id), validFrom: T.Optional(Day), releasedAt: T.Optional(Instant), releasedBy: T.Optional(Id), createdAt: Instant, createdBy: Id });
export const DesignLink = T.Object({ designId: Id, designRevisionId: Id, label: T.String({ description: 'z. B. B.3' }), kind: Enum('part', 'assembly'), role: Enum('primary', 'alternative', 'simplified') });
export const Revision = T.Composite([RevisionHead, T.Object({ partId: Id, names: T.Record(T.String(), T.String()), attrs: Attrs, updatedAt: Instant, version: T.Integer(), missing: T.Array(MissingItem), designs: T.Array(DesignLink), attachments: T.Array(T.Object({ id: Id, kind: T.String(), title: T.String(), sha256: Sha256, name: T.String(), size: T.Integer(), inherited: T.Optional(T.String({ description: 'Code der früheren Revision, aus der die Datei unverändert übernommen ist' })) })), thumbnail: T.Optional(Sha256) })]);
export type Revision = Static<typeof Revision>;
export const Part = T.Object({ id: Id, number: T.String(), classKey: Key, baseUnit: T.String(), areaId: Id, usage: Enum('active', 'phase_out', 'blocked'), replacedBy: T.Optional(Id), predecessorId: T.Optional(Id), mergedInto: T.Optional(Id), attrs: Attrs, version: T.Integer(), latestRevisionId: Id, releasedRevisionId: T.Optional(Id), revisions: T.Array(RevisionHead), may: T.Array(Permission), subscribed: T.Optional(T.Boolean({ description: 'diese Person bekommt Nachrichten zu dem Teil' })) });
export type Part = Static<typeof Part>;
export const PartDetail = T.Object({ part: Part, revision: Revision });
/** Mit `copyFrom` gelten zuerst die Werte des Originals, `attrs` ändert sie: null lässt einen Wert weg. */
export const CreatePart = T.Object({ classKey: Key, areaId: Id, name: T.Optional(T.String({ description: 'leer = nach Benennungsregel der Klasse' })), baseUnit: T.Optional(T.String()), attrs: AttrPatch, copyFrom: T.Optional(T.Object({ revisionId: Id, ebom: T.Boolean() })), designRevisionId: T.Optional(Id), duplicateNote: T.Optional(T.String({ description: 'Grund für ein neues Teil trotz ähnlicher Teile' })) });
export const DuplicateQuery = T.Object({ classKey: T.Optional(Key), name: T.Optional(T.String()), attrs: T.Optional(Attrs), shapeHash: T.Optional(T.String()), exceptPartId: T.Optional(Id), limit: T.Optional(T.Integer({ maximum: 20 })) });
export const DuplicateHit = T.Object({ part: PartRow, reasons: T.Array(Enum('name', 'standard_and_size', 'geometry')), score: T.Number({ minimum: 0, maximum: 1 }) });
export const PatchRevision = T.Object({ version: T.Integer(), set: T.Optional(AttrPatch), name: T.Optional(T.String()), names: T.Optional(T.Record(T.String(), T.String())), reason: T.Optional(T.String()), validFrom: T.Optional(Null(Day)) });
export const PatchPart = T.Object({ version: T.Integer(), set: T.Optional(AttrPatch), usage: T.Optional(Enum('active', 'phase_out', 'blocked')), areaId: T.Optional(Id), replacedBy: T.Optional(Null(Id)), classKey: T.Optional(Key) });
export const NewRevision = T.Object({ fromRevisionId: Id, reason: T.String({ minLength: 1 }), changeId: T.Optional(Id) });
export const DoTransition = T.Object({ version: T.Integer(), to: StateKey, comment: T.Optional(T.String()), signature: T.Optional(T.Object({ token: T.String({ description: 'frischer Nachweis der Anmeldung' }) })), withChildren: T.Optional(T.Boolean()) });
export const BulkChange = T.Object({ selection: T.Object({ revisionIds: T.Optional(T.Array(Id)), query: T.Optional(PartSelection) }), set: T.Optional(AttrPatch), usage: T.Optional(Enum('active', 'phase_out', 'blocked')), areaId: T.Optional(Id), onReleased: Enum('skip', 'new_revision'), changeTitle: T.Optional(T.String()) });
/** Warum Teile ausgelassen werden: Wert stimmt schon · freigegeben oder beendet · in Prüfung · kein Recht · neuer Wert passt nicht. Die Summe ist `skipped`. */
const SkippedBy = T.Partial(T.Object({ unchanged: T.Integer(), locked: T.Integer(), in_review: T.Integer(), forbidden: T.Integer(), invalid: T.Integer() }));
export const BulkPreview = T.Object({ token: T.String({ description: 'gilt nur, solange sich nichts geändert hat' }), total: T.Integer(), direct: T.Integer(), newRevisions: T.Integer(), skipped: T.Integer(), skippedBy: SkippedBy, errors: T.Array(T.Object({ partId: Id, fields: T.Array(FieldError) }), { description: 'die ersten 100 Teile, deren neue Werte nicht passen' }), samples: T.Array(T.Object({ part: PartRow, before: T.Record(T.String(), Null(AttrValue)), after: T.Record(T.String(), Null(AttrValue)) })) });
export const BulkResult = T.Object({ changed: T.Integer(), newRevisions: T.Integer(), skipped: T.Optional(T.Integer({ description: 'nur beim Rückgängigmachen: inzwischen anders geändert und deshalb stehen gelassen' })), changeId: T.Optional(Id), undoToken: T.Optional(T.String()) });
export const EventRow = T.Object({ id: Id, at: Instant, actorId: Null(Id), objectType: T.String(), objectId: T.String(), partId: T.Optional(Id), action: T.String(), before: T.Optional(T.Unknown()), after: T.Optional(T.Unknown()), changeId: T.Optional(Id), note: T.Optional(T.String()), hidden: T.Optional(T.Boolean({ description: 'betrifft einen gesperrten Bereich: nur Zeitpunkt, Person und Art' })) });
export const RevisionCompare = T.Object({ attributes: T.Array(T.Object({ key: Key, left: Null(AttrValue), right: Null(AttrValue) })), ebom: T.Array(T.Unsafe<CompareRow>(T.Object({}, { additionalProperties: true }))), geometry: T.Object({ changed: T.Boolean(), leftDesignRevisionId: T.Optional(Id), rightDesignRevisionId: T.Optional(Id) }) });

// ---------- EBOM ----------
export const EbomLine = T.Object({ id: Id, lineUid: Uid, findNo: T.Integer({ minimum: 1 }), part: PartRow, quantity: Null(T.Number()), asRequired: T.Boolean(), unit: T.String(), origin: Enum('design', 'manual'), geometryExpected: T.Boolean(), attrs: Attrs, substitutes: T.Array(PartRow, { description: 'Alternativteile, bevorzugtes zuerst' }), hasChildren: T.Boolean(), positions: T.Integer({ description: 'zugeordnete Einbauorte' }), version: T.Integer({ description: 'Version der Revision bei der letzten Änderung dieser Position' }) });
export type EbomLine = Static<typeof EbomLine>;
/** Große Strukturen kommen spaltenweise: nodes verweist mit Index auf parts, Attribute lädt die Oberfläche nur für sichtbare Zeilen nach. */
export const EbomTree = T.Object({
  rule: Rule, rootRevisionId: Id, truncated: T.Boolean(),
  parts: T.Object({ id: T.Array(Id), revisionId: T.Array(Id), number: T.Array(T.String()), revision: T.Array(T.String()), name: T.Array(T.String()), classKey: T.Array(Key), state: T.Array(StateKey), hidden: T.Array(T.Integer({ description: 'Indizes nicht einsehbarer Teile' })) }),
  nodes: T.Object({ part: T.Array(T.Integer()), parent: T.Array(T.Integer({ description: '-1 = Wurzel' })), lineId: T.Array(T.Integer()), findNo: T.Array(T.Integer()), quantity: T.Array(Null(T.Number())), unit: T.Array(T.String()) }),
});
export type EbomTree = Static<typeof EbomTree>;
/**
 * `positionPaths` ordnet Einbauorte der Design-BOM zu und ersetzt die bisherige Zuordnung der Position. Ein Pfad beginnt an der Baugruppe, zu der die EBOM gehört.
 * `move` mit `fromRevisionId` holt eine Position aus einer anderen Baugruppe her, das braucht das Rückgängigmachen.
 */
const Paths = T.Optional(T.Array(T.Array(Uid, { minItems: 1 })));
export const EbomOp = T.Union([
  T.Object({ op: T.Literal('add'), lineUid: T.Optional(Uid), partId: Id, quantity: T.Optional(T.Number()), asRequired: T.Optional(T.Boolean()), unit: T.Optional(T.String()), findNo: T.Optional(T.Integer()), attrs: T.Optional(Attrs), origin: T.Optional(Enum('design', 'manual')), geometryExpected: T.Optional(T.Boolean({ description: 'fehlt = nach Art der Klasse, Verbrauchsstoffe und Software haben keine Geometrie' })), substitutes: T.Optional(T.Array(Id)), positionPaths: Paths }),
  T.Object({ op: T.Literal('update'), lineUid: Uid, partId: T.Optional(Id), quantity: T.Optional(Null(T.Number())), asRequired: T.Optional(T.Boolean()), unit: T.Optional(T.String()), findNo: T.Optional(T.Integer()), set: T.Optional(AttrPatch), geometryExpected: T.Optional(T.Boolean()), positionPaths: Paths }),
  T.Object({ op: T.Literal('remove'), lineUid: Uid }),
  T.Object({ op: T.Literal('move'), lineUid: Uid, fromRevisionId: T.Optional(Id), toRevisionId: Id, findNo: T.Optional(T.Integer()) }),
  T.Object({ op: T.Literal('substitutes'), lineUid: Uid, partIds: T.Array(Id) }),
  T.Object({ op: T.Literal('renumber'), start: T.Integer(), step: T.Integer() }),
]);
export type EbomOp = Static<typeof EbomOp>;
/** Eine ältere `version` ist erlaubt, solange niemand dieselben Positionen geändert hat. Sonst kommt `conflict` mit dem aktuellen Stand. */
export const EbomEdit = T.Object({ version: T.Integer({ description: 'Version der Revision' }), ops: T.Array(EbomOp, { minItems: 1 }), dryRun: T.Optional(T.Boolean()) });
export const EbomEditResult = T.Object({ version: T.Integer(), lines: T.Array(EbomLine), undo: T.Array(EbomOp) });
/** Schritte in mehreren Baugruppen, ganz oder gar nicht. Eine Baugruppe ohne Schritte ist erlaubt, damit sich das Ergebnis unverändert zurückgeben lässt. */
export const EbomEditMany = T.Object({ edits: T.Array(T.Object({ revisionId: Id, version: T.Integer(), ops: T.Array(EbomOp) }), { minItems: 1 }), dryRun: T.Optional(T.Boolean()) });
export const EbomEditManyResult = T.Object({ edits: T.Array(T.Object({ revisionId: Id, version: T.Integer(), undo: T.Array(EbomOp) }), { description: 'mit `undo` als `ops` und der neuen `version` wieder an ebomEditMany gegeben, macht es alles rückgängig' }) });
export type EbomEditManyResult = Static<typeof EbomEditManyResult>;
export const WhereUsedRow = T.Object({ parent: PartRow, quantity: Null(T.Number({ description: 'in der Grundeinheit des Teils, null = nach Bedarf' })), unit: T.String(), level: T.Integer(), top: T.Boolean(), substitute: T.Optional(T.Boolean({ description: 'dort nur als Alternativteil eingetragen' })) });
/** `revisionId` ist bei `design` die Nummer des Modellstands. */
export const CompareSide = T.Object({ kind: Enum('ebom', 'design'), revisionId: Id, rule: Rule });
/** Was auf einer Seite steht: eine Position der EBOM oder gleiche Modelle an ihren Einbauorten. `inRevisionId` ist die Revision oder der Modellstand der Baugruppe, in der es sitzt. */
export const CompareItem = T.Object({
  inRevisionId: Id, inName: T.String(), inPart: T.Optional(PartRow), part: T.Optional(PartRow), name: T.String(), lineUid: T.Optional(Uid), findNo: T.Optional(T.Integer()), quantity: Null(T.Number()), unit: T.String(), asRequired: T.Boolean(),
  attrs: Attrs, substitutes: T.Array(PartRow), positionPaths: T.Array(T.Array(Uid)),
});
export type CompareItem = Static<typeof CompareItem>;
/** `fields` nennt, was abweicht: part, revision, quantity, unit, findNo, substitutes, placement oder den Schlüssel eines Attributs. */
export const CompareRow = T.Object({ change: Enum('added', 'removed', 'changed', 'moved', 'same'), left: T.Optional(CompareItem), right: T.Optional(CompareItem), fields: T.Array(T.String()) });
export type CompareRow = Static<typeof CompareRow>;
export const TotalsRow = T.Object({ part: PartRow, quantity: T.Number({ description: 'in der Grundeinheit des Teils' }), unit: T.String(), asRequired: T.Optional(T.Boolean({ description: 'kommt auch nach Bedarf vor, diese Menge fehlt hier' })), mass: T.Optional(T.Number({ description: 'kg für die ganze Menge' })), massEstimated: T.Optional(T.Boolean()) });
export type TotalsRow = Static<typeof TotalsRow>;
export const Totals = T.Object({ rows: T.Array(TotalsRow), massKg: Null(T.Number({ description: 'Summe der bekannten Massen' })), massEstimated: T.Boolean(), massMissing: T.Integer({ description: 'Teile ohne Masse, ihr Anteil fehlt in massKg' }) });
export const Baseline = T.Object({ id: Id, name: T.String(), kind: Enum('release', 'milestone'), rootRevisionId: Id, rule: Rule, note: T.Optional(T.String()), createdAt: Instant, createdBy: Id });
export type Baseline = Static<typeof Baseline>;

// ---------- Design-BOM von Hand ----------
const DesignRole = Enum('primary', 'alternative', 'simplified');
const Transform = T.Array(T.Number(), { minItems: 12, maxItems: 12, description: 'zeilenweise 3×4 in mm, relativ zum Elternknoten' });
export const DesignRevisionHead = T.Object({ id: Id, label: T.String({ description: 'Modellstand, z. B. B.3' }), code: T.String(), iteration: T.Integer({ minimum: 1 }), state: StateKey, fileId: T.Optional(Id), hasGeometry: T.Boolean(), thumbnail: T.Optional(Sha256), version: T.Integer(), createdAt: Instant, createdBy: Id });
export const Design = T.Object({ id: Id, number: T.String(), name: T.String(), kind: Enum('part', 'assembly'), areaId: Id, reservedBy: Null(Id), latestRevisionId: Id, revisions: T.Array(DesignRevisionHead), parts: T.Array(T.Object({ partId: Id, role: DesignRole })), version: T.Integer(), may: T.Array(Permission) });
export type Design = Static<typeof Design>;
/** Zum Aussuchen beim Einfügen. `label` ist der neueste Modellstand. */
export const DesignRow = T.Object({ id: Id, number: T.String(), name: T.String(), kind: Enum('part', 'assembly'), areaId: Id, latestRevisionId: Id, label: T.String(), hasGeometry: T.Boolean(), thumbnail: T.Optional(Sha256), partId: Null(Id) });
export type DesignRow = Static<typeof DesignRow>;
/**
 * Ändert den Modellstand in Arbeit direkt. Ein neuer Modellstand entsteht nur durch eine neue 3D-Datei oder eine neue Revision.
 * `sort` ist die Stelle in der Liste ab 0. `move` hängt eine Position um: von `fromDesignRevisionId` (leer = der Modellstand des Aufrufs) nach `toDesignRevisionId`, ohne `transform` behält sie ihre Lage relativ zum neuen Elternteil.
 */
export const DesignOp = T.Union([
  T.Object({ op: T.Literal('add'), positionUid: T.Optional(Uid), designId: Id, name: T.Optional(T.String()), transform: T.Optional(Transform), reference: T.Optional(T.Boolean()), sort: T.Optional(T.Integer({ minimum: 0 })) }),
  T.Object({ op: T.Literal('update'), positionUid: Uid, designId: T.Optional(Id), name: T.Optional(T.String()), transform: T.Optional(Transform), reference: T.Optional(T.Boolean()), sort: T.Optional(T.Integer({ minimum: 0 })) }),
  T.Object({ op: T.Literal('remove'), positionUid: Uid }),
  T.Object({ op: T.Literal('move'), positionUid: Uid, toDesignRevisionId: Id, fromDesignRevisionId: T.Optional(Id), transform: T.Optional(Transform), sort: T.Optional(T.Integer({ minimum: 0 })) }),
]);
export type DesignOp = Static<typeof DesignOp>;
export const DesignEdit = T.Object({ version: T.Integer({ description: 'Version des Modellstands' }), ops: T.Array(DesignOp, { minItems: 1 }), dryRun: T.Optional(T.Boolean()) });
export const DesignEditResult = T.Object({ version: T.Integer(), undo: T.Array(DesignOp) });

// ---------- 3D-Dateien und Anzeige ----------
export const Upload = T.Object({ id: T.String(), chunkSize: T.Integer(), received: T.Array(T.Integer()) });
export const FileInfo = T.Object({ id: Id, sha256: Sha256, name: T.String(), format: T.String(), size: T.Integer() });
export const StartImport = T.Object({ fileId: Id, areaId: Id, targetDesignId: T.Optional(Id), unit: T.Optional(Enum('mm', 'cm', 'm', 'inch')), createParts: Enum('propose', 'none'), sourceSystem: T.Optional(T.String()) });
export const Job = T.Object({ id: Id, kind: T.String(), state: Enum('waiting', 'running', 'done', 'failed'), progress: Null(T.Number()), step: T.Optional(T.String({ description: 'beim Einlesen einer 3D-Datei nacheinander `read`, `mesh`, `prepare`, `save`, `match`' })), result: T.Optional(T.Unknown()), error: T.Optional(Label), createdAt: Instant, finishedAt: T.Optional(Instant) });
/**
 * Eine Zeile je Modell, gleiche Einbauorte zusammengefasst. Unsichere und entfallene Einbauorte stehen einzeln mit `positionUid`.
 * `change` vergleicht mit dem vorigen Stand, `previous` nennt den früheren Namen. `uncertain` verlangt eine Entscheidung beim Bestätigen, `confidence` reicht von 0 bis 1.
 */
export const ImportRow = T.Object({
  rowId: T.String(), kind: Enum('part', 'assembly'), path: T.Array(T.String()), name: T.String(), count: T.Integer(), members: T.Optional(T.Array(T.String(), { description: 'Modelle der Datei mit derselben Form, die hier zu einem zusammengefasst sind' })), change: Enum('same', 'changed', 'new', 'removed', 'replaced', 'moved'), previous: T.Optional(T.String()), positionUid: T.Optional(Uid),
  method: Enum('source_id', 'name_and_part', 'geometry', 'location', 'none'), confidence: T.Number(), uncertain: T.Boolean(), designId: T.Optional(Id), thumbnail: T.Optional(Sha256), part: T.Optional(PartRow), candidates: T.Array(PartRow), decision: Enum('link', 'create', 'reference', 'ignore', 'open'), note: T.Optional(Label),
});
export type ImportRow = Static<typeof ImportRow>;
/** `proposed` = noch nichts übernommen, `designRevisionId` lässt sich aber schon als Szene ansehen. `kept`, `added`, `removed` und `uncertain` zählen Einbauorte. */
export const ImportReport = T.Object({ designId: Id, designRevisionId: Id, state: Enum('proposed', 'confirmed', 'replaced'), fileName: T.String(), kept: T.Integer(), added: T.Integer(), removed: T.Integer(), uncertain: T.Integer(), hasStructure: T.Boolean(), notes: T.Array(Label), rows: T.Array(ImportRow) });
export type ImportReport = Static<typeof ImportReport>;
export const ConfirmImport = T.Object({ decisions: T.Array(T.Object({ rowId: T.String(), decision: Enum('link', 'create', 'reference', 'ignore'), same: T.Optional(T.Boolean({ description: 'bei unsicheren Zeilen: false = doch ein neues Modell oder ein neuer Einbauort. Leer = der Treffer stimmt' })), split: T.Optional(T.Boolean({ description: 'nur bei Zeilen mit `members`: true = jedes Modell der Datei bleibt ein eigenes, mit eigenem Bauteil bei `create`' })), partId: T.Optional(Id), create: T.Optional(CreatePart) }), { description: 'Zeilen ohne Eintrag übernehmen die vorgeschlagene Entscheidung' }) });
export type ConfirmImport = Static<typeof ConfirmImport>;
/**
 * Anzeigepaket = GLB mit KHR_mesh_quantization und EXT_meshopt_compression, Einheit mm. Je Form ein Knoten mit einem Netz, dessen Lage das Raster in mm zurückrechnet.
 * Name "<n>:<stufe>", Kanten als Linien "<n>:edges" nur im Paket der Stufe 0. "n" zählt die Formen im Paket ab 0, denn ein Paket kann in vielen Szenen vorkommen.
 */
export const Pack = T.Object({ sha256: Sha256, level: T.Integer({ minimum: 0, maximum: 2, description: '0 = fein, 2 = grob' }), bytes: T.Integer(), shapes: T.Array(T.Integer({ description: 'An Stelle n steht der Index in Scene.shapes, -1 = kommt in dieser Szene nicht vor' })) });
export const Shape = T.Object({ geometryId: Id, bbox: T.Array(T.Number(), { minItems: 6, maxItems: 6 }), triangles: T.Array(T.Integer(), { minItems: 3, maxItems: 3 }), deviation: T.Array(T.Number(), { minItems: 3, maxItems: 3, description: 'größte Abweichung je Stufe in mm' }), exact: T.Boolean() });
/**
 * Knoten 0 ist die Baugruppe oder das Teil selbst, Elternknoten stehen immer vor ihren Kindern. Gesperrte Teile kommen als Knoten ohne Name, Bauteil und Form.
 * `reference` nennt auch alles unter einer Referenzgeometrie. `bbox` umfasst das Modell ohne Referenzgeometrie.
 */
export const Scene = T.Object({
  designRevisionId: Id, unit: T.Literal('mm'), bbox: T.Array(T.Number(), { minItems: 6, maxItems: 6 }), shapes: T.Array(Shape), packs: T.Array(Pack),
  nodes: T.Object({ parent: T.Array(T.Integer()), uid: T.Array(Uid), name: T.Array(T.String()), designId: T.Array(Id), partId: T.Array(Null(Id)), revisionId: T.Array(Null(Id)), shape: T.Array(T.Integer({ description: '-1 = Baugruppe' })), transform: T.Array(T.Number(), { description: '12 Zahlen je Knoten, zeilenweise 3×4, relativ zum Elternknoten' }), color: T.Array(Null(T.String())), reference: T.Array(T.Integer({ description: 'Indizes der Referenzgeometrie' })) }),
});
export type Scene = Static<typeof Scene>;
const Vec3 = T.Array(T.Number(), { minItems: 3, maxItems: 3 });
/** Exakte Merkmale zum Messen. `triangles` und `segments` sind [Beginn, Anzahl] in Stufe 0. */
export const Features = T.Object({
  faces: T.Array(T.Object({ kind: Enum('plane', 'cylinder', 'cone', 'sphere', 'torus', 'other'), triangles: T.Tuple([T.Integer(), T.Integer()]), origin: T.Optional(Vec3), axis: T.Optional(Vec3), radius: T.Optional(T.Number()), area: T.Number() })),
  edges: T.Array(T.Object({ kind: Enum('line', 'circle', 'other'), segments: T.Tuple([T.Integer(), T.Integer()]), start: T.Optional(Vec3), end: T.Optional(Vec3), center: T.Optional(Vec3), radius: T.Optional(T.Number()), length: T.Number() })),
});
export type Features = Static<typeof Features>;

// ---------- Abgleich ----------
/**
 * Eine Position der EBOM mit ihren Einbauorten oder Einbauorte ohne Position. `none` mit leerem `positionPaths` ist eine Position ohne Geometrie.
 * `rowId` gilt nur für genau diesen Inhalt. `stale` heißt: seit der Begründung hat sich etwas geändert, die Abweichung ist wieder offen.
 */
export const AlignmentRow = T.Object({
  rowId: T.String(), deviation: Enum('none', 'only_design', 'only_ebom', 'quantity', 'other_part'), lineUid: T.Optional(Uid), findNo: T.Optional(T.Integer()),
  positionPaths: T.Array(T.Array(Uid)), unassigned: T.Array(T.Integer({ description: 'Stellen in positionPaths, die noch keiner Position zugeordnet sind' })),
  designPart: T.Optional(PartRow), ebomPart: T.Optional(PartRow), model: T.Optional(T.Object({ designId: Id, name: T.String() }, { description: 'Modell, zu dem noch kein Bauteil gehört' })),
  designCount: T.Integer(), ebomQuantity: Null(T.Number()), unit: T.Optional(T.String()), proposal: T.Array(EbomOp),
  exception: T.Optional(T.Object({ reason: T.String(), decidedBy: Id, decidedAt: Instant, stale: T.Boolean() })),
});
export type AlignmentRow = Static<typeof AlignmentRow>;
/** `counts` zählt Zeilen nach Abweichung ohne die begründeten, dazu `excepted` (begründet) und `open` (noch zu klären). `designRevisionId` null = keine Design-BOM zum Vergleichen. */
export const Alignment = T.Object({
  revisionId: Id, part: PartRow, version: T.Integer(), designRevisionId: Null(Id), clean: T.Boolean(), counts: T.Record(T.String(), T.Integer()), rows: T.Array(AlignmentRow),
  ignored: T.Array(T.Object({ positionPath: T.Array(Uid), name: T.String() }), { description: 'Referenzgeometrie, sie zählt nicht mit' }),
});
export type Alignment = Static<typeof Alignment>;
export const ApplyAlignment = T.Object({ version: T.Integer(), rowIds: T.Array(T.String(), { minItems: 1 }), dryRun: T.Optional(T.Boolean()) });
/** Ganzes Produkt: jede Baugruppe einmal, darin nur Abweichungen und Positionen ohne Geometrie. */
export const AlignmentTree = T.Object({ rootRevisionId: Id, clean: T.Boolean(), counts: T.Record(T.String(), T.Integer()), assemblies: T.Integer({ description: 'geprüfte Baugruppen' }), items: T.Array(Alignment) });
export type AlignmentTree = Static<typeof AlignmentTree>;
export const ApplyAlignmentTree = T.Object({ items: T.Array(T.Object({ revisionId: Id, version: T.Integer(), rowIds: T.Array(T.String(), { minItems: 1 }) }), { minItems: 1 }), dryRun: T.Optional(T.Boolean()) });
export const AlignmentException = T.Object({ version: T.Integer(), rowId: T.String(), reason: Null(T.String({ minLength: 3, description: 'null nimmt die Begründung zurück' })) });

// ---------- Änderungen, Zusammenarbeit, Verwaltung ----------
export const ChangeState = Enum('draft', 'in_review', 'approved', 'implemented', 'rejected', 'cancelled');
export const ChangeItem = T.Object({ part: PartRow, action: Enum('new', 'revise', 'replace', 'withdraw'), fromRevisionId: T.Optional(Id), toRevisionId: T.Optional(Id), note: T.Optional(T.String()), missing: T.Array(MissingItem) });
export const Approval = T.Object({ id: Id, step: T.Integer(), roleKey: T.Optional(Key), assigneeId: T.Optional(Id), decision: T.Optional(Enum('approved', 'rejected')), decidedBy: T.Optional(Id), decidedAt: T.Optional(Instant), comment: T.Optional(T.String()) });
/** Eine Änderung in der Liste. `toDecide`: wartet auf eine Entscheidung dieser Person. */
export const ChangeRow = T.Object({ id: Id, number: T.String(), title: T.String(), reasonKey: T.Optional(T.String()), state: ChangeState, areaId: Id, ownerId: Id, dueOn: T.Optional(Day), effectiveOn: T.Optional(Day), parts: T.Integer(), toDecide: T.Boolean(), version: T.Integer(), createdAt: Instant });
export type ChangeRow = Static<typeof ChangeRow>;
/**
 * draft → in_review → approved → implemented. Mit `approved` gibt das System alle Revisionen zusammen frei. `implemented` folgt sofort oder am Tag `effectiveOn`.
 * Zurück an den Ersteller geht es mit `draft`, endgültig abgelehnt ist `rejected`, im Entwurf aufgegeben `cancelled`.
 * `ownWork`: diese Person hat an der Änderung mitgearbeitet und darf sie deshalb nicht freigeben.
 */
export const Change = T.Object({ id: Id, number: T.String(), title: T.String(), description: T.String(), reasonKey: T.Optional(T.String()), state: ChangeState, areaId: Id, ownerId: Id, dueOn: T.Optional(Day), effectiveOn: T.Optional(Day), attrs: Attrs, items: T.Array(ChangeItem), approvals: T.Array(Approval), version: T.Integer(), createdAt: Instant, createdBy: Id, closedAt: T.Optional(Instant), may: T.Array(Permission), ownWork: T.Boolean() });
export type Change = Static<typeof Change>;
/** Was eine Änderung außerhalb ihrer selbst berührt: Baugruppen über den betroffenen Teilen. `via` nennt die Teile der Änderung, die darin stecken, höchstens 20. */
export const ImpactRow = T.Object({ parent: PartRow, level: T.Integer({ description: 'kürzester Weg, 1 = direkt darüber' }), top: T.Boolean(), via: T.Array(Id), inChange: T.Boolean() });
export type ImpactRow = Static<typeof ImpactRow>;
/**
 * `addParts` mit `new` oder `revise`: eine offene Revision kommt in die Änderung, ein freigegebenes Teil bekommt eine neue Revision. `replace` lässt das Teil mit der Freigabe auslaufen, `withdraw` zieht es zurück.
 * `removeParts` nimmt Teile wieder heraus. Eine Revision, die erst durch diese Änderung entstand und unberührt ist, verschwindet dabei.
 * Ohne `version` gilt die Änderung, auch wenn jemand anders sie inzwischen bearbeitet hat. Das ist nur für `addParts` erlaubt.
 */
export const EditChange = T.Object({ version: T.Optional(T.Integer()), title: T.Optional(T.String()), description: T.Optional(T.String()), reasonKey: T.Optional(Null(T.String())), areaId: T.Optional(Id), ownerId: T.Optional(Id), dueOn: T.Optional(Null(Day)), effectiveOn: T.Optional(Null(Day)), set: T.Optional(AttrPatch), addParts: T.Optional(T.Array(T.Object({ partId: Id, action: Enum('new', 'revise', 'replace', 'withdraw') }))), removeParts: T.Optional(T.Array(Id)) });
export const SavedView = T.Object({ id: Id, name: T.String(), target: Enum('parts', 'structure'), definition: T.Unknown(), shared: Enum('private', 'area', 'all'), areaId: T.Optional(Id), ownerId: Id, version: T.Integer() });
export const Comment = T.Object({ id: Id, partId: Id, revisionId: T.Optional(Id), parentId: T.Optional(Id), body: T.String(), anchor: T.Optional(T.Object({ designRevisionId: Id, path: T.Array(Uid), point: Vec3, camera: T.Unknown() })), authorId: Id, createdAt: Instant, resolvedAt: T.Optional(Instant) });
/** Text in beiden Sprachen und das Ziel, zu dem sie führt */
export const NoticePayload = T.Object({ text: Label, partId: T.Optional(Id), changeId: T.Optional(Id), commentId: T.Optional(Id) });
export type NoticePayload = Static<typeof NoticePayload>;
export const Notification = T.Object({ id: Id, kind: T.String(), payload: NoticePayload, createdAt: Instant, readAt: T.Optional(Instant) });
/**
 * Excel oder CSV einlesen. `mapping` ordnet jeder Spalte (`columns[].header`) ein Ziel aus `targets` zu, leer = Spalte weglassen. Ohne `mapping` gilt der Vorschlag.
 * `dryRun` ändert nichts und liefert denselben Bericht. Sein `token` beim Ausführen mitgeschickt heißt: nur, wenn dabei noch dasselbe herauskommt, sonst `conflict`.
 * Bauteile (Recht `part.edit`): eine leere Nummer legt ein neues Teil an, eine unbekannte ebenso, dann unter dieser Nummer. Zeilen mit Fehlern halten alles auf, außer mit `skipErrors`.
 * EBOM (Recht `ebom.edit`): `revisionId` ist die Baugruppe, mit der Spalte `$level` auch alles darunter. Immer ganz oder gar nicht.
 */
export const TableImport = T.Object({
  fileId: Id, target: Enum('parts', 'ebom'), revisionId: T.Optional(Id), areaId: T.Optional(Id), classKey: T.Optional(Key), mapping: T.Optional(T.Record(T.String(), T.String())), dryRun: T.Boolean(), token: T.Optional(T.String()),
  skipErrors: T.Optional(T.Boolean()), clearEmpty: T.Optional(T.Boolean({ description: 'true: eine leere Zelle löscht den Wert. Sonst bleibt er stehen' })), removeMissing: T.Optional(T.Boolean({ description: 'nur EBOM, true: Positionen entfernen, die in der Datei fehlen' })),
});
export type TableImport = Static<typeof TableImport>;
/** `row` ist die Zeile in der Datei ab 1, 0 = betrifft die ganze Datei. */
export const TableNote = T.Object({ row: T.Integer(), column: T.Optional(T.String()), message: Label });
export type TableNote = Static<typeof TableNote>;
export const TableImportReport = T.Object({
  columns: T.Array(T.Object({ header: T.String(), proposed: T.Optional(T.String()), used: T.Optional(T.String()), samples: T.Array(T.String()) })),
  targets: T.Array(T.Object({ key: T.String(), label: Label }), { description: 'Was sich einer Spalte zuordnen lässt' }),
  rows: T.Integer(), created: T.Integer(), updated: T.Integer(), unchanged: T.Integer(), removed: T.Integer(), missing: T.Integer({ description: 'EBOM: Positionen, die in der Datei fehlen und stehen bleiben' }),
  failed: T.Integer({ description: 'Zeilen mit Fehlern' }), errors: T.Array(TableNote, { description: 'höchstens 1000' }), warnings: T.Array(TableNote, { description: 'höchstens 200' }),
  samples: T.Array(T.Object({ row: T.Integer(), action: Enum('created', 'updated', 'removed'), number: T.String({ description: 'leer = wird vergeben' }), name: T.String(), before: T.Record(T.String(), Null(AttrValue)), after: T.Record(T.String(), Null(AttrValue)) }), { description: 'die ersten 200 Änderungen' }),
  token: T.String(), done: T.Boolean(), undoToken: T.Optional(T.String({ description: 'Bauteile: für bulkUndo. Fehlt, wenn neue Teile entstanden sind' })), undo: T.Optional(T.Array(T.Object({ revisionId: Id, version: T.Integer(), ops: T.Array(EbomOp) }), { description: 'EBOM: für ebomEditMany' })),
});
export type TableImportReport = Static<typeof TableImportReport>;
/**
 * `parts` braucht `query` oder `revisionIds`, `ebom` braucht `revisionId`, `compare` die beiden Seiten. `columns` nennt Attribute, bei `parts` zusätzlich zu Nummer, Benennung, Klasse und Status.
 * Der Auftrag liefert als `result` ein `ExportResult`.
 */
export const StartExport = T.Object({ kind: Enum('parts', 'ebom', 'compare'), format: Enum('xlsx', 'csv', 'pdf'), query: T.Optional(PartsQuery), revisionIds: T.Optional(T.Array(Id, { maxItems: 100000 })), columns: T.Optional(T.Array(Key)), revisionId: T.Optional(Id), rule: T.Optional(Rule), multiLevel: T.Optional(T.Boolean()), totals: T.Optional(T.Boolean({ description: 'nur `ebom`: jedes Teil einmal, Mengen über alle Ebenen summiert, mit Masse' })), compare: T.Optional(T.Object({ left: CompareSide, right: CompareSide })) });
export type StartExport = Static<typeof StartExport>;
export const ExportResult = T.Object({ fileId: Id, sha256: Sha256, name: T.String(), size: T.Integer(), rows: T.Integer() });
export type ExportResult = Static<typeof ExportResult>;
/** Name zu einer Nummer wie `createdBy`, für alle Angemeldeten */
export const Person = T.Object({ id: Id, name: T.String(), active: T.Boolean() });
export const User = T.Object({ id: Id, displayName: T.String(), email: T.Optional(T.String()), active: T.Boolean(), lastLoginAt: T.Optional(Instant), roles: T.Array(T.Object({ roleKey: Key, areaId: Null(Id) })) });
export const WebhookEvent = Enum('part.created', 'part.changed', 'part.deleted', 'revision.created', 'revision.changed', 'revision.state', 'ebom.changed', 'design.changed', 'change.created', 'change.changed', 'change.state');
export type WebhookEvent = Static<typeof WebhookEvent>;
/** `allowInternal`: darf ins eigene Netz zeigen, das gibt nur frei, wer `user.manage` hat. `waiting` zählt Meldungen, die noch nicht angekommen sind, `lastStatus` 0 = nicht erreichbar. */
export const Webhook = T.Object({ id: Id, url: T.String(), events: T.Array(WebhookEvent), active: T.Boolean(), allowInternal: T.Boolean(), waiting: T.Integer(), lastStatus: T.Optional(T.Integer()), lastAt: T.Optional(Instant), lastError: T.Optional(Label) });
export type Webhook = Static<typeof Webhook>;
export const ApiToken = T.Object({ id: Id, name: T.String(), userId: Id, expiresAt: T.Optional(Instant), lastUsedAt: T.Optional(Instant), createdAt: Instant });
const Secret = T.Optional(T.String({ description: 'nur in dieser einen Antwort enthalten' }));
/** Störung im Betrieb. `urgent` geht auch als Benachrichtigung an alle mit `system.operate`. */
export const SystemWarning = T.Object({ code: T.String(), text: Label, urgent: T.Boolean() });
export type SystemWarning = Static<typeof SystemWarning>;
/** `securedAt`: bis zu diesem Zeitpunkt ist alles gesichert. `restorableFrom`: frühester Zeitpunkt, der sich zurückholen lässt. */
const Backup = T.Object({
  securedAt: T.Optional(Instant), baseAt: T.Optional(Instant), restorableFrom: T.Optional(Instant), freeBytes: T.Optional(T.Integer()),
  test: T.Optional(T.Object({ at: Instant, ok: T.Boolean(), seconds: T.Number(), lossSeconds: T.Optional(T.Number()), note: T.Optional(Label) })),
});
export const SystemStatus = T.Object({
  version: T.String(), startedAt: Instant, indexes: T.Array(T.Object({ name: T.String(), version: T.Integer(), rows: T.Integer(), checkedAt: T.Optional(Instant), checkOk: T.Optional(T.Boolean()) })),
  jobs: T.Object({ waiting: T.Integer(), running: T.Integer(), failed: T.Integer() }), storage: T.Object({ usedBytes: T.Integer(), freeBytes: Null(T.Integer()) }),
  calls: T.Array(T.Object({ route: T.String(), count: T.Integer(), errors: T.Integer(), p95Ms: T.Number() })), backup: T.Optional(Backup), warnings: T.Array(SystemWarning),
  /** Alle Server und Umwandler, die sich melden. `calls` oben gilt nur für den Server, der antwortet. */
  processes: T.Array(T.Object({ kind: T.Union([T.Literal('server'), T.Literal('converter')]), name: T.String(), version: T.String(), startedAt: Instant, seenAt: Instant, calls: T.Integer(), errors: T.Integer(), p95Ms: T.Number(), memoryBytes: T.Integer() })),
});
/** Meldungen über GET /api/events (Server-Sent Events) */
export const LiveEvent = T.Union([
  T.Object({ type: T.Literal('parts'), partIds: T.Array(Id), indexVersion: T.Integer() }), T.Object({ type: T.Literal('config'), release: T.Integer() }),
  T.Object({ type: T.Literal('job'), job: Job }), T.Object({ type: T.Literal('notification'), notification: Notification }), T.Object({ type: T.Literal('resync') }),
]);
export type LiveEvent = Static<typeof LiveEvent>;

// ---------- Routen ----------
export interface Route<P extends TSchema = TSchema, Q extends TSchema = TSchema, B extends TSchema = TSchema, R extends TSchema = TSchema> { method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; path: string; needs: Permission; params: P; query: Q; body: B; res: R; idempotent?: boolean }
const None = T.Object({}), IdP = T.Object({ id: Id });
function route<P extends TSchema = typeof None, Q extends TSchema = typeof None, B extends TSchema = typeof None, R extends TSchema = typeof None>(call: `${Route['method']} /api/${string}`, needs: Permission, o: { params?: P; query?: Q; body?: B; res?: R } = {}): Route<P, Q, B, R> {
  const [method, path] = call.split(' ') as [Route['method'], string];
  return { method, path, needs, params: (o.params ?? None) as P, query: (o.query ?? None) as Q, body: (o.body ?? None) as B, res: (o.res ?? None) as R };
}
const Page = T.Object({ before: T.Optional(Id), limit: T.Optional(T.Integer({ maximum: 200 })) }), RuleQ = T.Object({ rule: T.Optional(Rule) });

export const routes = {
  // AP1 Fundament
  configGet: route('GET /api/config', 'read', { res: Config }),
  mePatch: route('PATCH /api/me', 'read', { body: T.Object({ locale: T.Optional(Enum('de', 'en')), settings: T.Optional(T.Record(T.String(), T.Unknown())) }), res: Me }),
  // Hochladen: der Handler verlangt zusätzlich ein beliebiges Schreibrecht, reine Leser dürfen nicht
  uploadStart: route('POST /api/uploads', 'read', { body: T.Object({ name: T.String(), size: T.Integer(), sha256: T.Optional(Sha256) }), res: T.Union([Upload, FileInfo]) }),
  uploadFinish: route('POST /api/uploads/:upload/finish', 'read', { params: T.Object({ upload: T.String() }), res: FileInfo }),   // Teile: PUT /api/uploads/:upload/:nr, roh
  jobGet: route('GET /api/jobs/:id', 'read', { params: IdP, res: Job }),
  // AP3 Attribute
  draftGet: route('GET /api/admin/config/draft', 'config.manage', { res: T.Object({ base: T.Integer(), version: T.Integer(), snapshot: ConfigSnapshot }) }),
  draftPut: route('PUT /api/admin/config/draft', 'config.manage', { body: T.Object({ version: T.Integer(), snapshot: ConfigSnapshot }), res: T.Object({ version: T.Integer() }) }),
  draftDiscard: route('DELETE /api/admin/config/draft', 'config.manage'),
  draftCheck: route('POST /api/admin/config/draft/check', 'config.manage', { res: ConfigCheck }),
  draftPublish: route('POST /api/admin/config/draft/publish', 'config.manage', { body: T.Object({ version: T.Integer(), note: T.String() }), res: ConfigRelease }),
  configReleases: route('GET /api/admin/config/releases', 'config.manage', { res: T.Array(ConfigRelease) }),
  configRestore: route('POST /api/admin/config/releases/:id/restore', 'config.manage', { params: IdP, res: T.Object({ version: T.Integer() }) }),
  // AP4 Bauteile und Revisionen
  partCreate: route('POST /api/parts', 'part.edit', { body: CreatePart, res: PartDetail }),
  partGet: route('GET /api/parts/:id', 'read', { params: IdP, query: T.Object({ revision: T.Optional(Id), rule: T.Optional(Rule) }), res: PartDetail }),
  partPatch: route('PATCH /api/parts/:id', 'part.edit', { params: IdP, body: PatchPart, res: PartDetail }),
  partDelete: route('DELETE /api/parts/:id', 'part.edit', { params: IdP }),
  partMerge: route('POST /api/parts/:id/merge', 'part.edit', { params: IdP, body: T.Object({ intoPartId: Id, dryRun: T.Optional(T.Boolean()) }), res: T.Object({ affected: T.Array(PartRow) }) }),
  partReplace: route('POST /api/parts/:id/replace', 'ebom.edit', { params: IdP, body: T.Object({ withPartId: Id, parentPartIds: T.Optional(T.Array(Id)), dryRun: T.Optional(T.Boolean()) }), res: T.Object({ affected: T.Array(PartRow), changeId: T.Optional(Id), skipped: T.Optional(T.Array(T.Object({ part: PartRow, reason: Enum('in_review', 'not_allowed') }), { description: 'Ohne `parentPartIds`: diese Baugruppen behalten das alte Teil' })) }) }),
  partHistory: route('GET /api/parts/:id/history', 'read', { params: IdP, query: Page, res: T.Array(EventRow) }),
  duplicates: route('POST /api/parts/duplicates', 'read', { body: DuplicateQuery, res: T.Array(DuplicateHit) }),
  namePreview: route('POST /api/parts/name-preview', 'read', { body: T.Object({ classKey: Key, attrs: Attrs }), res: T.Object({ name: T.String() }) }),
  revisionCreate: route('POST /api/parts/:id/revisions', 'part.edit', { params: IdP, body: NewRevision, res: PartDetail }),
  revisionPatch: route('PATCH /api/revisions/:id', 'part.edit', { params: IdP, body: PatchRevision, res: PartDetail }),
  revisionTransition: route('POST /api/revisions/:id/transition', 'read', { params: IdP, body: DoTransition, res: PartDetail }),
  revisionCompare: route('GET /api/revisions/:id/compare/:other', 'read', { params: T.Object({ id: Id, other: Id }), res: RevisionCompare }),
  attachmentAdd: route('POST /api/revisions/:id/attachments', 'part.edit', { params: IdP, body: T.Object({ fileId: Id, kind: Enum('drawing', 'specification', 'certificate', 'image', 'other'), title: T.String() }), res: Revision }),
  attachmentRemove: route('DELETE /api/revisions/:id/attachments/:attachment', 'part.edit', { params: T.Object({ id: Id, attachment: Id }), res: Revision }),
  bulkPreview: route('POST /api/parts/bulk/preview', 'part.edit', { body: BulkChange, res: BulkPreview }),
  bulkExecute: route('POST /api/parts/bulk/execute', 'part.edit', { body: T.Object({ token: T.String() }), res: BulkResult }),
  bulkUndo: route('POST /api/parts/bulk/undo', 'part.edit', { body: T.Object({ token: T.String() }), res: BulkResult }),
  // AP5 Indizes
  partsQuery: route('POST /api/parts/query', 'read', { body: PartsQuery, res: PartsResult }),
  partsRows: route('POST /api/parts/rows', 'read', { body: T.Object({ revisionIds: T.Array(Id, { maxItems: 500 }), columns: T.Array(Key) }), res: T.Array(PartRow) }),
  partsMatch: route('POST /api/parts/match', 'read', { body: PartSelection, res: T.Object({ revisionIds: T.Array(Id), truncated: T.Boolean(), indexVersion: T.Integer() }) }),   // Filter in Stückliste und 3D
  partsValues: route('POST /api/parts/values', 'read', { body: T.Object({ revisionIds: T.Array(Id, { maxItems: 100000 }), key: Key }), res: T.Object({ values: T.Array(Null(AttrValue), { description: 'gleiche Reihenfolge wie revisionIds' }) }) }),   // Einfärben nach Attribut
  suggest: route('GET /api/suggest', 'read', { query: T.Object({ q: T.String(), limit: T.Optional(T.Integer({ maximum: 20 })) }), res: T.Array(PartRow) }),
  // AP6 Stücklisten und Abgleich
  ebomLines: route('GET /api/revisions/:id/ebom', 'read', { params: IdP, query: RuleQ, res: T.Object({ version: T.Integer(), lines: T.Array(EbomLine) }) }),
  ebomTree: route('GET /api/revisions/:id/ebom/tree', 'read', { params: IdP, query: T.Object({ rule: T.Optional(Rule), depth: T.Optional(T.Integer()) }), res: EbomTree }),
  ebomEdit: route('POST /api/revisions/:id/ebom/ops', 'ebom.edit', { params: IdP, body: EbomEdit, res: EbomEditResult }),
  ebomEditMany: route('POST /api/ebom/ops', 'ebom.edit', { body: EbomEditMany, res: EbomEditManyResult }),
  ebomTotals: route('GET /api/revisions/:id/ebom/totals', 'read', { params: IdP, query: RuleQ, res: Totals }),
  whereUsed: route('GET /api/parts/:id/where-used', 'read', { params: IdP, query: T.Object({ rule: T.Optional(Rule), all: T.Optional(T.Boolean()) }), res: T.Object({ rows: T.Array(WhereUsedRow, { description: 'höchstens 2000' }), total: T.Integer() }) }),
  bomCompare: route('POST /api/bom/compare', 'read', { body: T.Object({ left: CompareSide, right: CompareSide, multiLevel: T.Boolean() }), res: T.Object({ rows: T.Array(CompareRow, { description: 'mehrstufig nur Unterschiede' }), same: T.Integer({ description: 'Zahl der gleichen Zeilen' }) }) }),
  baselineCreate: route('POST /api/baselines', 'ebom.edit', { body: T.Object({ name: T.String(), rootRevisionId: Id, rule: Rule, note: T.Optional(T.String()) }), res: Baseline }),
  baselineList: route('GET /api/parts/:id/baselines', 'read', { params: IdP, res: T.Array(Baseline) }),
  alignmentGet: route('GET /api/revisions/:id/alignment', 'read', { params: IdP, res: Alignment }),
  alignmentApply: route('POST /api/revisions/:id/alignment/apply', 'ebom.edit', { params: IdP, body: ApplyAlignment, res: EbomEditResult }),
  alignmentTree: route('GET /api/revisions/:id/alignment/tree', 'read', { params: IdP, res: AlignmentTree }),
  alignmentTreeApply: route('POST /api/revisions/:id/alignment/tree/apply', 'ebom.edit', { params: IdP, body: ApplyAlignmentTree, res: EbomEditManyResult }),
  alignmentException: route('POST /api/revisions/:id/alignment/exceptions', 'ebom.edit', { params: IdP, body: AlignmentException, res: Alignment }),
  // AP7 Design-BOM und 3D-Aufbereitung
  designCreate: route('POST /api/designs', 'design.edit', { body: T.Object({ name: T.String(), kind: Enum('part', 'assembly'), areaId: Id, partId: T.Optional(Id) }), res: Design }),
  designList: route('GET /api/designs', 'read', { query: T.Object({ text: T.Optional(T.String({ maxLength: 200 })), kind: T.Optional(Enum('part', 'assembly')), unlinked: T.Optional(T.Boolean({ description: 'nur Modelle ohne Bauteil' })), limit: T.Optional(T.Integer({ minimum: 1, maximum: 200 })) }), res: T.Object({ rows: T.Array(DesignRow) }) }),
  designGet: route('GET /api/designs/:id', 'read', { params: IdP, res: Design }),
  designEdit: route('POST /api/design-revisions/:id/ops', 'design.edit', { params: IdP, body: DesignEdit, res: DesignEditResult }),
  designParts: route('PUT /api/designs/:id/parts', 'design.edit', { params: IdP, body: T.Object({ version: T.Integer(), parts: T.Array(T.Object({ partId: Id, role: DesignRole })) }), res: Design }),
  importStart: route('POST /api/design-imports', 'design.edit', { body: StartImport, res: Job }),
  // :id beim Einlesen ist die Nummer des Auftrags (Job.id)
  importReport: route('GET /api/design-imports/:id', 'design.edit', { params: IdP, res: ImportReport }),
  importConfirm: route('POST /api/design-imports/:id/confirm', 'design.edit', { params: IdP, body: ConfirmImport, res: ImportReport }),
  scene: route('GET /api/design-revisions/:id/scene', 'read', { params: IdP, query: RuleQ, res: Scene }),
  // Ohne exakte Merkmale, etwa bei STL, kommt `not_found`: der Viewer misst dann am Netz
  features: route('GET /api/geometries/:id/features', 'read', { params: IdP, res: Features }),   // Pakete, Vorschaubilder, Dateien: GET /api/files/:sha256, unveränderlich
  designReserve: route('POST /api/designs/:id/reserve', 'design.edit', { params: IdP, body: T.Object({ reserve: T.Boolean() }), res: T.Object({ reservedBy: Null(Id) }) }),
  // AP12 Änderungen und Freigabe
  changeList: route('GET /api/changes', 'read', { query: T.Object({ state: T.Optional(ChangeState), open: T.Optional(T.Boolean({ description: 'true = noch nicht abgeschlossen, false = abgeschlossen' })), mine: T.Optional(T.Boolean()), text: T.Optional(T.String({ maxLength: 200 })), before: T.Optional(Id), limit: T.Optional(T.Integer({ minimum: 1, maximum: 200 })) }), res: T.Array(ChangeRow, { description: 'neueste zuerst' }) }),
  changeCreate: route('POST /api/changes', 'change.edit', { body: EditChange, res: Change }),
  changeGet: route('GET /api/changes/:id', 'read', { params: IdP, res: Change }),
  changePatch: route('PATCH /api/changes/:id', 'change.edit', { params: IdP, body: EditChange, res: Change }),
  changeTransition: route('POST /api/changes/:id/transition', 'read', { params: IdP, body: T.Object({ version: T.Integer(), to: ChangeState, comment: T.Optional(T.String()), assigneeId: T.Optional(Id), signature: T.Optional(T.Object({ token: T.String() })) }, { description: '`assigneeId` nur mit `in_review`: wer entscheiden soll, leer = alle mit dem Recht' }), res: Change }),
  changeImpact: route('GET /api/changes/:id/impact', 'read', { params: IdP, res: T.Object({ rows: T.Array(ImpactRow, { description: 'höchstens 2000' }), total: T.Integer() }) }),
  commentList: route('GET /api/parts/:id/comments', 'read', { params: IdP, res: T.Array(Comment) }),
  commentCreate: route('POST /api/parts/:id/comments', 'comment', { params: IdP, body: T.Pick(Comment, ['body', 'parentId', 'revisionId', 'anchor']), res: Comment }),
  commentResolve: route('POST /api/comments/:id/resolve', 'comment', { params: IdP, res: Comment }),
  notificationList: route('GET /api/notifications', 'read', { query: Page, res: T.Array(Notification) }),
  notificationRead: route('POST /api/notifications/read', 'read', { body: T.Object({ upTo: Id }) }),
  subscribe: route('PUT /api/parts/:id/subscription', 'read', { params: IdP, body: T.Object({ on: T.Boolean() }) }),
  workList: route('GET /api/worklist', 'read', { res: T.Object({ open: T.Array(PartRow), toDecide: T.Array(T.Object({ approval: Approval, part: T.Optional(PartRow), change: T.Optional(ChangeRow) })), recent: T.Array(PartRow) }, { description: 'je höchstens 50: eigene offene Revisionen, offene Entscheidungen, zuletzt selbst Geändertes' }) }),
  // AP9 Oberfläche Bauteile
  viewList: route('GET /api/views', 'read', { query: T.Object({ target: Enum('parts', 'structure') }), res: T.Array(SavedView) }),
  viewSave: route('POST /api/views', 'read', { body: T.Object({ id: T.Optional(Id), version: T.Optional(T.Integer()), name: T.String(), target: Enum('parts', 'structure'), definition: T.Unknown(), shared: Enum('private', 'area', 'all'), areaId: T.Optional(Id) }), res: SavedView }),
  viewDelete: route('DELETE /api/views/:id', 'read', { params: IdP }),
  // AP13 Einlesen und Ausgeben
  tableImport: route('POST /api/table-imports', 'read', { body: TableImport, res: TableImportReport }),
  exportStart: route('POST /api/exports', 'read', { body: StartExport, res: Job }),
  webhookList: route('GET /api/admin/webhooks', 'system.operate', { res: T.Array(Webhook) }),
  webhookSave: route('POST /api/admin/webhooks', 'system.operate', { body: T.Object({ id: T.Optional(Id), url: T.String({ maxLength: 2000 }), events: T.Array(WebhookEvent, { minItems: 1 }), active: T.Boolean(), allowInternal: T.Optional(T.Boolean()) }), res: T.Object({ webhook: Webhook, secret: Secret }) }),
  webhookDelete: route('DELETE /api/admin/webhooks/:id', 'system.operate', { params: IdP }),
  webhookTest: route('POST /api/admin/webhooks/:id/test', 'system.operate', { params: IdP, res: Job }),
  // AP14 Benutzer und Rechte (Anmelden und Abmelden laufen über /auth/*, nicht über diesen Vertrag)
  people: route('GET /api/people', 'read', { res: T.Array(Person) }),
  userList: route('GET /api/admin/users', 'user.manage', { res: T.Array(User) }),
  userCreate: route('POST /api/admin/users', 'user.manage', { body: T.Object({ displayName: T.String(), email: T.String(), roles: T.Array(T.Object({ roleKey: Key, areaId: Null(Id) })) }), res: User }),
  userSave: route('PUT /api/admin/users/:id', 'user.manage', { params: IdP, body: T.Object({ active: T.Boolean(), roles: T.Array(T.Object({ roleKey: Key, areaId: Null(Id) })) }), res: User }),
  userInvite: route('POST /api/admin/users/:id/invite', 'user.manage', { params: IdP, res: T.Object({ secret: T.Optional(T.String({ description: 'nur in dieser einen Antwort enthalten, gehört in die Adresse /einladung#<secret>' })), expiresAt: Instant }) }),
  roleSave: route('PUT /api/admin/roles/:key', 'user.manage', { params: T.Object({ key: Key }), body: Role, res: Role }),
  areaSave: route('POST /api/admin/areas', 'user.manage', { body: T.Composite([T.Partial(T.Pick(Area, ['id'])), T.Omit(Area, ['id'])]), res: Area }),
  tokenList: route('GET /api/admin/tokens', 'user.manage', { res: T.Array(ApiToken) }),
  tokenCreate: route('POST /api/admin/tokens', 'user.manage', { body: T.Object({ name: T.String(), userId: Id, expiresAt: T.Optional(Instant) }), res: T.Object({ token: ApiToken, secret: Secret }) }),
  tokenRevoke: route('DELETE /api/admin/tokens/:id', 'user.manage', { params: IdP }),
  auditList: route('GET /api/admin/audit', 'system.operate', { query: T.Composite([Page, T.Object({ actorId: T.Optional(Id), objectType: T.Optional(T.String()), from: T.Optional(Day), to: T.Optional(Day) })]), res: T.Array(EventRow) }),
  auditCheck: route('POST /api/admin/audit/check', 'system.operate', { res: T.Object({ ok: T.Boolean(), checkedEvents: T.Integer(), firstBroken: Null(T.Integer({ description: 'erster Eintrag des ersten Abschnitts, der nicht mehr stimmt' })), sealedAt: T.Optional(Instant), seal: T.Optional(T.String({ description: 'letztes Siegel, lässt sich außerhalb des Systems aufbewahren und vergleichen' })), unsealed: T.Optional(T.Integer({ description: 'Einträge seit dem letzten Siegel' })) }) }),
  // AP15 Betrieb
  systemStatus: route('GET /api/admin/status', 'system.operate', { res: SystemStatus }),
};
export type Routes = typeof routes;
export type RouteName = keyof Routes;
export type Input<N extends RouteName> = Static<Routes[N]['params']> & Static<Routes[N]['query']> & { body: Static<Routes[N]['body']> };
export type Output<N extends RouteName> = Static<Routes[N]['res']>;
/** Einziger Zugang der Oberfläche zu Daten. Umsetzung 1 ruft den Server über HTTP, Umsetzung 2 die Fachlogik direkt im Browser. */
export interface Client { call<N extends RouteName>(name: N, input: Input<N>, opts?: { signal?: AbortSignal }): Promise<Output<N>>; upload(file: Blob, name: string, onProgress?: (part: number) => void): Promise<Static<typeof FileInfo>>; fileUrl(sha256: string): string; live(onEvent: (e: LiveEvent) => void): () => void }
