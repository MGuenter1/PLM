// Beschreibung der Schnittstelle aus dem Vertrag: als OpenAPI 3.1 für Werkzeuge und als Liste für Menschen. Alles außer den Sätzen hier kommt aus `routes` und kann deshalb nicht veralten.
import type { Example } from './examples.ts';
import { routes, LiveEvent, Problem, WebhookEvent, type Permission, type RouteName } from './index.ts';

type Words = [de: string, en: string];
export const GROUPS = {
  parts: ['Bauteile und Revisionen', 'Parts and revisions'], find: ['Suchen und Filtern', 'Search and filters'], ebom: ['Stücklisten', 'Parts lists'], align: ['Abgleich mit der Konstruktion', 'Alignment with the design'], design: ['3D-Modelle', '3D models'],
  changes: ['Änderungen und Mitteilungen', 'Changes and notifications'], tables: ['Einlesen, Ausgeben, Dateien', 'Import, export, files'], setup: ['Einrichtung', 'Setup'], admin: ['Verwaltung', 'Administration'],
} satisfies Record<string, Words>;
export type Group = keyof typeof GROUPS;

/** Wofür eine Route da ist. Fehlt eine, lässt sich das Projekt nicht übersetzen. */
export const ABOUT: Record<RouteName, [Group, ...Words]> = {
  configGet: ['setup', 'Klassen, Attribute, Listen, Einheiten, Bereiche und die eigene Person', 'Classes, attributes, lists, units, areas and your own user'], mePatch: ['setup', 'Eigene Sprache und Einstellungen ändern', 'Change your own language and settings'], people: ['setup', 'Namen aller Personen', 'Names of all people'],
  uploadStart: ['tables', 'Hochladen einer Datei beginnen', 'Start uploading a file'], uploadFinish: ['tables', 'Hochladen abschließen', 'Finish an upload'], jobGet: ['tables', 'Stand und Ergebnis eines Auftrags', 'State and result of a job'],
  tableImport: ['tables', 'Excel oder CSV prüfen und einlesen', 'Check and import Excel or CSV'], exportStart: ['tables', 'Liste, Stückliste oder Vergleich als Datei ausgeben', 'Export a list, parts list or comparison as a file'],
  partCreate: ['parts', 'Bauteil anlegen', 'Create a part'], partGet: ['parts', 'Bauteil mit einer Revision lesen', 'Read a part with one revision'], partPatch: ['parts', 'Angaben am Bauteil ändern', 'Change values of a part'], partDelete: ['parts', 'Unbenutztes Bauteil löschen', 'Delete an unused part'],
  partMerge: ['parts', 'Zwei Bauteile zusammenführen', 'Merge two parts'], partReplace: ['parts', 'Bauteil in Stücklisten ersetzen', 'Replace a part in parts lists'], partHistory: ['parts', 'Verlauf eines Bauteils', 'History of a part'], duplicates: ['parts', 'Ähnliche Bauteile finden', 'Find similar parts'],
  namePreview: ['parts', 'Benennung nach der Regel der Klasse', 'Name according to the class rule'], revisionCreate: ['parts', 'Neue Revision anlegen', 'Create a new revision'], revisionPatch: ['parts', 'Angaben an einer Revision ändern', 'Change values of a revision'], revisionTransition: ['parts', 'Status einer Revision ändern', 'Change the state of a revision'],
  revisionCompare: ['parts', 'Zwei Revisionen vergleichen', 'Compare two revisions'], attachmentAdd: ['parts', 'Anhang hinzufügen', 'Add an attachment'], attachmentRemove: ['parts', 'Anhang entfernen', 'Remove an attachment'],
  bulkPreview: ['parts', 'Massenänderung vorbereiten', 'Prepare a bulk change'], bulkExecute: ['parts', 'Massenänderung ausführen', 'Execute a bulk change'], bulkUndo: ['parts', 'Massenänderung oder Einlesen zurücknehmen', 'Undo a bulk change or import'],
  partsQuery: ['find', 'Bauteile filtern, sortieren und zählen', 'Filter, sort and count parts'], partsRows: ['find', 'Zeilen zu bekannten Revisionen', 'Rows for known revisions'], partsMatch: ['find', 'Alle Treffer eines Filters', 'All matches of a filter'], partsValues: ['find', 'Ein Attribut für viele Revisionen', 'One attribute for many revisions'], suggest: ['find', 'Vorschläge beim Tippen', 'Suggestions while typing'],
  viewList: ['find', 'Gespeicherte Ansichten', 'Saved views'], viewSave: ['find', 'Ansicht speichern', 'Save a view'], viewDelete: ['find', 'Ansicht löschen', 'Delete a view'],
  ebomLines: ['ebom', 'Positionen einer Baugruppe', 'Items of an assembly'], ebomTree: ['ebom', 'Stückliste über alle Ebenen', 'Parts list across all levels'], ebomEdit: ['ebom', 'Positionen einer Baugruppe ändern', 'Change items of an assembly'], ebomEditMany: ['ebom', 'Mehrere Baugruppen auf einmal ändern', 'Change several assemblies at once'],
  ebomTotals: ['ebom', 'Mengenübersicht und Masse', 'Totals and mass'], whereUsed: ['ebom', 'Wo ein Bauteil verbaut ist', 'Where a part is used'], bomCompare: ['ebom', 'Zwei Stücklisten oder Modelle vergleichen', 'Compare two parts lists or models'], baselineCreate: ['ebom', 'Baseline festhalten', 'Create a baseline'], baselineList: ['ebom', 'Baselines eines Bauteils', 'Baselines of a part'],
  alignmentGet: ['align', 'Abweichungen einer Baugruppe', 'Differences of an assembly'], alignmentApply: ['align', 'Vorschläge übernehmen', 'Apply proposals'], alignmentTree: ['align', 'Abweichungen über alle Ebenen', 'Differences across all levels'], alignmentTreeApply: ['align', 'Vorschläge über alle Ebenen übernehmen', 'Apply proposals across all levels'], alignmentException: ['align', 'Abweichung begründen', 'Give a reason for a difference'],
  designCreate: ['design', 'Modell ohne Datei anlegen', 'Create a model without a file'], designList: ['design', 'Modelle suchen', 'Find models'], designGet: ['design', 'Modell lesen', 'Read a model'], designEdit: ['design', 'Aufbau eines Modells ändern', 'Change the structure of a model'], designParts: ['design', 'Modell mit Bauteilen verbinden', 'Link a model to parts'],
  importStart: ['design', '3D-Datei einlesen', 'Import a 3D file'], importReport: ['design', 'Bericht zu einer eingelesenen 3D-Datei', 'Report on an imported 3D file'], importConfirm: ['design', 'Eingelesene 3D-Datei übernehmen', 'Accept an imported 3D file'], scene: ['design', 'Szene für die 3D-Ansicht', 'Scene for the 3D view'], features: ['design', 'Merkmale zum genauen Messen', 'Features for exact measuring'], designReserve: ['design', 'Modell reservieren', 'Reserve a model'],
  changeList: ['changes', 'Änderungen suchen', 'Find changes'], changeCreate: ['changes', 'Änderung anlegen', 'Create a change'], changeGet: ['changes', 'Änderung lesen', 'Read a change'], changePatch: ['changes', 'Änderung bearbeiten', 'Edit a change'], changeTransition: ['changes', 'Änderung prüfen, freigeben oder abbrechen', 'Review, release or cancel a change'], changeImpact: ['changes', 'Was eine Änderung betrifft', 'What a change affects'],
  commentList: ['changes', 'Kommentare zu einem Bauteil', 'Comments on a part'], commentCreate: ['changes', 'Kommentar schreiben', 'Write a comment'], commentResolve: ['changes', 'Kommentar erledigen', 'Resolve a comment'], notificationList: ['changes', 'Eigene Mitteilungen', 'Your notifications'], notificationRead: ['changes', 'Mitteilungen als gelesen kennzeichnen', 'Mark notifications as read'], subscribe: ['changes', 'Bauteil beobachten', 'Watch a part'], workList: ['changes', 'Eigene offene Arbeit', 'Your open work'],
  draftGet: ['admin', 'Entwurf der Konfiguration lesen', 'Read the configuration draft'], draftPut: ['admin', 'Entwurf speichern', 'Save the draft'], draftDiscard: ['admin', 'Entwurf verwerfen', 'Discard the draft'], draftCheck: ['admin', 'Probelauf des Entwurfs', 'Dry run of the draft'], draftPublish: ['admin', 'Entwurf veröffentlichen', 'Publish the draft'], configReleases: ['admin', 'Veröffentlichte Stände', 'Published versions'], configRestore: ['admin', 'Früheren Stand in den Entwurf holen', 'Load an earlier version into the draft'],
  webhookList: ['admin', 'Webhooks', 'Webhooks'], webhookSave: ['admin', 'Webhook anlegen oder ändern', 'Create or change a webhook'], webhookDelete: ['admin', 'Webhook löschen', 'Delete a webhook'], webhookTest: ['admin', 'Probemeldung verschicken', 'Send a test message'],
  userList: ['admin', 'Personen mit ihren Rollen', 'People and their roles'], userCreate: ['admin', 'Person anlegen', 'Create a person'], userSave: ['admin', 'Rollen einer Person ändern', 'Change the roles of a person'], roleSave: ['admin', 'Rechte einer Rolle ändern', 'Change the permissions of a role'], areaSave: ['admin', 'Bereich anlegen oder ändern', 'Create or change an area'],
  userInvite: ['admin', 'Link zum Festlegen des Kennworts erstellen', 'Create a link to set the password'],
  tokenList: ['admin', 'Zugänge für andere Programme', 'Access tokens for other programs'], tokenCreate: ['admin', 'Zugang für ein Programm anlegen', 'Create an access token'], tokenRevoke: ['admin', 'Zugang sperren', 'Revoke an access token'], auditList: ['admin', 'Protokoll lesen', 'Read the audit log'], auditCheck: ['admin', 'Protokoll auf Lücken prüfen', 'Check the audit log for gaps'], systemStatus: ['admin', 'Zustand des Systems', 'State of the system'],
};

