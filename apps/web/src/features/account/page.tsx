// Anmelden mit Kennwort oder Firmenkonto, und das Kennwort über einen Link festlegen
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Field, Loading, Notice, TextInput } from '@plm/ui';
import { problemOf, useTitle, type Accounts, type SignInWays } from '../../session.tsx';
import { accountWords } from '../../texts/account.ts';
import './account.css';

const locale = navigator.language.startsWith('de') ? 'de' as const : 'en' as const, w = accountWords(locale), say = (text: { de: string; en?: string | undefined }) => locale === 'en' && text.en ? text.en : text.de;
/** Fehler am Feld, alles andere als Hinweis darüber */
export function useAttempt(tell = say) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null), problem = problemOf(error), at = (path: string) => { const f = problem?.fields?.find(x => x.path === path); return f && tell(f.message); };
  return { busy, at, notice: error !== null && !problem?.fields?.length && <Notice kind="bad">{problem ? tell(problem.message) : w('failed')}</Notice>, run: async (work: () => Promise<void>) => { if (busy) return; setBusy(true); setError(null); try { await work(); } catch (e) { setError(e); } setBusy(false); } };
}
const Card = ({ children, submit }: { children: ReactNode; submit?: () => void }) => <main className="account"><form className="card" onSubmit={(e: FormEvent) => { e.preventDefault(); submit?.(); }}><span className="brand">PLM</span>{children}</form></main>;

export default function AccountPage({ accounts, ways, invited, done }: { accounts: Accounts; ways?: SignInWays; invited?: boolean; done: () => void }) { return invited ? <Invited accounts={accounts} done={done} /> : <SignIn accounts={accounts} ways={ways!} done={done} />; }

function SignIn({ accounts, ways, done }: { accounts: Accounts; ways: SignInWays; done: () => void }) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), { busy, notice, run } = useAttempt();
  useTitle(w('title'));
  const go = () => void run(async () => { try { await accounts.login(email, password); } catch (e) { setPassword(''); throw e; } done(); });
  return <Card submit={go}><h1>{w('title')}</h1><p className="dim">{w('hint')}</p>{notice || (ways.note && <Notice kind="bad">{say(ways.note)}</Notice>)}
    {ways.company && <Button {...(!ways.local && { kind: 'main' as const })} onClick={() => location.assign(accounts.companyUrl({ to: location.pathname + location.search }))}>{w('company', { name: ways.company })}</Button>}
    {ways.company && ways.local && <p className="either dim">{w('or')}</p>}
    {ways.local && <><Field label={w('email')}><TextInput type="email" autoComplete="username" value={email} onChange={setEmail} /></Field><Field label={w('password')}><TextInput type="password" autoComplete="current-password" value={password} onChange={setPassword} /></Field>
      <Button kind="main" type="submit" busy={busy} disabled={!email.trim() || !password}>{w('go')}</Button><p className="dim small">{w('forgot')}</p></>}</Card>;
}

function Invited({ accounts, done }: { accounts: Accounts; done: () => void }) {
  // Das Geheimnis steht hinter dem #, so landet es in keinem Protokoll eines Servers. Aus der Adresse verschwindet es gleich.
  const [secret] = useState(() => location.hash.slice(1)), [who, setWho] = useState<{ name: string; email: string | null } | null>(null), [password, setPassword] = useState(''), [again, setAgain] = useState(''), link = useAttempt(), form = useAttempt();
  useEffect(() => { history.replaceState(null, '', location.pathname); void link.run(async () => { setWho(await accounts.invite(secret)); }); }, [accounts, secret]);
  useTitle(w('set'));
  if (!who) return link.notice ? <Card><h1>{w('badLink')}</h1>{link.notice}<Button onClick={done}>{w('toSignIn')}</Button></Card> : <Loading>{w('loading')}</Loading>;
  const differs = again !== '' && again !== password;
  return <Card submit={() => void form.run(async () => { await accounts.setPassword({ secret }, password); done(); })}><h1>{w('welcome', { name: who.name })}</h1><p className="dim">{w('welcomeHint', { email: who.email ?? who.name })}</p>{form.notice}
    <input type="hidden" autoComplete="username" value={who.email ?? ''} readOnly />
    <Field label={w('new')} hint={w('rule')} error={form.at('password')}><TextInput type="password" autoComplete="new-password" value={password} onChange={setPassword} /></Field>
    <Field label={w('repeat')} error={differs ? w('differs') : undefined}><TextInput type="password" autoComplete="new-password" value={again} onChange={setAgain} /></Field>
    <Button kind="main" type="submit" busy={form.busy} disabled={!password || again !== password}>{w('set')}</Button></Card>;
}
