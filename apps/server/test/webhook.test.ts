import { createHmac } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Input, RouteName } from '@plm/contracts';
import { toProblem } from '@plm/core';
import { startSystem, until, type TestSystem } from '@plm/testdata/testing';
import type { Subject } from '../../../packages/testdata/src/people.ts';
import { placeOf, sendWebhook } from '../src/webhook.ts';

describe('Ziel eines Webhooks', () => {
  it('unterscheidet draußen, eigenes Netz und nie erlaubt', () => {
    for (const a of ['93.184.216.34', '2606:4700::1111', '172.32.0.1']) expect(placeOf(a), a).toBe('outside');
    for (const a of ['10.1.2.3', '127.0.0.1', '::1', 'fd12::1', '::ffff:10.0.0.1', '172.31.255.1', '192.168.1.1']) expect(placeOf(a), a).toBe('internal');
    for (const a of ['169.254.169.254', '::ffff:169.254.169.254', 'fe80::1', '0.0.0.0', '224.0.0.1', '64:ff9b::a00:1', 'fd00:ec2::254']) expect(placeOf(a), a).toBe('never');
  });
  it('prüft die aufgelöste Adresse und nicht den Namen', async () => {
    const to = (addresses: string[], allowInternal = false, url = 'https://harmlos.example/x') => sendWebhook({ timeoutMs: 300, find: async () => addresses.map(address => ({ address, family: address.includes(':') ? 6 : 4 })) })({ url, secret: 's', body: '{}', allowInternal, id: '1' });
    expect((await to(['10.0.0.5'])).error!.de).toMatch(/eigenen Netz/); expect((await to(['93.184.216.34', '127.0.0.1'])).error!.de).toMatch(/eigenen Netz/);
    expect((await to(['169.254.169.254'], true)).error!.de).toMatch(/nicht erlaubt/); expect((await to([], true)).error!.de).toMatch(/nicht erlaubt/);
    for (const url of ['https://127.0.0.1/', 'https://[::1]/', 'https://2130706433/', 'https://0x7f.1/']) expect((await to([], false, url)).error!.de, url).toMatch(/eigenen Netz/);
  });
});