export const NEEDS: Record<Permission, Words> = {
  read: ['Lesen', 'Read'], 'part.edit': ['Bauteile bearbeiten', 'Edit parts'], 'design.edit': ['Modelle bearbeiten', 'Edit models'], 'ebom.edit': ['Stücklisten bearbeiten', 'Edit parts lists'], 'change.edit': ['Änderungen bearbeiten', 'Edit changes'],
  comment: ['Kommentieren', 'Comment'], 'revision.submit': ['Revisionen zur Prüfung geben', 'Submit revisions'], 'revision.release': ['Revisionen freigeben', 'Release revisions'], 'change.approve': ['Änderungen freigeben', 'Approve changes'],
  'config.manage': ['Konfiguration verwalten', 'Manage the configuration'], 'user.manage': ['Personen und Rollen verwalten', 'Manage people and roles'], 'system.operate': ['System betreiben', 'Operate the system'],
};

type Json = { [key: string]: unknown };
const plain = (schema: unknown): Json => JSON.parse(JSON.stringify(schema)) as Json;
/** Mehrfach verwendete Teile des Vertrags stehen einmal unter ihrem Namen in `components.schemas` */
function library(named: Record<string, unknown>) {
  const byText = new Map<string, string>(), schemas: Json = {};
  for (const [name, value] of Object.entries(named)) if (/^[A-Z]/.test(name) && typeof value === 'object' && value !== null) { const text = JSON.stringify(value); if (/^\{.*"(properties|anyOf|items|const|allOf)"/.test(text) && text.length > 120 && !byText.has(text)) byText.set(text, name); }
  const walk = (value: unknown, top = false): unknown => {
    if (Array.isArray(value)) return value.map(v => walk(v));
    if (typeof value !== 'object' || value === null) return value;
    const name = top ? undefined : byText.get(JSON.stringify(value));
    if (name) { if (!schemas[name]) { schemas[name] = {}; schemas[name] = walk(value, true); } return { $ref: `#/components/schemas/${name}` }; }
    // Feste Folgen schreibt OpenAPI 3.1 als `prefixItems`, TypeBox noch nach altem JSON Schema
    if ('items' in value && Array.isArray(value.items)) { const { items, additionalItems: _, ...rest } = value as Json; return { ...rest, prefixItems: walk(items) }; }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)]));
  };
  return { schemas, ref: (schema: unknown) => walk(plain(schema)) };
}
const filled = (schema: { properties?: object }) => Object.keys(schema.properties ?? {}).length > 0;

