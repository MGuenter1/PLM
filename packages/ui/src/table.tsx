// Tabelle und Baum mit fester Kopfzeile. Gezeichnet wird nur, was zu sehen ist, deshalb sind 100.000 Zeilen so schnell wie 100.
// Bedienung: Der Fokus liegt auf der Tabelle, die Pfeiltasten bewegen die aktive Zeile, Eingabe öffnet sie, die Leertaste wählt sie aus.
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { Button, IconButton } from './basics.tsx';
import { Popover } from './float.tsx';
import { Icon } from './icons.tsx';
import { Checkbox, TextInput } from './inputs.tsx';
import { matchOptions } from './select.tsx';
import { useTexts } from './texts.ts';
import { useVirtual } from './virtual.ts';

export type RowKey = string | number;
export interface Column<R> {
  key: string; title: string; /** kurzer Text für schmale Spalten */ short?: string; /** Breite in Pixeln, mit `grow` die kleinste */ width: number; /** Anteil am freien Platz */ grow?: number; end?: boolean; sortable?: boolean; /** lässt sich nicht ausblenden */ fixed?: boolean; group?: string;
  render: (row: R, index: number) => ReactNode;
}
export interface Sort { key: string; dir: 'asc' | 'desc' }
export interface Selection { keys: ReadonlySet<RowKey>; onChange: (keys: ReadonlySet<RowKey>) => void; /** alle Treffer, auch die noch nicht geladenen */ all?: boolean; onAll?: (all: boolean) => void; /** liefert die Schlüssel eines Bereichs, wenn Zeilen darin noch fehlen */ range?: (from: number, to: number) => Promise<RowKey[]> }
export interface Tree { level: (index: number) => number; /** undefined: hat keine Unterzeilen */ open: (index: number) => boolean | undefined; toggle: (index: number) => void; /** Spalte mit Einrückung, sonst die erste */ column?: string }
export interface TableProps<R> {
  label: string; count: number; /** undefined: noch nicht geladen */ row: (index: number) => R | undefined; rowKey?: (index: number) => RowKey | undefined; columns: readonly Column<R>[]; rowHeight?: number;
  sort?: Sort | null; onSort?: (sort: Sort | null) => void; select?: Selection; tree?: Tree;
  /** aktive Zeile, von außen gesteuert zum Beispiel durch einen Klick im 3D-Modell */ active?: number; onActive?: (index: number) => void; onOpen?: (index: number) => void; /** ein einfacher Klick öffnet schon */ clickOpens?: boolean;
  onRange?: (from: number, to: number) => void; widths?: Readonly<Record<string, number>>; onWidth?: (key: string, px: number | null) => void; rowClass?: (row: R) => string;
  /** Zeilen mit der Maus ziehen. Wer das anbietet, braucht daneben einen Weg ohne Ziehen. */ move?: Move;
}
/** Ziel beim Ziehen: über oder unter einer Zeile oder in sie hinein */
export type Zone = 'before' | 'after' | 'into';
export interface Move { can: (index: number) => boolean; over: (from: number, to: number, zone: Zone) => boolean; drop: (from: number, to: number, zone: Zone) => void }
const HEAD = 34, none: Record<string, number> = {};

