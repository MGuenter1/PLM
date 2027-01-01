// Rund um das Bauteil: Verwendung, Dokumente, Kommentare und Verlauf
import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type { Output } from '@plm/contracts';
import { Badge, Button, Checkbox, Dialog, Field, Icon, IconButton, LongText, Meter, Select, useToasts } from '@plm/ui';
import { showCount, showDay, showSince, showSize } from '../../format.ts';
import { Link, problemOf, useCall, useSession } from '../../session.tsx';
import type { TextKey } from '../../texts/de.ts';
import { Trouble, useAction } from './actions.tsx';
import { editable, type Detail, type Value } from './edit.ts';
import { useValueTexts, type Saver } from './saver.tsx';

const SHORT = 8;
export function WhereUsed({ id }: { id: number }) {
  const { locale, t } = useSession(), [deep, setDeep] = useState(false), [tops, setTops] = useState(false), [all, setAll] = useState(false), found = useCall('part', 'whereUsed', { id, ...((deep || tops) && { all: true }), body: {} }, { placeholderData: old => old }), rows = (found.data?.rows ?? []).filter((r, i, list) => !tops || (r.top && list.findIndex(x => x.top && x.parent.id === r.parent.id) === i)), shown = all ? rows : rows.slice(0, SHORT);
  return <section><h2>{t('side.used')}{found.data && <span className="count">{showCount(tops ? rows.length : found.data.total, locale)}</span>}</h2>
    {(rows.length > 0 || deep || tops) && <><Checkbox checked={deep && !tops} disabled={tops} onChange={setDeep}>{t('side.usedDeep')}</Checkbox><Checkbox checked={tops} onChange={setTops}>{t('side.usedTop')}</Checkbox></>}
    {found.data && !rows.length ? <p className="dim">{t('side.usedNone')}</p> : <ul className="links">{shown.map((r, i) => <li key={`${r.parent.revisionId}-${r.level}-${i}`}>{r.parent.hidden ? <span className="dim">{t('parts.hidden')}</span> : <Link to={['struktur', String(r.parent.id)]} style={{ paddingLeft: deep && !tops ? (r.level - 1) * 12 : 0 }}><span className="num dim">{r.parent.number}</span><span className="cut grow">{r.parent.name}</span>{r.substitute ? <Badge>{t('side.substitute')}</Badge> : <span className="num">{r.quantity === null ? t('side.asRequired') : `${r.quantity.toLocaleString(locale)} ${r.unit}`}</span>}</Link>}</li>)}</ul>}
    {rows.length > SHORT && <Button kind="plain" small onClick={() => setAll(!all)}>{all ? t('parts.less') : t('parts.more', { n: rows.length - SHORT })}</Button>}
    {all && found.data && !tops && found.data.total > rows.length && <p className="dim">{t('side.cut', { n: showCount(rows.length, locale) })}</p>}
  </section>;
}

