// Schnittstelle für andere Programme: Beschreibung aus dem Vertrag und Webhooks
import { lazy, Suspense, useMemo, useState } from 'react';
import * as contract from '@plm/contracts';
import { ABOUT, GROUPS, NEEDS, openApi, type Group } from '@plm/contracts/openapi';
import type { RouteName } from '@plm/contracts';
import { Empty, Tabs, TextInput } from '@plm/ui';
import { usePlace, useSession, useTitle } from '../../session.tsx';
import './io.css';
import { useWords, type Words } from './words.ts';

const Webhooks = lazy(() => import('./webhooks.tsx'));
export default function InterfacePage({ base }: { /** Adresse dieser Seite, dahinter steht der Reiter */ base: string[] }) {
  const { config, preview, router } = useSession(), w = useWords(), { path } = usePlace(router), may = config.me.grants.some(g => g.areaId === null && g.permissions.includes('system.operate')), tab = may && path[base.length] === 'webhooks' ? 'webhooks' : 'describe';
  useTitle(w('api.title'));
  const body = tab === 'describe' ? <Describe /> : <Suspense fallback={null}><Webhooks /></Suspense>;
  return <div className="iopage"><div className="top"><div className="grow"><h1>{w('api.title')}</h1><p className="dim">{w('api.hint')}</p></div>{!preview && <a className="button" href="/api/openapi.json" target="_blank" rel="noreferrer">{w('api.file')}</a>}</div>
    {may ? <Tabs<'describe' | 'webhooks'> label={w('api.tabs')} value={tab} onChange={t => router.go({ path: t === 'describe' ? base : [...base, t], query: {} })} tabs={[{ value: 'describe', label: w('api.describe') }, { value: 'webhooks', label: w('api.webhooks') }]}>{body}</Tabs> : body}</div>;
}

interface Schema { $ref?: string; type?: string; const?: unknown; enum?: unknown[]; anyOf?: Schema[]; items?: Schema; properties?: Record<string, Schema>; required?: string[]; description?: string; format?: string }
interface Parameter { name?: string; in?: string; required?: boolean; schema?: Schema; $ref?: string }
interface Operation { operationId: string; parameters: Parameter[]; requestBody?: { content: Record<string, { schema: Schema }> }; responses: Record<string, { content?: Record<string, { schema: Schema }> }> }
type Document = { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, Schema> } };
const WRITTEN = { string: 'api.text', number: 'api.number', integer: 'api.integer', boolean: 'api.boolean', object: 'api.object' } as const;
function typeText(s: Schema, w: Words): string {
  if (s.$ref) return s.$ref.split('/').pop()!;
  if (s.const !== undefined) return JSON.stringify(s.const);
  if (s.anyOf) return [...new Set(s.anyOf.map(x => typeText(x, w)))].join(w('api.or'));
  if (s.type === 'array') return w('api.list', { type: typeText(s.items ?? {}, w) });
  if (s.type === 'null') return 'null';
  return s.type && s.type in WRITTEN ? w(WRITTEN[s.type as 'string']) : w('api.any');
}

function Describe() {
  const { locale } = useSession(), w = useWords(), [text, setText] = useState(''), say = (words: readonly string[]) => words[locale === 'de' ? 0 : 1]!;
  const doc = useMemo(() => openApi(contract, locale) as unknown as Document, [locale]), operations = useMemo(() => new Map(Object.values(doc.paths).flatMap(p => Object.values(p).map(o => [o.operationId, o] as const))), [doc]);
  const names = Object.keys(contract.routes) as RouteName[], words = text.toLowerCase().split(/\s+/).filter(Boolean), hits = names.filter(name => { const all = `${name} ${contract.routes[name].path} ${ABOUT[name].join(' ')}`.toLowerCase(); return words.every(x => all.includes(x)); });
  return <div className="iobody"><section><h2>{w('api.basics')}</h2><ul className="basics">{(['api.basic1', 'api.basic2', 'api.basic3', 'api.basic4', 'api.basic5'] as const).map(k => <li key={k}>{w(k)}</li>)}</ul></section>
    <div><div className="apifind"><TextInput type="search" label={w('api.find')} placeholder={w('api.find')} value={text} onChange={setText} /></div><p className="hide" role="status">{w('api.count', { n: hits.length })}</p>
      {!hits.length ? <Empty icon="find" title={w('api.none')} /> : <div className="calls">{(Object.keys(GROUPS) as Group[]).map(g => { const own = hits.filter(name => ABOUT[name][0] === g); return own.length > 0 && <section key={g}><h2>{say(GROUPS[g])}</h2>{own.map(name => <Call key={name} name={name} operation={operations.get(name)!} doc={doc} />)}</section>; })}</div>}</div></div>;
}

function Call({ name, operation, doc }: { name: RouteName; operation: Operation; doc: Document }) {
  const { locale } = useSession(), w = useWords(), [open, setOpen] = useState(false), r = contract.routes[name], [, de, en] = ABOUT[name], needs = NEEDS[r.needs];
  return <details className="call" onToggle={e => setOpen(e.currentTarget.open)}><summary><span className="grow">{locale === 'de' ? de : en}</span><code><span className="method">{r.method}</span>{r.path}</code></summary>{open && <div className="callbody">
    <p className="dim">{w('api.right', { name: locale === 'de' ? needs[0]! : needs[1]! })} (<code>{r.needs}</code>), <code>{name}</code></p>
    <Fields title={w('api.params')} doc={doc} schema={{ type: 'object', properties: Object.fromEntries(operation.parameters.filter(p => p.name).map(p => [p.name!, p.schema!])), required: operation.parameters.filter(p => p.required).map(p => p.name!) }} />
    {r.method !== 'GET' && <Fields title={w('api.body')} doc={doc} schema={operation.requestBody?.content['application/json']?.schema ?? {}} empty={w('api.noBody')} />}
    <Fields title={w('api.answer')} doc={doc} schema={operation.responses['200']?.content?.['application/json']?.schema ?? {}} empty={w('api.ok')} /></div>}</details>;
}
function Fields({ title, doc, schema, empty }: { title: string; doc: Document; schema: Schema; empty?: string }) {
  const w = useWords(), named = schema.$ref?.split('/').pop(), list = schema.type === 'array', inner = list ? schema.items ?? {} : schema, at = inner.$ref ? doc.components.schemas[inner.$ref.split('/').pop()!]! : inner, entries = Object.entries(at.properties ?? {});
  if (!entries.length) return at.type && at.type !== 'object' || at.anyOf ? <div><h3>{title}</h3><p>{typeText(schema, w)}</p></div> : empty ? <div><h3>{title}</h3><p className="dim">{empty}</p></div> : null;
  return <div><h3>{title}{(named || list) && `: ${typeText(schema, w)}`}</h3><div className="iobox" role="region" tabIndex={0} aria-label={title}><table><thead><tr><th scope="col">{w('api.field')}</th><th scope="col">{w('api.type')}</th><th scope="col">{w('api.meaning')}</th></tr></thead><tbody>{entries.map(([key, s]) => <tr key={key}><td><code>{key}</code></td><td>{typeText(s, w)}</td><td>{at.required?.includes(key) && <strong>{w('api.required')}{s.description ? '. ' : ''}</strong>}<span className="dim">{s.description ?? ''}</span></td></tr>)}</tbody></table></div></div>;
}
