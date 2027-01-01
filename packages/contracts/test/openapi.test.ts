import type { TSchema } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { expect, it } from 'vitest';
import { ERRORS, EXAMPLES } from '../src/examples.ts';
import * as contract from '../src/index.ts';
import { ABOUT, openApi } from '../src/openapi.ts';

it('beschreibt jede Route, und jeder Verweis führt irgendwohin', () => {
  const api = openApi(contract) as unknown as { paths: Record<string, Record<string, { operationId: string; parameters: { in?: string; name?: string }[] }>>; components: { schemas: object } }, text = JSON.stringify(api);
  const described = Object.values(api.paths).flatMap(p => Object.values(p).map(o => o.operationId));
  expect(described.filter(n => !['uploadChunk', 'fileGet', 'liveEvents'].includes(n)).sort()).toEqual(Object.keys(contract.routes).sort()); expect(Object.keys(ABOUT).sort()).toEqual(Object.keys(contract.routes).sort());
  const refs = new Set([...text.matchAll(/"#\/components\/schemas\/(\w+)"/g)].map(m => m[1]!)); expect(refs.size).toBeGreaterThan(20);
  expect([...refs].filter(r => !Object.hasOwn(api.components.schemas, r))).toEqual([]); expect(text.length).toBeLessThan(400_000);
  for (const [path, methods] of Object.entries(api.paths)) for (const [, op] of Object.entries(methods)) expect(op.parameters.filter(p => p.in === 'path').map(p => p.name).sort(), path).toEqual([...path.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort());
  expect(text).not.toMatch(/"items":\[\{"|"additionalItems"/);   // gilt in OpenAPI 3.1 nicht mehr
  expect(JSON.stringify(openApi(contract, 'en'))).toContain('Create a part');
});

/** Passt, und es steht nichts darin, was der Vertrag nicht (mehr) kennt */
const fits = (schema: TSchema, value: unknown) => [...Value.Errors(schema, value)].map(e => `${e.path} ${e.message}`).concat(JSON.stringify(Value.Clean(schema, structuredClone(value))) === JSON.stringify(value) ? [] : ['enthält unbekannte Felder']);
it.each(Object.keys(contract.routes) as contract.RouteName[])('das Beispiel zu %s passt zum Vertrag (sonst: npm run beispiele)', name => {
  const r = contract.routes[name], e = EXAMPLES[name];
  expect({ params: fits(r.params, e.params ?? {}), query: fits(r.query, e.query ?? {}), body: fits(r.body, e.body ?? {}), response: fits(r.res, e.response) }).toEqual({ params: [], query: [], body: [], response: [] });
});
it('Beispiele stehen in der Beschreibung, auch für Fehler, und verraten kein Geheimnis', () => {
  const api = openApi(contract, 'de', { calls: EXAMPLES, errors: ERRORS }) as never as { paths: Record<string, Record<string, { responses: Record<string, { content: Record<string, { examples?: Record<string, { value: unknown }> }> }> }>>; components: { responses: { Problem: { content: Record<string, { examples: object }> } } } };
  expect(api.paths['/api/parts/{id}']!['get']!.responses['200']!.content['application/json']!.examples!['beispiel']!.value).toEqual(EXAMPLES.partGet.response);
  for (const [code, problem] of Object.entries(ERRORS)) { expect(fits(contract.Problem, problem)).toEqual([]); expect(problem.code).toBe(code); }
  expect(Object.keys(api.components.responses.Problem.content['application/json']!.examples)).toEqual(Object.keys(ERRORS));
  expect(JSON.stringify(EXAMPLES)).not.toMatch(/plmt?_[0-9A-Za-z]{8}/);
});
