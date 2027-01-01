// Neues Bauteil, auch als Kopie. Das Nötige steht oben, ähnliche Teile erscheinen beim Tippen daneben.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Attrs, AttrValue, Output } from '@plm/contracts';
import { entriesOf, isVisible, normalizeAttrs, validateAttrs } from '@plm/core/attributes';
import { buildName, nameRuleOf } from '@plm/core/naming';
import { AttributeField, Button, Checkbox, Empty, Field, Icon, Key, Notice, Select, State, TextInput, useToasts } from '@plm/ui';
import { showValue } from '../../format.ts';
import { editAreas, Link, problemOf, useCall, useSession, useTitle, type Session } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { Trouble } from './actions.tsx';
import { attrsOf, clean, same, type Detail } from './edit.ts';
import { useReferences } from './references.ts';

const LAST = 'plm.anlegen';
const last = (): { classKey?: string; areaId?: number } => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}') as object; } catch { return {}; } };

export function NewPart({ classKey, copy }: { classKey: string | undefined; copy: { part: number; revision: number } | undefined }) {
  const session = useSession(), { t } = session, source = useCall('part', 'partGet', { id: copy?.part ?? 0, ...(copy && { revision: copy.revision }), body: {} }, { enabled: !!copy });
  useTitle(t(copy ? 'new.copyTitle' : 'new.title'));
  if (!editAreas(session).length) return <Empty page icon="warn" title={t('error.forbidden')}><p>{t('new.forbidden')}</p></Empty>;
  if (copy && !source.data) return <Waiting error={source.error} retry={source.refetch} />;
  return <NewForm key={copy?.revision ?? 'neu'} source={source.data} classKey={classKey} />;
}

/** Womit eine Klasse beginnt: bei einer Kopie die Werte des Originals, sonst die Vorgaben der Klasse. Dieselbe Regel gilt auf dem Server. */
function startOf(config: Session['config'], classKey: string, source: Detail | undefined): Attrs {
  const from = source && attrsOf(source), out: Attrs = {};
  for (const { def, rule } of entriesOf(config, classKey)) {
    if (def.origin !== 'manual' || def.dataType === 'computed') continue;
    if (from) { if (!def.isUnique && Object.hasOwn(from, def.key)) out[def.key] = from[def.key]!; } else if (rule.defaultValue !== undefined) out[def.key] = rule.defaultValue;
  }
  return out;
}