const KINDS = ['drawing', 'specification', 'certificate', 'image', 'other'] as const;
export function Documents({ detail, saver }: { detail: Detail; saver: Saver }) {
  const { client, config, locale, t } = useSession(), toasts = useToasts(), queries = useQueryClient(), { revision } = detail, can = editable(config, detail).revision, { busy, error, run } = useAction(), [share, setShare] = useState<number | null>(null), [picked, setPicked] = useState<{ file: File; kind: typeof KINDS[number] } | null>(null);
  const took = (next: Output<'attachmentAdd'>) => { saver.take({ ...detail, revision: next }); void queries.invalidateQueries({ queryKey: ['part', 'partHistory'] }); };
  const add = () => run(async () => {
    try { const file = await client.upload(picked!.file, picked!.file.name, setShare); took(await client.call('attachmentAdd', { id: revision.id, body: { fileId: file.id, kind: picked!.kind, title: picked!.file.name } })); setPicked(null); toasts.show({ text: t('side.added', { name: picked!.file.name }) }); } finally { setShare(null); }
  });
  const remove = (a: Detail['revision']['attachments'][number]) => run(async () => {
    took(await client.call('attachmentRemove', { id: revision.id, attachment: a.id, body: {} }));
    toasts.show({ text: t('side.removed', { name: a.title }), undo: async () => {
      // Der Inhalt liegt noch im Speicher: Start mit Prüfsumme liefert die Datei, ohne sie neu zu übertragen
      const file = await client.call('uploadStart', { body: { name: a.name, size: a.size, sha256: a.sha256 } });
      if ('chunkSize' in file) throw new Error(t('error.title'));
      took(await client.call('attachmentAdd', { id: revision.id, body: { fileId: file.id, kind: a.kind as 'other', title: a.title } }));
    } });
  });
  const pick = (file: File | undefined) => { if (file) setPicked({ file, kind: file.type.startsWith('image/') ? 'image' : /\.(pdf|dxf|dwg)$/i.test(file.name) ? 'drawing' : 'other' }); };
  return <section><h2>{t('sheet.documents')}</h2>{revision.attachments.length ? <ul>{revision.attachments.map(a => <li key={a.id} className="row"><Icon name="file" /><a className="grow cut" href={client.fileUrl(a.sha256)}>{a.title}</a>{a.inherited !== undefined && <Badge {...(revision.state === 'in_work' && a.kind === 'drawing' && { tone: 'warn' as const })}>{t('side.inherited', { code: a.inherited })}</Badge>}<span className="dim">{showSize(a.size, locale)}</span>{can && <IconButton small icon="trash" name={t('side.remove', { name: a.title })} onClick={() => { void remove(a); }} />}</li>)}</ul> : <p className="dim">{t('sheet.documentsNone')}</p>}
    {can && <label className="button small filepick"><Icon name="plus" />{t('side.addFile')}<input type="file" className="hide" onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }} /></label>}
    {!picked && <Trouble error={error} />}
    {picked && <Dialog open onClose={() => setPicked(null)} size="small" keep title={t('side.addFile')} footer={<><Button onClick={() => setPicked(null)}>{t('cancel')}</Button><Button kind="main" busy={busy} onClick={() => { void add(); }}>{t('side.add')}</Button></>}><div className="form"><p className="strong">{picked.file.name} <span className="dim">{showSize(picked.file.size, locale)}</span></p><Field label={t('side.kind')}><Select options={KINDS.map(k => ({ value: k, label: t(`file.${k}`) }))} value={picked.kind} clearable={false} onChange={k => { if (k) setPicked({ ...picked, kind: k }); }} /></Field>{share !== null && <Meter share={share} label={t('upload.running', { name: picked.file.name })} />}<Trouble error={error} /></div></Dialog>}
  </section>;
}

type Comment = Output<'commentList'>[number];
export function Comments({ detail }: { detail: Detail }) {
  const { client, label, locale, t } = useSession(), queries = useQueryClient(), toasts = useToasts(), id = detail.part.id, list = useCall('part', 'commentList', { id, body: {} }), people = useCall('config', 'people', { body: {} }).data, [text, setText] = useState(''), [replyTo, setReply] = useState<number | null>(null), [answer, setAnswer] = useState(''), [closed, setClosed] = useState(false), [busy, setBusy] = useState(false);
  const may = detail.part.may.includes('comment') && detail.part.mergedInto === undefined, all = list.data ?? [], threads = all.filter(c => c.parentId === undefined), open = threads.filter(c => !c.resolvedAt), done = threads.filter(c => c.resolvedAt), codes = new Map(detail.part.revisions.map(r => [r.id, r.code]));
  const act = async (work: () => Promise<unknown>, then: () => void) => { setBusy(true); try { await work(); then(); } catch (e) { const p = problemOf(e); toasts.show({ tone: 'bad', text: p ? label(p.message) : t('error.title') }); } finally { setBusy(false); await queries.invalidateQueries({ queryKey: ['part', 'commentList'] }); } };
  const send = (body: string, parentId: number | null, then: () => void) => act(() => client.call('commentCreate', { id, body: { body: body.trim(), ...(parentId !== null ? { parentId } : { revisionId: detail.revision.id }) } }), then);
  const one = (c: Comment) => <><p className="by"><b>{people?.find(p => p.id === c.authorId)?.name ?? '…'}</b> <span className="dim">{showSince(c.createdAt, locale)}{c.revisionId && codes.has(c.revisionId) && ` · ${t('sheet.revision', { code: codes.get(c.revisionId)! })}`}</span></p><p className="said">{c.body}</p>{c.anchor && <p><Link to={['struktur', String(id)]} query={{ kommentar: String(c.id) }}><Icon name="cube" /> {t('side.anchor')}</Link></p>}</>;
  const thread = (c: Comment) => <li key={c.id} className={c.resolvedAt ? 'done' : ''}>{one(c)}<ul>{all.filter(a => a.parentId === c.id).map(a => <li key={a.id}>{one(a)}</li>)}</ul>
    {may && (replyTo === c.id ? <form className="say" onSubmit={e => { e.preventDefault(); if (answer.trim()) void send(answer, c.id, () => { setReply(null); setAnswer(''); }); }}><LongText label={t('side.reply')} value={answer} maxLength={5000} onChange={setAnswer} /><div className="row"><button type="submit" className="button small main" disabled={busy || !answer.trim()}>{t('side.send')}</button><Button small onClick={() => setReply(null)}>{t('cancel')}</Button></div></form>
      : <div className="row"><Button kind="plain" small onClick={() => { setReply(c.id); setAnswer(''); }}>{t('side.reply')}</Button>{!c.resolvedAt && <Button kind="plain" small onClick={() => { void act(() => client.call('commentResolve', { id: c.id, body: {} }), () => {}); }}>{t('side.resolve')}</Button>}</div>)}</li>;
  return <section className="comments"><h2>{t('side.comments')}{open.length > 0 && <span className="count">{open.length}</span>}</h2>
    {list.data && !threads.length && <p className="dim">{t('side.commentsNone')}</p>}<ul>{open.map(thread)}</ul>
    {may && <form className="say" onSubmit={e => { e.preventDefault(); if (text.trim()) void send(text, null, () => setText('')); }}><LongText label={t('side.write')} placeholder={t('side.write')} value={text} maxLength={5000} onChange={setText} />{text.trim() && <button type="submit" className="button small main" disabled={busy}>{t('side.send')}</button>}</form>}
    {done.length > 0 && <><Button kind="plain" small aria-expanded={closed} onClick={() => setClosed(!closed)}>{t('side.resolved', { n: done.length })}</Button>{closed && <ul>{done.map(thread)}</ul>}</>}
  </section>;
}

