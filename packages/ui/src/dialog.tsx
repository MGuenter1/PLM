import { useEffect, useId, useRef, type ReactNode, type SyntheticEvent } from 'react';
import { IconButton } from './basics.tsx';
import { useTexts } from './texts.ts';

export interface DialogProps { open: boolean; onClose: () => void; title: string; children: ReactNode; /** Knöpfe unten, der wichtigste steht rechts */ footer?: ReactNode; /** `sheet` ist das Seitenblatt am rechten Rand */ kind?: 'dialog' | 'sheet'; size?: 'small' | 'wide'; /** Schließt nicht beim Klick daneben, wenn schon etwas eingegeben ist */ keep?: boolean }
/** Fenster über der Seite. Der Browser hält den Fokus darin und gibt ihn beim Schließen zurück. */
export function Dialog({ open, onClose, title, children, footer, kind = 'dialog', size, keep }: DialogProps) {
  const t = useTexts(), ref = useRef<HTMLDialogElement>(null), id = useId(), pressed = useRef(false);
  useEffect(() => {
    const el = ref.current!;
    if (open && !el.open) { el.showModal(); (el.querySelector<HTMLElement>('[data-first]') ?? el.querySelector<HTMLElement>('.dialogbody :is(input, select, textarea, button, a[href])') ?? el).focus(); }
    if (!open && el.open) el.close();
  }, [open]);
  const cancel = (e: SyntheticEvent) => { if (e.target === ref.current) { e.preventDefault(); onClose(); } };
  // Nur ein Klick, der auf dem Hintergrund beginnt und endet, schließt. Sonst ginge das Fenster beim Markieren von Text zu.
  return <dialog ref={ref} className={`${kind === 'sheet' ? 'drawer' : 'modal'} ${size ?? ''}`} aria-labelledby={id} onCancel={cancel} onClose={() => { if (open) onClose(); }} onPointerDown={e => { pressed.current = e.target === ref.current; }} onClick={e => { if (!keep && pressed.current && e.target === ref.current) onClose(); }}>
    {open && <div className="dialogbox"><div className="dialoghead"><h2 id={id}>{title}</h2><IconButton icon="close" name={t('close')} onClick={onClose} /></div><div className="dialogbody">{children}</div>{footer && <div className="dialogfoot">{footer}</div>}</div>}
  </dialog>;
}
