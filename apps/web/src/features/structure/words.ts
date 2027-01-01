import { useMemo } from 'react';
import { useSession } from '../../session.tsx';
import { structure, type StructureKey } from '../../texts/structure.ts';

export type Words = (key: StructureKey, values?: Record<string, string | number>) => string;
/** Texte des Arbeitsplatzes. Sie laden erst mit ihm, damit der Start klein bleibt. */
export function useWords(): Words {
  const { locale } = useSession();
  return useMemo(() => { const texts = structure[locale]; return (key, values) => values ? texts[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? '')) : texts[key]; }, [locale]);
}
