import { createContext, use, useId, useState, type ReactNode } from 'react';
import { useTexts } from './texts.ts';

/** Verbindet eine Eingabe mit Beschriftung, Hinweis und Fehler, ohne dass jede Eingabe das selbst tun muss. */
export interface FieldInfo { inputId?: string; labelId?: string; describedBy?: string | undefined; invalid?: boolean; required?: boolean; missing?: boolean; readOnly?: boolean; name?: string; /** meldet Unlesbares wie „abc“ im Zahlenfeld, leer heißt in Ordnung */ setOwnError?: (text: string) => void }
export const FieldContext = createContext<FieldInfo>({});
/** Merkmale, die jedes Eingabefeld trägt */
export function useField(label?: string) {
  const f = use(FieldContext);
  return { info: f, name: label ?? f.name ?? '', aria: { id: label ? undefined : f.inputId, ...(label ? { 'aria-label': label } : { 'aria-labelledby': f.labelId }), 'aria-describedby': f.describedBy, 'aria-invalid': f.invalid || undefined } };
}

export interface FieldProps { label: string; hint?: ReactNode; error?: string | undefined; required?: boolean | undefined; /** fehlt noch bis zur nächsten Stufe */ missing?: boolean | undefined; readOnly?: boolean | undefined; /** Beschriftung links statt oben */ side?: boolean | undefined; /** ohne Rahmen, bis man es anfasst */ quiet?: boolean | undefined; /** Wert der vorigen Revision */ was?: string | undefined; children: ReactNode }
export function Field({ label, hint, error, required = false, missing = false, readOnly = false, side, quiet, was, children }: FieldProps) {
  const t = useTexts(), id = useId(), [ownError, setOwnError] = useState(''), problem = ownError || error, hintId = hint ? `${id}h` : undefined, errorId = problem ? `${id}e` : undefined;
  const info: FieldInfo = { inputId: `${id}i`, labelId: `${id}l`, describedBy: [errorId, hintId].filter(Boolean).join(' ') || undefined, invalid: !!problem, required, missing, readOnly, name: label, setOwnError };
  return <div className={`fieldbox ${side ? 'side' : ''} ${quiet ? 'quiet' : ''} ${problem ? 'invalid' : ''} ${missing ? 'missing' : ''}`}>
    <label className="fieldlabel" id={info.labelId} htmlFor={info.inputId}>{label}{required && <><span className="must" aria-hidden="true"> *</span><span className="hide"> {t('required')}</span></>}</label>
    <div className="fieldvalue"><div className="row"><FieldContext value={info}>{children}</FieldContext>{was !== undefined && <span className="was">{t('was', { value: was })}</span>}</div>
      {problem && <p className="fielderror" id={errorId}>{problem}</p>}{hint && <p className="fieldhint" id={hintId}>{hint}</p>}</div>
  </div>;
}