/** Was die Fehler in `ERRORS` zeigen */
const FAILED: Record<string, Words> = {
  validation: ['Ein Wert passt nicht, `fields` nennt die Angabe', 'A value does not fit, `fields` names it'], conflict: ['Jemand anders war schneller, `current` ist der jetzige Stand', 'Someone else was faster, `current` is the current state'], checks_failed: ['Vorher fehlt noch etwas, `current` zählt es auf', 'Something is still missing, `current` lists it'],
  not_found: ['Gibt es nicht oder ist gesperrt', 'Does not exist or is locked'], forbidden: ['Das Recht fehlt', 'The permission is missing'], unauthenticated: ['Der Zugangsschlüssel fehlt oder gilt nicht mehr', 'The access token is missing or no longer valid'], too_many: ['Zu viele Aufrufe, `Retry-After` nennt die Wartezeit in Sekunden', 'Too many calls, `Retry-After` gives the seconds to wait'],
};
const INTRO: Words = [
  `Anfragen und Antworten sind JSON in UTF-8. Zahlen haben einen Punkt als Dezimalzeichen, ein Tag steht als \`2027-01-31\`, ein Zeitpunkt in UTC.

**Anmelden:** Ein Programm schickt seinen Zugangsschlüssel als \`Authorization: Bearer plmt_…\`. Schlüssel vergibt die Verwaltung unter „Personen und Rechte“. Ein Programm darf, was die gewählte Person darf, aber nie freigeben. Das Recht steht bei jedem Aufruf.

**Ändern:** Wer ändert, gibt die gelesene \`version\` mit. Hat inzwischen jemand anderes geändert, kommt \`conflict\` mit dem jetzigen Stand. Schreibende Aufrufe sind mit \`X-Request-Id\` gefahrlos wiederholbar.

**Fehler** haben immer dieselbe Form (\`Problem\`) mit einer Meldung auf Deutsch und Englisch.

**Beispiele:** Alle Beispiele stammen aus einem durchgehenden Ablauf am erfundenen Stirnradgetriebe SG-200. Nummern und Schlüssel sind auf deinem System andere.`,
  `Requests and responses are JSON in UTF-8. Numbers use a point as decimal sign, a day looks like \`2027-01-31\`, a point in time is in UTC.

**Signing in:** A program sends its access token as \`Authorization: Bearer plmt_…\`. Administration creates tokens under “People and permissions”. A program may do what the chosen person may do, but it can never release anything. Every call names its permission.

**Changing:** To change something, send the \`version\` you read. If someone else changed it meanwhile, you get \`conflict\` with the current state. Writing calls can be repeated safely with \`X-Request-Id\`.

**Errors** always have the same form (\`Problem\`) with a message in German and English.

**Examples:** All examples come from one continuous run on the invented gear unit SG-200. Ids and keys differ on your system.`,
];

