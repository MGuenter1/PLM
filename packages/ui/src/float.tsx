// Aufklappendes: Fenster an einem Knopf und Menü. Der Browser liefert Schließen bei Esc und Klick daneben, die Lage kommt aus CSS (anchor positioning).
import { useCallback, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { flushSync } from 'react-dom';
import { Button, IconButton } from './basics.tsx';
import { Icon, type IconName } from './icons.tsx';
import { useTexts } from './texts.ts';

export interface Float {
  open: boolean;
  /** kommt auf den Knopf */
  trigger: ButtonHTMLAttributes<HTMLButtonElement> & { ref: Ref<HTMLButtonElement> };
  /** kommt auf das Fenster */
  panel: { id: string; popover: 'auto'; ref: Ref<HTMLDivElement>; style: CSSProperties; onBeforeToggle(e: { newState: string }): void; onToggle(e: { newState: string }): void };
  close(): void; show(): void;
}
/** Verbindet Knopf und Fenster. Beim Öffnen springt der Fokus auf das Element mit `data-first`. */
export function useFloat(popup: 'dialog' | 'menu' | 'listbox' = 'dialog'): Float {
  const id = useId(), anchor = `--a${id.replace(/\W/g, '')}`, panel = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false);
  const close = useCallback(() => { const el = panel.current; if (el?.matches(':popover-open')) { el.hidePopover(); button.current?.focus(); } }, []), show = useCallback(() => button.current?.click(), []);
  return useMemo(() => ({
    open, close, show,
    trigger: { ref: button, popoverTarget: id, 'aria-haspopup': popup, 'aria-expanded': open, 'aria-controls': open ? id : undefined, style: { anchorName: anchor } as CSSProperties },
    panel: {
      id, popover: 'auto', ref: panel, style: { positionAnchor: anchor } as CSSProperties,
      // Der Inhalt muss stehen, bevor der Browser das Fenster zeigt und dabei den Fokus setzt. Sonst gehen schnell getippte Zeichen verloren.
      onBeforeToggle: e => { if (e.newState === 'open') { flushSync(() => setOpen(true)); panel.current?.querySelector('[data-first]')?.setAttribute('autofocus', ''); } },
      // Öffnet sich das Fenster beim Aufbau der Seite, stand der Inhalt noch nicht, als der Browser den Fokus setzte
      onToggle: e => { setOpen(e.newState === 'open'); const el = panel.current; if (e.newState === 'open' && document.activeElement === button.current) el?.querySelector<HTMLElement>('[data-first]')?.focus(); },
    },
  }), [open, close, show, id, anchor, popup]);
}

/** Fenster an einem Knopf. Der Inhalt wird erst beim Öffnen gezeichnet. */
export function Popover({ button, label, end, wide, children }: { button: (float: Float) => ReactNode; label: string; /** rechtsbündig zum Knopf */ end?: boolean; wide?: boolean; children: (close: () => void) => ReactNode }) {
  const float = useFloat();
  return <>{button(float)}<div {...float.panel} className={`float ${end ? 'end' : ''} ${wide ? 'wide' : ''}`} role="dialog" aria-label={label}>{float.open && children(float.close)}</div></>;
}

export interface MenuItem { key: string; label: string; icon?: IconName; hint?: string; danger?: boolean; disabled?: boolean; run: () => void }
/** Liste von Aktionen. Ohne `label` erscheint der Knopf mit den drei Punkten. `null` trennt Gruppen. */
export function Menu({ label, small, end, items }: { label?: string; small?: boolean; end?: boolean; items: (MenuItem | null)[] }) {
  const t = useTexts(), float = useFloat('menu'), typed = useRef({ text: '', at: 0 });
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')], at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => { e.preventDefault(); all[(i + all.length) % all.length]?.focus(); };
    if (e.key === 'ArrowDown') go(at + 1); else if (e.key === 'ArrowUp') go(at < 0 ? -1 : at - 1); else if (e.key === 'Home') go(0); else if (e.key === 'End') go(-1);
    else if (e.key === 'Tab') { e.preventDefault(); float.close(); }
    else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now(), mem = typed.current;
      mem.text = now - mem.at > 700 ? e.key.toLowerCase() : mem.text + e.key.toLowerCase(); mem.at = now;
      const hit = all.findIndex(el => el.textContent?.toLowerCase().startsWith(mem.text));
      if (hit >= 0) go(hit);
    }
  };
  const first = items.findIndex(i => i && !i.disabled);
  return <>
    {label ? <Button small={small} {...float.trigger}>{label}<Icon name="down" /></Button> : <IconButton small={small} icon="more" name={t('more')} {...float.trigger} />}
    <div {...float.panel} className={`float menu ${end ? 'end' : ''}`} role="menu" aria-label={label ?? t('more')} onKeyDown={keys}>{float.open && items.map((item, i) => item
      ? <button key={item.key} type="button" role="menuitem" tabIndex={-1} data-first={i === first || undefined} aria-disabled={item.disabled || undefined} className={`entry ${item.danger ? 'danger' : ''}`} onClick={item.disabled ? undefined : () => { float.close(); item.run(); }}>{item.icon ? <Icon name={item.icon} /> : <span className="icon" />}<span className="grow">{item.label}</span>{item.hint && <span className="dim">{item.hint}</span>}</button>
      : <hr key={`trenner${i}`} />)}</div>
  </>;
}
