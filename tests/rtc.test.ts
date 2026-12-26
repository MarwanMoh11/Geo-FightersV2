import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test, type TestContext } from 'node:test';
import type { Socket } from 'socket.io-client';

Object.assign(globalThis, { $state: <T>(value: T) => value });
const { initRtc, sendRtc, isRtcOpen, closeRtc } = await import('../src/core/rtc.ts');
Reflect.deleteProperty(globalThis, '$state');

// Drive the production routing code on a deterministic clock. Real browser
// delivery and both directions of a blackout are covered by test:conditions.
function start(t: TestContext, host = true) {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const socket = new EventEmitter();
  const sent: (string | ArrayBuffer)[] = [];
  const channel = {
    bufferedAmount: 0,
    readyState: 'open',
    send(packet: string | ArrayBuffer) {
      sent.push(packet);
    },
    close() {},
    onmessage: undefined as undefined | ((e: { data: string }) => void),
  };
  class Peer {
    connectionState = 'connected';
    createDataChannel = () => channel;
    createOffer = async () => ({ type: 'offer' });
    createAnswer = async () => ({ type: 'answer' });
    async setLocalDescription() {}
    async setRemoteDescription() {}
    close() {}
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');
  Object.assign(globalThis, { RTCPeerConnection: Peer });
  t.after(() => {
    closeRtc();
    if (original) Object.defineProperty(globalThis, 'RTCPeerConnection', original);
    else Reflect.deleteProperty(globalThis, 'RTCPeerConnection');
  });
  initRtc(socket as unknown as Socket, 'TEST', ['seat'], host, () => {});
  if (!host) socket.emit('rtc-signal', { fromId: 'seat', data: { sdp: { type: 'offer' } } });
  const receive = (value: unknown) => channel.onmessage!({ data: JSON.stringify(value) });
  const data = () => receive({ t: host ? 'cu' : 'hu', d: {} });
  const acknowledge = (ms = 0) => receive({ t: '__pong', d: now - ms, age: 0 });
  const frame = new ArrayBuffer(24);
  const send = (sequenced = true) => sendRtc('seat', frame, sequenced);
  const advance = (ms: number) => (now += ms);
  const requests = () =>
    sent.filter((v) => typeof v === 'string' && JSON.parse(v).stalled === true);
  return { channel, sent, data, receive, acknowledge, send, advance, requests };
}

test('steady gameplay uses the direct link without backups on both seats', (t) => {
  for (const host of [true, false]) {
    const p = start(t, host);
    for (let i = 0; i < 60; i++) {
      p.advance(host ? 34 : 50);
      if (i % 4) p.data();
      if (i % 3 === 0) p.acknowledge(35);
      assert.equal(p.send(), 'peer');
    }
    assert.equal(p.sent.length, 60);
    closeRtc();
  }
});

test('a short input outage requests limited backup before changing the route', (t) => {
  const p = start(t);
  assert.equal(p.send(), 'peer');
  p.advance(94);
  assert.equal(p.send(), 'peer');
  p.advance(1);
  assert.equal(p.send(), 'both');
  assert.equal(isRtcOpen('seat'), true);
  p.advance(89);
  assert.equal(p.send(), 'both');
  assert.equal(p.requests().length, 1);
  p.advance(1);
  assert.equal(p.send(), 'both');
  assert.equal(p.requests().length, 2);
  p.data();
  assert.equal(p.send(), 'peer');
});

test('slower 20 Hz snapshots and higher round trips get more time to arrive', (t) => {
  const p = start(t, false);
  p.send();
  p.advance(80);
  p.acknowledge(80);
  p.advance(79);
  assert.equal(p.send(), 'peer');
  p.advance(1);
  assert.equal(p.send(), 'both');
  p.data();
  assert.equal(p.send(), 'peer');
});

test('one-way requests expire without counting as gameplay or covering legacy frames', (t) => {
  const p = start(t);
  p.send();
  p.receive({ t: '__ping', d: 32, stalled: true });
  assert.equal(p.send(false), 'peer');
  assert.equal(p.send(), 'both');
  p.advance(124);
  p.data();
  assert.equal(p.send(), 'both');
  p.advance(1);
  assert.equal(p.send(), 'peer');
  p.advance(150);
  p.receive({ t: '__ping', d: 180 });
  assert.equal(p.send(false), 'peer');
  assert.equal(p.send(), 'both');
  assert.equal(p.requests().length, 1);
});

test('pongs alone cannot keep the route open and periodic probes restore a recovered link', (t) => {
  const p = start(t);
  p.send();
  p.advance(260);
  p.acknowledge();
  assert.equal(isRtcOpen('seat'), false);
  assert.equal(p.send(), 'both');
  p.advance(104);
  assert.equal(p.send(), 'relay');
  p.advance(1);
  assert.equal(p.send(), 'both');
  p.data();
  p.acknowledge();
  assert.equal(p.send(), 'peer');
  assert.equal(isRtcOpen('seat'), true);
});

test('channel backpressure drops stale updates and a failed send falls back immediately', (t) => {
  const p = start(t);
  p.channel.bufferedAmount = 65537;
  assert.equal(p.send(), 'skip');
  p.advance(111);
  assert.equal(p.send(), 'relay');
  assert.equal(p.sent.length, 0);
  p.channel.bufferedAmount = 0;
  p.data();
  assert.equal(p.send(), 'peer');
  p.channel.send = () => {
    throw new Error('send failed');
  };
  assert.equal(p.send(), 'relay');
  p.channel.readyState = 'closed';
  assert.equal(p.send(), 'relay');
  assert.equal(isRtcOpen('seat'), false);
});
