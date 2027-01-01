// Vorschauseite: jeder Baustein in jedem Zustand. Sie dient zum Nachschauen beim Bauen und ist die Grundlage der Tests in e2e/bausteine.spec.ts.
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { AttrValue } from '@plm/contracts';
import * as ui from '../index.tsx';
import { bigTree, CONFIG, REFERENCES, screw, STATE_NAMES, SUPPLIERS, TYPES, type Screw } from './sample.ts';
import './gallery.css';

const { Button, Field, Icon, IconButton, Table } = ui;
const Part = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => <section id={id} aria-label={title}><h2>{title}</h2>{children}</section>;
const COLORS = ['bg', 'soft', 'stage', 'line', 'edge', 'dim', 'ink', 'blue', 'link', 'sel', 'green', 'greensoft', 'amber', 'ambersoft', 'red', 'redsoft'];

function Buttons() {
  return <Part id="knoepfe" title="Knöpfe und Menü">
    <div className="set"><Button kind="main">Neues Bauteil</Button><Button>Vergleichen</Button><Button icon="save">Ansicht speichern</Button><Button kind="plain">11 weitere</Button><Button kind="danger" icon="trash">Entwurf verwerfen</Button><Button small>Klein</Button><Button aria-pressed>Eingeschaltet</Button></div>
    <h3>Gesperrt und beschäftigt</h3><div className="set"><Button kind="main" disabled>Neues Bauteil</Button><Button disabled>Vergleichen</Button><Button busy>Wird gespeichert</Button><Button kind="main" busy>Wird veröffentlicht</Button></div>
    <h3>Nur Zeichen, Menü und Fenster am Knopf</h3><div className="set"><IconButton icon="edit" name="Bearbeiten" /><IconButton icon="eye" name="Ausblenden" aria-pressed /><IconButton icon="copy" name="Kopieren" disabled />
      <ui.Menu label="Aktionen" items={[{ key: 'neu', label: 'Neue Revision', icon: 'plus', hint: 'N', run() {} }, { key: 'kopie', label: 'Kopie anlegen', icon: 'copy', run() {} }, { key: 'pdf', label: 'Als PDF ausgeben', icon: 'download', disabled: true, run() {} }, null, { key: 'weg', label: 'Zurückziehen', icon: 'trash', danger: true, run() {} }]} /><ui.Menu items={[{ key: 'a', label: 'Umbenennen', run() {} }, { key: 'b', label: 'Teilen', run() {} }]} />
      <ui.Popover label="Ansicht speichern" button={f => <Button icon="save" {...f.trigger}>Ansicht speichern</Button>}>{close => <form className="row" onSubmit={e => { e.preventDefault(); close(); }}><input className="field" data-first aria-label="Name der Ansicht" defaultValue="Schrauben M8" /><Button kind="main" type="submit">Speichern</Button></form>}</ui.Popover></div>
  </Part>;
}

function Marks() {
  const [chips, setChips] = useState(['Zylinderschraube', 'M8', 'Länge 30 bis 60 mm']);
  return <Part id="kennzeichen" title="Status, Kennzeichen und Hinweise">
    <div className="set">{Object.entries(STATE_NAMES).map(([k, v]) => <ui.State key={k} state={k}>{v}</ui.State>)}</div>
    <h3>Kennzeichen</h3><div className="set"><ui.Badge>geerbt</ui.Badge><ui.Badge tone="info">B: 28 mm</ui.Badge><ui.Badge tone="good">neu</ui.Badge><ui.Badge tone="warn">2 offen</ui.Badge><ui.Badge tone="bad">Fehler</ui.Badge><span className="count">12</span><span className="count urgent">4</span><ui.Key>Strg K</ui.Key></div>
    <h3>Gesetzte Filter</h3><div className="set">{chips.map(c => <ui.Chip key={c} onRemove={() => setChips(chips.filter(x => x !== c))}>{c}</ui.Chip>)}<ui.Chip>Verzinkt</ui.Chip></div>
    <h3>Hinweise</h3><div className="fields"><ui.Notice>2 Angaben fehlen für die Freigabe</ui.Notice><ui.Notice kind="bad" action={<Button small>Erneut versuchen</Button>}>Speichern fehlgeschlagen</ui.Notice><ui.Notice kind="good">Alle 34 Prüfungen bestanden</ui.Notice><ui.Notice kind="calm">Zum Hochladen brauchst du ein Schreibrecht.</ui.Notice></div>
    <h3>Fortschritt, Laden und leere Ansicht</h3><div className="fields"><ui.Meter share={.42} label="Gehäuse.step wird übertragen" /><div className="stage"><ui.Loading>Lädt</ui.Loading></div><div className="stage"><ui.Empty icon="find" title="Keine Bauteile gefunden"><p>Entferne einen Filter oder ändere den Suchtext.</p><Button>Alle Filter löschen</Button></ui.Empty></div><div className="stage"><ui.Empty icon="warn" title="Das hat nicht geklappt"><p>Der Server antwortet gerade nicht.</p><Button>Erneut versuchen</Button></ui.Empty></div></div>
  </Part>;
}

