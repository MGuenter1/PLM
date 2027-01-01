import { expect, it } from 'vitest';
import * as contract from '../src/index.ts';
import { ABOUT, openApi } from '../src/openapi.ts';

it('beschreibt jede Route, und jeder Verweis führt irgendwohin', () => {
  const api = openApi(contract) as unknown as { paths: Record<string, Record<string, { operationId: string; parameters: { in?: string; name?: string }[] }>>; components: { schemas: object } }, text = JSON.stringify(api);
  const described = Object.values(api.paths).flatMap(p => Object.values(p).map(o => o.operationId));
  expect(described.filter(n => n !== 'uploadChunk' && n !== 'fileGet').sort()).toEqual(Object.keys(contract.routes).sort()); expect(Object.keys(ABOUT).sort()).toEqual(Object.keys(contract.routes).sort());
  const refs = new Set([...text.matchAll(/"#\/components\/schemas\/(\w+)"/g)].map(m => m[1]!)); expect(refs.size).toBeGreaterThan(20);
  expect([...refs].filter(r => !Object.hasOwn(api.components.schemas, r))).toEqual([]); expect(text.length).toBeLessThan(400_000);
  for (const [path, methods] of Object.entries(api.paths)) for (const [, op] of Object.entries(methods)) expect(op.parameters.filter(p => p.in === 'path').map(p => p.name).sort(), path).toEqual([...path.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort());
  expect(JSON.stringify(openApi(contract, 'en'))).toContain('Create a part');
});