function NewForm({ source, classKey: wanted }: { source: Detail | undefined; classKey: string | undefined }) {
  const session = useSession(), { client, config, label, locale, look, router, t } = session, toasts = useToasts(), queries = useQueryClient(), references = useReferences(), areas = editAreas(session), form = useRef<HTMLFormElement>(null);
  const classes = useMemo(() => config.classes.filter(c => c.active && c.selectable).sort((a, b) => a.sort - b.sort).map(c => ({ value: c.key, label: label(c.label), ...(c.parentKey && { group: label(look.classes.get(c.parentKey)?.label) }) })), [config, label, look]);
  const [classKey, setClass] = useState<string | null>(() => [source?.part.classKey, wanted, last().classKey].find(k => classes.some(c => c.value === k)) ?? null), [areaId, setArea] = useState<number>(() => [source?.part.areaId, last().areaId].find(id => areas.some(a => a.id === id)) ?? areas[0]!.id);
  const [values, setValues] = useState<Attrs>(() => classKey ? startOf(config, classKey, source) : {}), [touched, setTouched] = useState<ReadonlySet<string>>(new Set()), [tried, setTried] = useState(false);
  const [name, setName] = useState(source && classKey && !nameRuleOf(config, classKey) ? source.revision.name : ''), [all, setAll] = useState(false), [ebom, setEbom] = useState(true), [note, setNote] = useState(''), [error, setError] = useState<unknown>(null), [busy, setBusy] = useState(false), [exact, setExact] = useState<Output<'duplicates'>>([]);
  const cls = classKey ? look.classes.get(classKey) : undefined, rule = classKey ? nameRuleOf(config, classKey) : undefined, attrs = useMemo(() => classKey ? normalizeAttrs(config, classKey, values) : {}, [config, classKey, values]);
  const auto = classKey && rule ? buildName(config, classKey, attrs, locale) : '', finalName = name.trim() || auto;
  const choose = (key: string | null) => { if (!key) return; setClass(key); setError(null); setExact([]); const own = new Set(entriesOf(config, key).map(e => e.def.key)); setValues(old => ({ ...startOf(config, key, source), ...Object.fromEntries(Object.entries(old).filter(([k]) => touched.has(k) && own.has(k))) })); };
  const set = (key: string, value: AttrValue | null) => { setTouched(old => old.has(key) ? old : new Set(old).add(key)); setValues(({ [key]: _, ...rest }) => value === null ? rest : { ...rest, [key]: value }); };

  // Erst kurz nach dem letzten Tastendruck suchen
  const query = useMemo(() => ({ ...(classKey && { classKey }), ...(finalName && finalName !== label(cls?.label) && { name: finalName }), attrs, limit: 8 }), [classKey, finalName, attrs, cls, label]), [asked, setAsked] = useState(query);
  useEffect(() => { const wait = setTimeout(() => setAsked(query), 200); return () => clearTimeout(wait); }, [query]);
  const similar = useCall('part', 'duplicates', { body: asked }, { enabled: !!classKey && (!!asked.name || Object.keys(asked.attrs).length > 0), placeholderData: old => old });
  const local = classKey ? validateAttrs(config, classKey, attrs, 'in_work') : [], remote = problemOf(error)?.fields ?? [], errorOf = (key: string) => { const hit = remote.find(f => f.path === key) ?? (tried || touched.has(key) ? local.find(f => f.path === key) : undefined); return hit && label(hit.message); };
  const entries = classKey ? entriesOf(config, classKey).filter(e => e.def.origin === 'manual' && e.def.dataType !== 'computed' && isVisible(e.def, attrs)) : [], inName = new Set((rule ?? '').match(/[a-z][a-z0-9_]*/g) ?? []);
  const order = (e: typeof entries[number]) => e.rule.requiredFrom === 'in_work' ? 0 : inName.has(e.def.key) ? 1 : e.rule.requiredFrom ? 2 : 3;
  const main = entries.filter(e => e.rule.requiredFrom || inName.has(e.def.key) || (source && Object.hasOwn(values, e.def.key))).sort((a, b) => order(a) - order(b)), rest = entries.filter(e => !main.includes(e));
  const assembly = !!source && look.classes.get(source.part.classKey)?.kind === 'assembly' && cls?.kind === 'assembly', needNote = exact.length > 0;

  const create = async (again: boolean) => {
    if (busy || !classKey) { setTried(true); return; }
    setTried(true); setError(null);
    if (local.length) { setAll(a => a || local.some(f => rest.some(e => e.def.key === f.path))); setTimeout(() => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); return; }
    setBusy(true);
    try {
      const start = startOf(config, classKey, source), manual = new Set(entries.map(e => e.def.key)), patch: Record<string, AttrValue | null> = {};
      for (const [k, v] of Object.entries(attrs)) if (manual.has(k) && !same(v, start[k])) patch[k] = clean(v);
      for (const k of Object.keys(start)) if (!Object.hasOwn(attrs, k) && manual.has(k)) patch[k] = null;
      const made = await client.call('partCreate', { body: { classKey, areaId, attrs: patch, ...(name.trim() && { name: name.trim() }), ...(source && { copyFrom: { revisionId: source.revision.id, ebom: assembly && ebom } }), ...(needNote && note.trim() && { duplicateNote: note.trim() }) } });
      try { localStorage.setItem(LAST, JSON.stringify({ classKey, areaId })); } catch { /* dann beginnt das nächste ohne Vorschlag */ }
      void queries.invalidateQueries({ queryKey: ['part'] });
      toasts.show({ text: t('new.done', { number: made.part.number, name: made.revision.name }), undo: async () => { await client.call('partDelete', { id: made.part.id, body: {} }); void queries.invalidateQueries({ queryKey: ['part'] }); if (router.get().path[1] === String(made.part.id)) router.go({ path: ['bauteile'], query: {} }); } });
      if (!again) { router.go({ path: ['bauteile', String(made.part.id)], query: {} }); return; }
      // Die Angaben bleiben stehen: das nächste Teil einer Reihe unterscheidet sich meist nur in einem Maß
      setName(''); setNote(''); setExact([]); setTried(false); setTouched(new Set());
      setValues(old => Object.fromEntries(Object.entries(old).filter(([k]) => !look.defs.get(k)?.isUnique)));
      form.current?.querySelector<HTMLElement>('.main input')?.focus();
    } catch (e) {
      const problem = problemOf(e);
      if (problem?.code === 'duplicate') { setExact((problem.current as Output<'duplicates'> | undefined) ?? []); setTimeout(() => document.querySelector<HTMLElement>('.reason input')?.focus()); } else setError(e);
    } finally { setBusy(false); }
  };
  const fieldOf = ({ def, rule }: typeof entries[number]) => <AttributeField key={def.key} config={config} def={def} rule={rule} value={values[def.key] ?? null} onChange={v => set(def.key, v)} references={references} required={rule.requiredFrom === 'in_work'} error={errorOf(def.key)} />;
  const hits = needNote ? exact : similar.data ?? [], loose = remote.filter(f => !entries.some(e => e.def.key === f.path) && !['name', 'classKey', 'areaId', 'duplicateNote'].includes(f.path));
  return <form ref={form} className="newpart" noValidate onSubmit={e => { e.preventDefault(); void create(false); }} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void create(false); } }}>
    <div className="top"><div className="grow"><h1>{t(source ? 'new.copyTitle' : 'new.title')}</h1>{source && <p className="dim">{t('sheet.copiedFrom')} <Link to={['bauteile', String(source.part.id)]}>{source.part.number} {source.revision.names[locale] ?? source.revision.name}</Link></p>}</div></div>
    <div className="body"><div className="values">
      <div className="fields"><Field label={t('field.class')} required error={tried && !classKey ? t('new.chooseClass') : undefined}><Select options={classes} value={classKey} clearable={false} onChange={choose} /></Field>
        <Field label={t('field.area')} required><Select options={areas.map(a => ({ value: a.id, label: label(a.name) }))} value={areaId} clearable={false} onChange={v => { if (v !== null) setArea(v); }} /></Field></div>
      {classKey && <>
        {main.length > 0 && <section className="group main"><h2>{t('new.main')}</h2><div className="fields">{main.map(fieldOf)}</div></section>}
        <div className="fields one"><Field label={t('field.name')} required={!rule} hint={rule ? t('new.autoName') : undefined} error={remote.filter(f => f.path === 'name').map(f => label(f.message))[0]}><TextInput value={name} placeholder={auto} maxLength={200} onChange={v => { setName(v); setExact([]); }} /></Field></div>
        {rest.length > 0 && <section className="group"><h2><button type="button" className="aslink row" aria-expanded={all} onClick={() => setAll(!all)}><Icon name={all ? 'down' : 'open'} />{t('sheet.moreValues', { n: rest.length })}</button></h2>{all && <div className="fields">{rest.map(fieldOf)}</div>}</section>}
        {assembly && <Checkbox checked={ebom} onChange={setEbom}>{t('new.withEbom')}</Checkbox>}
        {needNote && <div className="reason"><Notice>{t('new.exact')}</Notice><Field label={t('new.reason')} required><TextInput value={note} maxLength={500} onChange={setNote} /></Field></div>}
        {(loose.length > 0 || (!!error && !remote.length)) && <Trouble error={error} />}
        <div className="row buttons"><button type="submit" className={`button main ${busy ? 'busy' : ''}`} aria-disabled={busy || undefined} disabled={needNote && !note.trim()}>{t('action.create')}</button><Button busy={busy} disabled={needNote && !note.trim()} onClick={() => { void create(true); }}>{t('new.another')}</Button><Button kind="plain" onClick={() => router.go({ path: ['bauteile', ...(source ? [String(source.part.id)] : [])], query: {} })}>{t('cancel')}</Button><span className="dim"><Key>{t('new.key')}</Key></span></div>
      </>}
    </div>
    <aside><section aria-live="polite"><h2>{t('new.similar')}</h2>{!classKey ? <p className="dim">{t('new.similarHint')}</p> : !hits.length ? <p className="dim">{t('new.similarNone')}</p> : <ul className="similar">{hits.map(h => <Hit key={h.part.id} hit={h} attrs={attrs} />)}</ul>}</section></aside></div>
  </form>;
}

/** Ein ähnliches Teil mit den Werten, in denen es abweicht */
function Hit({ hit, attrs }: { hit: Output<'duplicates'>[number]; attrs: Attrs }) {
  const { client, config, label, locale, look, t } = useSession(), { part } = hit, differs = Object.keys(attrs).filter(k => Object.hasOwn(part.attrs, k) && !same(part.attrs[k], attrs[k])).slice(0, 3);
  return <li><Link to={['bauteile', String(part.id)]}>{part.thumbnail ? <img src={client.fileUrl(part.thumbnail)} alt="" /> : <span className="nopic"><Icon name="cube" /></span>}<span className="grow"><b className="cut">{part.name}</b><span className="row dim"><span className="num">{part.number}</span><State state={part.state}>{label(config.states.find(s => s.key === part.state)?.label)}</State></span>
    <small className="dim">{hit.score === 1 && !differs.length ? t(hit.reasons.some(r => r !== 'name') ? 'new.hitSame' : 'new.hitSameName') : differs.length ? t('new.hitDiffers', { values: differs.map(k => `${label(look.defs.get(k)?.label)} ${showValue(config, look.defs.get(k)!, part.attrs[k]!, locale)}`).join(', ') }) : t('new.hitName')}</small></span></Link></li>;
}
