// Einlesen und Ausgeben über beide Zugänge: HTTP zum Server und direkt im Browser
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ExportResult, StartExport } from '@plm/contracts';
import { until } from '@plm/testdata/testing';
import { adapters, problem, type Setup } from './setup.ts';

describe.each(adapters)('Tabellen %s', (_, setup) => {
  let s: Setup;
  beforeAll(async () => { s = await setup(); });
  afterAll(async () => { const errors = s?.system.errors ?? []; await s?.stop(); expect(errors).toEqual([]); });
  const exported = async (body: StartExport) => {
    const { id } = await s.client.call('exportStart', { body });
    await until(async () => (await s.client.call('jobGet', { id, body: {} })).state === 'done', 15_000);
    return (await s.client.call('jobGet', { id, body: {} })).result as ExportResult;
  };
  it('exportStart liefert eine Datei zum Herunterladen, tableImport erkennt sie als unverändert', async () => {
    const query = { filters: [], sort: [{ key: '$number', dir: 'asc' as const }], columns: [], facets: [], offset: 0, limit: 0 }, file = await exported({ kind: 'parts', format: 'xlsx', query, columns: ['werkstoff', 'laenge', 'masse'] });
    const bytes = await s.read(s.client.fileUrl(file.sha256)); expect(bytes.byteLength).toBe(file.size); expect([...bytes.slice(0, 2)]).toEqual([0x50, 0x4b]);
    expect(await s.client.call('tableImport', { body: { fileId: file.fileId, target: 'parts', dryRun: true } })).toMatchObject({ rows: file.rows, unchanged: file.rows, created: 0, updated: 0, errors: [], done: false });
  });
  it('exportStart gibt den Gesamtbedarf einer Baugruppe aus, jedes Teil einmal', async () => {
    const revisionId = s.system.revision['100100A']!, file = await exported({ kind: 'ebom', format: 'csv', revisionId, totals: true }), { rows } = await s.client.call('ebomTotals', { id: revisionId, body: {} });
    expect(file.rows).toBe(rows.length); expect(new TextDecoder().decode(await s.read(s.client.fileUrl(file.sha256)))).toContain('Masse gesamt [kg]');
  });
  it('tableImport meldet Fehler als Problem und liest erst mit dem Abdruck ein', async () => {
    const id = await s.client.upload(new Blob(['Nummer;Benennung;Klasse;Bereich;Länge\nCT-1;Hülse Ö;Drehteil;Getriebe;12,5\n']), 'neu.csv').then(f => f.id), body = { fileId: id, target: 'parts' as const };
    expect((await problem(s.client.call('tableImport', { body: { ...body, dryRun: false } }))).fields![0]!.path).toBe('token');
    const { token } = await s.client.call('tableImport', { body: { ...body, dryRun: true } });
    expect(await s.client.call('tableImport', { body: { ...body, dryRun: false, token } })).toMatchObject({ created: 1, done: true });
    expect((await s.client.call('suggest', { q: 'CT-1', body: {} }))[0]).toMatchObject({ number: 'CT-1', name: 'Hülse Ö' });
    expect((await problem((await s.as(s.system.user['dev:leser'])).call('tableImport', { body: { ...body, dryRun: true } }))).code).toBe('forbidden');
  });
  it('webhookSave gibt den Schlüssel genau einmal heraus, webhookTest sagt, was geschah, webhookDelete räumt auf', async () => {
    const { webhook, secret } = await s.client.call('webhookSave', { body: { url: 'https://empfaenger.example/plm', events: ['revision.state'], active: false } });
    expect(secret).toMatch(/^plm_/); expect(await s.client.call('webhookList', { body: {} })).toEqual([webhook]);
    expect((await s.client.call('webhookSave', { body: { id: webhook.id, url: webhook.url, events: ['part.created'], active: false } })).secret).toBeUndefined();
    const { id } = await s.client.call('webhookTest', { id: webhook.id, body: {} });   // in den Tests gibt es keinen Versand
    await until(async () => (await s.client.call('jobGet', { id, body: {} })).state === 'done');
    expect((await s.client.call('jobGet', { id, body: {} })).result).toMatchObject({ ok: false, status: 0 });
    expect((await problem(s.client.call('webhookSave', { body: { url: 'http://empfaenger.example/', events: ['part.created'], active: true } }))).fields![0]!.path).toBe('url');
    await s.client.call('webhookDelete', { id: webhook.id, body: {} }); expect(await s.client.call('webhookList', { body: {} })).toEqual([]);
    expect((await problem(s.client.call('webhookDelete', { id: webhook.id, body: {} }))).code).toBe('not_found');
  });
});
