import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { ConfigSnapshot, DesignEdit, EbomEdit, PartsQuery, Rule, routes } from '@plm/contracts';

const query = { text: 'M8x30', filters: [{ key: 'werkstoff', op: 'in', values: ['42crmo4'] }, { key: '$state', op: 'not_in', values: ['withdrawn'] }], sort: [{ key: 'laenge', dir: 'asc' }], columns: ['werkstoff', 'laenge'], facets: ['werkstoff', '$class'], offset: 0, limit: 100 };
const uid = '0b6f1c1e-1111-4222-8333-123456789abc', place = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

describe('Vertrag', () => {
  it('prüft Filterabfragen', () => {
    expect(Value.Check(PartsQuery, query)).toBe(true);
    expect(Value.Check(PartsQuery, { ...query, filters: [{ key: 'a', op: 'like' }] })).toBe(false);
    expect(Value.Check(PartsQuery, { ...query, limit: 5000 })).toBe(false);
  });
  it('prüft Änderungen an EBOM und Design-BOM', () => {
    expect(Value.Check(EbomEdit, { version: 3, ops: [{ op: 'add', partId: 7, quantity: 12 }, { op: 'remove', lineUid: uid }] })).toBe(true);
    expect(Value.Check(EbomEdit, { version: 3, ops: [] })).toBe(false);
    expect(Value.Check(EbomEdit, { version: 3, ops: [{ op: 'update', lineUid: uid, positionPaths: [[uid]] }] })).toBe(true);
    expect(Value.Check(EbomEdit, { version: 3, ops: [{ op: 'update', lineUid: uid, positionPaths: [[]] }] })).toBe(false);
    expect(Value.Check(DesignEdit, { version: 1, ops: [{ op: 'add', designId: 4, transform: place }, { op: 'update', positionUid: uid, reference: true }] })).toBe(true);
    expect(Value.Check(DesignEdit, { version: 1, ops: [{ op: 'add', designId: 4, transform: place.slice(1) }] })).toBe(false);
  });
  it('kennt die fünf Ansichtsregeln', () => {
    for (const rule of ['latest', 'released', 'as_released', 'date:2027-03-01', 'baseline:17']) expect(Value.Check(Rule, rule)).toBe(true);
    expect(Value.Check(Rule, 'date:morgen')).toBe(false);
  });
  it('wandelt Textwerte aus der Adresse um', () => {
    const { params, query } = routes.partHistory;
    expect(Value.Convert(params, { id: '17' })).toEqual({ id: 17 });
    expect(Value.Convert(query, { limit: '50' })).toEqual({ limit: 50 });
  });
  it('nimmt eine leere Konfiguration an', () => {
    expect(Value.Check(ConfigSnapshot, { units: [], lists: [], groups: [], attributes: [], classes: [], numberSchemes: [], revisionSchemes: [], states: [], transitions: [] })).toBe(true);
  });
  it('enthält jede Route nur einmal', () => {
    const all = Object.values(routes).map(r => `${r.method} ${r.path}`);
    expect(all).toHaveLength(94);
    expect(new Set(all).size).toBe(all.length);
  });
  it('verlangt für schreibende Routen mehr als Leserecht, bis auf geprüfte Ausnahmen', () => {
    // Bei diesen Routen prüft der Handler das genaue Recht selbst
    const allowed = ['mePatch', 'uploadStart', 'uploadFinish', 'partsQuery', 'partsRows', 'partsMatch', 'partsValues', 'duplicates', 'namePreview', 'bomCompare', 'revisionTransition', 'changeTransition', 'notificationRead', 'subscribe', 'viewSave', 'viewDelete', 'exportStart', 'tableImport'];
    expect(Object.entries(routes).filter(([, r]) => r.method !== 'GET' && r.needs === 'read').map(([name]) => name).filter(name => !allowed.includes(name))).toEqual([]);
  });
});
