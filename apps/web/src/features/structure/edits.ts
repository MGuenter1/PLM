// Jede Änderung im Arbeitsplatz läuft hier durch: Rückmeldung, Rückgängig, Fehler und frische Daten sind überall gleich.
import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { EbomEditManyResult, EbomOp, DesignOp } from '@plm/contracts';
import { useToasts } from '@plm/ui';
import { problemOf, useSession } from '../../session.tsx';
import { useWords } from './words.ts';

export interface SheetOps { revisionId: number; version: number; ops: EbomOp[] }
export interface Edits {
  busy: boolean;
  /** Führt aus, meldet das Ergebnis und bietet Rückgängig an. null = fehlgeschlagen, die Meldung steht dann schon da. */
  run<T>(text: string, call: () => Promise<T>, undo?: (result: T) => (() => Promise<unknown>) | undefined): Promise<T | null>;
  ebom(text: string, edits: SheetOps[]): Promise<EbomEditManyResult | null>;
  design(text: string, revisionId: number, version: number, ops: DesignOp[]): Promise<boolean>;
  /** Macht das Ergebnis einer Änderung an der EBOM ungeschehen */
  back(result: EbomEditManyResult): () => Promise<unknown>;
  failed(error: unknown): void;
  /** Jemand war schneller: nichts speichern, sagen warum und den neuen Stand zeigen */
  clash(text: string): void;
}

export function useEdits(): Edits {
  const { client, label } = useSession(), { show } = useToasts(), queries = useQueryClient(), w = useWords(), [running, setRunning] = useState(0);
  const edits = useMemo((): Omit<Edits, 'busy'> => {
    const fresh = () => queries.invalidateQueries({ queryKey: ['part'] });
    const failed = (error: unknown) => {
      const p = problemOf(error), more = [...new Set(p?.fields?.map(f => label(f.message)))].slice(0, 3).join(' ');
      show({ tone: 'bad', text: p ? p.code === 'conflict' && p.current !== undefined ? w('clash') : p.code === 'validation' && more ? more : [label(p.message), more].filter(Boolean).join(' ') : w('failed') });
      if (p?.code === 'conflict') void fresh();
    };
    const back: Edits['back'] = result => async () => { await client.call('ebomEditMany', { body: { edits: result.edits.map(e => ({ revisionId: e.revisionId, version: e.version, ops: e.undo })) } }); await fresh(); };
    const run: Edits['run'] = async (text, call, undo) => {
      setRunning(n => n + 1);
      try {
        const result = await call(), revert = undo?.(result);
        show({ text, ...(revert && { undo: async () => { await revert(); await fresh(); } }) });
        await fresh();
        return result;
      } catch (error) { failed(error); return null; } finally { setRunning(n => n - 1); }
    };
    return {
      run, back, failed, clash: text => { show({ tone: 'bad', text }); void fresh(); },
      ebom: (text, list) => run(text, () => client.call('ebomEditMany', { body: { edits: list } }), back),
      design: async (text, id, version, ops) => await run(text, () => client.call('designEdit', { id, body: { version, ops } }), r => () => client.call('designEdit', { id, body: { version: r.version, ops: r.undo } })) !== null,
    };
  }, [client, label, queries, show, w]);
  return useMemo(() => ({ ...edits, busy: running > 0 }), [edits, running]);
}
