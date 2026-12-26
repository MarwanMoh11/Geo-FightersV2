import { MAX_MODE } from './debug';
// --- GRAPHICS QUALITY MANAGER ---
// Resolves the user's quality setting (auto/low/medium/high) into a concrete
// profile of renderer knobs, and drives adaptive dynamic-resolution scaling
// so the game holds a smooth frame rate on any device.

import {
  areFlashesReduced,
  getQualityLevel,
  onSettingsChange,
  isMotionReduced,
} from './SettingsManager';

export type QualityTier = 'low' | 'medium' | 'high';

export interface QualityProfile {
  tier: QualityTier;
  /** Upper bound applied to window.devicePixelRatio */
  pixelRatioCap: number;
  /** Base resolution scale multiplied into the pixel ratio (1 = native) */
  baseRenderScale: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** Multiplier applied to cosmetic particle spawn counts */
  particleScale: number;
  /** Decorative point lights in the level (expensive on old GPUs) */
  neonLights: boolean;
  /** Adaptive resolution scaling to hold frame rate */
  dynamicResolution: boolean;
  /**
   * Threshold bloom over emissive materials. This is not a garnish — the game
   * is untextured primitives, so the glow IS the art direction. Without it the
   * same geometry reads as an unfinished grey blockout rather than neon.
   * That makes bloom the last thing to cut, not the first.
   */
  bloom: boolean;
  /**
   * Render scale for the bloom pass alone (1 = full res). Bloom is a blur, so
   * resolving it at half res is nearly invisible while quartering the fill cost
   * of its mip chain — the standard way to afford this effect on a phone.
   */
  bloomScale: number;
  /** Bloom strength / radius / luminance threshold, fed to UnrealBloomPass. */
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
}

export const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
  navigator.userAgent,
);

const PROFILES: Record<QualityTier, QualityProfile> = {
  low: {
    tier: 'low',
    pixelRatioCap: 1.0,
    baseRenderScale: 0.8,
    antialias: false,
    shadows: false,
    shadowMapSize: 0,
    particleScale: 0.35,
    neonLights: false,
    dynamicResolution: true, // can still drop further on truly ancient hardware
    // Software rendering and memory-constrained devices start without bloom.
    bloom: false,
    bloomScale: 0,
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1,
  },
  medium: {
    tier: 'medium',
    pixelRatioCap: 1.5,
    baseRenderScale: 1.0,
    antialias: !isMobile,
    shadows: !isMobile,
    shadowMapSize: 512,
    particleScale: 0.7,
    neonLights: true,
    dynamicResolution: false,
    // The starting tier for most phones. Half-res pass, and a slightly
    // higher threshold so only the true neon sources feed the mip chain
    // instead of every mid-bright surface.
    bloom: true,
    bloomScale: 0.5,
    bloomStrength: 0.5,
    bloomRadius: 0.5,
    bloomThreshold: 0.9,
  },
  high: {
    tier: 'high',
    pixelRatioCap: 1.5,
    baseRenderScale: 1.0,
    antialias: true,
    shadows: !isMobile,
    shadowMapSize: 512,
    particleScale: 1.0,
    neonLights: true,
    dynamicResolution: false,
    bloom: true,
    bloomScale: 1.0,
    bloomStrength: 0.5,
    bloomRadius: 0.4,
    bloomThreshold: 0.85,
  },
};

let softwareRenderer = false;

/** A fast CPU can still be drawing every pixel in software. Query the
 * existing context once, keeping only the decision. The optional extension
 * can be unavailable or blocked. Manual graphics choices always win. */
