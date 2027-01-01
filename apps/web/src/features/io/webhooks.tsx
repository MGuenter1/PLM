// Webhooks verwalten: Adresse, Meldungen, Zustand. Den geheimen Schlüssel gibt es genau einmal zu sehen.
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Webhook, WebhookEvent } from '@plm/contracts';
import { Badge, Button, Checkbox, Dialog, Empty, Field, IconButton, Notice, Switch, TextInput, useToasts } from '@plm/ui';
import { showCount, showSince } from '../../format.ts';
import { problemOf, useCall, useSession } from '../../session.tsx';
import { Trouble, useAction } from '../parts/actions.tsx';
import { Waiting } from '../problem.tsx';
import { copyFrom, useWords } from './words.ts';

const EVENTS: WebhookEvent[] = ['part.created', 'part.changed', 'part.deleted', 'revision.created', 'revision.changed', 'revision.state', 'ebom.changed', 'design.changed', 'change.created', 'change.changed', 'change.state'];
const CHECK = `import { createHmac, timingSafeEqual } from 'node:crypto';

const [t, v1] = header.split(',').map(x => x.slice(x.indexOf('=') + 1));
const right = createHmac('sha256', secret).update(\`\${t}.\${body}\`).digest();
const ok = timingSafeEqual(right, Buffer.from(v1, 'hex'))
  && Math.abs(Date.now() / 1000 - Number(t)) < 300;`;

export default function Webhooks() {
  const { client, label, locale, preview } = useSession(), w = useWords(), toasts = useToasts(), queries = useQueryClient(), list = useCall('job', 'webhookList', { body: {} }), [edit, setEdit] = useState<Webhook | 'new' | null>(null), [remove, setRemove] = useState<Webhook | null>(null), [secret, setSecret] = useState(''), [test, setTest] = useState<{ hook: number; job: number } | null>(null), { error, run, busy } = useAction();
  const fresh = () => queries.invalidateQueries({ queryKey: ['job', 'webhookList'] }), job = useCall('job', 'jobGet', { id: test?.job ?? 0, body: {} }, { enabled: test !== null, refetchInterval: q => q.state.data?.state === 'done' || q.state.data?.state === 'failed' ? false : 400 }).data, finished = test && (job?.state === 'done' || job?.state === 'failed') ? test.job : 0;
  useEffect(() => {
    if (!finished) return;
    const hook = test!.hook;
    setTest(null);
    void client.call('webhookList', { body: {} }).then(all => { const now = all.find(x => x.id === hook); toasts.show(now && !now.lastError ? { text: w('hook.testSent') } : { tone: 'bad', text: label(now?.lastError) || w('failed') }); void fresh(); }, () => {});
  }, [finished]);
  if (!list.data) return <Waiting error={list.error} retry={list.refetch} />;
  const state = (h: Webhook) => h.lastError ? <span className="bad">{label(h.lastError)}</span> : h.lastAt ? w('hook.ok', { when: showSince(h.lastAt, locale) }) : w('hook.never');
  return <div className="iobody"><section><div className="row"><p className="grow dim">{w('hook.hint')}</p><Button kind="main" icon="plus" onClick={() => setEdit('new')}>{w('hook.add')}</Button></div>
    {preview && <Notice kind="calm">{w('hook.preview')}</Notice>}<Trouble error={error} />
    {!list.data.length ? <Empty icon="bell" title={w('hook.none')}><p>{w('hook.noneHint')}</p></Empty> : <ul className="hooks">{list.data.map(h => <li key={h.id}><div className="grow"><strong>{h.url}</strong><p className="dim">{h.events.map(e => w(`event.${e}`)).join(', ')}</p><p className="dim">{state(h)}</p></div>{!h.active && <Badge tone="warn">{w('hook.off')}</Badge>}{h.waiting > 0 && <Badge>{w('hook.waiting', { n: showCount(h.waiting, locale) })}</Badge>}
      <Button small busy={test?.hook === h.id} onClick={() => { void run(async () => { const j = await client.call('webhookTest', { id: h.id, body: {} }); setTest({ hook: h.id, job: j.id }); }); }}>{w('hook.test')}</Button><Button small icon="edit" onClick={() => setEdit(h)}>{w('hook.edit')}</Button><IconButton small icon="trash" name={`${w('hook.delete')}: ${h.url}`} onClick={() => setRemove(h)} /></li>)}</ul>}</section>
    <section><h2>{w('hook.sign')}</h2><p>{w('hook.signHint')}</p><pre className="code" role="region" tabIndex={0} aria-label={w('hook.sign')}>{CHECK}</pre><p className="dim">{w('hook.retry')}</p></section>
    {edit && <HookDialog hook={edit === 'new' ? undefined : edit} close={() => setEdit(null)} done={key => { setEdit(null); void fresh(); if (key) setSecret(key); else toasts.show({ text: w('hook.saved') }); }} />}
    {secret && <SecretDialog secret={secret} close={() => setSecret('')} />}
    {remove && <Dialog open size="small" onClose={() => setRemove(null)} title={w('hook.deleteTitle')} footer={<><Button onClick={() => setRemove(null)}>{w('cancel')}</Button><Button kind="danger" busy={busy} onClick={() => { void run(async () => { await client.call('webhookDelete', { id: remove.id, body: {} }); await fresh(); toasts.show({ text: w('hook.deleted') }); }).then(() => setRemove(null)); }}>{w('hook.delete')}</Button></>}><p>{w('hook.deleteHint', { url: remove.url, n: remove.waiting })}</p></Dialog>}
  </div>;
}