export function Table<R>(p: TableProps<R>) {
  const { label, count, row, columns, rowHeight = 38, sort, onSort, select, tree, onRange, rowClass } = p;
  const t = useTexts(), id = useId(), box = useRef<HTMLDivElement>(null), view = useVirtual(box, count, rowHeight, { head: HEAD }), { from, to, reveal } = view, [own, setOwn] = useState(-1), active = Math.min(p.active ?? own, count - 1), [ownWidths, setOwnWidths] = useState(none), widths = p.widths ?? ownWidths, anchor = useRef(-1);
  useEffect(() => { onRange?.(from, to); }, [from, to, onRange]);
  // Von außen gesetzte Zeile ins Bild holen
  // Nur wenn eine andere Zeile gemeint ist: Klappt jemand darüber etwas auf, rutscht sie, und die Ansicht soll stehen bleiben
  const wanted = p.active !== undefined && p.active >= 0 ? p.rowKey?.(p.active) ?? p.active : undefined;
  useLayoutEffect(() => { if (wanted !== undefined) reveal(p.active!); }, [wanted, reveal]);
  const track = columns.map(c => { const px = widths[c.key]; return px !== undefined ? `${px}px` : c.grow ? `minmax(${c.width}px, ${c.grow}fr)` : `${c.width}px`; }), least = columns.reduce((sum, c) => sum + (widths[c.key] ?? c.width), 0) + (select ? 30 : 0) + (columns.length + (select ? 1 : 0)) * 14 + 26;
  const style = useMemo(() => ({ '--cols': `${select ? '16px ' : ''}${track.join(' ')}`, '--least': `${least}px`, '--row': `${rowHeight}px` }) as CSSProperties, [track.join(' '), least, rowHeight, !!select]);

  const keyOf = (i: number): RowKey | undefined => p.rowKey ? p.rowKey(i) : i;
  const go = (i: number, extend = false) => { if (!count) return; const next = Math.max(0, Math.min(count - 1, i)); if (extend) void choose(next, 'range'); else anchor.current = next; setOwn(next); p.onActive?.(next); reveal(next); };
  const choose = async (i: number, how: 'toggle' | 'range') => {
    if (!select) return;
    const next = new Set(select.keys), key = keyOf(i);
    if (how === 'toggle' || anchor.current < 0) { anchor.current = i; if (key === undefined) return; if (!next.delete(key)) next.add(key); select.onChange(next); return; }
    const a = Math.min(anchor.current, i), b = Math.max(anchor.current, i), list: (RowKey | undefined)[] = [];
    for (let n = a; n <= b; n++) list.push(keyOf(n));
    const keys = list.includes(undefined) && select.range ? await select.range(a, b) : list;
    for (const k of keys) if (k !== undefined) next.add(k);
    select.onChange(next);
  };
  const allOn = !!select && (select.all || (count > 0 && !select.onAll && select.keys.size >= count)), toggleAll = () => {
    if (!select) return;
    if (select.onAll) { select.onAll(!allOn); return; }
    const next = new Set<RowKey>();
    if (!allOn) for (let i = 0; i < count; i++) { const k = keyOf(i); if (k !== undefined) next.add(k); }
    select.onChange(next);
  };
  const page = () => Math.max(1, Math.floor(((box.current?.clientHeight ?? 400) - HEAD) / rowHeight) - 1);
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    // Eingaben, Knöpfe und Verweise in den Zellen behalten ihre Tasten. Esc bringt den Fokus zurück zur Tabelle.
    if (e.target !== e.currentTarget) { if (e.key === 'Escape' && (e.target as Element).closest('.tr:not(.head)')) box.current?.focus(); return; }
    if (e.altKey) return;
    const ctrl = e.ctrlKey || e.metaKey, open = active >= 0 ? tree?.open(active) : undefined;
    if (e.key === 'ArrowDown') go(active + 1, e.shiftKey && !!select); else if (e.key === 'ArrowUp') go(active < 0 ? 0 : active - 1, e.shiftKey && !!select);
    else if (e.key === 'PageDown') go(active + page()); else if (e.key === 'PageUp') go(active - page()); else if (e.key === 'Home') go(0); else if (e.key === 'End') go(count - 1);
    else if (tree && active >= 0 && e.key === 'ArrowRight') { if (open === false) tree.toggle(active); else if (open) go(active + 1); }
    else if (tree && active >= 0 && e.key === 'ArrowLeft') { if (open) tree.toggle(active); else { const level = tree.level(active); let i = active - 1; while (i >= 0 && tree.level(i) >= level) i--; if (i >= 0) go(i); } }
    else if (select && ctrl && e.key.toLowerCase() === 'a') { if (!allOn) toggleAll(); }
    else if (e.key === ' ' && select && active >= 0) void choose(active, e.shiftKey ? 'range' : 'toggle');
    else if (e.key === 'Enter' && p.onOpen && active >= 0 && !ctrl) p.onOpen(active);
    else return;
    e.preventDefault();
  };
  // Die Zeilen bekommen immer dieselbe Funktion, sonst müssten beim Rollen alle neu gezeichnet werden
  const act = useRef<(kind: Act, i: number, e: MouseEvent) => void>(() => {});
  act.current = (kind, i, e) => {
    if (kind === 'toggle') { tree?.toggle(i); return; }
    if (kind === 'choose') { void choose(i, e.shiftKey ? 'range' : 'toggle'); return; }
    if (kind === 'open') { p.onOpen?.(i); return; }
    const inside = (e.target as Element).closest('a, button, input, select, textarea, label');
    if (select && !inside && (e.ctrlKey || e.metaKey)) { void choose(i, 'toggle'); return; }
    if (select && !inside && e.shiftKey) { go(i, true); return; }
    go(i);
    if (p.clickOpens && !inside) p.onOpen?.(i);
  };
  const handle = useCallback((kind: Act, i: number, e: MouseEvent) => act.current(kind, i, e), []), setWidth = (key: string, px: number | null) => p.onWidth ? p.onWidth(key, px) : setOwnWidths(old => { const next = { ...old }; if (px === null) delete next[key]; else next[key] = px; return next; });
  // Ziehen: Die Markierung am Ziel setzt nur ein Merkmal am Element, damit dabei nichts neu gezeichnet wird
  const dragged = useRef<{ from: number; mark?: HTMLElement } | null>(null), unmark = () => { const d = dragged.current; if (d?.mark) { delete d.mark.dataset['drop']; delete d.mark; } };
  const rowAt = (e: DragEvent) => { const el = (e.target as Element).closest?.<HTMLElement>('.tr:not(.head)'); return el ? { el, i: Number(el.getAttribute('aria-rowindex')) - 2 } : null; };
  const target = (e: DragEvent): { el: HTMLElement; i: number; zone: Zone } | null => {
    const d = dragged.current, at = rowAt(e);
    if (!d || !at || !p.move) return null;
    const r = at.el.getBoundingClientRect(), y = (e.clientY - r.top) / r.height, order: Zone[] = y < .3 ? ['before', 'into'] : y > .7 ? ['after', 'into'] : ['into', y < .5 ? 'before' : 'after'], zone = order.find(z => p.move!.over(d.from, at.i, z));
    return zone ? { ...at, zone } : null;
  };
  const drag = p.move && {
    onDragStart: (e: DragEvent) => { const at = rowAt(e); if (!at) return; dragged.current = { from: at.i }; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', at.el.textContent ?? ''); },
    onDragOver: (e: DragEvent) => { const t = target(e); unmark(); if (!t) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; t.el.dataset['drop'] = t.zone; dragged.current!.mark = t.el; },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) unmark(); },
    onDrop: (e: DragEvent) => { const t = target(e), d = dragged.current; unmark(); dragged.current = null; if (t && d) { e.preventDefault(); p.move!.drop(d.from, t.i, t.zone); } },
    onDragEnd: () => { unmark(); dragged.current = null; },
  };
  const rows: ReactNode[] = [], treeColumn = tree ? tree.column ?? columns[0]?.key : undefined;
  for (let i = from; i < to; i++) {
    const r = row(i), key = keyOf(i);
    rows.push(<Row key={i} id={`${id}-${i}`} index={i} top={view.top(i)} data={r} columns={columns} active={i === active} chosen={select ? !!select.all || (key !== undefined && select.keys.has(key)) : undefined} level={tree?.level(i)} open={tree?.open(i)} treeColumn={treeColumn} act={handle} className={r !== undefined ? rowClass?.(r) : undefined} drags={r !== undefined && !!p.move?.can(i)} opens={!!p.clickOpens} />);
  }
  return (
    <div className="table grow" ref={box} role={tree ? 'treegrid' : 'grid'} aria-label={label} aria-rowcount={count + 1} aria-colcount={columns.length + (select ? 1 : 0)} aria-multiselectable={select ? true : undefined} aria-activedescendant={active >= from && active < to ? `${id}-${active}` : undefined} tabIndex={0} style={style} {...drag} onKeyDown={keys} onFocus={e => { if (e.target === e.currentTarget && active < 0 && count) setOwn(from ? Math.min(from + 10, count - 1) : 0); }}>
      <div className="tr head" role="row" aria-rowindex={1}>
        {select && <span role="columnheader" className="pickcell"><input type="checkbox" aria-label={t('selectAll')} checked={allOn} ref={el => { if (el) el.indeterminate = !allOn && select.keys.size > 0; }} onChange={toggleAll} /></span>}
        {columns.map(c => <HeadCell key={c.key} column={c} sort={sort?.key === c.key ? sort.dir : undefined} onSort={onSort} onWidth={px => setWidth(c.key, px)} />)}
      </div>
      <div role="presentation" className="tablebody" style={{ height: view.height }}>{rows}</div>
    </div>
  );
}
type Act = 'click' | 'toggle' | 'choose' | 'open';

