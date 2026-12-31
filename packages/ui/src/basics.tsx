import { useId, useRef, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { Icon, type IconName } from './icons.tsx';
import { useTexts } from './texts.ts';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> | undefined; kind?: 'main' | 'plain' | 'danger' | undefined; small?: boolean | undefined; icon?: IconName | undefined };
export function Button({ kind, small, icon, className = '', children, ...rest }: ButtonProps & { /** läuft gerade, lässt sich nicht noch einmal auslösen */ busy?: boolean | undefined }) {
  const { busy, onClick, ...more } = rest;
  return <button type="button" className={`button ${kind ?? ''} ${small ? 'small' : ''} ${busy ? 'busy' : ''} ${className}`} aria-disabled={busy || undefined} aria-busy={busy || undefined} onClick={busy ? undefined : onClick} {...more}>{icon && <Icon name={icon} />}{children}</button>;
}
/** Knopf nur mit Zeichen. Sein Name erscheint beim Zeigen und bei Fokus. */
export function IconButton({ name, icon, className = '', ...rest }: ButtonProps & { name: string; icon: IconName }) {
  const { kind: _, small, ...more } = rest;
  return <button type="button" className={`iconbutton ${small ? 'small' : ''} ${className}`} aria-label={name} {...more}><Icon name={icon} /><span className="tip" aria-hidden="true">{name}</span></button>;
}

export const State = ({ state, children }: { state: string; children: ReactNode }) => <span className={`state ${state}`}>{children}</span>;
export type Tone = 'info' | 'good' | 'warn' | 'bad';
export const Badge = ({ tone, children }: { tone?: Tone; children: ReactNode }) => <span className={`badge ${tone ?? ''}`}>{children}</span>;
export const Loading = ({ children }: { children: ReactNode }) => <div className="loading" role="status">{children}</div>;
export const Empty = ({ title, icon, page, children }: { title: string; icon?: IconName; /** Füllt die ganze Seite, dann ist der Titel die Überschrift */ page?: boolean; children?: ReactNode }) => <div className="empty">{icon && <Icon name={icon} />}{page ? <h1>{title}</h1> : <strong>{title}</strong>}{children}</div>;
export const Notice = ({ kind, action, children }: { kind?: 'bad' | 'calm' | 'good'; action?: ReactNode; children: ReactNode }) => <div className={`notice ${kind ?? ''}`} role={kind === 'bad' ? 'alert' : undefined}>{kind !== 'calm' && <Icon name={kind === 'good' ? 'check' : 'warn'} />}<span className="grow">{children}</span>{action}</div>;
export const Meter = ({ share, label }: { share: number; label: string }) => <div className="meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}><i style={{ width: `${share * 100}%` }} /></div>;
export const Key = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;

/** Gesetzter Filter oder gewählter Wert. Mit `onRemove` lässt er sich entfernen. */
export function Chip({ children, label, onRemove }: { children: ReactNode; /** voller Name für den Knopf, sonst der Inhalt */ label?: string; onRemove?: () => void }) {
  const t = useTexts();
  if (!onRemove) return <span className="chip">{children}</span>;
  return <button type="button" className="chip on" aria-label={t('remove', { name: label ?? (typeof children === 'string' ? children : '') })} onClick={onRemove}>{children}<Icon name="close" /></button>;
}

/** Schwarze Leiste am unteren Rand: „3 ausgewählt“ oder „Entwurf mit 2 Änderungen“ */
export const ActionBar = ({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children?: ReactNode }) => <div className="actionbar" role="region" aria-label={typeof title === 'string' ? title : undefined}><strong role="status">{title}</strong>{hint && <span className="cut hint">{hint}</span>}<span className="grow" />{children}</div>;

export interface Choice<V extends string> { value: V; label: string; icon?: IconName }
/** Wenige feste Möglichkeiten nebeneinander, genau eine gilt */
export function Segments<V extends string>({ label, value, options, onChange, disabled }: { label: string; value: V | undefined; options: Choice<V>[]; onChange: (value: V) => void; disabled?: boolean | undefined }) {
  const name = useId();
  return <span className="segments" role="radiogroup" aria-label={label}>{options.map(o => <label key={o.value}><input type="radio" name={name} checked={o.value === value} disabled={disabled} onChange={() => onChange(o.value)} />{o.icon && <Icon name={o.icon} />}<span>{o.label}</span></label>)}</span>;
}

export interface Tab<V extends string> { value: V; label: string; count?: number; /** rot, wenn etwas zu klären ist */ urgent?: boolean }
export function Tabs<V extends string>({ label, tabs, value, onChange, children }: { label: string; tabs: Tab<V>[]; value: V; onChange: (value: V) => void; children: ReactNode }) {
  const id = useId(), list = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent) => {
    const at = tabs.findIndex(t => t.value === value), next = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const i = (next + tabs.length) % tabs.length;
    onChange(tabs[i]!.value);
    (list.current!.children[i] as HTMLElement).focus();
  };
  return <>
    <div className="tabs" role="tablist" aria-label={label} ref={list} onKeyDown={move}>{tabs.map(t => <button key={t.value} type="button" role="tab" id={`${id}-${t.value}`} aria-selected={t.value === value} aria-controls={`${id}-panel`} tabIndex={t.value === value ? 0 : -1} onClick={() => onChange(t.value)}>{t.label}{t.count !== undefined && <span className={`count ${t.urgent ? 'urgent' : ''}`}>{t.count}</span>}</button>)}</div>
    <div className="tabpanel" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${value}`}>{children}</div>
  </>;
}