export function detectGraphicsDevice(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  softwareRenderer = false;
  try {
    const details = gl.getExtension('WEBGL_debug_renderer_info');
    const name = gl.getParameter(details?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    softwareRenderer =
      typeof name === 'string' &&
      /swiftshader|llvmpipe|softpipe|lavapipe|software raster|microsoft basic render driver/i.test(
        name,
      );
  } catch {
    // Retain the memory and core heuristic on privacy-restricted browsers.
  }
}

function detectTier(): QualityTier {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = nav.deviceMemory ?? 8; // Chrome-only; assume plenty when unknown
  const cores = navigator.hardwareConcurrency ?? 8;

  if (softwareRenderer || mem <= 2 || cores <= 2) return 'low';
  if (isMobile || mem <= 4 || cores <= 4) return 'medium';
  return 'high';
}

export function resolveTier(): QualityTier {
  const setting = getQualityLevel();
  return setting === 'auto' ? detectTier() : setting;
}

export function isAutoQuality(): boolean {
  return getQualityLevel() === 'auto';
}

const automatic = new Map<QualityProfile, QualityProfile>();
export function getQualityProfile(): QualityProfile {
  // `?max` — stress-test everything at the highest possible settings, ignoring
  // the user's quality tier. Overrides pixel ratio, shadow resolution, particle
  // count, adaptive scaling, and render distance/thresholds (RenderSystem reads
  // MAX_MODE to disable culling and force all detail layers).
  if (MAX_MODE) {
    return {
      tier: 'high',
      pixelRatioCap: 2.0,
      baseRenderScale: 1.0,
      antialias: true,
      shadows: true,
      shadowMapSize: 2048,
      particleScale: 2.0,
      neonLights: true,
      dynamicResolution: false,
      bloom: true,
      bloomScale: 1.0,
      bloomStrength: 0.6,
      bloomRadius: 0.4,
      bloomThreshold: 0.8,
    };
  }

  const profile = PROFILES[resolveTier()];
  // AUTO always gets the adaptive scaler as a safety net
  if (isAutoQuality() && !profile.dynamicResolution) {
    let value = automatic.get(profile);
    if (!value) {
      value = { ...profile, dynamicResolution: true };
      automatic.set(profile, value);
    }
    return value;
  }
  return profile;
}

/** Scale a cosmetic particle count by the current quality tier (min 1). */
export function scaleParticleCount(base: number): number {
  return Math.max(
    1,
    Math.round(
      base *
        getQualityProfile().particleScale *
        (isMotionReduced() || areFlashesReduced() ? 0.35 : 1),
    ),
  );
}

// --- DYNAMIC RESOLUTION SCALING ---
// Tracks an exponential moving average of the frame time and nudges the
// render resolution down when the device can't keep up (and back up when
// there's headroom). Applied via renderer.setPixelRatio, so UI/text stays
// crisp while only the 3D framebuffer changes size.

interface ResizableRenderer {
  setPixelRatio(ratio: number): void;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 1.0;
const STEP_DOWN = 0.1;
const STEP_UP = 0.05;
const SLOW_FRAME_MS = 22; // sustained worse than ~45fps → drop resolution
const FAST_FRAME_MS = 17.8; // sustained better than ~56fps → try raising it
const ADJUST_COOLDOWN_S = 1.0;

let registeredRenderer: ResizableRenderer | null = null;
let frameTimeEma = 16.7;
let slowAccum = 0;
let fastAccum = 0;
let cooldown = 0;
let longFrames = 0;
let resolutionScale = 1.0;

/**
 * Last-resort bloom kill switch, owned by the adaptive scaler.
 *
 * Bloom is the art direction on untextured geometry, so it is the last thing
 * cut and the first thing restored — resolution has to bottom out at MIN_SCALE
 * and frames must STILL be slow before this trips. This is what makes it safe
 * to hand every phone a bloom pass by default: a device that genuinely cannot
 * afford it opts itself out within a couple of seconds instead of chugging.
 */
let bloomSuppressed = false;

export function isBloomSuppressed(): boolean {
  return bloomSuppressed || areFlashesReduced();
}

function currentBasePixelRatio(): number {
  const profile = getQualityProfile();
  return Math.min(window.devicePixelRatio || 1, profile.pixelRatioCap) * profile.baseRenderScale;
}

export function applyPixelRatio(): void {
  registeredRenderer?.setPixelRatio(currentBasePixelRatio() * resolutionScale);
}

function resetAdaptation() {
  longFrames = slowAccum = fastAccum = cooldown = 0;
  // Software rasterizers pay for each pixel on the CPU. Start near the
  // measured budget and let the scaler recover detail when there is room.
  resolutionScale = !MAX_MODE && softwareRenderer && isAutoQuality() ? 0.75 : 1;
  bloomSuppressed = false;
  frameTimeEma = 16.7;
  applyPixelRatio();
}

/** Hook the renderer up for pixel-ratio management + adaptive scaling. */
export function initDynamicResolution(renderer: ResizableRenderer): void {
  registeredRenderer = renderer;
  resetAdaptation();

  // Re-apply base ratio (and reset adaptation) when the user changes quality
  let selected = getQualityLevel();
  onSettingsChange((settings) => {
    if (selected === settings.qualityLevel) return;
    selected = settings.qualityLevel;
    resetAdaptation();
  });
}

/** Call once per frame with the frame delta (seconds). */
export function updateDynamicResolution(dt: number): void {
  if (!registeredRenderer || !getQualityProfile().dynamicResolution) return;

  // A tab switch or GC pause is not evidence of an overloaded GPU. But if
  // every frame takes over 250 ms, ignoring all of them prevents recovery.
  if (!Number.isFinite(dt) || dt <= 0) return;
  if (dt > 0.25) {
    if (++longFrames < 3) return;
    dt = 0.25;
  } else {
    longFrames = 0;
  }

  // EMA over ~0.5s of frames
  const frameMs = dt * 1000;
  frameTimeEma += (frameMs - frameTimeEma) * 0.08;

  if (cooldown > 0) {
    cooldown -= dt;
    return;
  }

  if (frameTimeEma > SLOW_FRAME_MS) {
    slowAccum += dt;
    fastAccum = 0;
    // Half a second of sustained slowness → step down fast
    if (slowAccum > 0.5 && resolutionScale > MIN_SCALE) {
      resolutionScale = Math.max(MIN_SCALE, resolutionScale - STEP_DOWN);
      applyPixelRatio();
      cooldown = ADJUST_COOLDOWN_S;
      slowAccum = 0;
    } else if (slowAccum > 1.5 && !bloomSuppressed && getQualityProfile().bloom) {
      // Resolution has nothing left to give and we are still missing frames.
      // Longer fuse than a resolution step (1.5s vs 0.5s) so a brief spike
      // never costs the look.
      bloomSuppressed = true;
      cooldown = ADJUST_COOLDOWN_S;
      slowAccum = 0;
    }
  } else if (frameTimeEma < FAST_FRAME_MS) {
    fastAccum += dt;
    slowAccum = 0;
    // Three seconds of headroom → give it back. Bloom returns BEFORE
    // resolution: it is worth more per GPU millisecond than a sharper image.
    if (fastAccum > 3.0 && bloomSuppressed) {
      bloomSuppressed = false;
      cooldown = ADJUST_COOLDOWN_S;
      fastAccum = 0;
    } else if (fastAccum > 3.0 && resolutionScale < MAX_SCALE) {
      resolutionScale = Math.min(MAX_SCALE, resolutionScale + STEP_UP);
      applyPixelRatio();
      cooldown = ADJUST_COOLDOWN_S;
      fastAccum = 0;
    }
  } else {
    slowAccum = 0;
    fastAccum = 0;
  }
}

/** Current adaptive resolution scale (1 = full profile resolution). */
export function getResolutionScale(): number {
  return resolutionScale;
}