interface RowProps<R> { id: string; index: number; top: number; data: R | undefined; columns: readonly Column<R>[]; active: boolean; chosen: boolean | undefined; level: number | undefined; open: boolean | undefined; treeColumn: string | undefined; act: (kind: Act, i: number, e: MouseEvent) => void; className: string | undefined; opens: boolean; drags: boolean }
const Row = memo(function Row<R>({ id, index, top, data, columns, active, chosen, level, open, treeColumn, act, className = '', opens, drags }: RowProps<R>) {
  const t = useTexts();
  return <div id={id} role="row" className={`tr ${active ? 'active' : ''} ${chosen ? 'chosen' : ''} ${opens ? 'opens' : ''} ${className}`} style={{ top }} aria-rowindex={index + 2} aria-selected={chosen ?? (active || undefined)} aria-level={level} aria-expanded={open} draggable={drags || undefined} onClick={e => act('click', index, e)} onDoubleClick={opens ? undefined : e => { if (!(e.target as Element).closest('a, button, input, select, textarea')) act('open', index, e); }}>
    {chosen !== undefined && <span role="gridcell" className="pickcell"><input type="checkbox" tabIndex={-1} aria-label={t('selectRow')} checked={chosen} disabled={data === undefined} onClick={e => { e.stopPropagation(); act('choose', index, e); }} onChange={() => {}} /></span>}
    {columns.map(c => <span key={c.key} role="gridcell" className={`td ${c.end ? 'end num' : ''}`}>{c.key === treeColumn && <span className="indent" style={{ width: ((level ?? 1) - 1) * 20 }} />}{c.key === treeColumn && (open === undefined ? <span className="fold" /> : <button type="button" tabIndex={-1} className={`fold ${open ? 'open' : ''}`} aria-label={t(open ? 'collapse' : 'expand')} onClick={e => { e.stopPropagation(); act('toggle', index, e); }}><Icon name="open" /></button>)}{data === undefined ? <i className="ghost" /> : c.key === treeColumn ? <span className="cut grow">{c.render(data, index)}</span> : c.render(data, index)}</span>)}
  </div>;
}) as <R>(props: RowProps<R>) => ReactNode;

