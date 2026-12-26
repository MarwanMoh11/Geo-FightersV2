import { getCameraZoom, isMotionReduced } from '../core/SettingsManager';
import { world } from '../core/world';
import * as THREE from 'three';
import { getCurrentLevel } from '../core/LevelData';

// A fixed pitch and a short, damped lead keep the horizon stable. Scale the
// playfield to the shorter side. Phones in landscape need a closer camera to
// keep a fighter readable, portrait needs extra room on either side.
export function arenaCameraHeight(width: number, height: number) {
  const aspect = width / Math.max(1, height);
  if (aspect < 1) return Math.min(56, Math.max(43, 26 / Math.max(0.1, aspect)));
  return Math.min(43, Math.max(35, 26 + 0.021 * height));
}

const LOOKAHEAD_DESKTOP = 0.35; // seconds of velocity to lead by
const LOOKAHEAD_MOBILE = 0.06;
const MAX_LOOK = 2.0; // hard cap on the lookahead offset (units) — safety clamp
const FOLLOW_DAMPING = 6.0; // higher = tighter follow
const LOOK_DAMPING = 4.0; // how fast the smoothed lookahead eases to velocity
// How much void past the wall the view may show before the focus clamps.
const CLAMP_MARGIN = 10;

const _focus = new THREE.Vector3();
const _desired = new THREE.Vector3();
// Smoothed lookahead offset. A touch joystick feeds a continuous, wobbling
// velocity every frame; multiplying raw velocity into the camera target made
// the whole screen vibrate on mobile (desktop WASD is a clean constant unit
// vector, so it never showed there). Low-passing the lookahead filters that
// noise out before it reaches the camera.
const _look = new THREE.Vector3();
let focusInitialized = false;

/** Re-center the rig on the next frame (call on run reset / teleport). */
export function resetCamera(): void {
  focusInitialized = false;
  _look.set(0, 0, 0);
}

// Live on-screen half-extents in world units (x = horizontal, z = depth into
// the tilt), refreshed every frame from the real camera. Enemy spawning reads
// these to drop the horde JUST outside the visible rectangle — Vampire-Survivors
// edge spawns instead of the old fixed wall gates.
let _viewHalfX = 30;
let _viewHalfZ = 26;
/**
 * Return the current on-screen half-extents in world units for edge spawning.
 *
 * @returns {{ halfX: number; halfZ: number }} horizontal and depth half-extents
 */
export function getViewExtents(): { halfX: number; halfZ: number } {
  return { halfX: _viewHalfX, halfZ: _viewHalfZ };
}

/**
 * Per-frame camera tick: follow the local player with velocity lookahead,
 * arena clamping, and desktop/mobile rig differentiation.
 *
 * @param {number} dt - delta time since last frame in seconds
 * @param {THREE.Camera} camera - the camera to reposition
 */
export function CameraSystem(dt: number, camera: THREE.Camera) {
  const player = world.with('isLocalPlayer', 'transform').first;
  if (!player || !player.transform) return;

  const browser = typeof window !== 'undefined';
  const isTouch = browser && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  const cameraHeight =
    (browser ? arenaCameraHeight(window.innerWidth, window.innerHeight) : 43) / getCameraZoom();
  const cameraDistance = cameraHeight * 0.35;
  const lookahead = isMotionReduced() ? 0 : isTouch ? LOOKAHEAD_MOBILE : LOOKAHEAD_DESKTOP;

  // Ease the lookahead toward the current velocity instead of snapping to it,
  // so per-frame joystick noise can't shake the camera target.
  const lookT = 1 - Math.exp(-LOOK_DAMPING * dt);
  const vx = player.velocity ? player.velocity.x : 0;
  const vz = player.velocity ? player.velocity.z : 0;
  _look.x += (vx * lookahead - _look.x) * lookT;
  _look.z += (vz * lookahead - _look.z) * lookT;
  // Hard safety cap: the lookahead offset can never exceed MAX_LOOK, so no input
  // spike can ever throw the camera target far enough to read as a violent jump.
  const lookLen = Math.hypot(_look.x, _look.z);
  if (lookLen > MAX_LOOK) {
    _look.x = (_look.x / lookLen) * MAX_LOOK;
    _look.z = (_look.z / lookLen) * MAX_LOOK;
  }

  _desired.copy(player.transform.position);
  _desired.x += _look.x;
  _desired.z += _look.z;

  // ARENA CLAMP: in a small bounded map the follow-cam must not waste half the
  // screen on the void past the walls. Clamp the DESIRED target (before the
  // follow lerp) so the camera EASES to the boundary. Clamping after the lerp
  // rectified the target at the edge — on mobile portrait clampZ sits ~30% into
  // the playable arena, so the noisy lookahead crossing it made the view
  // vibrate. Extents derive from the real fov/aspect so the clamp adapts to any
  // window shape; if the whole arena fits, the clamp collapses to 0 (pin center).
  const persp = camera as THREE.PerspectiveCamera;
  if (persp.isPerspectiveCamera) {
    const level = getCurrentLevel();
    const tan = Math.tan((persp.fov * Math.PI) / 360);
    const distance = Math.hypot(cameraHeight, cameraDistance);
    // Intersect the far corners of the tilted camera frustum with the deck.
    // These include the full visible spawn area at any zoom or orientation.
    const far = distance / (1 - (tan * cameraDistance) / cameraHeight);
    _viewHalfX = far * tan * persp.aspect;
    _viewHalfZ = (far * tan * distance) / cameraHeight;
    const clampX = Math.max(0, level.mapWidth / 2 + CLAMP_MARGIN - _viewHalfX);
    const clampZ = Math.max(0, level.mapHeight / 2 + CLAMP_MARGIN - _viewHalfZ);
    _desired.x = Math.max(-clampX, Math.min(clampX, _desired.x));
    _desired.z = Math.max(-clampZ, Math.min(clampZ, _desired.z));
  }

  if (!focusInitialized) {
    _focus.copy(_desired);
    focusInitialized = true;
  } else {
    const t = 1 - Math.exp(-FOLLOW_DAMPING * dt);
    _focus.lerp(_desired, t);
  }

  camera.position.x = _focus.x;
  camera.position.y = cameraHeight;
  camera.position.z = _focus.z + cameraDistance;

  // Look at the focus point to keep the view centered
  camera.lookAt(_focus.x, 0, _focus.z);
}
