/**
 * Change events for the phones of an encounter (server/gnap/events.js): which writes tell whom, the event stream itself, and its limit.
 */
import { describe, it, expect, afterEach } from 'vitest';
import express from 'express';
import { serve } from '../helpers/serve.js';
import { openStream } from '../helpers/sse.js';
import { changeOf, watchWrites, publishChange, streamChanges, openStreams, MAX_STREAMS_PER_PATIENT } from '../../server/gnap/events.js';

const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

describe('what a write tells the phones', () => {
  it('a request, its grant and an invitation; nothing else', () => {
    expect(changeOf('maia_as_requests', { _id: 'asreq_gnap_h1', type: 'as_request', userId: 'pat01', invitee: 's1' }))
      .toEqual({ userId: 'pat01', id: 'asreq_gnap_h1', subject: 's1' });
    expect(changeOf('maia_gnap', { _id: 'gr_h1', type: 'gnap_grant', userId: 'pat01', invited: { subject: 's1' } }))
      .toEqual({ userId: 'pat01', id: 'asreq_gnap_h1', subject: 's1' });
    expect(changeOf('maia_gnap', { _id: 'gr_h2', type: 'gnap_grant', userId: 'pat01' }))
      .toEqual({ userId: 'pat01', id: 'asreq_gnap_h2', subject: null });
    expect(changeOf('maia_gnap', { _id: 'inv_x', type: 'gnap_invitation', userId: 'pat01', subject: 's1' }))
      .toEqual({ userId: 'pat01', id: null, subject: 's1' });
    expect(changeOf('maia_users', { _id: 'pat01', userId: 'pat01' })).toBeNull();
    expect(changeOf('maia_gnap', { _id: 'ci_x', type: 'gnap_instance', userId: 'pat01' })).toBeNull();
    expect(changeOf('maia_as_requests', { _id: 'asreq_x', type: 'as_request' })).toBeNull();
  });

  it('watching a client\'s writes publishes each one once it is saved', async () => {
    const saved = [];
    const client = { async saveDocument(db, doc) { saved.push([db, doc._id]); return { ok: true }; } };
    watchWrites(watchWrites(client));
    const app = express();
    app.get('/s', (req, res) => streamChanges(req, res, 'patW'));
    const server = await serve(app);
    const s = await openStream(`http://127.0.0.1:${server.address().port}/s`);
    await s.until((e) => e.event === 'ready');
    await client.saveDocument('maia_as_requests', { _id: 'asreq_gnap_w', type: 'as_request', userId: 'patW' });
    await client.saveDocument('maia_users', { _id: 'patW', userId: 'patW' });
    const ev = await s.until((e) => e.event === 'changed');
    expect(JSON.parse(ev.data)).toEqual({ id: 'asreq_gnap_w' });
    await tick();
    expect(s.events.filter((e) => e.event === 'changed')).toHaveLength(1);
    expect(saved).toEqual([['maia_as_requests', 'asreq_gnap_w'], ['maia_users', 'patW']]);
    s.close();
    server.close();
  });
});

describe('an event stream', () => {
  let server;
  afterEach(() => server?.close());
  const start = async (pass) => {
    const app = express();
    app.get('/s/:u', (req, res) => streamChanges(req, res, req.params.u, pass, { heartbeatMs: 30 }));
    server = await serve(app);
    return (u) => openStream(`http://127.0.0.1:${server.address().port}/s/${u}`);
  };

  it('is an uncompressed event stream that says it is ready, then passes on the changes it may', async () => {
    const open = await start((c) => c.subject === 'mine');
    const s = await open('patS');
    expect(s.status).toBe(200);
    expect(s.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(s.headers['cache-control']).toBe('no-cache, no-transform');
    await s.until((e) => e.event === 'ready');
    publishChange('patS', { id: 'asreq_gnap_other', subject: 'someone-else' });
    publishChange('patOther', { id: 'asreq_gnap_x', subject: 'mine' });
    publishChange('patS', { id: 'asreq_gnap_mine', subject: 'mine' });
    const ev = await s.until((e) => e.event === 'changed');
    expect(JSON.parse(ev.data)).toEqual({ id: 'asreq_gnap_mine' });
    await tick(80);
    expect(s.events.filter((e) => e.event === 'changed')).toHaveLength(1);
    s.close();
  });

  it('counts its streams, refuses one too many, and lets go of a closed one', async () => {
    const open = await start(() => true);
    const streams = [];
    for (let i = 0; i < MAX_STREAMS_PER_PATIENT; i++) streams.push(await open('patN'));
    expect(openStreams('patN')).toBe(MAX_STREAMS_PER_PATIENT);
    const extra = await open('patN');
    expect(extra.status).toBe(429);
    extra.close();
    streams.forEach((s) => s.close());
    for (let i = 0; i < 40 && openStreams('patN'); i++) await tick(25);
    expect(openStreams('patN')).toBe(0);
  });
});