function Types() {
  const [values, setValues] = useState<Record<string, AttrValue | null>>(() => Object.fromEntries(TYPES.map(t => [t.def.key, t.value]))), set = (key: string) => (v: AttrValue | null) => setValues(old => ({ ...old, [key]: v }));
  const all = (more: (key: string) => Partial<ui.AttributeFieldProps>) => <div className="fields">{TYPES.map(({ def }) => <ui.AttributeField key={def.key} config={CONFIG} def={def} references={REFERENCES} value={values[def.key] ?? null} onChange={set(def.key)} {...more(def.key)} />)}</div>;
  return <>
    <Part id="attribute" title="Eingaben für alle zwölf Attributtypen">{all(k => ({ required: k === 'breite' }))}<output className="hide" data-testid="werte">{JSON.stringify(values)}</output></Part>
    <Part id="attribute-leer" title="Dieselben Eingaben, es fehlt noch etwas">{all(() => ({ value: null, missing: true, onChange() {} }))}</Part>
    <Part id="attribute-fehler" title="Mit Fehler">{all(() => ({ error: 'Dieser Wert passt hier nicht.', onChange() {} }))}</Part>
    <Part id="attribute-gesperrt" title="Freigegeben und damit gesperrt">{all(() => ({ readOnly: true }))}</Part>
    <Part id="attribute-datenblatt" title="Im Datenblatt: Beschriftung links, Rahmen erst beim Anfassen">{all(k => ({ side: true, quiet: true, ...(k === 'breite' && { was: '28 mm' }), ...(k === 'pruefvorschrift' && { value: null, missing: true }) }))}</Part>
  </>;
}

function Inputs() {
  const [supplier, setSupplier] = useState<string | null>('l4'), [text, setText] = useState(''), [mode, setMode] = useState('latest'), [on, setOn] = useState(true), [range, setRange] = useState<ui.RangeValue | null>({ min: 30, max: 60 });
  return <Part id="eingaben" title="Weitere Eingaben"><div className="fields">
    <Field label="Lieferant (340 Einträge)" hint="Tippen sucht in Name und Ort."><ui.Select options={SUPPLIERS} value={supplier} onChange={setSupplier} /></Field><Field label="Grund" required error={text ? undefined : 'Ein Grund ist nötig.'}><ui.TextInput value={text} onChange={setText} placeholder="Warum entsteht diese Revision?" /></Field>
    <div><h3>Ansicht</h3><ui.Segments label="Ansicht" value={mode} onChange={setMode} options={[{ value: 'latest', label: 'Neueste' }, { value: 'released', label: 'Freigegeben' }, { value: 'as_released', label: 'Wie freigegeben' }]} /></div>
    <div><ui.Switch checked={on} onChange={setOn}>Als Filter mit Trefferzahlen</ui.Switch><ui.Switch checked={false} onChange={() => {}}>Nach Freigabe änderbar</ui.Switch><ui.Switch checked disabled onChange={() => {}}>Gesperrt</ui.Switch></div>
    <div><ui.Checkbox checked={on} onChange={setOn}>Zylinderschraube</ui.Checkbox><ui.Checkbox checked={false} mixed onChange={() => {}}>Teilweise</ui.Checkbox><ui.Checkbox checked={false} disabled onChange={() => {}}>Gesperrt</ui.Checkbox></div>
    <div><h3>Länge</h3><ui.HistogramRange label="Länge" unit="mm" min={0} max={120} bars={[1, 3, 5, 8, 14, 22, 34, 31, 28, 24, 17, 11, 8, 6, 4, 3, 2, 2]} value={range} onChange={setRange} /></div>
  </div></Part>;
}

