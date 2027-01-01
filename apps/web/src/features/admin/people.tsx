// Personen, Rollen und Bereiche. Anders als die Konfiguration gilt hier jede Änderung sofort, deshalb wird ausdrücklich gespeichert.
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { type Input, type Output, type Problem } from '@plm/contracts';
import { Badge, Button, Checkbox, Dialog, Field, IconButton, matchOptions, Notice, Select, Switch, Table, Tabs, TextInput, useToasts, type Column } from '@plm/ui';
import { showSince } from '../../format.ts';
import { problemOf, useCall, useSession, useTitle } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { slug } from './model.ts';
import { LabelFields } from './parts.tsx';
import { OnceDialog } from './secret.tsx';
import { Tokens } from './tokens.tsx';
import { useWords } from './words.ts';

type User = Output<'userList'>[number];
type Grant = User['roles'][number];
type Role = Output<'roleSave'>;
type Area = Output<'areaSave'>;
const TABS = ['benutzer', 'rollen', 'bereiche', 'zugaenge'] as const;
const PERMISSIONS = ['read', 'comment', 'part.edit', 'design.edit', 'ebom.edit', 'revision.submit', 'revision.release', 'change.edit', 'change.approve', 'config.manage', 'user.manage', 'system.operate'] as const;

/** Bereiche in Baumreihenfolge, mit Einrückung für Auswahllisten */
function useAreas(): { area: Area; level: number }[] {
  const { config, label } = useSession();
  return useMemo(() => { const out: { area: Area; level: number }[] = [], walk = (parent: number | undefined, level: number) => { for (const a of config.areas.filter(x => x.parentId === parent || (parent === undefined && !config.areas.some(y => y.id === x.parentId))).sort((x, y) => label(x.name).localeCompare(label(y.name)))) if (!out.some(o => o.area.id === a.id)) { out.push({ area: a, level }); walk(a.id, level + 1); } }; walk(undefined, 0); return out; }, [config.areas, label]);
}
/** Speichern mit Rückmeldung: Fehler je Feld stehen am Feld, der Rest oben im Fenster */
function useSave(done: () => void) {
  const queries = useQueryClient(), [problem, setProblem] = useState<Problem | 'unknown' | null>(null), [busy, setBusy] = useState(false), { label } = useSession(), w = useWords();
  const run = async (work: () => Promise<unknown>, stay = false) => { setBusy(true); setProblem(null); try { await work(); await queries.invalidateQueries({ queryKey: ['config'] }); if (!stay) done(); } catch (e) { setProblem(problemOf(e) ?? 'unknown'); } setBusy(false); };
  const fields = problem && problem !== 'unknown' ? problem.fields ?? [] : [];
  return { run, busy, at: (path: string) => { const f = fields.find(x => x.path === path); return f ? label(f.message) : undefined; }, notice: problem && <Notice kind="bad">{problem === 'unknown' ? w('failed') : fields[0] ? label(fields[0].message) : label(problem.message)}</Notice> };
}

export function PeoplePage({ tab }: { tab: string | undefined }) {
  const { config, router } = useSession(), w = useWords(), users = useCall('config', 'userList', { body: {} }), at = TABS.find(x => x === tab) ?? 'benutzer';
  useTitle(w('nav.people'));
  if (!users.data) return <Waiting error={users.error} retry={users.refetch} />;
  return <div className="column"><div className="top"><div className="grow"><h1>{w('nav.people')}</h1><p className="dim">{w('people.hint')}</p></div></div>
    <Tabs label={w('nav.people')} value={at} onChange={v => router.go({ path: ['verwaltung', 'personen', v], query: {} })} tabs={[{ value: 'benutzer', label: w('people.users'), count: users.data.length }, { value: 'rollen', label: w('people.roles'), count: config.roles.length }, { value: 'bereiche', label: w('people.areas'), count: config.areas.length }, { value: 'zugaenge', label: w('people.tokens') }]}>
      {at === 'benutzer' ? <Users users={users.data} /> : at === 'rollen' ? <Roles users={users.data} /> : at === 'zugaenge' ? <Tokens users={users.data} /> : <Areas users={users.data} />}</Tabs></div>;
}

