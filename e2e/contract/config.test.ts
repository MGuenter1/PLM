// AP3 über beide Zugänge: jede Route einmal mit Ergebnis und Fehler. Die Regeln selbst prüfen die Tests in packages/core.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adapters, problem, type Setup } from './setup.ts';

describe.each(adapters)('Konfiguration %s', (_, open) => {
  let s: Setup;
  beforeAll(async () => { s = await open(); });
  afterAll(() => s?.stop());

  it('führt eine neue Konfiguration vom Entwurf bis zum Zurücknehmen durch', async () => {
    const admin = await s.as(s.system.user['dev:administration']), { version, snapshot } = await admin.call('draftGet', { body: {} });
    expect(version).toBe(0);
    const next = { ...snapshot, attributes: [...snapshot.attributes, { key: 'ral', label: { de: 'RAL-Farbe' }, dataType: 'text' as const, sort: 900, scope: ['revision' as const], isUnique: false, filterable: true, facet: true, editableAfterRelease: false, origin: 'manual' as const, state: 'active' as const }] };
    expect(await admin.call('draftPut', { body: { version, snapshot: next } })).toEqual({ version: 1 });
    expect(await problem(admin.call('draftPut', { body: { version: 0, snapshot: next } }))).toMatchObject({ code: 'conflict', status: 409, current: { version: 1 } });
    expect(await admin.call('draftCheck', { body: {} })).toEqual({ ok: true, checked: 0, added: 1, changed: 0, retired: 0, findings: [] });
    const release = await admin.call('draftPublish', { body: { version: 1, note: 'RAL-Farbe' } });
    expect((await s.client.call('configGet', { body: {} })).attributes.some(a => a.key === 'ral')).toBe(true);
    expect((await admin.call('configReleases', { body: {} })).map(r => [r.id, r.state, r.note])).toEqual([[release.id, 'published', 'RAL-Farbe'], [1, 'published', expect.any(String)]]);
    expect(await admin.call('configRestore', { id: 1, body: {} })).toEqual({ version: 1 });
    expect((await admin.call('draftGet', { body: {} })).snapshot.attributes.find(a => a.key === 'ral')?.state).toBe('retired');
    await admin.call('draftDiscard', { body: {} });
    expect((await admin.call('draftGet', { body: {} })).version).toBe(0);
  });
});
