// Rechte Spalte: alles zum gewählten Teil, mit Bearbeiten der Position
import { useMemo, useState, type ReactNode } from 'react';
import type { AttrValue, DesignRow, EbomLine, EbomOp, PartRow } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { AttributeField, Button, Field, Icon, IconButton, NumberInput, Select, State, Switch, TextInput } from '@plm/ui';
import { showCount, showValue } from '../../format.ts';
import { Link, useCall, useSession } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { AlignDetail, entryKey, useEntries } from './align.tsx';
import { stateOf, useDesign, useDesignLock } from './design.tsx';
import { useLines } from './ebom.tsx';
import { reorder } from './lines.ts';
import { DesignPicker, PartPicker } from './pickers.tsx';
import { useWords } from './words.ts';
import { UsageMark } from '../parts/mark.tsx';
import { useWorkspace } from './workspace.ts';

/** Auswahl eines Ersatzes: mit Überschrift, damit sie sich von anderen Auswahlfeldern daneben unterscheidet, und mit Ausweg. */
function Swapping({ title, stop, children }: { title: string; stop: () => void; children: ReactNode }) {
  const { t } = useSession();
  return <div className="swapping" role="group" aria-label={title}><div className="row"><b className="grow">{title}</b><Button small kind="plain" onClick={stop}>{t('cancel')}</Button></div>{children}</div>;
}
export function Details() {
  const { config, label, locale, t } = useSession(), w = useWords(), ws = useWorkspace(), { selection, tree, scene, detail, tab, alignment } = ws, { nodes: N, parts: P } = tree, { open, known } = useEntries(alignment?.items);
  const entry = selection.row === undefined ? undefined : [...open, ...known].find(e => entryKey(e.item, e.row) === selection.row), place = selection.scene[0], slot = selection.ebom >= 0 ? N.part[selection.ebom]! : -1;
  const row = entry ? entry.row.designPart ?? entry.row.ebomPart : undefined;
  const partId = row ? row.id : slot >= 0 ? P.id[slot]! : place !== undefined ? scene?.nodes.partId[place] ?? undefined : detail.part.id, revision = row ? row.revisionId : slot >= 0 ? P.revisionId[slot] : place !== undefined ? scene?.nodes.revisionId[place] ?? undefined : detail.revision.id;
  const secret = row?.hidden || (slot >= 0 && P.hidden.includes(slot)) || (!entry && slot < 0 && place !== undefined && !scene?.nodes.name[place]);
  const part = useCall('part', 'partGet', { id: partId ?? 0, ...(revision && { revision }), body: {} }, { enabled: partId !== undefined && !secret }), root = selection.ebom < 0 && place === undefined && !entry;
  if (secret) return <div className="detail"><h2>{t('parts.hidden')}</h2><p className="dim">{w('detail.secret')}</p></div>;
  const p = part.data?.part, r = part.data?.revision, states = new Map<string, string>(config.states.map(s => [s.key, label(s.label)])), attrs = p && r ? { ...p.attrs, ...r.attrs } : {}, values = p ? entriesOf(config, p.classKey).filter(e => attrs[e.def.key] !== undefined && e.def.dataType !== 'longtext').slice(0, 8) : [];
  return <div className="detail">
    {partId === undefined ? <h2>{place !== undefined && scene?.nodes.name[place]}</h2> : !p || !r ? <Waiting error={part.error} retry={part.refetch} /> : <div>
      <p className="row dim"><span className="num">{p.number}</span><span>{t('sheet.revision', { code: r.code })}</span><State state={r.state}>{states.get(r.state)}</State></p><h2>{r.names[locale] ?? r.name}</h2><UsageMark usage={p.usage} /></div>}
    {entry && <AlignDetail key={entryKey(entry.item, entry.row)} entry={entry} all={open} />}
    {root && <Summary />}
    {!entry && tab !== 'design' && selection.ebom >= 0 && <LineForm node={selection.ebom} />}
    {!entry && tab === 'design' && place !== undefined && place > 0 && <PositionForm node={place} />}
    {!root && selection.scene.length > 0 ? <Places /> : !root && !entry && scene && <p className="dim">{w('places.none')}</p>}
    {partId !== undefined && p && !root && <Usage partId={partId} />}
    {values.length > 0 && <section><h3>{w('detail.values')}</h3><dl className="facts">{values.map(({ def }) => <div key={def.key}><dt>{label(def.label)}</dt><dd>{showValue(config, def, attrs[def.key]!, locale)}</dd></div>)}</dl></section>}
    {p && r && <p className="row"><Link to={['bauteile', String(p.id)]} query={r.id === p.latestRevisionId ? {} : { rev: String(r.id) }}>{w('detail.sheet')}</Link>{!root && N.parent.length > 0 && scene && p.id !== detail.part.id && slot >= 0 && N.parent[selection.ebom + 1] === selection.ebom && <Link to={['struktur', String(p.id)]}>{w('detail.openHere')}</Link>}</p>}
  </div>;
}