function Users({ users }: { users: User[] }) {
  const { config, label, locale } = useSession(), w = useWords(), [text, setText] = useState(''), [open, setOpen] = useState<User | 'new' | null>(null), areas = useMemo(() => new Map(config.areas.map(a => [a.id, label(a.name)])), [config, label]), roles = useMemo(() => new Map(config.roles.map(r => [r.key, label(r.label)])), [config, label]);
  const rows = useMemo(() => { const hits = new Set(matchOptions(users.map(u => ({ value: u.id, label: u.displayName, hint: u.email ?? '' })), text).map(o => o.value)); return users.filter(u => hits.has(u.id)); }, [users, text]);
  const columns = useMemo((): Column<User>[] => [
    { key: 'name', title: w('name'), width: 180, grow: 1, render: u => <span className="row"><strong className="cut">{u.displayName}</strong>{!u.active && <Badge tone="warn">{w('user.blocked')}</Badge>}</span> }, { key: 'mail', title: w('user.email'), width: 180, grow: 1, render: u => <span className="cut">{u.email}</span> },
    { key: 'roles', title: w('people.roles'), width: 260, grow: 2, render: u => <span className="cut">{u.roles.map(r => `${roles.get(r.roleKey) ?? r.roleKey}${r.areaId === null ? '' : ` (${areas.get(r.areaId) ?? '?'})`}`).join(', ') || <span className="dim">{w('user.noRole')}</span>}</span> },
    { key: 'last', title: w('user.last'), width: 130, render: u => <span className="dim">{u.lastLoginAt ? showSince(u.lastLoginAt, locale) : w('user.never')}</span> },
  ], [w, roles, areas, locale]);
  return <div className="column"><div className="inset row"><TextInput type="search" label={w('user.find')} placeholder={w('user.find')} value={text} onChange={setText} /><span className="grow" /><Button kind="main" icon="plus" onClick={() => setOpen('new')}>{w('user.add')}</Button></div><Table label={w('people.users')} count={rows.length} row={i => rows[i]} rowKey={i => rows[i]?.id} columns={columns} onOpen={i => { if (rows[i]) setOpen(rows[i]); }} clickOpens />{open && <UserDialog user={open === 'new' ? undefined : open} close={() => setOpen(null)} />}</div>;
}

