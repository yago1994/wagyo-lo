// Small synthesized sound effects (Web Audio API) so the app needs no audio files.
let ctx;

function audio() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (ctx.state === "suspended") {
    ctx.resume();
  }
  return ctx;
}

function tone(ac, { freq, start, dur, type = "sine", peak = 0.2, endFreq }) {
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (endFreq) {
    osc.frequency.exponentialRampToValueAtTime(endFreq, start + dur);
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(ac.destination);
  osc.start(start);
  osc.stop(start + dur + 0.05);
}

// A bright "ping" when a prompt is sent.
export function playPing() {
  const ac = audio();
  const t = ac.currentTime;
  tone(ac, { freq: 1568, start: t, dur: 0.6, peak: 0.25 });
  tone(ac, { freq: 3136, start: t, dur: 0.35, peak: 0.06 });
}

// A magic-wand "swoosh" with a sparkle tail when a build arrives.
export function playSwoosh() {
  const ac = audio();
  const t = ac.currentTime;

  // Swoosh: white noise through a band-pass filter sweeping upward.
  const dur = 0.55;
  const buffer = ac.createBuffer(1, Math.ceil(ac.sampleRate * dur), ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  const noise = ac.createBufferSource();
  noise.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = "bandpass";
  filter.Q.value = 2.5;
  filter.frequency.setValueAtTime(300, t);
  filter.frequency.exponentialRampToValueAtTime(5000, t + dur);
  const gain = ac.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.5, t + dur * 0.55);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  noise.connect(filter).connect(gain).connect(ac.destination);
  noise.start(t);

  // Sparkle: quick rising chime notes as the swoosh ends.
  [2093, 2637, 3136, 4186].forEach((freq, i) => {
    tone(ac, { freq, start: t + 0.3 + i * 0.06, dur: 0.35, peak: 0.08, type: "triangle" });
  });
}

// A short low buzz when something fails.
export function playError() {
  const ac = audio();
  tone(ac, { freq: 140, endFreq: 90, start: ac.currentTime, dur: 0.35, type: "sawtooth", peak: 0.12 });
}