function Summary() {
  const { locale } = useSession(), w = useWords(), { tree, scene, detail, rule, alignment } = useWorkspace(), totals = useCall('part', 'ebomTotals', { id: detail.revision.id, rule, body: {} }, { enabled: tree.nodes.part.length > 0 }), n = (v: number) => showCount(v, locale);
  const bodies = useMemo(() => scene ? scene.nodes.shape.reduce((sum, s) => sum + (s >= 0 ? 1 : 0), 0) - scene.nodes.reference.filter(i => scene.nodes.shape[i]! >= 0).length : 0, [scene]), t = totals.data;
  return <><dl className="facts"><div><dt>{w('sum.lines')}</dt><dd>{n(tree.nodes.part.length)}</dd></div><div><dt>{w('sum.parts')}</dt><dd>{n(tree.parts.id.length)}</dd></div>{scene && <div><dt>{w('sum.bodies')}</dt><dd>{n(bodies)}</dd></div>}
    {t && t.massKg !== null && <div><dt>{w('totals.mass')}</dt><dd>{t.massEstimated || t.massMissing ? '≈ ' : ''}{t.massKg.toLocaleString(locale, { maximumFractionDigits: 2 })} kg{t.massMissing > 0 && <small className="dim"> {w('sum.massMissing', { n: t.massMissing })}</small>}</dd></div>}
    {rule === 'latest' && alignment && <div><dt>{w('tab.abgleich')}</dt><dd>{alignment.clean ? w('sum.clean') : w('sum.open', { n: alignment.counts['open'] ?? 0 })}</dd></div>}</dl><p className="dim">{w('sum.hint')}</p></>;
}

