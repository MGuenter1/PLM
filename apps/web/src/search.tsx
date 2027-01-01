// Ein Feld für Teile, Baugruppen und Befehle, von überall mit Strg+K erreichbar
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { keepPreviousData } from '@tanstack/react-query';
import { Icon, Key, matchOptions, State, type IconName } from '@plm/ui';
import { useAllCommands } from './commands.ts';
import { UsageMark } from './features/parts/mark.tsx';
import { useCall, useSession } from './session.tsx';

interface Entry { key: string; group: string; icon: IconName; label: string; number?: string; extra?: ReactNode; run: () => void }
const MAC = typeof navigator !== 'undefined' && /Mac|iP/.test(navigator.platform);

export function Search() {
  const { config, label, look, router, t } = useSession(), id = useId(), input = useRef<HTMLInputElement>(null), panel = useRef<HTMLDivElement>(null), commands = useAllCommands();
  const [text, setText] = useState(''), [asked, setAsked] = useState(''), [open, setOpen] = useState(false), [active, setActive] = useState(0), waiting = useRef(false), wanted = text.trim();
  useEffect(() => { const wait = setTimeout(() => setAsked(wanted), 60); return () => clearTimeout(wait); }, [wanted]);
  const found = useCall('part', 'suggest', { q: asked, limit: 8, body: {} }, { enabled: asked !== '', placeholderData: keepPreviousData }), settled = asked === wanted && (asked === '' || (!found.isPlaceholderData && !found.isPending));
  useEffect(() => { const run = (e: globalThis.KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); input.current?.focus(); input.current?.select(); setOpen(true); } }; addEventListener('keydown', run); return () => removeEventListener('keydown', run); }, []);
  const states = useMemo(() => new Map<string, string>(config.states.map(s => [s.key, label(s.label)])), [config, label]);

  const entries = useMemo((): Entry[] => {
    const rows = wanted && found.data ? found.data.filter(r => !r.hidden) : [], go = (path: string[], query: Record<string, string> = {}) => () => router.go({ path, query });
    const wording = new Map(commands.map(c => [c.key, c])), hits = matchOptions(commands.map(c => ({ value: c.key, label: c.label, hint: c.words ?? '' })), wanted);
    return [
      ...rows.map((r): Entry => ({ key: `t${r.id}`, group: t('search.parts'), icon: look.classes.get(r.classKey)?.kind === 'assembly' ? 'folder' : 'cube', number: r.number, label: r.name, extra: <><UsageMark usage={r.usage} /><span>{r.revision}</span><State state={r.state}>{states.get(r.state)}</State></>, run: go(['bauteile', String(r.id)]) })),
      // Erst mit den fertigen Treffern: sonst steht es kurz bei denen zum alten Text und wird versehentlich getroffen
      ...(rows.length && settled ? [{ key: 'alle', group: t('search.parts'), icon: 'find' as const, label: t('search.all', { text: wanted }), run: go(['bauteile'], { text: wanted }) }] : []),
      ...rows.filter(r => look.classes.get(r.classKey)?.kind === 'assembly').slice(0, 3).map((r): Entry => ({ key: `s${r.id}`, group: t('search.structure'), icon: 'section', number: r.number, label: r.name, run: go(['struktur', String(r.id)]) })),
      ...hits.map(h => wording.get(h.value)!).map((c): Entry => ({ key: `b${c.key}`, group: t('search.commands'), icon: c.icon ?? 'command', label: c.label, run: c.run })),
    ];
  }, [found.data, settled, wanted, commands, look, states, router, t]);
  const at = Math.min(active, entries.length - 1);
  useEffect(() => { const el = panel.current; if (!el) return; if (open && !el.matches(':popover-open')) el.showPopover(); if (!open && el.matches(':popover-open')) el.hidePopover(); }, [open]);
  useEffect(() => { if (open) document.getElementById(`${id}-${at}`)?.scrollIntoView({ block: 'nearest' }); }, [open, at, id]);
  const choose = (e: Entry | undefined) => { if (!e) return; setOpen(false); setText(''); setActive(0); input.current?.blur(); e.run(); };
  // Wer schneller Eingabe drückt, als die Treffer da sind, bekommt den Treffer zum fertigen Text und nicht den alten
  useEffect(() => { if (waiting.current && settled) { waiting.current = false; choose(entries[0]); } });
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!open) setOpen(true); else if (entries.length) setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length); }
    else if (e.key === 'Enter') { e.preventDefault(); if (!open) setOpen(true); else if (settled) choose(entries[at]); else waiting.current = true; }
    else if (e.key === 'Escape') { e.preventDefault(); waiting.current = false; if (open && !text) { setOpen(false); input.current?.blur(); } else if (text) { setText(''); setActive(0); } else input.current?.blur(); }
  };
  return <>
    <label className="find" style={{ anchorName: '--suche' } as CSSProperties}><Icon name="find" /><span className="hide">{t('search.label')}</span>
      <input id="search" ref={input} type="text" role="combobox" aria-expanded={open} aria-controls={open ? `${id}-liste` : undefined} aria-autocomplete="list" aria-activedescendant={open && at >= 0 ? `${id}-${at}` : undefined} autoComplete="off" spellCheck={false} placeholder={t('search.placeholder')} value={text} onFocus={() => setOpen(true)} onBlur={() => { waiting.current = false; setOpen(false); }} onClick={() => setOpen(true)} onChange={e => { setText(e.target.value); setActive(0); setOpen(true); waiting.current = false; }} onKeyDown={keys} /><Key>{MAC ? '⌘ K' : t('search.key')}</Key></label>
    <div className="float list hits" popover="manual" ref={panel} style={{ positionAnchor: '--suche' } as CSSProperties} onPointerDown={e => e.preventDefault()}>{open && <>
      <div id={`${id}-liste`} role="listbox" aria-label={t('search.results')} className="hitlist">{[...new Set(entries.map(e => e.group))].map(group => <div key={group} role="group" aria-label={group}><div className="hithead" aria-hidden="true">{group}</div>
        {entries.map((e, i) => e.group === group && <div key={e.key} id={`${id}-${i}`} role="option" aria-selected={i === at} className={`hit ${i === at ? 'active' : ''}`} onPointerMove={() => { if (i !== at) setActive(i); }} onClick={() => choose(e)}><Icon name={e.icon} />{e.number && <span className="num dim">{e.number}</span>}<span className="cut grow">{e.label}</span>{e.extra}</div>)}</div>)}</div>
      <p className="hitnote dim" role="status">{!settled ? t('loading') : wanted && !found.data?.length ? t('search.none', { text: wanted }) : t('search.keys')}</p></>}</div>
  </>;
}