/** Sortieren mit einem Klick, Breite mit der Maus am rechten Rand oder mit Umschalt und Pfeiltasten */
function HeadCell<R>({ column: c, sort, onSort, onWidth }: { column: Column<R>; sort: 'asc' | 'desc' | undefined; onSort: ((sort: Sort | null) => void) | undefined; onWidth: (px: number | null) => void }) {
  const t = useTexts(), cell = useRef<HTMLSpanElement>(null), drag = useRef<{ x: number; width: number } | null>(null), text = c.short ?? c.title, can = onSort && c.sortable !== false;
  const size = (px: number) => onWidth(Math.round(Math.max(40, Math.min(900, px)))), width = () => cell.current!.getBoundingClientRect().width;
  const keys = (e: KeyboardEvent) => { if (!e.shiftKey || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return; e.preventDefault(); size(width() + (e.key === 'ArrowRight' ? 16 : -16)); };
  const down = (e: PointerEvent<HTMLSpanElement>) => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, width: width() }; };
  return <span role="columnheader" ref={cell} className={`th ${c.end ? 'end' : ''}`} aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : undefined}>
    {can ? <button type="button" title={`${c.title}. ${t('widthHint')}`} onKeyDown={keys} onClick={() => onSort(sort === undefined ? { key: c.key, dir: 'asc' } : sort === 'asc' ? { key: c.key, dir: 'desc' } : null)}><span className="cut">{text}</span>{sort && <Icon name={sort === 'asc' ? 'up' : 'down'} />}</button> : <span className="cut" title={c.short && c.title}>{text}</span>}
    <span className="sizer" aria-hidden="true" onPointerDown={down} onPointerMove={e => { const d = drag.current; if (d) size(d.width + e.clientX - d.x); }} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} onDoubleClick={() => onWidth(null)} /></span>;
}

