// Zugangsschlüssel für andere Programme: anlegen, ansehen, sperren. Ein Programm darf, was die gewählte Person darf, außer freigeben.
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Output } from '@plm/contracts';
import { Badge, Button, Dialog, Empty, Field, Notice, Select, TextInput, useToasts } from '@plm/ui';
import { showDay, showSince } from '../../format.ts';
import { useCall, useSession } from '../../session.tsx';
import { Trouble, useAction } from '../parts/actions.tsx';
import { Waiting } from '../problem.tsx';
import { OnceDialog } from './secret.tsx';
import { useWords } from './words.ts';

type Token = Output<'tokenList'>[number];
const DAYS = [30, 90, 365, 0] as const;
export function Tokens({ users }: { users: Output<'userList'> }) {
  const { client, locale, preview } = useSession(), w = useWords(), toasts = useToasts(), queries = useQueryClient(), list = useCall('config', 'tokenList', { body: {} }), [open, setOpen] = useState(false), [gone, setGone] = useState<Token | null>(null), [secret, setSecret] = useState(''), { run, busy, error } = useAction();
  const fresh = () => queries.invalidateQueries({ queryKey: ['config', 'tokenList'] }), who = (id: number) => users.find(u => u.id === id);
  if (!list.data) return <Waiting error={list.error} retry={list.refetch} />;
  const over = (t: Token) => !!t.expiresAt && t.expiresAt <= new Date().toISOString();
  return <div className="scroll grow" role="region" tabIndex={0} aria-label={w('people.tokens')}><div className="inset row"><p className="dim grow">{w('token.hint')}</p><Button kind="main" icon="plus" onClick={() => setOpen(true)}>{w('token.add')}</Button></div>
    {preview && <div className="inset"><Notice kind="calm">{w('token.preview')}</Notice></div>}{error ? <div className="inset"><Trouble error={error} /></div> : null}
    {!list.data.length ? <Empty icon="command" title={w('token.none')}><p>{w('token.noneHint')}</p></Empty> : <ul className="arealist">{list.data.map(t => <li key={t.id}><span className="grow cut"><strong>{t.name}</strong> <span className="dim">{who(t.userId)?.displayName}</span></span><span className="dim">{t.expiresAt ? w('token.until', { day: showDay(t.expiresAt, locale) }) : w('token.forever')}</span><span className="dim">{t.lastUsedAt ? w('token.used', { when: showSince(t.lastUsedAt, locale) }) : w('token.unused')}</span>
      {over(t) ? <Badge tone="warn">{w('token.over')}</Badge> : who(t.userId)?.active === false && <Badge tone="warn">{w('user.blocked')}</Badge>}<Button small aria-label={`${w('token.revoke')}: ${t.name}`} onClick={() => setGone(t)}>{w('token.revoke')}</Button></li>)}</ul>}
    {open && <TokenDialog users={users} close={() => setOpen(false)} done={s => { setOpen(false); setSecret(s); void fresh(); }} />}
    {secret && <OnceDialog title={w('token.secret')} hint={w('token.secretHint')} value={secret} close={() => setSecret('')} />}
    {gone && <Dialog open size="small" onClose={() => setGone(null)} title={w('token.revokeTitle', { name: gone.name })} footer={<><Button onClick={() => setGone(null)}>{w('cancel')}</Button><Button kind="danger" busy={busy} onClick={() => { void run(async () => { await client.call('tokenRevoke', { id: gone.id, body: {} }); await fresh(); toasts.show({ text: w('token.revoked', { name: gone.name }) }); }).then(() => setGone(null)); }}>{w('token.revoke')}</Button></>}><p>{w('token.revokeHint')}</p></Dialog>}</div>;
}

function TokenDialog({ users, close, done }: { users: Output<'userList'>; close: () => void; done: (secret: string) => void }) {
  const { client, config } = useSession(), w = useWords(), [name, setName] = useState(''), [user, setUser] = useState<number | null>(config.me.id), [days, setDays] = useState<number>(365), { run, busy, error } = useAction(), ready = !!name.trim() && user !== null;
  const save = () => { void run(async () => { const r = await client.call('tokenCreate', { body: { name: name.trim(), userId: user!, ...(days && { expiresAt: new Date(Date.now() + days * 86_400_000).toISOString() }) } }); done(r.secret ?? ''); }); };
  return <Dialog open keep={!!name} onClose={close} title={w('token.add')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" busy={busy} disabled={!ready} onClick={save}>{w('token.create')}</Button></>}><form className="stack" onSubmit={e => { e.preventDefault(); if (ready) save(); }}><Trouble error={error} />
    <Field label={w('token.name')} required hint={w('token.nameHint')}><TextInput value={name} maxLength={120} onChange={setName} /></Field>
    <Field label={w('token.person')} required hint={w('token.personHint')}><Select options={users.filter(u => u.active).map(u => ({ value: u.id, label: u.displayName, hint: u.email ?? '' }))} value={user} onChange={setUser} /></Field>
    <Field label={w('token.valid')}><Select clearable={false} options={DAYS.map(d => ({ value: d, label: d ? w('token.days', { n: d }) : w('token.forever') }))} value={days} onChange={v => setDays(v ?? 365)} /></Field>{!days && <Notice>{w('token.foreverHint')}</Notice>}</form></Dialog>;
}