/** Position der EBOM: Nummer, Menge, Einheit, eigene Attribute, Alternativteile */
function LineForm({ node }: { node: number }) {
  const { config, label, t } = useSession(), w = useWords(), { tree, rule, assembly, edits } = useWorkspace(), { nodes: N } = tree, parent = assembly(N.parent[node]!), found = useLines(parent, rule), line = found.data?.lines.find(l => l.id === N.lineId[node]);
  const [swap, setSwap] = useState(false), unit = config.units.find(u => u.code === line?.unit), units = config.units.filter(u => u.dimension === unit?.dimension).map(u => ({ value: u.code, label: label(u.label) || u.code, hint: u.code })), defs = config.attributes.filter(a => a.state === 'active' && a.scope.includes('ebom_line'));
  if (!line || !found.data) return found.error ? <Waiting error={found.error} retry={found.refetch} /> : null;
  const name = line.part.name, off = !parent.open || line.part.hidden === true, { version, lines } = found.data;
  const send = (text: string, ops: EbomOp[]) => edits.ebom(text, [{ revisionId: parent.revisionId, version, ops }]), update = (more: Omit<Extract<EbomOp, { op: 'update' }>, 'op' | 'lineUid'>) => void send(w('line.changed', { name }), [{ op: 'update', lineUid: line.lineUid, ...more }]);
  const order = [...lines].sort((a, b) => a.findNo - b.findNo), at = order.indexOf(line), shift = (to: number) => { const ops = reorder(lines.map((l: EbomLine) => ({ uid: l.lineUid, findNo: l.findNo })), line.lineUid, to); if (ops.length) void send(w('ebom.moved', { name }), ops); };
  const subs = (partIds: number[], text: string) => void send(text, [{ op: 'substitutes', lineUid: line.lineUid, partIds }]);
  return <section><h3 className="row"><span className="grow">{w('line.title', { name: parent.name })}</span>{!off && <><IconButton small icon="up" name={w('line.up')} disabled={at === 0} onClick={() => shift(at - 1)} /><IconButton small icon="down" name={w('line.down')} disabled={at === order.length - 1} onClick={() => shift(at + 1)} /><IconButton small icon="trash" name={w('line.remove')} onClick={() => void send(w('line.removed', { name }), [{ op: 'remove', lineUid: line.lineUid }])} /></>}</h3>
    {off && <p className="dim">{w(rule === 'latest' ? 'ebom.lockedHint' : 'ebom.oldView')}</p>}
    <div className="formgrid lineform" key={`${line.id}-${line.version}`}>
      <Field side label={t('tree.position')} readOnly={off}><Late value={line.findNo} integer save={v => v !== null && update({ findNo: v })} /></Field>
      <Field side label={t('tree.quantity')} readOnly={off}><Late value={line.quantity} {...(line.asRequired && { placeholder: w('ebom.asRequired') })} save={v => v !== null && v > 0 && update({ quantity: v })} /></Field>
      <Field side label={w('line.unit')} readOnly={off} required><Select options={units} value={line.unit} onChange={v => v && update({ unit: v })} /></Field>
      <Switch checked={line.asRequired} disabled={off} onChange={on => update(on ? { asRequired: true, quantity: null } : { quantity: 1 })}>{w('ebom.asRequired')}</Switch>
      <Switch checked={!line.geometryExpected} disabled={off} onChange={on => update({ geometryExpected: !on })}>{w('line.noGeometry')}</Switch>
      {defs.map(def => <LateAttribute key={def.key} def={def} value={line.attrs[def.key] ?? null} readOnly={off} save={v => update({ set: { [def.key]: v } })} />)}
    </div>
    {(line.substitutes.length > 0 || !off) && <><h4>{w('line.substitutes')}</h4><ul className="lines">{line.substitutes.map((s: PartRow) => <li key={s.id}><span className="num dim">{s.number}</span><span className="grow cut">{s.hidden ? t('parts.hidden') : s.name}</span>{!off && <IconButton small icon="close" name={w('line.substituteRemove', { name: s.name })} onClick={() => subs(line.substitutes.filter(x => x.id !== s.id).map(x => x.id), w('line.substituteRemoved', { name: s.name }))} />}</li>)}</ul></>}
    {!off && <><PartPicker key={line.substitutes.length} label={w('line.substituteAdd')} placeholder={w('line.substituteAdd')} value={null} except={line.part.id} onPick={p => p && subs([...new Set([...line.substitutes.map(s => s.id), p.id])], w('line.substituteAdded', { name: p.name }))} />
      {swap ? <Swapping title={w('line.swap')} stop={() => setSwap(false)}><PartPicker label={w('line.swap')} placeholder={w('line.swapFind')} value={null} except={line.part.id} onPick={p => { if (p) { setSwap(false); void send(w('line.swapped', { old: name, new: p.name }), [{ op: 'update', lineUid: line.lineUid, partId: p.id }]); } }} /></Swapping> : <Button small icon="compare" onClick={() => setSwap(true)}>{w('line.swap')}</Button>}</>}
  </section>;
}
/** Speichert erst beim Verlassen oder mit Eingabe, nicht bei jedem Zeichen */
function Late({ value, save, integer, unit, placeholder }: { value: number | null; save: (v: number | null) => unknown; integer?: boolean; unit?: string; placeholder?: string }) {
  const [now, setNow] = useState(value), [bad, setBad] = useState(false), done = () => { if (!bad && now !== value) save(now); };
  return <span className="late" onBlur={done} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLElement).blur(); } }}><NumberInput value={value} integer={integer} unit={unit} placeholder={placeholder} onChange={setNow} onInvalid={setBad} /></span>;
}
function LateAttribute({ def, value, readOnly, save }: { def: Parameters<typeof AttributeField>[0]['def']; value: AttrValue | null; readOnly: boolean; save: (v: AttrValue | null) => void }) {
  const { config } = useSession(), [now, setNow] = useState(value), typed = ['text', 'longtext', 'number', 'integer', 'link', 'range', 'date'].includes(def.dataType);
  return <div onBlur={e => { if (typed && !e.currentTarget.contains(e.relatedTarget) && JSON.stringify(now) !== JSON.stringify(value)) save(now); }}><AttributeField side config={config} def={def} value={now} readOnly={readOnly} onChange={v => { setNow(v); if (!typed) save(v); }} /></div>;
}