const COLUMNS: ui.Column<number>[] = [
  { key: 'number', title: 'Nummer', width: 74, fixed: true, render: i => <span className="num">{screw(i).number}</span> }, { key: 'name', title: 'Benennung', width: 220, grow: 1, fixed: true, render: i => <span className="cut strong">{screw(i).name}</span> },
  { key: 'revision', title: 'Revision', short: 'Rev.', width: 44, render: i => screw(i).revision }, { key: 'state', title: 'Status', width: 120, render: i => <ui.State state={screw(i).state}>{STATE_NAMES[screw(i).state]}</ui.State> },
  { key: 'coating', title: 'Beschichtung', width: 104, render: i => screw(i).coating }, { key: 'length', title: 'Länge', width: 74, end: true, render: i => `${screw(i).length} mm` }, { key: 'mass', title: 'Masse', width: 84, end: true, render: i => `${ui.writeNumber(screw(i).mass, 'de')} kg` },
];
const SIZE = 50_000;
function Tables() {
  const [shown, setShown] = useState(['revision', 'state', 'coating', 'length']), [sort, setSort] = useState<ui.Sort | null>(null), [keys, setKeys] = useState<ReadonlySet<ui.RowKey>>(new Set([1, 2])), [opened, setOpened] = useState(''), toasts = ui.useToasts();
  const columns = useMemo(() => [...COLUMNS.filter(c => c.fixed), ...shown.map(k => COLUMNS.find(c => c.key === k)!)], [shown]);
  const order = useMemo(() => { const out = Int32Array.from({ length: SIZE }, (_, i) => i); if (sort) { const by = Array.from(out, i => screw(i)[sort.key as keyof Screw]), sign = sort.dir === 'desc' ? -1 : 1; out.sort((a, b) => by[a]! < by[b]! ? -sign : by[a]! > by[b]! ? sign : a - b); } return out; }, [sort]);
  const row = useCallback((i: number) => order[i], [order]);
  return <Part id="tabelle" title="Tabelle mit 50.000 Zeilen"><div className="stage" style={{ height: 460 }}>
    <div className="toolbar"><strong className="grow">50.000 Bauteile {opened && <span className="dim">Geöffnet: {opened}</span>}</strong><ui.ColumnPicker all={COLUMNS} shown={shown} onChange={setShown} onReset={() => setShown(['revision', 'state', 'coating', 'length'])} /></div>
    <Table label="Schrauben" count={SIZE} row={row} rowKey={row} columns={columns} sort={sort} onSort={setSort} select={{ keys, onChange: setKeys }} onOpen={i => setOpened(screw(order[i]!).number)} />
    {keys.size > 0 && <ui.ActionBar title={`${keys.size.toLocaleString('de')} ausgewählt`}><Button onClick={() => { const old = keys; setKeys(new Set()); toasts.show({ text: `${old.size} Bauteile geändert`, undo: () => setKeys(old) }); }}>Attribut setzen</Button><Button>Vergleichen</Button></ui.ActionBar>}
  </div>
  <h3>Noch nicht geladene Zeilen</h3><div className="stage" style={{ height: 150 }}><Table label="Lädt noch" count={3} row={i => i === 0 ? 0 : undefined} columns={COLUMNS.slice(0, 4)} /></div></Part>;
}

