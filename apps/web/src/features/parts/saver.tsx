// Speichert Angaben im Datenblatt nacheinander, mit Rückmeldung und Rückgängig. Haben zwei Personen dieselbe Angabe geändert, entscheidet ein Mensch.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Dialog, useToasts } from '@plm/ui';
import { showSince, showValue } from '../../format.ts';
import { problemOf, useCall, useSession } from '../../session.tsx';
import { restore, saveValues, valueOf, type Detail, type Value, type Values } from './edit.ts';

export interface Saver {
  /** `seen` ist der Wert, den die Person beim Bearbeiten vor sich hatte. `theirs` heißt: der Wert der anderen Person gilt, `invalid`: der Wert passt nicht, `failed`: etwas anderes ging schief. */
  save(key: string, value: Value, seen: Value): Promise<'saved' | 'theirs' | 'invalid' | 'failed'>;
  /** Übernimmt einen Stand, den eine andere Aktion zurückgegeben hat */
  take(detail: Detail): void;
  errors: Record<string, string>; clearError(key: string): void; dialog: ReactNode;
}
export const detailInput = (detail: Detail, asked?: number) => ({ id: detail.part.id, ...(asked && { revision: asked }), body: {} });

/** Beschriftung einer Angabe und ihres Werts, auch für $name und die anderen ohne Attribut */
export function useValueTexts(): { title(key: string): string; value(key: string, value: Value): string } {
  const { config, label, look, locale, t } = useSession(), people = useCall('config', 'people', { body: {} }).data;
  return {
    title: key => key.startsWith('$') ? t(`field.${key.slice(1)}` as 'field.name') : label(look.defs.get(key)?.label) || key,
    value: (key, value) => {
      if (value === null || value === undefined) return t('none');
      if (key === '$class') return label(look.classes.get(String(value))?.label) || String(value);
      if (key === '$area') return label(config.areas.find(a => a.id === value)?.name) || String(value);
      if (key === '$usage') return t(`usage.${value as 'active'}`);
      const def = look.defs.get(key);
      if (def?.refTarget === 'user') return people?.find(p => p.id === value)?.name ?? `#${String(value)}`;
      if (!def) return key === '$valid_from' ? showValue(config, { dataType: 'date' } as never, value, locale) : String(value);
      return showValue(config, def, value, locale);
    },
  };
}

interface Clash { key: string; mine: Value; theirs: Value; who?: string; answer(mine: boolean): void }
export function useSaver(detail: Detail | undefined, asked: number | undefined): Saver {
  const { client, config, label, locale, t } = useSession(), queries = useQueryClient(), toasts = useToasts(), texts = useValueTexts();
  const latest = useRef(detail), line = useRef<Promise<unknown>>(Promise.resolve()), [errors, setErrors] = useState<Record<string, string>>({}), [clash, setClash] = useState<Clash | null>(null);
  // Nie auf einen älteren Stand zurückfallen, wenn eine Antwort spät kommt
  useEffect(() => { const l = latest.current; if (detail && (!l || l.part.id !== detail.part.id || l.revision.id !== detail.revision.id || (detail.part.version >= l.part.version && detail.revision.version >= l.revision.version))) latest.current = detail; }, [detail]);
  const clearError = useCallback((key: string) => setErrors(old => { if (!(key in old)) return old; const { [key]: _, ...rest } = old; return rest; }), []);
  const take = useCallback((next: Detail) => { latest.current = next; queries.setQueryData(['part', 'partGet', detailInput(next, asked)], next); }, [queries, asked]);

  const who = async (key: string): Promise<string | undefined> => {
    try {
      const [events, people] = await Promise.all([client.call('partHistory', { id: latest.current!.part.id, limit: 20, body: {} }), client.call('people', { body: {} })]), field = { $name: 'name', $reason: 'reason', $valid_from: 'validFrom' }[key];
      const event = events.find(e => { const after = e.after as { attrs?: Record<string, unknown> } & Record<string, unknown> | undefined; return !!after && (field ? field in after : !!after.attrs && key in after.attrs); }), name = people.find(p => p.id === event?.actorId)?.name;
      return event && name ? t('clash.who', { name, when: showSince(event.at, locale) }) : undefined;
    } catch { return undefined; }
  };
  const write = async (changes: Values, seen: Values, back = false): Promise<boolean> => {
    for (let base = seen; ;) {
      const before = latest.current!, out = await saveValues(client, config, before, changes, base);
      take(out.detail);
      if (!out.clash) { const keys = Object.keys(changes); if (!back) offerUndo(before, out.detail, keys, changes); return true; }
      const key = out.clash[0]!, theirs = valueOf(out.detail, key), name = await who(key);
      const mine = await new Promise<boolean>(answer => setClash({ key, mine: changes[key]!, theirs, ...(name && { who: name }), answer }));
      setClash(null);
      if (!mine) return false;
      base = { ...base, [key]: theirs };
    }
  };
  const offerUndo = (before: Detail, after: Detail, keys: string[], changes: Values) => {
    const { changes: old, seen } = restore(config, before, after, keys);
    if (!Object.keys(old).length) return;
    const key = keys[0]!, value = changes[key]!;
    toasts.show({ text: value === null ? t('saved.cleared', { name: texts.title(key) }) : t('saved.value', { name: texts.title(key), value: texts.value(key, value) }), undo: () => queue(() => write(old, seen, true)) });
  };
  const queue = <T,>(run: () => Promise<T>): Promise<T> => { const next = line.current.then(run, run); line.current = next.catch(() => {}); return next; };
  const save: Saver['save'] = (key, value, seen) => queue(async () => {
    try { clearError(key); return await write({ [key]: value }, { [key]: seen }) ? 'saved' : 'theirs'; }
    catch (error) {
      const problem = problemOf(error), field = problem?.fields?.find(f => f.path === key || f.path === `$${key}` || `$${f.path}` === key || f.path === 'set');
      if (field) { setErrors(old => ({ ...old, [key]: label(field.message) })); return 'invalid'; }
      toasts.show({ tone: 'bad', text: problem ? [label(problem.message), ...(problem.fields ?? []).map(f => label(f.message))].join(' ') : t('error.title') }); void queries.invalidateQueries({ queryKey: ['part', 'partGet'] });
      return 'failed';
    }
  });
  const dialog = <Dialog open={!!clash} onClose={() => clash?.answer(false)} size="small" keep title={t('clash.title')} footer={<><Button onClick={() => clash?.answer(false)}>{t('clash.theirs')}</Button><Button kind="main" onClick={() => clash?.answer(true)}>{t('clash.mine')}</Button></>}>
    {clash && <><p>{t('clash.text', { name: texts.title(clash.key) })}</p><dl className="facts clash"><dt>{t('clash.yours')}</dt><dd>{texts.value(clash.key, clash.mine)}</dd><dt>{t('clash.now')}{clash.who && <small className="dim"> {clash.who}</small>}</dt><dd>{texts.value(clash.key, clash.theirs)}</dd></dl></>}
  </Dialog>;
  return { save, take, errors, clearError, dialog };
}
