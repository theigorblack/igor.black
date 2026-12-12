/**
 * IGOR BLACK — Verified Warm Ambient Neural Synth (Web Audio API)
 * - Lush 3.2s stereo diffused hall ConvolverNode impulse response
 * - Warm master 1850 Hz lowpass + soft tanh tape saturation + whisper room air
 * - Procedural key & modal progression generated fresh on every page reload
 * - Dedicated mechanical steel-shutter bus (bypasses 1850 Hz musical lowpass) matched by ear to real corrugated-steel shopfront shutter acoustics
 * - Spatial neural-net modulation: dragging any node dynamically reshapes pan, register, octave, filter brightness, voicing spread, chord gravity, tempo, and room space
 */
window.createIgorSynth = function createIgorSynth() {
  let ctx = null;
  let enabled = false;
  let dryBus = null;
  let wetBus = null;
  let mechBus = null;
  let masterFilter = null;
  let masterGain = null;
  let reverbGain = null;
  let noiseBuf = null;
  let clickBuf = null;
  let pulseWave = null;
  let airSrc = null;

  // Per-role spatial composition state (xNorm: 0..1 left->right, lift: 0..1 bottom->top, degree: edge count)
  const roleState = {
    pulse:   { x: 0.12, lift: 0.27, degree: 2 },
    sub:     { x: 0.22, lift: 0.14, degree: 2 },
    harmony: { x: 0.37, lift: 0.23, degree: 3 },
    felt:    { x: 0.51, lift: 0.25, degree: 3 },
    pad:     { x: 0.61, lift: 0.13, degree: 3 },
    pluck:   { x: 0.75, lift: 0.26, degree: 2 },
    shimmer: { x: 0.79, lift: 0.14, degree: 2 },
    space:   { x: 0.44, lift: 0.66, degree: 1 },
  };
  let userSpaceOverride = null; // once user drags SPACE, their position leads room acoustics
  let globalSpread = 0.5;       // mean normalized edge length across graph

  // Procedurally generate a cohesive key, mode, and 3-4 chord progression on every page reload
  const NOTE_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function buildProgression() {
    const rootPc = Math.floor(Math.random() * 12);
    const subBase = rootPc >= 9 ? 24 + rootPc : 36 + rootPc; // A1 (55Hz) .. Ab2 (103Hz)
    const padBase = 48 + rootPc; // C3..B3

    const TEMPLATES = [
      // Dorian melancholic (i9 -> v11 -> bIIImaj9 -> bVIImaj9)
      [
        [0,  'm9',    [0, 7, 10, 14],  [0, 2, 3, 7, 10]],
        [7,  'm11',   [0, 5, 10, 14],  [0, 2, 5, 7, 10]],
        [3,  'maj9',  [0, 7, 11, 14],  [0, 2, 4, 7, 11]],
        [10, 'maj9',  [0, 7, 11, 14],  [0, 2, 4, 7, 9]],
      ],
      // Aeolian cinematic (i9 -> bVImaj9 -> iv11 -> v9)
      [
        [0,  'm9',    [0, 7, 10, 14],  [0, 2, 3, 7, 10]],
        [8,  'maj9',  [0, 7, 11, 14],  [0, 2, 4, 7, 11]],
        [5,  'm11',   [0, 7, 10, 17],  [0, 2, 3, 5, 10]],
        [7,  'm9',    [0, 7, 10, 14],  [0, 2, 3, 7, 10]],
      ],
      // Floating Lydian (Imaj9 -> II6/9 -> vi11 -> Vmaj9)
      [
        [0,  'maj9',  [0, 7, 11, 14],  [0, 2, 4, 6, 11]],
        [2,  '6/9',   [0, 7, 9, 14],   [0, 2, 4, 7, 9]],
        [9,  'm11',   [0, 7, 10, 17],  [0, 2, 3, 7, 10]],
        [7,  'maj9',  [0, 7, 11, 14],  [0, 2, 4, 7, 11]],
      ],
      // Warm nostalgic (i11 -> bVImaj7 -> bIIImaj9 -> iv9)
      [
        [0,  'm11',   [0, 7, 10, 17],  [0, 2, 3, 5, 10]],
        [8,  'maj7',  [0, 7, 11, 16],  [0, 4, 7, 11, 14]],
        [3,  'maj9',  [0, 7, 11, 14],  [0, 2, 4, 7, 11]],
        [5,  'm9',    [0, 7, 10, 14],  [0, 2, 3, 7, 10]],
      ],
      // Suspended architectural (isus2 -> bVIImaj9 -> iv9 -> bVImaj9)
      [
        [0,  'sus2',  [0, 7, 14, 19],  [0, 2, 7, 10, 14]],
        [10, 'maj9',  [0, 7, 11, 14],  [0, 2, 4, 7, 11]],
        [5,  'm9',    [0, 7, 10, 14],  [0, 2, 3, 7, 10]],
        [8,  'maj9',  [0, 7, 11, 14],  [0, 2, 4, 7, 11]],
      ],
    ];

    const tpl = TEMPLATES[Math.floor(Math.random() * TEMPLATES.length)];
    return tpl.map(([deg, qual, voicing, scale]) => {
      const pc = (rootPc + deg) % 12;
      let subMidi = subBase + deg;
      if (subMidi > 45) subMidi -= 12;
      if (subMidi < 31) subMidi += 12;

      let voiceRoot = padBase + deg;
      if (voiceRoot > 57) voiceRoot -= 12;

      return {
        name: `${NOTE_NAMES[pc]}${qual}`,
        sub: midiToHz(subMidi),
        pad: voicing.map((iv) => midiToHz(voiceRoot + iv)),
        scale: scale.map((iv) => midiToHz(voiceRoot + 12 + iv)),
        high: [scale[0], scale[1], scale[2], scale[4]].map((iv) => midiToHz(voiceRoot + 24 + iv)),
      };
    });
  }

  const CHORDS = buildProgression();
  let chordIdx = 0;

  function makeTanhCurve() {
    const n = 2048, c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / n - 1;
      c[i] = Math.tanh(x * 1.25);
    }
    return c;
  }

  function createHallIR(audioCtx) {
    const sr = audioCtx.sampleRate;
    const len = Math.floor(sr * 3.2);
    const buf = audioCtx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const env = (i < sr * 0.018 ? i / (sr * 0.018) : 1.0) * Math.pow(1 - t, 2.7);
        const white = Math.random() * 2 - 1;
        lp += 0.19 * (white - lp);
        data[i] = lp * env * 0.55;
      }
    }
    return buf;
  }

  function createNoiseBuffer(audioCtx) {
    const sr = audioCtx.sampleRate;
    const buf = audioCtx.createBuffer(1, sr * 2, sr);
    const data = buf.getChannelData(0);
    let lp = 0;
    for (let i = 0; i < data.length; i++) {
      lp = 0.96 * lp + (Math.random() * 2 - 1) * 0.04;
      data[i] = lp;
    }
    return buf;
  }

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();

    dryBus = ctx.createGain();
    dryBus.gain.value = 0.72;

    wetBus = ctx.createGain();
    wetBus.gain.value = 0.85;

    // Dedicated full-bandwidth mechanical shutter bus (bypasses warm 1850 Hz musical lowpass!)
    mechBus = ctx.createGain();
    mechBus.gain.value = 0.75;

    const convolver = ctx.createConvolver();
    convolver.buffer = createHallIR(ctx);

    reverbGain = ctx.createGain();
    reverbGain.gain.value = 0.72;

    masterFilter = ctx.createBiquadFilter();
    masterFilter.type = 'lowpass';
    masterFilter.frequency.value = 1850;
    masterFilter.Q.value = 0.6;

    const shaper = ctx.createWaveShaper();
    shaper.curve = makeTanhCurve();
    shaper.oversample = '2x';

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0001;

    dryBus.connect(masterFilter);
    wetBus.connect(convolver);
    convolver.connect(reverbGain);
    reverbGain.connect(masterFilter);

    masterFilter.connect(shaper);
    mechBus.connect(shaper); // Steel shutter preserves full 130 Hz – 6800 Hz corrugated metal snap
    shaper.connect(masterGain);
    masterGain.connect(ctx.destination);

    noiseBuf = createNoiseBuffer(ctx);

    // Broadband white-noise buffer for corrugated-steel shopfront shutter excitation
    clickBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.6), ctx.sampleRate);
    const cd = clickBuf.getChannelData(0);
    for (let i = 0; i < cd.length; i++) cd[i] = Math.random() * 2 - 1;

    // Warm 35%-duty analog pulse PeriodicWave (hollow Prophet/Juno character)
    const harmonics = 28;
    const real = new Float32Array(harmonics);
    const imag = new Float32Array(harmonics);
    const duty = 0.35;
    for (let k = 1; k < harmonics; k++) {
      imag[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
    }
    pulseWave = ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }

  function start() {
    init();
    if (!ctx) return false;
    if (ctx.state === 'suspended') ctx.resume();
    enabled = true;
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setTargetAtTime(0.82, now, 0.35);

    if (!airSrc) {
      airSrc = ctx.createBufferSource();
      airSrc.buffer = noiseBuf;
      airSrc.loop = true;
      const ag = ctx.createGain();
      ag.gain.value = 0.018;
      airSrc.connect(ag);
      ag.connect(dryBus);
      airSrc.start(now);
    }

    playSub(0.8);
    playPad(0.8);
    return true;
  }

  function stop() {
    enabled = false;
    if (!ctx || !masterGain) return;
    const now = ctx.currentTime;
    masterGain.gain.cancelScheduledValues(now);
    masterGain.gain.setTargetAtTime(0.0001, now, 0.25);
  }

  function toggle() {
    return enabled ? (stop(), false) : start();
  }

  function panFromX(x) {
    return Math.max(-0.78, Math.min(0.78, (x - 0.5) * 1.55));
  }

  function routeVoice(node, dryLvl = 0.65, wetLvl = 0.85, pan = 0) {
    let out = node;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.82, Math.min(0.82, pan));
      node.connect(p);
      out = p;
    }
    const dg = ctx.createGain(); dg.gain.value = dryLvl;
    const wg = ctx.createGain(); wg.gain.value = wetLvl;
    out.connect(dg); dg.connect(dryBus);
    out.connect(wg); wg.connect(wetBus);
  }

  /* 1. SUB — Deep warm bowed sub-bass (y lifts 2nd harmonic warmth & octave when dragged high; x pans subtly) */
  function playSub(intensity = 0.8) {
    if (!enabled || !ctx) return;
    const now = ctx.currentTime;
    const st = roleState.sub;
    const oct = st.lift > 0.72 ? 2 : 1;
    const f = CHORDS[chordIdx].sub * oct;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.18 * intensity, now + 0.95);
    g.gain.exponentialRampToValueAtTime(0.0004, now + 5.6);

    const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.setValueAtTime(f, now);
    const o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.setValueAtTime(f * 2, now);
    const g2 = ctx.createGain(); g2.gain.value = 0.08 + st.lift * 0.22;

    o1.connect(g); o2.connect(g2); g2.connect(g);
    routeVoice(g, 0.85, 0.30 + globalSpread * 0.25, panFromX(st.x) * 0.35);
    o1.start(now); o2.start(now);
    o1.stop(now + 5.8); o2.stop(now + 5.8);
  }

  /* 2. PAD — Filtered saw + 35% pulse + triangle Prophet/Juno stack
     - PAD vertical lift opens filter cutoff peak (680 Hz dark -> 1850 Hz luminous!) and adds upper inversion
     - PAD horizontal x controls stereo detune width & chord voicing rotation */
  function playPad(intensity = 0.8) {
    if (!enabled || !ctx) return;
    const now = ctx.currentTime;
    const st = roleState.pad;
    const rawFreqs = CHORDS[chordIdx].pad;
    // Rotate chord inversion based on x position + octave lift when dragged high
    const rot = Math.floor(st.x * rawFreqs.length) % rawFreqs.length;
    const freqs = rawFreqs.map((f, idx) => {
      let hz = f;
      if (idx < rot) hz *= 2;
      if (st.lift > 0.68 && idx >= 2) hz *= 1.5; // open fifth shimmer when lifted high
      while (hz > 720) hz *= 0.5;
      return hz;
    });

    const padMix = ctx.createGain();
    padMix.gain.setValueAtTime(0.0001, now);
    padMix.gain.linearRampToValueAtTime(0.86 * intensity, now + 1.35);
    padMix.gain.exponentialRampToValueAtTime(0.0004, now + 6.3);

    const cutStart = 210 + st.lift * 260;
    const cutPeak = 680 + st.lift * 1250;
    const cutEnd = 280 + st.lift * 340;

    const lp1 = ctx.createBiquadFilter();
    lp1.type = 'lowpass';
    lp1.Q.value = 1.1 + st.lift * 1.1;
    lp1.frequency.setValueAtTime(cutStart, now);
    lp1.frequency.linearRampToValueAtTime(cutPeak, now + 2.3);
    lp1.frequency.exponentialRampToValueAtTime(cutEnd, now + 6.1);

    const lp2 = ctx.createBiquadFilter();
    lp2.type = 'lowpass';
    lp2.Q.value = 0.85;
    lp2.frequency.setValueAtTime(cutStart * 1.2, now);
    lp2.frequency.linearRampToValueAtTime(cutPeak * 1.12, now + 2.3);
    lp2.frequency.exponentialRampToValueAtTime(cutEnd * 1.15, now + 6.1);

    padMix.connect(lp1);
    lp1.connect(lp2);
    routeVoice(lp2, 0.58, 0.85 + globalSpread * 0.25, panFromX(st.x) * 0.45);

    const detuneBase = 0.0018 + st.x * 0.0052;
    const stereoSpread = 0.16 + st.x * 0.56;

    freqs.forEach((f, i) => {
      const voiceGain = ctx.createGain();
      voiceGain.gain.value = 0.044;

      const saw = ctx.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(f * (1 - detuneBase - i * 0.0004), now);

      const pls = ctx.createOscillator();
      if (pulseWave) pls.setPeriodicWave(pulseWave);
      else pls.type = 'square';
      pls.frequency.setValueAtTime(f * (1 + detuneBase + i * 0.0004), now);

      const tri = ctx.createOscillator();
      tri.type = 'triangle';
      tri.frequency.setValueAtTime(f, now);

      const gSaw = ctx.createGain(); gSaw.gain.value = 0.36 + st.lift * 0.22;
      const gPls = ctx.createGain(); gPls.gain.value = 0.30 + (1 - st.x) * 0.16;
      const gTri = ctx.createGain(); gTri.gain.value = 0.48;

      saw.connect(gSaw); gSaw.connect(voiceGain);
      pls.connect(gPls); gPls.connect(voiceGain);
      tri.connect(gTri); gTri.connect(voiceGain);

      if (ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.pan.value = i % 2 === 0 ? -stereoSpread : stereoSpread;
        voiceGain.connect(p);
        p.connect(padMix);
      } else {
        voiceGain.connect(padMix);
      }

      saw.start(now); pls.start(now); tri.start(now);
      saw.stop(now + 6.5); pls.stop(now + 6.5); tri.stop(now + 6.5);
    });
  }

  /* Heavy industrial cast-iron shopfront roll-up shutter (~2 octaves deeper, ZERO pitch-sweep oscillator)
     - Pure bandpass-filtered steel slat impacts + hollow iron shutter drum resonance through mechBus */
  function playShutterClick(intensity = 0.88) {
    if (!enabled || !ctx || !clickBuf || !mechBus) return;
    const now = ctx.currentTime;
    const j = 0.88 + Math.random() * 0.24; // natural per-slat resonance variance
    const vol = (0.80 + Math.random() * 0.28) * Math.max(0.35, Math.min(1.25, intensity));

    // 1. Heavy multi-contact steel slat excitation (primary clunk + 18ms hinge rattle + 40ms rail settle)
    const nSrc = ctx.createBufferSource();
    nSrc.buffer = clickBuf;

    const t2 = 0.018 + Math.random() * 0.012;
    const t3 = 0.040 + Math.random() * 0.018;
    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.0001, now);
    nEnv.gain.linearRampToValueAtTime(0.46 * vol, now + 0.0022);
    nEnv.gain.exponentialRampToValueAtTime(0.11 * vol, now + t2 - 0.002);
    nEnv.gain.linearRampToValueAtTime(0.35 * vol, now + t2);
    nEnv.gain.exponentialRampToValueAtTime(0.085 * vol, now + t3 - 0.002);
    nEnv.gain.linearRampToValueAtTime(0.24 * vol, now + t3);
    nEnv.gain.exponentialRampToValueAtTime(0.0005, now + 0.205);
    nSrc.connect(nEnv);

    // 2. Band-limiting heavy iron shell (55 Hz HPF -> 2400 Hz LPF: deep thick steel, zero tinny shrillness)
    const slatMix = ctx.createGain();
    slatMix.gain.value = 0.78;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(55, now);
    hp.Q.value = 0.75;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, now);
    lp.Q.value = 0.75;

    slatMix.connect(hp);
    hp.connect(lp);

    // 3. Six deep industrial cast-iron & thick corrugated-steel modal bandpass resonators
    const modes = [
      [78   * j, 2.8, 1.85], // massive hollow steel shutter drum body (pure filtered noise)
      [142  * j, 3.6, 1.75], // heavy thick steel slat TUNK
      [260  * j, 4.4, 1.55], // hollow industrial iron frame
      [465  * j, 5.0, 1.25], // thick steel U-channel track clank
      [840  * j, 4.2, 0.92], // heavy interlock rattle
      [1480 * j, 3.0, 0.58], // muted steel-on-steel rail scrape
      [1120,     0.85, 0.40], // broadband iron track grit
    ];
    modes.forEach(([freq, q, gainVal]) => {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq, now);
      bp.Q.setValueAtTime(q, now);
      const mg = ctx.createGain();
      mg.gain.value = gainVal;
      nEnv.connect(bp);
      bp.connect(mg);
      mg.connect(slatMix);
    });

    // Pan slightly per slat & route dry to mechBus + subtle 18% hall room reflection
    let out = lp;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = (Math.random() - 0.5) * 0.22;
      lp.connect(p);
      out = p;
    }
    const mechDry = ctx.createGain(); mechDry.gain.value = 0.68;
    const mechWet = ctx.createGain(); mechWet.gain.value = 0.18;
    out.connect(mechDry); mechDry.connect(mechBus);
    out.connect(mechWet); mechWet.connect(wetBus);

    nSrc.start(now, Math.random() * 0.35, 0.22);
  }

  /* 3. FELT — Intimate muted felt-piano voice
     - x biases melodic note choice across the chord scale + stereo pan
     - lift shifts octave up (+1 oct when high) & brightens upper harmonic overtone */
  let feltStep = 0;
  function playFelt(vel = 0.6) {
    if (!enabled || !ctx) return null;
    const now = ctx.currentTime;
    const st = roleState.felt;
    const scale = CHORDS[chordIdx].scale;
    const baseIdx = Math.floor(st.x * scale.length) % scale.length;
    const pick = (baseIdx + (feltStep % 3)) % scale.length;
    feltStep++;
    const oct = st.lift > 0.62 ? 2 : (st.lift < 0.16 ? 0.5 : 1);
    const f = scale[pick] * oct;

    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.16 * vel, now + 0.015);
    g1.gain.exponentialRampToValueAtTime(0.0003, now + 2.6 + globalSpread * 1.4);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.linearRampToValueAtTime((0.032 + st.lift * 0.055) * vel, now + 0.012);
    g2.gain.exponentialRampToValueAtTime(0.0003, now + 1.15);

    const o1 = ctx.createOscillator(); o1.type = 'sine';
    o1.frequency.setValueAtTime(f * 1.0025, now);
    o1.frequency.exponentialRampToValueAtTime(f, now + 0.042);

    const o2 = ctx.createOscillator(); o2.type = 'triangle';
    o2.frequency.setValueAtTime(f * 2, now);

    const mix = ctx.createGain();
    o1.connect(g1); g1.connect(mix);
    o2.connect(g2); g2.connect(mix);
    routeVoice(mix, 0.62, 0.85 + globalSpread * 0.25, panFromX(st.x));

    o1.start(now); o2.start(now);
    o1.stop(now + 4.2); o2.stop(now + 1.35);
    return noteName(f);
  }

  /* 4. PLUCK — Delicate damped woody harp pluck (x steers note + pan; lift shifts register & transient snap) */
  let pluckStep = 0;
  function playPluck(vel = 0.52) {
    if (!enabled || !ctx) return null;
    const now = ctx.currentTime;
    const st = roleState.pluck;
    const highs = CHORDS[chordIdx].high;
    const offset = Math.floor(st.x * highs.length);
    const f = highs[(offset + pluckStep) % highs.length] * (st.lift < 0.25 ? 0.5 : 1);
    pluckStep++;

    const decay = 0.85 + globalSpread * 1.15;
    const g1 = ctx.createGain();
    g1.gain.setValueAtTime(0.0001, now);
    g1.gain.linearRampToValueAtTime(0.115 * vel, now + 0.005);
    g1.gain.exponentialRampToValueAtTime(0.0003, now + decay);

    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, now);
    g2.gain.linearRampToValueAtTime((0.028 + st.lift * 0.042) * vel, now + 0.004);
    g2.gain.exponentialRampToValueAtTime(0.0003, now + 0.34);

    const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.setValueAtTime(f, now);
    const o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.setValueAtTime(f * 2, now);
    const mix = ctx.createGain();
    o1.connect(g1); g1.connect(mix);
    o2.connect(g2); g2.connect(mix);
    routeVoice(mix, 0.48, 0.88, panFromX(st.x));

    o1.start(now); o2.start(now);
    o1.stop(now + decay + 0.12); o2.stop(now + 0.44);
    return noteName(f);
  }

  /* 5. SHIMMER — Whisper-quiet glassy upper harmonic swell (lift controls ethereal fifth overtone & presence) */
  function playShimmer(vel = 0.45) {
    if (!enabled || !ctx) return null;
    const now = ctx.currentTime;
    const st = roleState.shimmer;
    const highs = CHORDS[chordIdx].high;
    const idx = Math.floor(st.x * highs.length) % highs.length;
    const f = highs[idx] * (st.lift > 0.65 ? 1.5 : 1.0);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime((0.032 + st.lift * 0.036) * vel, now + 1.4);
    g.gain.exponentialRampToValueAtTime(0.0003, now + 4.4);

    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(f, now);
    o.connect(g);
    routeVoice(g, 0.18, 1.0, panFromX(st.x));
    o.start(now); o.stop(now + 4.6);
    return noteName(f);
  }

  /* 6. PULSE — Muffled organic felt-kick heartbeat (lift tightens pitch/punch; x pans subtly) */
  function playPulse(accent = 1.0) {
    if (!enabled || !ctx) return;
    const now = ctx.currentTime;
    const st = roleState.pulse;
    const topHz = 84 + st.lift * 58;
    const botHz = 44 + st.lift * 24;

    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(topHz, now);
    o.frequency.exponentialRampToValueAtTime(botHz, now + 0.078);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.145 * accent, now + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0003, now + 0.18);

    o.connect(g);
    routeVoice(g, 0.82, 0.26, panFromX(st.x) * 0.35);
    o.start(now); o.stop(now + 0.22);
  }

  function advanceChord() {
    chordIdx = (chordIdx + 1) % CHORDS.length;
    playSub(0.85);
    playPad(0.85);
    return CHORDS[chordIdx].name;
  }

  function setChordByNorm(xNorm) {
    const targetIdx = Math.min(CHORDS.length - 1, Math.max(0, Math.floor(xNorm * CHORDS.length)));
    if (targetIdx !== chordIdx) {
      chordIdx = targetIdx;
      if (enabled) {
        playSub(0.82);
        playPad(0.84);
      }
      return { changed: true, name: CHORDS[chordIdx].name };
    }
    return { changed: false, name: CHORDS[chordIdx].name };
  }

  function applySpace(norm) {
    if (!ctx || !reverbGain || !masterFilter) return;
    const clamped = Math.max(0, Math.min(1, norm));
    reverbGain.gain.setTargetAtTime(0.32 + clamped * 0.92, ctx.currentTime, 0.2);
    masterFilter.frequency.setTargetAtTime(1050 + clamped * 1650, ctx.currentTime, 0.2);
  }

  function setSpace(norm) {
    if (userSpaceOverride !== null) {
      // Blend shutter exposure gently with the user's explicit SPACE node height
      applySpace(userSpaceOverride * 0.72 + norm * 0.28);
    } else {
      applySpace(norm);
    }
  }

  // Called whenever any neural node is dragged or topology shifts
  function updateNodeSpatial(role, { xNorm, yNorm, degree, meanSpread, dragged = false }) {
    const lift = Math.max(0, Math.min(1, 1 - yNorm)); // higher on screen = higher lift
    const x = Math.max(0, Math.min(1, xNorm));
    if (typeof meanSpread === 'number') {
      globalSpread = Math.max(0.15, Math.min(1, meanSpread));
    }
    if (roleState[role]) {
      roleState[role].x = x;
      roleState[role].lift = lift;
      roleState[role].degree = degree ?? roleState[role].degree;
    }

    if (role === 'space' && dragged) {
      userSpaceOverride = lift;
      applySpace(lift);
      return { spacePct: Math.round(lift * 100) };
    }
    if (role === 'harmony' && dragged) {
      return setChordByNorm(x);
    }
    return {};
  }

  function noteName(hz) {
    const names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
    const midi = Math.round(69 + 12 * Math.log2(hz / 440));
    return names[midi % 12] + (Math.floor(midi / 12) - 1);
  }

  return {
    start, stop, toggle,
    isEnabled: () => enabled,
    currentChord: () => CHORDS[chordIdx].name,
    advanceChord,
    setChordByNorm,
    setSpace,
    updateNodeSpatial,
    playSub, playPad, playFelt, playPluck, playShimmer, playPulse, playShutterClick
  };
};