const TREE_COLUMNS: ui.Column<number>[] = [{ key: 'position', title: 'Position', short: 'Pos.', width: 52, render: n => <span className="num dim">{(n % 40 + 1) * 10}</span> }, { key: 'name', title: 'Benennung', width: 340, grow: 1, render: n => <span className="strong">{screw(n).name}</span> }, { key: 'state', title: 'Status', width: 120, render: n => <ui.State state={screw(n).state}>{STATE_NAMES[screw(n).state]}</ui.State> }, { key: 'quantity', title: 'Menge', width: 80, end: true, render: n => `${n % 8 + 1} Stk` }];
function Trees() {
  const data = useMemo(() => bigTree(SIZE), []), [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
  const rows = useMemo(() => { const out: number[] = []; let below = 0; for (let n = 0; n < SIZE; n++) { if (below && data.level[n]! > below) continue; below = closed.has(n) ? data.level[n]! : 0; out.push(n); } return out; }, [data, closed]);
  const toggle = (i: number) => setClosed(old => { const next = new Set(old), n = rows[i]!; if (!next.delete(n)) next.add(n); return next; });
  return <Part id="baum" title="Baum mit 50.000 Zeilen"><div className="stage" style={{ height: 420 }}><Table label="Stückliste" count={rows.length} row={i => rows[i]} rowKey={i => rows[i]} columns={TREE_COLUMNS} tree={{ column: 'name', level: i => data.level[rows[i]!]!, open: i => data.children[rows[i]!] ? !closed.has(rows[i]!) : undefined, toggle }} /></div><h3>Zeilen verschieben, mit der Maus oder Alt und Pfeiltasten</h3><Sortable /></Part>;
}

function Layers() {
  const [open, setOpen] = useState<'dialog' | 'sheet' | null>(null), [tab, setTab] = useState('abgleich'), [reason, setReason] = useState(''), toasts = ui.useToasts(), close = () => setOpen(null);
  return <Part id="fenster" title="Dialog, Seitenblatt, Reiter, Rückgängig und Spalten">
    <div className="set"><Button onClick={() => setOpen('dialog')}>Dialog öffnen</Button><Button onClick={() => setOpen('sheet')}>Seitenblatt öffnen</Button><Button icon="check" onClick={() => toasts.show({ text: 'Menge in Position 40 von 6 auf 8 geändert', undo() {} })}>Mit Rückgängig</Button><Button icon="warn" onClick={() => toasts.show({ text: 'Zurücknehmen scheitert hier immer', undo() { throw new Error('Absicht'); } })}>Rückgängig scheitert</Button></div>
    <ui.Dialog open={open === 'dialog'} onClose={close} title="Neue Revision" footer={<><Button onClick={close}>Abbrechen</Button><Button kind="main" disabled={!reason} onClick={close}>Revision anlegen</Button></>}><Field label="Grund" required><ui.TextInput value={reason} onChange={setReason} /></Field><br /><Field label="Lieferant"><ui.Select options={SUPPLIERS} value={null} onChange={() => {}} /></Field></ui.Dialog>
    <ui.Dialog open={open === 'sheet'} kind="sheet" onClose={close} title="Zylinderschraube ISO 4762 M5×16" footer={<Button kind="main" onClick={close}>Fertig</Button>}><p>Das Seitenblatt zeigt Einzelheiten, ohne die Liste zu verlassen.</p></ui.Dialog>
    <h3>Reiter</h3><div className="stage"><ui.Tabs label="Struktur" value={tab} onChange={setTab} tabs={[{ value: 'design', label: 'Design-BOM' }, { value: 'ebom', label: 'EBOM', count: 77 }, { value: 'abgleich', label: 'Abgleich', count: 4, urgent: true }]}><p className="pad">Inhalt: {tab}</p></ui.Tabs></div>
    <h3>Spalten mit verschiebbarer Grenze</h3><div className="stage" style={{ height: 200 }}><ui.Split id="bausteine" left={{ label: 'Struktur', size: 260, min: 160, max: 420, content: <p className="pad">Struktur</p> }} right={{ label: 'Angaben', size: 240, min: 160, max: 400, content: <p className="pad">Angaben</p> }}><p className="pad">3D-Modell</p></ui.Split></div>
    <h3>Leiste am unteren Rand</h3><div className="stage"><ui.ActionBar title="Entwurf mit 2 Änderungen" hint="Probelauf: 1.840 Teile geprüft, keine Fehler"><Button>Betroffene ansehen</Button><Button kind="main">Veröffentlichen</Button></ui.ActionBar></div>
  </Part>;
}

export default function Gallery() {
  return <div className="gallery"><h1>Bausteine</h1><p className="dim">Jeder Baustein der Oberfläche in seinen Zuständen, mit erfundenen Daten.</p>
    <Part id="farben" title="Farben und Zeichen"><div className="colors">{COLORS.map(c => <div key={c}><i style={{ background: `var(--${c})` }} />{c}</div>)}</div><h3>Zeichen</h3><div className="icons">{ui.ICON_NAMES.map(n => <span key={n}><Icon name={n} />{n}</span>)}</div></Part>
    <Buttons /><Marks /><Types /><Inputs /><Tables /><Trees /><Layers />
  </div>;
}

const STEP_COLUMNS: ui.Column<string>[] = [{ key: 'step', title: 'Arbeitsschritt', width: 200, grow: 1, render: r => <span className="strong">{r}</span> }];
function Sortable() {
  const [rows, setRows] = useState(['Gehäuse reinigen', 'Lager aufpressen', 'Welle einsetzen', 'Deckel verschrauben']), [active, setActive] = useState(0);
  const put = (from: number, to: number) => { if (to < 0 || to >= rows.length || from === to) return; const next = [...rows]; next.splice(to, 0, ...next.splice(from, 1)); setRows(next); setActive(to); };
  return <div className="stage" style={{ height: 180 }} onKeyDown={e => { if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); put(active, active + (e.key === 'ArrowUp' ? -1 : 1)); } }}><Table label="Arbeitsschritte" count={rows.length} row={i => rows[i]} rowKey={i => rows[i]} columns={STEP_COLUMNS} active={active} onActive={setActive} move={{ can: () => true, over: (_a, _b, zone) => zone !== 'into', drop: (a, b, zone) => { const to = zone === 'after' ? b + 1 : b; put(a, to > a ? to - 1 : to); } }} /></div>;
}
