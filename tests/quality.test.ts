import assert from 'node:assert/strict';
import test from 'node:test';
import { setSetting } from '../src/core/SettingsManager.ts';
import {
  detectGraphicsDevice,
  getQualityProfile,
  getResolutionScale,
  initDynamicResolution,
  updateDynamicResolution,
} from '../src/core/quality.ts';

function device(name: string, available = true) {
  return {
    RENDERER: 1,
    getExtension: () => (available ? { UNMASKED_RENDERER_WEBGL: 2 } : null),
    getParameter: (parameter: number) => (parameter === (available ? 2 : 1) ? name : null),
  } as unknown as WebGLRenderingContext;
}

test('Auto recognizes software rendering, preserves manual settings and tolerates hidden GPU information', () => {
  setSetting('qualityLevel', 'auto');
  const initial = getQualityProfile().tier;
  for (const renderer of [
    'ANGLE (Google, Vulkan SwiftShader Device)',
    'llvmpipe (LLVM 19)',
    'Microsoft Basic Render Driver',
    'Mesa softpipe',
  ]) {
    detectGraphicsDevice(device(renderer));
    const profile = getQualityProfile();
    assert.equal(profile.tier, 'low');
    assert.equal(profile.shadows, false);
    assert.equal(profile.bloom, false);
  }
  setSetting('qualityLevel', 'high');
  assert.equal(getQualityProfile().tier, 'high');
  setSetting('qualityLevel', 'auto');
  detectGraphicsDevice(device('Apple M5'));
  assert.equal(getQualityProfile().tier, initial);
  detectGraphicsDevice(device('Software Rasterizer', false));
  assert.equal(getQualityProfile().tier, 'low');
  detectGraphicsDevice({
    getExtension: () => {
      throw Error('Renderer information blocked');
    },
  } as unknown as WebGLRenderingContext);
  assert.equal(getQualityProfile().tier, initial);
});

test('Dynamic resolution ignores occasional stalls, recovers under severe pressure and resets on a manual quality change', (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    value: { devicePixelRatio: 1 },
    configurable: true,
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'window', old);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  setSetting('qualityLevel', 'low');
  let ratio = 0;
  initDynamicResolution({
    setPixelRatio: (value) => {
      ratio = value;
    },
  });
  assert.equal(ratio, 0.8);
  for (let i = 0; i < 12; i++) {
    updateDynamicResolution(1.5);
    updateDynamicResolution(1 / 60);
  }
  updateDynamicResolution(NaN);
  updateDynamicResolution(0);
  assert.equal(getResolutionScale(), 1);
  for (let i = 0; i < 44; i++) updateDynamicResolution(0.32);
  assert.equal(getResolutionScale(), 0.5);
  assert.equal(ratio, 0.4);
  for (let i = 0; i < 420; i++) updateDynamicResolution(1 / 60);
  assert.ok(getResolutionScale() > 0.5);
  setSetting('qualityLevel', 'high');
  assert.equal(getResolutionScale(), 1);
  assert.equal(ratio, 1);
  for (let i = 0; i < 50; i++) updateDynamicResolution(0.32);
  assert.equal(getResolutionScale(), 1);
  detectGraphicsDevice(device('SwiftShader'));
  setSetting('qualityLevel', 'auto');
  assert.equal(getResolutionScale(), 0.75);
  assert.ok(Math.abs(ratio - 0.6) < 1e-6);
  for (let i = 0; i < 240; i++) updateDynamicResolution(1 / 60);
  assert.ok(getResolutionScale() > 0.75);
  setSetting('qualityLevel', 'low');
  assert.equal(ratio, 0.8);
});
