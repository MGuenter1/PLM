// Eigenes Kennwort ändern
import { useState } from 'react';
import { Button, Dialog, Field, TextInput, useToasts } from '@plm/ui';
import { useSession } from '../../session.tsx';
import { accountWords } from '../../texts/account.ts';
import { useAttempt } from './page.tsx';

export default function PasswordDialog({ close }: { close: () => void }) {
  const { auth, label, locale } = useSession(), w = accountWords(locale), toasts = useToasts(), { at, busy, notice, run } = useAttempt(label), [current, setCurrent] = useState(''), [next, setNext] = useState(''), [again, setAgain] = useState('');
  const go = () => void run(async () => { await auth.accounts!.setPassword({ current }, next); toasts.show({ text: w('changed') }); close(); });
  return <Dialog open onClose={close} size="small" title={w('change')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" busy={busy} disabled={!current || !next || again !== next} onClick={go}>{w('change')}</Button></>}><div className="form">{notice}
    <Field label={w('current')} error={at('current')}><TextInput type="password" autoComplete="current-password" value={current} onChange={setCurrent} /></Field><Field label={w('new')} hint={w('rule')} error={at('password')}><TextInput type="password" autoComplete="new-password" value={next} onChange={setNext} /></Field>
    <Field label={w('repeat')} error={again && again !== next ? w('differs') : undefined}><TextInput type="password" autoComplete="new-password" value={again} onChange={setAgain} /></Field></div></Dialog>;
}