type Event = Output<'partHistory'>[number];
const FIELDS: Record<string, string> = { name: '$name', reason: '$reason', validFrom: '$valid_from', usage: '$usage', areaId: '$area', replacedBy: '$replaced_by', classKey: '$class' };
const record = (v: unknown): Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {};
export function History({ id }: { id: number }) {
  const { client, locale, t } = useSession(), texts = useValueTexts(), people = useCall('config', 'people', { body: {} }).data;
  const list = useInfiniteQuery({ queryKey: ['part', 'partHistory', id], initialPageParam: 0, queryFn: ({ pageParam, signal }) => client.call('partHistory', { id, limit: 15, ...(pageParam > 0 && { before: pageParam }), body: {} }, { signal }), getNextPageParam: last => last.length === 15 ? last.at(-1)!.id : undefined });
  const title = (e: Event) => { const key = `history.${e.objectType}.${e.action}` as TextKey, general = `history.${e.action}` as TextKey, own = t(key), any = t(general); return own ?? any ?? t('history.other'); };
  const lines = (e: Event): string[] => {
    const after = record(e.after), before = record(e.before), out: string[] = [], code = after['code'] ?? before['code'];
    if (e.objectType === 'revision' && typeof code === 'string') out.push(t('sheet.revision', { code }));
    if (e.objectType === 'part' || e.objectType === 'revision') {
      if (!['created', 'deleted', 'attached', 'detached'].includes(e.action)) {
        const attrs = record(after['attrs']), old = record(before['attrs']);
        for (const k of Object.keys(attrs)) out.push(`${texts.title(k)}: ${texts.value(k, old[k] as Value ?? null)} → ${texts.value(k, attrs[k] as Value ?? null)}`);
        for (const [k, key] of Object.entries(FIELDS)) if (k in after) out.push(key === '$replaced_by' ? texts.title(key) : `${texts.title(key)}: ${texts.value(key, before[k] as Value ?? null)} → ${texts.value(key, after[k] as Value ?? null)}`);
      }
    }
    for (const k of ['title', 'number'] as const) { const said = after[k] ?? (e.action === 'detached' ? before[k] : undefined); if (typeof said === 'string') out.push(said); }
    if (e.objectType === 'ebom') { const line = { ...before, ...after }; if (typeof line['findNo'] === 'number') out.push(`${t('history.position', { n: line['findNo'] })}${'quantity' in before && 'quantity' in after && before['quantity'] !== after['quantity'] ? `: ${String(before['quantity'] ?? '–')} → ${String(after['quantity'] ?? '–')}` : ''}`); }
    if (e.note) out.push(`„${e.note}“`);
    return out;
  };
  const events = list.data?.pages.flat() ?? [];
  return <section className="events"><h2>{t('side.history')}</h2><ol>{events.map(e => <li key={e.id}><p><b>{title(e)}</b></p>{e.hidden && <p className="said">{t('history.hidden')}</p>}{!e.hidden && lines(e).slice(0, 6).map((l, i) => <p key={i} className="said">{l}</p>)}<p className="dim"><time dateTime={e.at} title={showDay(e.at, locale)}>{showSince(e.at, locale)}</time>{e.actorId !== null && ` · ${people?.find(p => p.id === e.actorId)?.name ?? '…'}`}</p></li>)}</ol>
    {list.hasNextPage && <Button kind="plain" small busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{t('side.older')}</Button>}</section>;
}
