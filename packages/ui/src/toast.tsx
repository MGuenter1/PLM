// Rückmeldung nach einer Aktion, mit „Rückgängig“. Strg+Z nimmt die jeweils letzte Änderung zurück, auch wenn die Leiste schon weg ist.
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, IconButton, Key } from './basics.tsx';
import { Icon } from './icons.tsx';
import { useTexts } from './texts.ts';

export interface Message { text: string; tone?: 'good' | 'bad'; /** macht die Aktion ungeschehen */ undo?: () => unknown }
export interface Toasts { show(message: Message): void; /** Text der Änderung, die Strg+Z zurücknimmt */ last: string | undefined; undo(): Promise<void> }
const Context = createContext<Toasts | null>(null);
export function useToasts(): Toasts { const c = use(Context); if (!c) throw new Error('ToastProvider fehlt'); return c; }

const STAY = 10_000, KEPT = 50;
type Shown = Message & { id: number };
const typing = (el: Element | null) => el instanceof HTMLElement && (el.isContentEditable || el.matches('textarea, input:not([type=checkbox], [type=radio], [type=range], [type=button])'));

export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useTexts(), [shown, setShown] = useState<Shown[]>([]), [history, setHistory] = useState<Shown[]>([]), next = useRef(1), running = useRef(false), box = useRef<HTMLDivElement>(null), now = useRef(history);
  now.current = history;
  const show = useCallback((message: Message) => { const item = { ...message, id: next.current++ }; setShown(old => [...old, item].slice(-3)); if (item.undo) setHistory(old => [...old, item].slice(-KEPT)); }, []);
  const undoOne = useCallback(async (item: Shown | undefined) => {
    if (!item?.undo || running.current) return;
    running.current = true;
    try { await item.undo(); setHistory(old => old.filter(x => x.id !== item.id)); setShown(old => old.filter(x => x.id !== item.id)); show({ text: t('undone', { text: item.text }) }); }
    catch { setHistory(old => old.filter(x => x.id !== item.id)); setShown(old => old.filter(x => x.id !== item.id)); show({ text: t('undoFailed', { text: item.text }), tone: 'bad' }); }
    finally { running.current = false; }
  }, [show, t]);
  const undo = useCallback(() => undoOne(now.current.at(-1)), [undoOne]);
  useEffect(() => {
    const run = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !typing(document.activeElement) && now.current.length) { e.preventDefault(); void undo(); } };
    addEventListener('keydown', run);
    return () => removeEventListener('keydown', run);
  }, [undo]);
  const last = history.at(-1)?.text, api = useMemo((): Toasts => ({ show, undo, last }), [show, undo, last]);
  return <Context value={api}>{children}<div className="toasts" ref={box} role="status">{shown.map(m => <Toast key={m.id} message={m} newest={m.id === history.at(-1)?.id} onUndo={() => void undoOne(m)} onEnd={() => setShown(old => old.filter(x => x.id !== m.id))} />)}</div></Context>;
}

/** Bleibt stehen, solange jemand darauf zeigt, darin den Fokus hat oder das Fenster nicht sieht. Fehler bleiben, bis man sie schließt. */
function Toast({ message, newest, onUndo, onEnd }: { message: Shown; newest: boolean; onUndo: () => void; onEnd: () => void }) {
  const t = useTexts(), [held, setHeld] = useState(false), left = useRef(STAY), end = useRef(onEnd);
  end.current = onEnd;
  useEffect(() => {
    if (held || message.tone === 'bad') return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible' && (left.current -= 250) <= 0) end.current(); }, 250);
    return () => clearInterval(timer);
  }, [held, message.tone]);
  return <div className={`toast ${message.tone ?? ''}`} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
    <Icon name={message.tone === 'bad' ? 'warn' : 'check'} /><span className="grow">{message.text}</span>{message.undo && <Button small icon="undo" onClick={onUndo}>{t('undo')}{newest && <Key>{/Mac|iP/.test(navigator.platform) ? '⌘Z' : 'Strg Z'}</Key>}</Button>}<IconButton small icon="close" name={t('close')} onClick={onEnd} /></div>;
}