function UserDialog({ user, close }: { user: User | undefined; close: () => void }) {
  const { client, config, label, preview } = useSession(), w = useWords(), toasts = useToasts(), queries = useQueryClient(), areas = useAreas(), [link, setLink] = useState(''), [name, setName] = useState(''), [email, setEmail] = useState(''), [active, setActive] = useState(user?.active ?? true), [roles, setRoles] = useState<Grant[]>(user?.roles ?? [{ roleKey: config.roles.find(r => r.key === 'reader')?.key ?? config.roles[0]?.key ?? '', areaId: null }]), { run, busy, at, notice } = useSave(close);
  const change = (i: number, patch: Partial<Grant>) => setRoles(roles.map((r, n) => n === i ? { ...r, ...patch } : r)), many = (rs: Grant[]) => rs.some(r => r.areaId === null && config.roles.find(x => x.key === r.roleKey)?.permissions.includes('user.manage')), save = () => void run(async () => {
    if (!user) { await client.call('userCreate', { body: { displayName: name.trim(), email: email.trim(), roles } }); toasts.show({ text: w('user.created', { name: name.trim() }) }); return; }
    await client.call('userSave', { id: user.id, body: { active, roles } });
    toasts.show({ text: w('user.saved', { name: user.displayName }), undo: async () => { await client.call('userSave', { id: user.id, body: { active: user.active, roles: user.roles } }); await queries.invalidateQueries({ queryKey: ['config'] }); } });
  });
  const invite = () => void run(async () => { const r = await client.call('userInvite', { id: user!.id, body: {} }); setLink(`${location.origin}/einladung#${r.secret ?? ''}`); }, true);
  if (link) return <OnceDialog title={w('user.link')} hint={w('user.linkHint', { name: user!.displayName })} value={link} close={close} />;
  return <Dialog open keep={!!name || !!email} onClose={close} title={user ? user.displayName : w('user.add')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" busy={busy} disabled={!user && (!name.trim() || !email.trim())} onClick={save}>{w(user ? 'save' : 'user.add')}</Button></>}><div className="stack">{notice}
    {user ? <p className="dim">{user.email}</p> : <><div className="pair"><Field label={w('name')} required error={at('displayName')}><TextInput value={name} maxLength={120} onChange={setName} /></Field><Field label={w('user.email')} required error={at('email')}><TextInput type="email" value={email} maxLength={200} onChange={setEmail} /></Field></div><p className="fieldhint">{w('user.signInLater')}</p></>}
    <section className="stack"><h3>{w('people.roles')}</h3>{roles.map((r, i) => <div key={i} className="row"><Select label={w('user.role', { n: i + 1 })} clearable={false} options={config.roles.map(x => ({ value: x.key, label: label(x.label) }))} value={r.roleKey} onChange={v => { if (v) change(i, { roleKey: v }); }} /><Select label={w('user.area', { n: i + 1 })} clearable={false} options={[{ value: 0, label: w('user.everywhere') }, ...areas.filter(a => a.area.active || a.area.id === r.areaId).map(a => ({ value: a.area.id, label: `${'\u2002'.repeat(a.level)}${label(a.area.name)}` }))]} value={r.areaId ?? 0} onChange={v => change(i, { areaId: v || null })} /><IconButton icon="close" name={w('user.dropRole', { n: i + 1 })} onClick={() => setRoles(roles.filter((_, n) => n !== i))} /></div>)}<div><Button small icon="plus" onClick={() => setRoles([...roles, { roleKey: config.roles[0]?.key ?? '', areaId: null }])}>{w('user.addRole')}</Button></div></section>
    {many(roles) && !(user && many(user.roles)) && <Notice>{w('user.powerful')}</Notice>}
    {user && <Switch checked={active} disabled={user.id === config.me.id} onChange={setActive}>{w('user.active')}</Switch>}
    {user?.active && !preview && <section className="stack"><h3>{w('user.signIn')}</h3><p className="dim">{w('user.signInHint')}</p><div><Button small disabled={busy} onClick={invite}>{w('user.makeLink')}</Button></div></section>}</div></Dialog>;
}

function Roles({ users }: { users: User[] }) {
  const { config, label } = useSession(), w = useWords(), [open, setOpen] = useState<Role | 'new' | null>(null), holders = (key: string) => users.filter(u => u.active && u.roles.some(r => r.roleKey === key)).length;
  return <div className="scroll grow" role="region" tabIndex={0} aria-label={w('people.roles')}><div className="inset row"><p className="dim grow">{w('role.hint')}</p><Button kind="main" icon="plus" onClick={() => setOpen('new')}>{w('role.add')}</Button></div>
    <table className="matrix"><thead><tr><th scope="col">{w('role.right')}</th>{config.roles.map(r => <th key={r.key} scope="col"><Button small kind="plain" onClick={() => setOpen(r)} aria-label={w('role.editName', { name: label(r.label) })}>{label(r.label)}</Button><small className="dim">{w('role.holders', { n: holders(r.key) })}</small></th>)}</tr></thead><tbody>{PERMISSIONS.map(p => <tr key={p}><th scope="row">{w(`right.${p}`)}</th>{config.roles.map(r => <td key={r.key}>{r.permissions.includes(p) ? <span className="granted">✓<span className="hide">{w('yes')}</span></span> : <span className="hide">{w('no')}</span>}</td>)}</tr>)}</tbody></table>
    {open && <RoleDialog role={open === 'new' ? undefined : open} holders={open === 'new' ? 0 : holders(open.key)} close={() => setOpen(null)} />}</div>;
}

function RoleDialog({ role, holders, close }: { role: Role | undefined; holders: number; close: () => void }) {
  const { client, config, label } = useSession(), w = useWords(), toasts = useToasts(), queries = useQueryClient(), [name, setName] = useState(role?.label ?? { de: '' }), [rights, setRights] = useState<Role['permissions']>(role?.permissions ?? ['read']), { run, busy, notice } = useSave(close), lost = role?.permissions.filter(p => !rights.includes(p)) ?? [], gained = role ? rights.filter(p => !role.permissions.includes(p)) : [];
  const save = () => void run(async () => {
    const start = slug(name.de) || 'rolle', taken = new Set(config.roles.map(r => r.key));
    let key = role?.key ?? start; for (let n = 2; !role && taken.has(key); n++) key = `${start}_${n}`;
    await client.call('roleSave', { key, body: { key, label: name, permissions: rights } });
    toasts.show({ text: w('role.saved', { name: label(name) }), ...(role && { undo: async () => { await client.call('roleSave', { key, body: role }); await queries.invalidateQueries({ queryKey: ['config'] }); } }) });
  });
  return <Dialog open onClose={close} title={role ? label(role.label) : w('role.add')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" busy={busy} disabled={!name.de.trim()} onClick={save}>{w('save')}</Button></>}><div className="stack">{notice}<LabelFields value={name} onChange={setName} />
    <section className="stack"><h3>{w('role.rights')}</h3>{PERMISSIONS.map(p => <Checkbox key={p} disabled={p === 'read'} checked={rights.includes(p)} onChange={on => setRights(on ? [...rights, p] : rights.filter(x => x !== p))}>{w(`right.${p}`)}</Checkbox>)}</section>
    {holders > 0 && lost.length + gained.length > 0 && <Notice>{w('role.effect', { n: holders })} {lost.length > 0 && w('role.lost', { names: lost.map(p => w(`right.${p}`)).join(', ') })} {gained.length > 0 && w('role.gained', { names: gained.map(p => w(`right.${p}`)).join(', ') })}</Notice>}</div></Dialog>;
}

function Areas({ users }: { users: User[] }) {
  const { label } = useSession(), w = useWords(), areas = useAreas(), [open, setOpen] = useState<Area | 'new' | null>(null);
  return <div className="scroll grow" role="region" tabIndex={0} aria-label={w('people.areas')}><div className="inset row"><p className="dim grow">{w('area.hint')}</p><Button kind="main" icon="plus" onClick={() => setOpen('new')}>{w('area.add')}</Button></div>
    <ul className="arealist">{areas.map(({ area: a, level }) => <li key={a.id} style={{ paddingLeft: 20 + level * 22 }}><span className="grow cut"><strong>{label(a.name)}</strong> <span className="dim">{a.key}</span></span>{!a.active && <Badge tone="warn">{w('mark.off')}</Badge>}{a.restricted && <Badge tone="info">{w('area.restricted')}</Badge>}{a.singlePerson && <Badge>{w('area.single')}</Badge>}<Button small icon="edit" aria-label={w('area.edit', { name: label(a.name) })} onClick={() => setOpen(a)}>{w('edit')}</Button></li>)}</ul>
    {open && <AreaDialog area={open === 'new' ? undefined : open} users={users} close={() => setOpen(null)} />}</div>;
}

function AreaDialog({ area, users, close }: { area: Area | undefined; users: User[]; close: () => void }) {
  const { client, config, label } = useSession(), w = useWords(), toasts = useToasts(), queries = useQueryClient(), areas = useAreas(), [next, setNext] = useState<Input<'areaSave'>['body']>(area ?? { key: '', name: { de: '' }, restricted: false, active: true }), [own, setOwn] = useState(!!area), { run, busy, at, notice } = useSave(close), key = own ? next.key : slug(next.name.de), set = (patch: Partial<Input<'areaSave'>['body']>) => setNext({ ...next, ...patch });
  // Wer einen gesperrten Bereich noch sieht: Rolle überall, in ihm oder in einem Bereich darüber
  const above = new Set<number>(); for (let a = area; a && !above.has(a.id); a = config.areas.find(x => x.id === a!.parentId)) above.add(a.id);
  const blocked = users.filter(u => u.active && !u.roles.some(r => r.areaId === null || above.has(r.areaId)));
  const save = () => void run(async () => { const { parentId, ...rest } = next; await client.call('areaSave', { body: { ...rest, key, ...(parentId !== undefined && { parentId }) } }); toasts.show({ text: w('area.saved', { name: label(next.name) }), ...(area && { undo: async () => { await client.call('areaSave', { body: area }); await queries.invalidateQueries({ queryKey: ['config'] }); } }) }); });
  return <Dialog open onClose={close} title={area ? label(area.name) : w('area.add')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" busy={busy} disabled={!next.name.de.trim() || !key} onClick={save}>{w('save')}</Button></>}><div className="stack">{notice}<LabelFields value={next.name} onChange={name => set({ name })} />
    <Field label={w('area.key')} hint={w('area.keyHint')} error={at('key')}><TextInput value={key} maxLength={63} onChange={v => { setOwn(true); set({ key: v.toLowerCase() }); }} /></Field>
    <Field label={w('area.parent')}><Select clearable options={areas.filter(a => a.area.id !== area?.id && a.area.active).map(a => ({ value: a.area.id, label: `${'\u2002'.repeat(a.level)}${label(a.area.name)}` }))} value={next.parentId ?? null} onChange={v => { const { parentId: _, ...rest } = next; setNext(v === null ? rest : { ...rest, parentId: v }); }} /></Field>
    <Switch checked={next.restricted} onChange={restricted => set({ restricted })}>{w('area.restrictedLong')}</Switch>
    {next.restricted && !area?.restricted && area && <Notice>{blocked.length ? w('area.locksOut', { n: blocked.length, names: blocked.slice(0, 5).map(u => u.displayName).join(', ') }) : w('area.locksNone')}</Notice>}
    {!next.restricted && area?.restricted && <Notice>{w('area.opens')}</Notice>}
    <Switch checked={next.singlePerson ?? false} onChange={singlePerson => set({ singlePerson })}>{w('area.singleLong')}</Switch>{area && <Switch checked={next.active} onChange={active => set({ active })}>{w('area.active')}</Switch>}</div></Dialog>;
}