describe('Webhooks', () => {
  let s: TestSystem, receiver: Server, url: string, answer = 200;
  const got: { headers: IncomingHttpHeaders; body: string }[] = [];
  beforeAll(async () => {
    receiver = createServer((request, response) => { let body = ''; request.on('data', d => { body += d; }); request.on('end', () => { got.push({ headers: request.headers, body }); response.writeHead(answer, answer === 302 ? { location: 'http://127.0.0.1:1/' } : {}).end(); }); });
    await new Promise<void>(done => { receiver.listen(0, '127.0.0.1', done); });
    url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/plm?k=geheim`;
    s = await startSystem({ sendWebhook: sendWebhook({ timeoutMs: 2000 }) });
  });
  afterAll(async () => { const errors = s?.errors ?? []; await s?.stop(); receiver.close(); expect(errors).toEqual([]); });
  const call = <N extends RouteName>(name: N, input: Input<N>, who: Subject = 'dev:alle') => s.app.call(name, input, { userId: s.user[who] });
  const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
  const only = async () => (await call('webhookList', { body: {} }))[0]!, due = () => s.db.query("update webhook set next_at = now() - interval '1 second'").then(() => s.app.enqueue('webhook.deliver', {}));
  const touch = async (n: number) => { const { part } = await call('partGet', { id: s.part['100411']!, body: {} }); await call('partPatch', { id: part.id, body: { version: part.version, set: { lieferzeit: n } } }); };
  let secret = '', id = 0;

  it('verlangt https und die Freigabe fürs eigene Netz durch die Administration', async () => {
    const events = ['part.changed' as const, 'part.created' as const];
    expect((await problem(call('webhookSave', { body: { url, events, active: true } }))).fields![0]!.path).toBe('url');
    expect((await problem(call('webhookSave', { body: { url: 'https://a:b@firma.example/', events, active: true } }))).fields![0]!.path).toBe('url');
    expect((await problem(call('webhookSave', { body: { url, events, active: true, allowInternal: true } }, 'dev:konstruktion'))).code).toBe('forbidden');
    const made = await call('webhookSave', { body: { url, events, active: true, allowInternal: true } });
    secret = made.secret!; id = made.webhook.id;
    expect(secret.length).toBeGreaterThan(40); expect(made.webhook).toMatchObject({ url, allowInternal: true, waiting: 0 });
    expect(JSON.stringify(await call('webhookList', { body: {} }))).not.toContain(secret);
    const [log] = await s.db.query<{ after: unknown }>("select after from event where object_type = 'webhook'"); expect(JSON.stringify(log)).not.toContain('geheim');
  });
  it('meldet Änderungen mit Signatur, ohne Werte und ohne Nummern aus gesperrten Bereichen', async () => {
    await touch(3);
    await until(async () => got.length === 1);
    const { headers, body } = got[0]!, sign = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(headers['x-plm-signature']))!, said = JSON.parse(body);
    expect(sign[2]).toBe(createHmac('sha256', secret).update(`${sign[1]}.${body}`).digest('hex')); expect(Math.abs(Number(sign[1]) - Date.now() / 1000)).toBeLessThan(10);
    expect(said).toEqual({ webhookId: id, events: [{ id: expect.any(Number), event: 'part.changed', at: expect.any(String), action: 'changed', object: { type: 'part', id: String(s.part['100411']) }, part: { id: s.part['100411'], number: '100411' } }] });
    const [secretPart] = await s.db.query<{ id: number; number: string; version: number }>('select p.id, p.number, p.version from part p join area a on a.id = p.area_id where a.restricted limit 1');
    await call('partPatch', { id: secretPart!.id, body: { version: secretPart!.version, set: { lieferzeit: 5 } } });
    await until(async () => got.length === 2); expect(got[1]!.body).toContain(`"id":${secretPart!.id}`); expect(got[1]!.body).not.toContain(secretPart!.number);
  });
  it('versucht es wieder, in der richtigen Reihenfolge, und folgt keiner Weiterleitung', async () => {
    for (const status of [500, 302]) {
      answer = status; got.length = 0;
      await touch(status);
      await until(async () => { const w = await only(); return w.waiting === 1 && w.lastStatus === status; });
      await touch(status + 1); await new Promise(done => setTimeout(done, 150)); expect(got).toHaveLength(1);   // wartet die Frist ab
      answer = 200; await due();
      await until(async () => (await only()).waiting === 0);
      const ids = JSON.parse(got.at(-1)!.body).events.map((e: { id: number }) => e.id); expect(ids).toHaveLength(2); expect(ids[0]).toBeLessThan(ids[1]);
      // Die Meldungen sind schon fort, kurz bevor der Erfolg am Webhook steht
      await until(async () => (await only()).lastError === undefined);
    }
  });
  it('schaltet nach vielen vergeblichen Versuchen ab und behält, was wartet', async () => {
    answer = 503; got.length = 0; await touch(9);
    for (let n = 1; n <= 9; n++) { await until(async () => got.length === n && (await s.db.query<{ n: number }>('select attempts as n from webhook'))[0]!.n === n); if (n < 9) await due(); }
    expect(await only()).toMatchObject({ active: false, waiting: 1, lastStatus: 503, lastError: { de: expect.stringContaining('abgeschaltet') } });
    answer = 200; await call('webhookSave', { body: { id, url, events: ['part.changed'], active: true } });
    await until(async () => (await only()).waiting === 0);
  });
  it('lässt sich ausprobieren und löschen, eine neue Adresse braucht eine neue Freigabe', async () => {
    const wait = async (job: number) => { await until(async () => (await call('jobGet', { id: job, body: {} })).state === 'done'); return (await call('jobGet', { id: job, body: {} })).result; };
    expect(await wait((await call('webhookTest', { id, body: {} })).id)).toEqual({ ok: true, status: 200 });
    expect((await problem(call('webhookSave', { body: { id, url: url.replace('plm', 'neu'), events: ['part.changed'], active: true } }))).fields![0]!.path).toBe('url');
    await call('webhookDelete', { id, body: {} }); expect(await call('webhookList', { body: {} })).toEqual([]);
    got.length = 0; await touch(77); await new Promise(done => setTimeout(done, 100)); expect(got).toEqual([]);
  });
});
