/** Short, original Web Audio cues. A weapon and its evolution share a
 * timbre, with the evolution adding a lower, wider sweep. */
type Family = 'pulse' | 'needle' | 'blade' | 'ice' | 'arc' | 'drone' | 'mine' | 'beam' | 'field';
const families: Record<string, Family> = {
  pulse_repeater: 'pulse',
  omega_pulse: 'pulse',
  overclock_engine: 'pulse',
  runaway_singularity: 'pulse',
  smart_rail_needles: 'needle',
  magnetic_railstorm: 'needle',
  echo_javelin: 'needle',
  resonance_storm: 'needle',
  monowire_lash: 'blade',
  nanofiber_guillotine: 'blade',
  gale_rotor: 'blade',
  cyclone_core: 'blade',
  cryo_foam_disperser: 'ice',
  thermal_collapse: 'ice',
  memory_leak: 'ice',
  heap_overflow: 'ice',
  arc_splitter: 'arc',
  tesla_matrix: 'arc',
  signal_hijacker: 'arc',
  neural_cascade: 'arc',
  drone_halo: 'drone',
  swarm_intelligence: 'drone',
  photon_blades: 'drone',
  photon_curtain: 'drone',
  shard_mines: 'mine',
  fission_lattice: 'mine',
  void_mortar: 'mine',
  event_horizon: 'mine',
  beam_lancer: 'beam',
  prism_array: 'beam',
  orbital_kill_ping: 'beam',
  saturation_strike: 'beam',
  emp_pulse_node: 'field',
  blackout_field: 'field',
};

// Start frequency, end frequency, duration, body pitch and relative gain.
const profiles: Record<Family, readonly [number, number, number, number, number]> = {
  pulse: [1070, 270, 0.094, 245, 1],
  needle: [1580, 545, 0.055, 365, 0.93],
  blade: [380, 1210, 0.104, 155, 0.94],
  ice: [1260, 1620, 0.096, 540, 0.73],
  arc: [885, 320, 0.068, 198, 0.98],
  drone: [285, 565, 0.118, 132, 0.76],
  mine: [440, 76, 0.136, 155, 1.12],
  beam: [1400, 164, 0.147, 330, 0.91],
  field: [535, 115, 0.19, 120, 0.86],
};

export function shotFamily(id: string): Family {
  return Object.hasOwn(families, id) ? families[id] : 'pulse';
}

let take = 0;
const variance = [0.986, 1.025, 0.962, 1.008, 1.044, 0.98, 1.016, 0.951, 1.034, 0.99, 1.012];

/** Two voices per shot. Short attack and release ramps avoid discontinuities.
 * Retriggering does not cut off the preceding shot. */
export function fireSound(
  c: AudioContext,
  bus: GainNode,
  id: string,
  evolved: boolean,
  gain: number,
) {
  const family = shotFamily(id);
  const [start, end, seconds, body, weight] = profiles[family];
  const shift = variance[take++ % variance.length] * (evolved ? 0.86 : 1);
  const t = c.currentTime;
  const duration = seconds * (evolved ? 1.12 : 1);
  const amp = weight * gain;
  function tone(wave: OscillatorType, from: number, to: number, vol: number, life: number) {
    const source = c.createOscillator(),
      env = c.createGain();
    source.type = wave;
    source.frequency.setValueAtTime(from * shift, t);
    if (family === 'arc')
      source.frequency.exponentialRampToValueAtTime(from * 1.4 * shift, t + life * 0.3);
    source.frequency.exponentialRampToValueAtTime(to * shift, t + life);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vol * amp, t + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0002, t + life);
    env.gain.linearRampToValueAtTime(0, t + life + 0.003);
    source.connect(env);
    env.connect(bus);
    source.start(t);
    source.stop(t + life + 0.004);
  }
  tone(family === 'ice' || family === 'field' ? 'sine' : 'triangle', start, end, 0.112, duration);
  tone('sine', body, body * (evolved ? 0.35 : 0.52), 0.078, duration * 0.9);
}
