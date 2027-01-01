// Nachschlagen für Verweise auf Teile, Modelle und Personen, gemeinsam für alle Eingaben
import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { References } from '@plm/ui';
import { matchOptions, type Option } from '@plm/ui';
import { useSession } from '../../session.tsx';

export function useReferences(): References {
  const { client, locale, t } = useSession(), queries = useQueryClient();
  return useMemo((): References => {
    const people = () => queries.fetchQuery({ queryKey: ['config', 'people', { body: {} }], queryFn: () => client.call('people', { body: {} }), staleTime: 300_000 });
    const part = (id: number) => queries.fetchQuery({ queryKey: ['part', 'partGet', { id, body: {} }], queryFn: () => client.call('partGet', { id, body: {} }), staleTime: 60_000 });
    return {
      async find(target, text, signal): Promise<Option<number>[]> {
        if (target === 'user') return [...matchOptions((await people()).filter(p => p.active).map(p => ({ value: p.id, label: p.name })), text)];
        if (target === 'design') return (await client.call('designList', { ...(text && { text }), limit: 20, body: {} }, { signal })).rows.map(d => ({ value: d.id, label: d.name, hint: d.number }));
        const rows = text.trim() ? await client.call('suggest', { q: text, limit: 20, body: {} }, { signal }) : (await client.call('partsQuery', { body: { filters: [], sort: [{ key: '$updated_at', dir: 'desc' }], columns: [], facets: [], offset: 0, limit: 20 } }, { signal })).rows;
        return rows.filter(r => !r.hidden).map(r => ({ value: r.id, label: r.name, hint: r.usage === 'active' ? r.number : `${r.number} · ${t(`usage.${r.usage}`)}` }));
      },
      async name(target, id) {
        if (target === 'user') return (await people()).find(p => p.id === id)?.name;
        if (target === 'design') { const d = await client.call('designGet', { id, body: {} }); return `${d.number} ${d.name}`; }
        const d = await part(id);
        return `${d.part.number} ${d.revision.names[locale] ?? d.revision.name}`;
      },
    };
  }, [client, locale, queries, t]);
}
