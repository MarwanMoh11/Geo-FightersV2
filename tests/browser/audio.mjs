/** Meter the production Web Audio output after the final shaper. Only the
 * worklet's silent output can reach the muted browser's destination. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withGame } from './harness.mjs';

function meter() {
  const connect = AudioNode.prototype.connect;
  const probe = (window.probe = { sinks: 0, sources: 0, blocks: [], bad: 0, rate: 0 });
  for (const type of [OscillatorNode, AudioBufferSourceNode]) {
    const start = type.prototype.start;
    type.prototype.start = function (...args) {
      probe.sources++;
      return start.apply(this, args);
    };
  }
  const code = `
    class Tap extends AudioWorkletProcessor {
      constructor(){
        super();
        this.frame=new Float32Array(4096);
        this.offset=this.at=this.corrections=0;
        this.phase=this.clock=-1;
        this.gaps=[];
      }
      process(inputs,outputs) {
        const channels=inputs[0];
        const l=channels[0],r=channels[1]??l;
        const reference=inputs[1][0];
        const length=outputs[0][0].length;
        if(this.clock>=0 && currentFrame!==this.clock)this.corrections++;
        this.clock=currentFrame+length;
        for(let i=0;i<length;i++){
          const value=reference?reference[i]*65536:0;
          if(this.phase===-1 && !value)continue;
          if(this.phase!==-1 && value!==this.phase && this.gaps.length<10)
            this.gaps.push([this.at,this.phase,value]);
          this.phase=value===65536?1:value+1;
          if(!this.offset)this.start=this.at;
          this.frame[this.offset++]=l?l[i]:0;
          this.frame[this.offset++]=r?r[i]:0;
          this.at++;
          if(this.offset===this.frame.length){
            this.port.postMessage({at:this.start,pcm:this.frame,gaps:this.gaps,corrections:this.corrections},[this.frame.buffer]);
            this.frame=new Float32Array(4096);
            this.offset=this.corrections=0;
            this.gaps=[];
          }
        }
        return true;
      }
    }
    registerProcessor('geo-meter',Tap);
  `;
  AudioNode.prototype.connect = function (...args) {
    const dest = args[0],
      c = this.context;
    if (dest === c.destination) {
      probe.sinks++;
      if (!probe.rate) {
        probe.ctx = c;
        probe.rate = c.sampleRate;
        const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        c.audioWorklet.addModule(url).then(() => {
          URL.revokeObjectURL(url);
          const node = (probe.node = new AudioWorkletNode(c, 'geo-meter', {
            numberOfInputs: 2,
            channelCount: 2,
            channelCountMode: 'explicit',
            outputChannelCount: [2],
          }));
          node.port.onmessage = ({ data }) => probe.blocks.push(data);
          connect.call(this, node);
          // Chrome can correct currentFrame backwards by one quantum and
          // catch up later. Verify actual sample continuity on a second,
          // inaudible input with an exact counter at the graph sample rate.
          const clock = c.createBufferSource();
          clock.buffer = c.createBuffer(1, 65536, c.sampleRate);
          const ramp = clock.buffer.getChannelData(0);
          for (let i = 0; i < ramp.length; i++) ramp[i] = (i + 1) / 65536;
          clock.loop = true;
          connect.call(clock, node, 0, 1);
          clock.start();
          // The processor never writes an output sample.
          connect.call(node, dest);
        });
      }
      return dest;
    }
    return connect.apply(this, args);
  };
}

async function capture(page, label, duration) {
  const from = await page.evaluate(() => window.probe.blocks.at(-1)?.at ?? 0);
  await page.waitForFunction(
    ({ from, duration }) => window.probe.blocks.at(-1)?.at >= from + window.probe.rate * duration,
    { from, duration },
    { timeout: 8000 },
  );
  const r = await page.evaluate((from) => {
    const list = window.probe.blocks.filter((b) => b.at >= from);
    const frames = list.length * 2048;
    const pcm = new Float32Array(frames * 2);
    let missing = 0,
      corrections = 0,
      idx = 0;
    let expected = from;
    const gaps = [];

    for (const b of list) {
      missing += b.gaps.length;
      gaps.push(...b.gaps);
      corrections += b.corrections;
      if (b.at !== expected) {
        missing++;
        gaps.push([expected, b.at, b.at - expected]);
      }
      expected = b.at + b.pcm.length / 2;
      pcm.set(b.pcm, idx);
      idx += b.pcm.length;
    }
    const bytes = new Uint8Array(pcm.buffer);
    let raw = '';
    for (let n = 0; n < bytes.length; n += 16384)
      raw += String.fromCharCode(...bytes.subarray(n, n + 16384));
    return {
      frames,
      missing,
      corrections,
      gaps,
      rate: window.probe.rate,
      pcm: btoa(raw),
      sources: window.probe.sources,
      sinks: window.probe.sinks,
      state: window.probe.ctx.state,
    };
  }, from);
  const bytes = Buffer.from(r.pcm, 'base64');
  const data = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  let energy = 0,
    peak = 0,
    delta = 0,
    left = 0,
    right = 0;
  for (let i = 0; i < data.length; i++) {
    const s = data[i];
    assert.ok(Number.isFinite(s));
    energy += s * s;
    if (i % 2) right += s * s;
    else left += s * s;
    peak = Math.max(peak, Math.abs(s));
    if (i >= 2) delta += (s - data[i - 2]) ** 2;
  }
  const rms = Math.sqrt(energy / data.length);
  const dir = process.env.GEO_TEST_ARTIFACTS;
  if (dir) {
    await mkdir(dir, { recursive: true });
    const h = Buffer.alloc(44);
    h.write('RIFF');
    h.writeUInt32LE(bytes.length + 36, 4);
    h.write('WAVEfmt ', 8);
    h.writeUInt32LE(16, 16);
    h.writeUInt16LE(3, 20);
    h.writeUInt16LE(2, 22);
    h.writeUInt32LE(r.rate, 24);
    h.writeUInt32LE(r.rate * 8, 28);
    h.writeUInt16LE(8, 32);
    h.writeUInt16LE(32, 34);
    h.write('data', 36);
    h.writeUInt32LE(bytes.length, 40);
    await writeFile(join(dir, label + '.wav'), Buffer.concat([h, bytes]));
  }
  console.log(label, {
    frames: r.frames,
    rate: r.rate,
    peak: +peak.toFixed(4),
    rms: +rms.toFixed(4),
    brightness: +Math.sqrt(delta / (energy || 1)).toFixed(4),
    sources: r.sources,
    missing: r.missing,
    clockCorrections: r.corrections,
  });
  assert.equal(r.state, 'running');
  assert.equal(r.sinks, 1);
  assert.equal(r.missing, 0, JSON.stringify(r.gaps));
  assert.ok(peak < 0.95);
  return { peak, rms, sources: r.sources, left, right };
}

await withGame(
  async ({ open }) => {
    const page = await open('Meter', { debug: false, initialise: meter });
    await page.keyboard.press('KeyZ');
    await page.waitForFunction(() => window.probe.blocks.length >= 4);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const menu = await capture(page, 'menu', 1.6);
    assert.ok(menu.rms > 0.001);
    const master = page.getByRole('slider', { name: 'Master volume' });
    await master.press('Home');
    await page.waitForTimeout(280);
    const muted = await capture(page, 'muted', 0.52);
    assert.ok(muted.peak < 0.0001);
    await master.press('End');
    await page.getByRole('switch', { name: 'Music enabled' }).click();
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.locator('.play-cta').click();
    await page.locator('.onb-skip').click();
    await page.locator('.proto-card').first().click();
    await page.locator('.hud-top time').waitFor();
    await page.waitForTimeout(420);
    const shots = await capture(page, 'opening-effects', 2.6);
    assert.ok(shots.rms > 0.001 && shots.sources > muted.sources + 4);
    console.log(
      '✓ One production master, keyboard unlock, nonzero menu and gameplay effects, complete silence at zero and contiguous finite audio',
    );
    await page.close();
    const silent = await open('No audio', {
      debug: false,
      initialise: () => {
        const Context = window.AudioContext;
        window.AudioContext = class extends Context {
          constructor(...args) {
            if (!window.allowAudio) throw new DOMException('Denied', 'NotAllowedError');
            super(...args);
            window.recoveredAudio = this;
          }
        };
      },
    });
    await silent.locator('.play-cta').click();
    await silent.locator('.onb-skip').click();
    await silent.locator('.proto-card').first().click();
    await silent.locator('.hud-top time').waitFor();
    await silent.waitForTimeout(750);
    assert.equal(await silent.evaluate(() => !!window.recoveredAudio), false);
    await silent.evaluate(() => {
      window.allowAudio = true;
    });
    await silent.keyboard.press('KeyW');
    await silent.waitForFunction(() => window.recoveredAudio?.state === 'running');
    console.log('✓ A rejected AudioContext did not block play. A later key recovered sound.');
  },
  { release: true },
);

// The QA graph uses the same synthesizers and output chain. Trigger a
// reproducible six-weapon crowd without pausing for upgrade menus.
await withGame(async ({ open }) => {
  const page = await open('Stress', { initialise: meter });
  await page.keyboard.press('KeyZ');
  await page.waitForFunction(() => window.probe.blocks.length >= 4);
  await page.evaluate(() => {
    const a = __coop.audio;
    a.setMusicUserEnabled(false);
    a.setSFXGain(1);
    a.setMasterGain(1);
    a.setMusicDucked(true);
    a.setMusicDucked(false);
  });
  await page.waitForTimeout(320);
  await page.evaluate(() => __coop.audio.playSquadPing(false, -12));
  const left = await capture(page, 'left-ping', 0.3);
  await page.evaluate(() => __coop.audio.playSquadPing(true, 12));
  const right = await capture(page, 'right-ping', 0.48);
  assert.ok(left.left > left.right * 3 && right.right > right.left * 3);
  await page.evaluate(() => {
    const a = __coop.audio;
    const ids = Object.keys(__coop.weapons);
    let frame = 0,
      i = 0,
      last = 0;
    window.probe.played = [];
    function crowd() {
      if (window.probe.done) return;
      const t = window.probe.ctx.currentTime;
      if (t - last > 0.083) {
        last = t;
        const id = ids[i++ % ids.length];
        window.probe.played.push(id);
        for (let j = 0; j < 6; j++) a.playShoot(id, !!__coop.weapons[id].isEvolved);
        a.playExplosion();
        a.playCollect(1 + (frame % 12) * 0.05);
        a.playContact(true);
        if (frame % 9 === 0) a.playHurt();
        if (frame % 17 === 0) a.playOverloadTrigger();
        frame++;
      }
      requestAnimationFrame(crowd);
    }
    requestAnimationFrame(crowd);
  });
  const dense = await capture(page, 'full-volley', 4.5);
  const kinds = await page.evaluate(() => {
    window.probe.done = true;
    return new Set(window.probe.played).size;
  });
  assert.equal(kinds, 34);
  assert.ok(dense.rms > 0.015 && dense.rms < 0.34);
  await page.evaluate(() => {
    const a = __coop.audio;
    a.setAdMute(true);
    a.setPortalMute(true);
    a.setAdMute(false);
    a.playLevelUp();
    a.playChestOpen();
  });
  await page.waitForTimeout(110);
  const hold = await capture(page, 'portal-mute', 0.6);
  assert.ok(hold.peak < 0.0001);
  await page.evaluate(() => {
    const a = __coop.audio;
    a.setPortalMute(false);
    a.setMusicUserEnabled(true);
    a.setMusicGain(0.5);
    a.playUpgradeSelect();
    a.playMenuBuy();
    a.playMenuClick();
    a.startChestFanfare(true);
    a.playRevealStrum(1);
  });
  await page.waitForTimeout(340);
  await page.evaluate(() => {
    const a = __coop.audio;
    a.endChestFanfare();
    a.playVictory();
  });
  const won = await capture(page, 'fanfare', 1.25);
  assert.ok(won.rms > 0.003);
  await page.evaluate(() => {
    const a = __coop.audio;
    a.stopMusic();
    a.playGameOver();
    a.resetMusicCue();
    a.resumeMusic();
    a.startMusic();
  });
  const reset = await capture(page, 'reset', 0.68);
  assert.ok(reset.rms > 0.003);
  console.log(
    '✓ All 34 shot profiles, left/right signals, dense volleys, independent portal and ad mute, ceremony and restart',
  );
});