function HookDialog({ hook, close, done }: { hook?: Webhook | undefined; close: () => void; done: (secret?: string) => void }) {
  const { client, config, label } = useSession(), w = useWords(), [url, setUrl] = useState(hook?.url ?? ''), [events, setEvents] = useState<WebhookEvent[]>(hook?.events ?? ['revision.state', 'change.state']), [active, setActive] = useState(hook?.active ?? true), [inside, setInside] = useState(hook?.allowInternal ?? false), { busy, error, run } = useAction(), may = config.me.grants.some(g => g.areaId === null && g.permissions.includes('user.manage')), wrong = problemOf(error)?.fields?.find(f => f.path === 'url');
  const ready = url.trim() !== '' && events.length > 0, save = () => run(async () => { const r = await client.call('webhookSave', { body: { ...(hook && { id: hook.id }), url: url.trim(), events, active, allowInternal: inside } }); done(r.secret); });
  return <Dialog open keep onClose={close} title={w(hook ? 'hook.edit' : 'hook.add')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" busy={busy} disabled={!ready} onClick={() => { void save(); }}>{w('hook.save')}</Button></>}>
    <form className="form" onSubmit={e => { e.preventDefault(); if (ready) void save(); }}><Field label={w('hook.url')} required hint={w('hook.urlHint')} error={wrong && label(wrong.message)}><TextInput value={url} maxLength={2000} placeholder="https://" onChange={setUrl} /></Field>
      <fieldset className="hookevents"><legend>{w('hook.events')}</legend>{EVENTS.map(e => <Checkbox key={e} checked={events.includes(e)} onChange={on => setEvents(on ? [...events, e] : events.filter(x => x !== e))}>{w(`event.${e}`)}</Checkbox>)}</fieldset>{!events.length && <p className="dim">{w('hook.pickEvents')}</p>}
      <Switch checked={active} onChange={setActive}>{w('hook.active')}</Switch><div><Switch checked={inside} disabled={!may && !inside} onChange={setInside}>{w('hook.internal')}</Switch><p className="fieldhint">{w(may ? 'hook.internalHint' : 'hook.internalNo')}</p></div>{!wrong && <Trouble error={error} />}</form></Dialog>;
}
function SecretDialog({ secret, close }: { secret: string; close: () => void }) {
  const w = useWords(), field = useRef<HTMLInputElement>(null), [said, setSaid] = useState('');
  return <Dialog open keep onClose={close} title={w('hook.secretTitle')} footer={<Button kind="main" onClick={close}>{w('hook.done')}</Button>}><div className="form"><p>{w('hook.secretHint')}</p><div className="secret"><input ref={field} className="field" readOnly aria-label={w('hook.secretTitle')} value={secret} /><Button icon="copy" onClick={() => { void copyFrom(field.current!).then(ok => setSaid(w(ok ? 'hook.copied' : 'hook.notCopied'))); }}>{w('hook.copy')}</Button></div><p role="status" className="dim">{said}</p></div></Dialog>;
}