/** Beschreibung nach OpenAPI 3.1, unter /api/openapi.json abrufbar. Die Beispiele kommen von außen, damit die Oberfläche sie nicht mitlädt. */
export function openApi(named: Record<string, unknown>, locale: 'de' | 'en' = 'de', { calls, errors }: { calls?: Record<RouteName, Example>; errors?: Record<string, Problem> } = {}): Json {
  const say = (w: readonly string[]) => w[locale === 'de' ? 0 : 1]!, lib = library(named), paths: Record<string, Json> = {}, failed = { default: { $ref: '#/components/responses/Problem' } };
  const add = (path: string, method: string, operation: Json) => { (paths[path.replace(/:(\w+)/g, '{$1}')] ??= {})[method.toLowerCase()] = operation; };
  const inside = (where: 'path' | 'query', schema: { properties?: Record<string, unknown>; required?: string[] }, given?: Record<string, unknown>) => Object.entries(schema.properties ?? {}).map(([name, s]) => ({ name, in: where, required: where === 'path' || (schema.required ?? []).includes(name), schema: lib.ref(s), ...(given?.[name] !== undefined && { example: given[name] }) }));
  const shown = (value: unknown, note?: string) => value === undefined ? {} : { examples: { [locale === 'de' ? 'beispiel' : 'example']: { summary: say(['Getriebe SG-200', 'Gear unit SG-200']), ...(note && { description: note }), value } } };
  const cut = say(['Lange Listen sind hier auf die ersten Einträge gekürzt.', 'Long lists are shortened to their first entries here.']), whole = say(['Hier gekürzt. Wirklich senden musst du immer den vollständigen Stand aus `draftGet`, sonst fehlt danach der Rest.', 'Shortened here. Always send the complete state from `draftGet`, otherwise the rest is missing afterwards.']);
  for (const [name, r] of Object.entries(routes) as [RouteName, (typeof routes)[RouteName]][]) {
    const [group, ...about] = ABOUT[name], write = r.method !== 'GET', example = calls?.[name];
    add(r.path, r.method, {
      operationId: name, summary: say(about), tags: [say(GROUPS[group])], description: `${locale === 'de' ? 'Recht' : 'Permission'}: ${say(NEEDS[r.needs])} (${r.needs})`,
      parameters: [...inside('path', r.params, example?.params), ...inside('query', r.query, example?.query), ...(write ? [{ $ref: '#/components/parameters/RequestId' }] : [])],
      ...(write && { requestBody: { required: filled(r.body), content: { 'application/json': { schema: lib.ref(r.body), ...shown(example?.body, name === 'draftPut' ? whole : undefined) } } } }),
      responses: { 200: { description: 'OK', content: { 'application/json': { schema: lib.ref(r.res), ...shown(example?.response, example?.shortened && cut) } } }, ...failed },
    });
  }
  const files = say(GROUPS.tables), text = (name: string, where: string, schema: Json) => ({ name, in: where, required: where === 'path', schema }), raw = { schema: { type: 'string', format: 'binary' } };
  add('/api/uploads/:upload/:nr', 'PUT', { operationId: 'uploadChunk', summary: say(['Einen Teil der Datei senden, Nummern ab 0', 'Send one part of the file, numbered from 0']), tags: [files], parameters: [text('upload', 'path', { type: 'string' }), text('nr', 'path', { type: 'integer', minimum: 0 })], requestBody: { required: true, content: { 'application/octet-stream': raw } }, responses: { 204: { description: 'OK' }, ...failed } });
  add('/api/files/:sha256', 'GET', { operationId: 'fileGet', summary: say(['Datei herunterladen', 'Download a file']), tags: [files], parameters: [text('sha256', 'path', { type: 'string' }), text('name', 'query', { type: 'string' })], responses: { 200: { description: 'OK', content: { 'application/octet-stream': raw } }, ...failed } });
  add('/api/events', 'GET', {
    operationId: 'liveEvents', summary: say(['Live-Meldungen empfangen', 'Receive live messages']), tags: [say(GROUPS.changes)], description: say(['Bleibt offen und schickt Server-Sent Events. Jede Zeile `data:` enthält ein `LiveEvent`. Nach `resync` oder einem Abbruch die eigenen Daten neu lesen.', 'Stays open and sends Server-Sent Events. Each `data:` line contains a `LiveEvent`. After `resync` or a lost connection, read your data again.']), parameters: [],
    responses: { 200: { description: 'OK', content: { 'text/event-stream': { schema: { type: 'string', contentMediaType: 'application/json', contentSchema: lib.ref(LiveEvent) }, ...shown('data: {"type":"parts","partIds":[22],"indexVersion":7}\n\n') } } }, ...failed },
  });
  const message = { webhookId: 1, events: [{ id: 412, event: 'revision.state', at: '2027-01-04T09:30:00.000Z', action: 'submitted', object: { type: 'revision', id: '65' }, part: { id: 39, number: '101000' } }] };
  return {
    openapi: '3.1.0', info: { title: 'PLM', version: '1', description: say(INTRO) },
    servers: [{ url: '/', description: say(['Das System, von dem diese Datei kommt', 'The system this file comes from']) }, { url: 'https://{host}', description: say(['Adresse deines Systems', 'Address of your system']), variables: { host: { default: 'plm.example.com' } } }], security: [{ token: [] }],
    tags: Object.values(GROUPS).map(g => ({ name: say(g) })), paths,
    components: { parameters: { RequestId: { name: 'X-Request-Id', in: 'header', required: false, description: say(['Eigene UUID je Änderung. Kommt sie noch einmal, gibt es die erste Antwort wieder und nichts geschieht doppelt.', 'Your own UUID per change. Sent again, it returns the first answer and nothing happens twice.']), schema: { type: 'string', format: 'uuid' }, example: '5f0c2a1e-7b64-4d0e-9a53-2f1d8c6b7e90' } },
      responses: { Problem: { description: say(['Fehler mit verständlicher Meldung', 'Error with a readable message']), content: { 'application/json': { schema: lib.ref(Problem), ...(errors && { examples: Object.fromEntries(Object.entries(errors).map(([code, value]) => [code, { summary: `${value.status} ${say(FAILED[code] ?? [code, code])}`, value }])) }) } } } },
      securitySchemes: { token: { type: 'http', scheme: 'bearer', description: say(['Zugangsschlüssel für ein Programm, beginnt mit `plmt_`', 'Access token for a program, starts with `plmt_`']) } }, schemas: lib.schemas },
    webhooks: { event: { post: { operationId: 'webhookEvent', summary: say(['Meldung an deine Adresse. `X-PLM-Signature: t=<Sekunden>,v1=<HMAC-SHA256 über "t.Inhalt" mit dem geheimen Schlüssel>`', 'Message to your address. `X-PLM-Signature: t=<seconds>,v1=<HMAC-SHA256 over "t.body" with the secret>`']), requestBody: { content: { 'application/json': { schema: { type: 'object', required: ['webhookId', 'events'], properties: { webhookId: { type: 'integer' }, test: { type: 'boolean' }, events: { type: 'array', maxItems: 200, items: { type: 'object', required: ['id', 'event', 'at', 'action', 'object'], properties: { id: { type: 'integer' }, event: lib.ref(WebhookEvent), at: { type: 'string', format: 'date-time' }, action: { type: 'string' }, object: { type: 'object', properties: { type: { type: 'string' }, id: { type: 'string' } } }, part: { type: 'object', properties: { id: { type: 'integer' }, number: { type: 'string' } } }, changeId: { type: 'integer' } } } } } }, ...shown(message) } } }, responses: { '2XX': { description: 'OK' } } } } },
  };
}
