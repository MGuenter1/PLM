// Angaben im Datenblatt: lesen und an Ort und Stelle ändern
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { AttributeDef } from '@plm/contracts';
import { checkValue, entriesOf, isVisible } from '@plm/core/attributes';
import { AttributeField, Button, DateInput, Field, LongText, Select, TextInput, type References } from '@plm/ui';
import { showValue } from '../../format.ts';
import { Link, useCall, useSession } from '../../session.tsx';
import { attrsOf, clean, editable, same, valueOf, type Detail, type Value } from './edit.ts';
import { useReferences } from './references.ts';
import { useValueTexts, type Saver } from './saver.tsx';

/** Getipptes speichert beim Verlassen oder mit Eingabe, eine Auswahl sofort. Esc stellt den alten Wert wieder her. */
export function Editing({ name, current, typed, saver, children }: { name: string; current: Value; typed: boolean; saver: Saver; children: (value: Value, set: (value: Value) => void) => ReactNode }) {
  const [draft, setDraft] = useState<{ value: Value; seen: Value } | null>(null), live = useRef(draft), [round, setRound] = useState(0);
  const put = (d: typeof draft) => { live.current = d; setDraft(d); };
  const commit = async () => {
    const d = live.current;
    if (!d) return;
    if (same(clean(d.value), d.seen)) { put(null); return; }
    const result = await saver.save(name, clean(d.value), d.seen), next = live.current;
    if (next === d) { if (result === 'saved' || result === 'theirs' || (result === 'failed' && !typed)) put(null); }
    // Inzwischen wurde weitergetippt: Ausgangspunkt ist jetzt der eben gespeicherte Wert
    else if (next && result === 'saved') put({ value: next.value, seen: clean(d.value) });
  };
  const set = (value: Value) => { saver.clearError(name); put({ value, seen: live.current ? live.current.seen : current }); if (!typed) void commit(); };
  // Wer das Blatt wechselt, verliert nichts
  const last = useRef(commit); useEffect(() => { last.current = commit; }); useEffect(() => () => { void last.current(); }, []);
  const reset = () => { saver.clearError(name); put(null); setRound(n => n + 1); };
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    if (e.key === 'Escape' && live.current) { e.stopPropagation(); reset(); }
    if (typed && e.key === 'Enter' && (el.tagName === 'INPUT' || (el.tagName === 'TEXTAREA' && (e.ctrlKey || e.metaKey))) && el.getAttribute('aria-invalid') !== 'true') { e.preventDefault(); void commit(); }
  };
  return <div key={round} className="editing" onKeyDown={keys} onBlur={typed ? e => { if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.querySelector('[aria-invalid="true"]')) void commit(); } : undefined}>{children(draft ? draft.value : current, set)}</div>;
}
const TYPED = new Set(['text', 'longtext', 'number', 'integer', 'date', 'link', 'range']);

/** Name eines Teils als Link. Wurde es zusammengeführt, führt er zum verbliebenen Teil. */
export function PartLink({ id }: { id: number }) {
  const { locale, t } = useSession(), found = useCall('part', 'partGet', { id, body: {} }, { staleTime: 60_000 }), into = found.data?.part.mergedInto;
  if (into !== undefined) return <span><PartLink id={into} /> <small className="dim">{t('sheet.formerly', { number: found.data!.part.number })}</small></span>;
  return found.data ? <Link to={['bauteile', String(id)]}>{found.data.part.number} {found.data.revision.names[locale] ?? found.data.revision.name}</Link> : <span className="dim">{found.error ? t('parts.hidden') : '…'}</span>;
}
export function ShowValue({ def, value }: { def: AttributeDef; value: NonNullable<Value> }) {
  const { config, locale } = useSession(), texts = useValueTexts();
  if (def.dataType === 'link' && /^https?:/.test(String(value))) return <a href={String(value)} rel="noreferrer" target="_blank">{String(value)}</a>;
  if (def.dataType === 'reference' && def.refTarget === 'part' && typeof value === 'number') return <PartLink id={value} />;
  return <span>{def.refTarget === 'user' ? texts.value(def.key, value) : showValue(config, def, value, locale)}</span>;
}

