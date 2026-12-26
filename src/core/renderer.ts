import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  detectGraphicsDevice,
  getQualityProfile,
  initDynamicResolution,
  applyPixelRatio,
  isBloomSuppressed,
  isMobile,
} from './quality';
import { onSettingsChange } from './SettingsManager';
import { monitorContext } from './startup';

/** One WebGL 2 pipeline. The instanced horde, arena and dive all draw on the
 * same context. Only the arena needs the optional post-processing pass. */
export function initRenderer() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x071226);
  const camera = new THREE.PerspectiveCamera(35, 1, 1, 360);
  camera.position.set(0, 40, 40);
  camera.lookAt(0, 0, 0);
  const renderer = new THREE.WebGLRenderer({
    antialias: getQualityProfile().antialias,
    powerPreference: isMobile ? 'low-power' : 'high-performance',
  });
  detectGraphicsDevice(renderer.getContext());
  let quality = getQualityProfile();
  renderer.info.autoReset = false;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  (document.getElementById('app') ?? document.body).appendChild(canvas);

  // Cool fill, warm key and a narrow blue rim separate moving silhouettes
  // from the deck. Only the key casts a shadow, refreshed at most at 30 Hz.
  const sky = new THREE.HemisphereLight(0xc5dfff, 0x684c96, 1.08);
  const key = new THREE.DirectionalLight(0xfff2e7, 2.0);
  const rim = new THREE.DirectionalLight(0x64b7ff, 0.93);
  rim.position.set(-10, 8, -18);
  key.position.set(14, 32, 12);
  const shadow = key.shadow;
  Object.assign(shadow.camera, { near: 0.5, far: 90, left: -27, right: 27, top: 27, bottom: -27 });
  shadow.camera.updateProjectionMatrix();
  shadow.bias = -0.00045;
  shadow.normalBias = 0.045;
  scene.add(sky, key, key.target, rim);

  let width = 0,
    height = 0;
  let environment: THREE.WebGLRenderTarget | null = null;
  let composer: EffectComposer | undefined;
  let bloom: UnrealBloomPass | undefined;
  let output: OutputPass | undefined;

  function disposeBloom() {
    bloom?.dispose();
    output?.dispose();
    composer?.dispose();
    bloom = output = composer = undefined;
  }
  function sizeBloom() {
    if (bloom)
      bloom.setSize(
        Math.max(1, Math.round(width * quality.bloomScale)),
        Math.max(1, Math.round(height * quality.bloomScale)),
      );
  }
  function configure() {
    renderer.shadowMap.enabled = key.castShadow = quality.shadows;
    shadow.map?.dispose();
    shadow.map = null;
    shadow.mapSize.setScalar(Math.max(1, quality.shadowMapSize));
    renderer.shadowMap.needsUpdate = true;

    if (quality.tier === 'low') {
      environment?.dispose();
      environment = scene.environment = null;
    } else if (!environment) {
      const room = new RoomEnvironment();
      const pmrem = new THREE.PMREMGenerator(renderer);
      try {
        environment = pmrem.fromScene(room, 0.04);
        scene.environment = environment.texture;
        scene.environmentIntensity = 0.38;
      } catch (error) {
        console.warn('Environment reflections unavailable', error);
      } finally {
        room.dispose();
        pmrem.dispose();
      }
    }

    if (!quality.bloom) {
      disposeBloom();
      return;
    }
    try {
      if (!composer) {
        composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));
        bloom = new UnrealBloomPass(
          new THREE.Vector2(width, height),
          quality.bloomStrength,
          quality.bloomRadius,
          quality.bloomThreshold,
        );
        composer.addPass(bloom);
        output = new OutputPass();
        composer.addPass(output);
      } else if (bloom) {
        bloom.strength = quality.bloomStrength;
        bloom.radius = quality.bloomRadius;
        bloom.threshold = quality.bloomThreshold;
      }
      sizeBloom();
    } catch (error) {
      disposeBloom();
      console.warn('Bloom unavailable, using direct rendering', error);
    }
  }

  function resize() {
    const w = Math.max(1, Math.round(window.visualViewport?.width ?? innerWidth));
    const h = Math.max(1, Math.round(window.visualViewport?.height ?? innerHeight));
    if (width !== w || height !== h) {
      width = w;
      height = h;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      composer?.setSize(w, h);
      sizeBloom();
    }
    applyPixelRatio();
  }
  initDynamicResolution({
    setPixelRatio(ratio) {
      if (renderer.getPixelRatio() === ratio) return;
      renderer.setPixelRatio(ratio);
      composer?.setPixelRatio(ratio);
      sizeBloom();
    },
  });
  resize();
  configure();

  onSettingsChange(() => {
    const next = getQualityProfile();
    if (quality.tier === next.tier) return;
    quality = next;
    configure();
  });

  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => setTimeout(resize, 250));
  if (typeof ResizeObserver !== 'undefined')
    new ResizeObserver(resize).observe(document.documentElement);

  monitorContext(canvas, () => {
    // Three reconstructs its state cache. Targets generated on the GPU also
    // need their data recreated, particularly the prefiltered reflection map.
    disposeBloom();
    environment?.dispose();
    environment = scene.environment = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.info.autoReset = false;
    detectGraphicsDevice(renderer.getContext());
    quality = getQualityProfile();
    resize();
    configure();
  });

  let lastShadow = -Infinity;
  const look = new THREE.Vector3();
  function renderFrame() {
    renderer.info.reset();
    const now = performance.now();
    if (renderer.shadowMap.enabled && now - lastShadow >= 1000 / 30 - 0.5) {
      lastShadow = now;
      const dir = camera.getWorldDirection(look);
      const distance = -camera.position.y / Math.min(-0.01, dir.y);
      const texel = 54 / shadow.mapSize.x;
      const x = Math.round((camera.position.x + dir.x * distance) / texel) * texel;
      const z = Math.round((camera.position.z + dir.z * distance) / texel) * texel;
      key.target.position.set(x, 0, z);
      key.position.set(x + 14, 32, z + 12);
      renderer.shadowMap.needsUpdate = true;
    }
    if (composer && !isBloomSuppressed()) composer.render();
    else renderer.render(scene, camera);
  }
  return { scene, camera, renderer, renderFrame };
}
