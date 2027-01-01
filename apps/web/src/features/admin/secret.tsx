// Ein Geheimnis, das es genau einmal zu sehen gibt: Zugangsschlüssel oder Link zur Einladung
import { useRef, useState } from 'react';
import { Button, Dialog } from '@plm/ui';
import { copyFrom } from '../io/words.ts';
import { useWords } from './words.ts';

export function OnceDialog({ title, hint, value, close }: { title: string; hint: string; value: string; close: () => void }) {
  const w = useWords(), field = useRef<HTMLInputElement>(null), [said, setSaid] = useState('');
  return <Dialog open keep onClose={close} title={title} footer={<Button kind="main" onClick={close}>{w('once.done')}</Button>}><div className="stack"><p>{hint}</p>
    <div className="row"><input ref={field} className="field grow" readOnly aria-label={title} value={value} /><Button icon="copy" onClick={() => { void copyFrom(field.current!).then(ok => setSaid(w(ok ? 'once.copied' : 'once.notCopied'))); }}>{w('once.copy')}</Button></div><p role="status" className="dim">{said}</p></div></Dialog>;
}
