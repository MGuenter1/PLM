import { useMemo } from 'react';
import { useSession } from '../../session.tsx';
import { io, type IoKey } from '../../texts/io.ts';

export type Words = (key: IoKey, values?: Record<string, string | number>) => string;
/** Texte zum Einlesen, Ausgeben und zur Schnittstelle. Sie laden erst damit, damit der Start klein bleibt. */
export function useWords(): Words {
  const { locale } = useSession();
  return useMemo(() => { const texts = io[locale]; return (key, values) => values ? texts[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? '')) : texts[key]; }, [locale]);
}

/** Kopiert den Inhalt eines Felds. Der alte Weg kommt zuerst, weil ihn auch eingebettete Seiten dürfen. Der Inhalt bleibt markiert, falls beides scheitert. */
export async function copyFrom(field: HTMLTextAreaElement | HTMLInputElement): Promise<boolean> {
  field.focus(); field.select();
  try { if (document.execCommand('copy')) return true; } catch { /* dann der neue Weg */ }
  try { await navigator.clipboard.writeText(field.value); return true; } catch { return false; }
}
