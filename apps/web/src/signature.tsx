// Bestätigung einer Freigabe: mit Kennwort, mit dem Firmenkonto in einem eigenen Fenster, oder mit einem Häkchen, wo es keine Kennwörter gibt
import { useEffect, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Field, Icon, TextInput } from '@plm/ui';
import { problemOf, useSession } from './session.tsx';

export interface Signing { /** steht im Dialog */ box: ReactNode; ready: boolean; /** holt den Nachweis, kurz vor dem Aufruf */ proof(): Promise<{ signature?: { token: string } }> }
/** `needed`: dieser Schritt ist eine Unterschrift. `tick`: ohne Kennwörter wenigstens ausdrücklich bestätigen lassen. */
export function useSigning(needed: boolean, tick: boolean): Signing {
  const { auth, config, label, t } = useSession(), { accounts } = auth, own = useQuery({ queryKey: ['anmeldung', 'eigene'], queryFn: () => accounts!.own(), enabled: needed && !!accounts }), [sure, setSure] = useState(false), [password, setPassword] = useState(''), [token, setToken] = useState(''), [error, setError] = useState<string>();
  const company = !!own.data?.company, secret = !!own.data?.password;
  useEffect(() => {
    if (!company) return;
    const channel = new BroadcastChannel('plm-nachweis');
    channel.onmessage = ({ data }: MessageEvent<unknown>) => { if (typeof data === 'string' && /^[0-9a-f]{64}$/.test(data)) { setToken(data); setError(undefined); } };
    return () => channel.close();
  }, [company]);
  if (!needed) return { box: null, ready: true, proof: async () => ({}) };
  const name = config.me.displayName;
  if (!accounts || (own.data && !company && !secret)) return tick ? { box: <div className="sign"><Checkbox checked={sure} onChange={setSure}>{t('changes.sign', { name })}</Checkbox><p className="dim">{t('sign.hint')}</p></div>, ready: sure, proof: async () => ({}) } : { box: null, ready: true, proof: async () => ({}) };
  return {
    ready: !!token || (secret && !!password),
    box: <div className="sign"><p className="strong">{t('sign.as', { name })}</p>
      {token ? <p className="row"><Icon name="check" />{t('sign.done')}</p> : <>
        {secret && <Field label={t('sign.password')} error={error}><TextInput type="password" autoComplete="current-password" value={password} onChange={v => { setPassword(v); setError(undefined); }} /></Field>}
        {company && <><Button onClick={() => { window.open(accounts.companyUrl({ confirm: true }), 'plm-nachweis', 'width=520,height=680'); }}>{t('sign.company')}</Button>{!secret && error && <p className="bad">{error}</p>}</>}</>}
      <p className="dim">{t('sign.hint')}</p></div>,
    async proof() {
      if (token) { setToken(''); return { signature: { token } }; }   // gilt für einen Versuch, danach gibt es einen neuen
      try { return { signature: { token: await accounts.confirm(password) } }; }
      catch (e) { const field = problemOf(e)?.fields?.find(f => f.path === 'password'); if (field) setError(label(field.message)); throw e; }
    },
  };
}