function General({ detail, saver, all, references }: { detail: Detail; saver: Saver; all: boolean; references: References }) {
  const { config, look, t } = useSession(), can = editable(config, detail), texts = useValueTexts(), { part, revision } = detail, rule = look.classes.get(part.classKey)?.nameRule;
  const edit = (key: string, title: string, typed: boolean, hint: string | undefined, input: (value: Value, set: (v: Value) => void) => ReactNode) => <Editing key={key} name={key} current={valueOf(detail, key)} typed={typed} saver={saver}>{(v, set) => <Field label={title} side quiet hint={clean(v) === null ? hint : undefined} error={saver.errors[key]}>{input(v, set)}</Field>}</Editing>;
  const plain = (key: string, title: string) => valueOf(detail, key) !== null && <div key={key}><dt>{title}</dt><dd>{key === '$replaced_by' ? <PartLink id={part.replacedBy!} /> : texts.value(key, valueOf(detail, key))}</dd></div>;
  return <section className="group"><h2>{t('sheet.general')}</h2><div className="grid">
    {can.revision ? <div className="wide">{edit('$name', t('field.name'), true, rule ? t('sheet.nameRule') : undefined, (v, set) => <TextInput value={String(v ?? '')} maxLength={200} onChange={set} />)}</div> : <dl className="plain">{plain('$name', t('field.name'))}</dl>}
    {can.part ? edit('$usage', t('field.usage'), false, undefined, (v, set) => <Select options={(['active', 'phase_out', 'blocked'] as const).map(u => ({ value: u, label: t(`usage.${u}`) }))} value={String(v)} clearable={false} onChange={set} />) : <dl className="plain">{plain('$usage', t('field.usage'))}</dl>}
    {can.revision ? edit('$reason', t('field.reason'), true, undefined, (v, set) => <LongText value={String(v ?? '')} maxLength={2000} onChange={set} />) : revision.reason && <dl className="plain">{plain('$reason', t('field.reason'))}</dl>}
    {can.revision && (all || revision.validFrom) ? edit('$valid_from', t('field.valid_from'), true, undefined, (v, set) => <DateInput value={v as string | null} onChange={set} />) : revision.validFrom && <dl className="plain">{plain('$valid_from', t('field.valid_from'))}</dl>}
    {can.part && (all || part.replacedBy !== undefined || part.usage !== 'active') ? <div id="feld-$replaced_by">{edit('$replaced_by', t('field.replaced_by'), false, undefined, (v, set) => <Select<number> load={(text, signal) => references.find('part', text, signal).then(list => list.filter(o => o.value !== part.id))} value={v as number | null} shown={texts.value('$replaced_by', v)} onChange={set} />)}{part.replacedBy !== undefined && <p className="successor"><PartLink id={part.replacedBy} /></p>}</div> : part.replacedBy !== undefined && <dl className="plain">{plain('$replaced_by', t('field.replaced_by'))}</dl>}
  </div></section>;
}

/** Alle Werte einer Klasse nach Gruppen. Daneben steht der Wert der vorigen Revision, wenn er anders war. */
export function Values({ detail, before, saver, field }: { detail: Detail; before: Detail | undefined; saver: Saver; field?: string | undefined }) {
  const { config, label, locale, t } = useSession(), references = useReferences(), [all, setAll] = useState(false), { part, revision } = detail, attrs = attrsOf(detail), old = before && attrsOf(before), can = editable(config, detail);
  const missing = new Set(revision.missing.map(m => m.attributeKey)), groups = [...config.groups].sort((a, b) => a.sort - b.sort), has = (key: string) => Object.hasOwn(attrs, key);
  const entries = entriesOf(config, part.classKey), shown = entries.filter(e => (isVisible(e.def, attrs) || has(e.def.key)) && (has(e.def.key) || missing.has(e.def.key)));
  const more = entries.filter(e => isVisible(e.def, attrs) && !has(e.def.key) && !missing.has(e.def.key) && can.attribute(e.def.key)), list = all ? entries.filter(e => shown.includes(e) || more.includes(e)) : shown;
  const box = (title: string, own: typeof list) => own.length > 0 && <section key={title} className="group"><h2>{title}</h2><div className="grid">{own.map(({ def, rule }) => <ValueRow key={def.key} {...{ def, rule, detail, saver, references }} missing={missing.has(def.key)} can={can.attribute(def.key)} was={old && Object.hasOwn(old, def.key) && !same(old[def.key], attrs[def.key]) ? `${before!.revision.code}: ${showValue(config, def, old[def.key]!, locale)}` : undefined} />)}</div></section>;
  const known = new Set(groups.map(g => g.key));
  return <><General detail={detail} saver={saver} all={all || field === '$replaced_by'} references={references} />{groups.map(g => box(label(g.label), list.filter(e => e.def.groupKey === g.key)))}{box(t('sheet.otherGroup'), list.filter(e => !e.def.groupKey || !known.has(e.def.groupKey)))}
    {(more.length > 0 || all) && <Button onClick={() => setAll(!all)} aria-expanded={all}>{all ? t('sheet.lessValues') : t('sheet.moreValues', { n: more.length })}</Button>}</>;
}
type Entry = ReturnType<typeof entriesOf>[number];
function ValueRow({ def, rule, detail, saver, references, missing, can, was }: { def: AttributeDef; rule: Entry['rule']; detail: Detail; saver: Saver; references: References; missing: boolean; can: boolean; was: string | undefined }) {
  const { config, label, t } = useSession(), value = valueOf(detail, def.key), broken = value !== null && def.dataType !== 'computed' && checkValue(config, { def, rule }, value)?.code === 'type', wide = def.dataType === 'longtext' ? 'wide' : '';
  if (!can) return <dl className={`plain ${wide}`}><div><dt title={label(def.help) || undefined}>{label(def.label)}</dt><dd>{value === null ? <span className="gap">{t('sheet.missingValue')}</span> : broken ? <span>{String(value)} <small className="dim">{t('sheet.oldType')}</small></span> : <ShowValue def={def} value={value} />}{was && <span className="was">{was}</span>}</dd></div></dl>;
  // Nach einem Typwechsel passt der alte Wert nicht in die neue Eingabe. Er bleibt stehen, bis jemand einen neuen angibt.
  return <div className={wide} id={`feld-${def.key}`}><Editing name={def.key} current={value} typed={TYPED.has(def.dataType)} saver={saver}>{(v, set) => { const old = broken && same(v, value); return <AttributeField config={config} def={def} rule={rule} value={old ? null : v} onChange={set} references={references} missing={missing} side quiet was={was} error={saver.errors[def.key] ?? (old ? t('sheet.wrongType', { value: typeof value === 'object' ? JSON.stringify(value) : String(value) }) : undefined)} />; }}</Editing></div>;
}