/** Welche Spalten in welcher Reihenfolge zu sehen sind. Feste Spalten stehen immer vorn. */
export function ColumnPicker({ all, shown, onChange, onReset }: { all: readonly Pick<Column<never>, 'key' | 'title' | 'group' | 'fixed'>[]; shown: readonly string[]; onChange: (shown: string[]) => void; onReset?: () => void }) {
  const t = useTexts(), [text, setText] = useState(''), free = all.filter(c => !c.fixed), byKey = new Map(free.map(c => [c.key, c])), on = shown.filter(k => byKey.has(k)), rest = matchOptions(free.filter(c => !on.includes(c.key)).map(c => ({ value: c.key, label: c.title, ...(c.group && { hint: c.group }) })), text), said = useRef<HTMLParagraphElement>(null);
  const move = (key: string, by: number) => { const i = on.indexOf(key), j = i + by; if (j < 0 || j >= on.length) return; const next = [...on]; next.splice(i, 1); next.splice(j, 0, key); onChange(next); if (said.current) said.current.textContent = `${byKey.get(key)!.title}: ${j + 1} / ${on.length}`; };
  return <Popover label={t('columns')} end button={f => <Button icon="columns" {...f.trigger}>{t('columns')}</Button>}>{() => <div className="columnpicker">
    {free.length > 10 && <TextInput small label={t('searchIn', { name: t('columns') })} placeholder={t('search')} value={text} onChange={setText} />}
    <ul>{on.filter(k => !text || matchOptions([{ value: k, label: byKey.get(k)!.title }], text).length).map(k => { const { title } = byKey.get(k)!, i = on.indexOf(k); return <li key={k}><Checkbox checked onChange={() => onChange(on.filter(x => x !== k))}><span className="cut grow">{title}</span></Checkbox>
      <IconButton small icon="up" name={t('columnUp', { name: title })} aria-disabled={i === 0} onClick={() => move(k, -1)} /><IconButton small icon="down" name={t('columnDown', { name: title })} aria-disabled={i === on.length - 1} onClick={() => move(k, 1)} /></li>; })}</ul>
    {rest.length > 0 && <ul className="rest">{rest.map(o => <li key={o.value}><Checkbox checked={false} onChange={() => onChange([...on, o.value])}><span className="cut grow">{o.label}</span>{o.hint && <span className="dim cut">{o.hint}</span>}</Checkbox></li>)}</ul>}
    {onReset && <Button small kind="plain" onClick={onReset}>{t('columnsReset')}</Button>}<p className="hide" role="status" ref={said} />
  </div>}</Popover>;
}