/** Ein verbautes Exemplar im 3D-Modell */
function PositionForm({ node }: { node: number }) {
  const { client } = useSession(), w = useWords(), { scene, edits } = useWorkspace(), N = scene!.nodes, parent = useDesign(N.designId[N.parent[node]!]), lockOf = useDesignLock(), [swap, setSwap] = useState<'model' | 'part' | null>(null), name = N.name[node]!, uid = N.uid[node]!;
  const own = useDesign(N.partId[node] == null ? N.designId[node] : undefined);
  if (!parent.data) return parent.error ? <Waiting error={parent.error} retry={parent.refetch} /> : null;
  const d = parent.data, lock = lockOf(d), inherited = N.reference.includes(N.parent[node]!), reference = N.reference.includes(node), at = [3, 7, 11].map(i => N.transform[node * 12 + i]!);
  type Update = Omit<Extract<Parameters<typeof edits.design>[3][number], { op: 'update' }>, 'op' | 'positionUid'>;
  const update = (more: Update, text = w('line.changed', { name })) => void edits.design(text, d.latestRevisionId, stateOf(d).version, [{ op: 'update', positionUid: uid, ...more }]);
  return <section><h3 className="row"><span className="grow">{w('position.title', { name: d.name })}</span>{!lock && <IconButton small icon="trash" name={w('line.remove')} onClick={() => void edits.design(w('line.removed', { name }), d.latestRevisionId, stateOf(d).version, [{ op: 'remove', positionUid: uid }])} />}</h3>
    {lock && <p className="dim">{lock}</p>}
    <div className="formgrid lineform" key={`${uid}-${stateOf(d).version}`}>
      <LateText label={w('position.name')} value={name} readOnly={lock !== ''} save={v => update({ name: v })} />
      <Switch checked={reference} disabled={lock !== '' || inherited} onChange={on => update({ reference: on }, w(on ? 'position.isReference' : 'position.noReference', { name }))}>{w('position.reference')}</Switch>
      {(['X', 'Y', 'Z'] as const).map((axis, i) => <Field side key={axis} label={axis} readOnly={lock !== ''}><Late value={Number(at[i]!.toFixed(3))} unit="mm" save={v => { if (v === null) return; const transform = N.transform.slice(node * 12, node * 12 + 12); transform[3 + i * 4] = v; update({ transform }); }} /></Field>)}
    </div>
    {!lock && (swap === 'model' ? <Swapping title={w('position.swap')} stop={() => setSwap(null)}><DesignPicker label={w('position.swap')} placeholder={w('design.find')} value={null} except={N.designId[node]} onPick={(m: DesignRow | null) => { if (m) { setSwap(null); update({ designId: m.id }, w('line.swapped', { old: name, new: m.name })); } }} /></Swapping> : <Button small icon="compare" onClick={() => setSwap('model')}>{w('position.swap')}</Button>)}
    {own.data && own.data.may.includes('design.edit') && !reference && <div className="proposal"><p>{w('position.noPart')}</p><PartPicker label={w('position.link')} placeholder={w('part.find')} value={null} onPick={p => { if (p) void edits.run(w('position.linked', { name: p.name }), () => client.call('designParts', { id: own.data!.id, body: { version: own.data!.version, parts: [{ partId: p.id, role: 'primary' }] } }), r => () => client.call('designParts', { id: r.id, body: { version: r.version, parts: own.data!.parts } })); }} /></div>}
  </section>;
}
function LateText({ label, value, readOnly, save }: { label: string; value: string; readOnly: boolean; save: (v: string) => void }) {
  const [now, setNow] = useState(value);
  return <Field side label={label} readOnly={readOnly}><span className="late" onBlur={() => { if (now.trim() && now !== value) save(now.trim()); }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLElement).blur(); } }}><TextInput value={now} onChange={setNow} /></span></Field>;
}

/** Jeder Einbauort einzeln, ein Klick hebt genau diesen hervor */
function Places() {
  const { locale } = useSession(), w = useWords(), { selection, scene, viewer } = useWorkspace(), N = scene!.nodes, [all, setAll] = useState(false), shown = all ? selection.scene.slice(0, 500) : selection.scene.slice(0, 6);
  return <section><h3>{w('places.title')} <span className="count">{showCount(selection.scene.length, locale)}</span></h3><ul className="lines">{shown.map(n => <li key={n}><button type="button" className="entry" onPointerEnter={() => viewer?.highlight(n)} onPointerLeave={() => viewer?.highlight(null)} onFocus={() => viewer?.highlight(n)} onBlur={() => viewer?.highlight(null)} onClick={() => viewer?.fit([n])} title={w('places.hint')}><Icon name="cube" /><span className="grow cut">{N.name[n]}</span>{N.parent[n]! > 0 && <span className="dim cut">{N.name[N.parent[n]!]}</span>}</button></li>)}</ul>
    {selection.scene.length > 6 && <Button small kind="plain" onClick={() => setAll(!all)}>{all ? w('places.less') : w('places.more', { n: showCount(selection.scene.length - 6, locale) })}</Button>}</section>;
}
function Usage({ partId }: { partId: number }) {
  const { locale, t } = useSession(), w = useWords(), { rule } = useWorkspace(), used = useCall('part', 'whereUsed', { id: partId, ...(rule !== 'latest' && { rule }), body: {} });
  if (!used.data?.rows.length) return null;
  return <section><h3>{w('usage.title')}</h3><ul className="lines">{used.data.rows.slice(0, 8).map(u => <li key={u.parent.revisionId}>{u.parent.hidden ? <span className="grow dim">{t('parts.hidden')}</span> : <Link className="grow cut" to={['struktur', String(u.parent.id)]}>{u.parent.name}</Link>}<span className="num strong">{u.substitute ? w('usage.substitute') : u.quantity === null ? w('ebom.asRequired') : `${showCount(u.quantity, locale)} ${u.unit}`}</span></li>)}</ul>{used.data.total > 8 && <p className="dim">{w('usage.more', { n: showCount(used.data.total - 8, locale) })}</p>}</section>;
}
