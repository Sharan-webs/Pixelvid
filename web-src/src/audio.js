// Procedural music and sound effects. Everything is scheduled on an OfflineAudioContext,
// so the result is identical every time and does not depend on the phone.

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

function rngFrom(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = { C: 0, "C#": 1, DB: 1, D: 2, "D#": 3, EB: 3, E: 4, F: 5, "F#": 6, GB: 6, G: 7, "G#": 8, AB: 8, A: 9, "A#": 10, BB: 10, B: 11 };
const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
  harmonicminor: [0, 2, 3, 5, 7, 8, 11], pentatonic: [0, 2, 4, 7, 9], minorpentatonic: [0, 3, 5, 7, 10],
};

// Each genre is a complete recipe. Anything can be overridden by the caller.
const GENRES = {
  cinematic: { bpm: 66, key: "D", scale: "minor", prog: [0, 5, 2, 6], pad: { wave: "sawtooth", cut: 1100, gain: 1, atk: 1.3 }, bass: { style: "sustain", wave: "sine", gain: 0.9 }, arp: null, lead: { style: "sparse", wave: "triangle", gain: 0.55 }, drums: { pattern: "halftime", gain: 0.75 }, reverb: 0.6, delay: 0.14 },
  epic: { bpm: 98, key: "A", scale: "minor", prog: [0, 5, 2, 6], pad: { wave: "sawtooth", cut: 1800, gain: 1, atk: 0.5 }, bass: { style: "eighth", wave: "sawtooth", gain: 0.8 }, arp: { rate: 0.5, wave: "triangle", gain: 0.7, pattern: "up", octaves: 2 }, lead: { style: "motif", wave: "sawtooth", gain: 0.5, vibrato: 4 }, drums: { pattern: "four", gain: 0.9 }, reverb: 0.5, delay: 0.2 },
  trailer: { bpm: 82, key: "C", scale: "minor", prog: [0, 0, 5, 6], pad: { wave: "sawtooth", cut: 900, gain: 1, atk: 0.8 }, bass: { style: "sustain", wave: "sine", gain: 1 }, arp: { rate: 0.25, wave: "triangle", gain: 0.45, pattern: "up", octaves: 2 }, lead: { style: "sparse", wave: "sawtooth", gain: 0.45 }, drums: { pattern: "halftime", gain: 1 }, reverb: 0.65, delay: 0.1 },
  calm: { bpm: 60, key: "F", scale: "lydian", prog: [0, 4, 5, 3], pad: { wave: "sine", cut: 1800, gain: 1, atk: 1.6 }, bass: { style: "sustain", wave: "sine", gain: 0.55 }, arp: { rate: 1, wave: "sine", gain: 0.6, pattern: "updown", octaves: 2 }, lead: { style: "sparse", wave: "sine", gain: 0.5 }, drums: { pattern: "none", gain: 0 }, reverb: 0.8, delay: 0.3 },
  ambient: { bpm: 54, key: "E", scale: "dorian", prog: [0, 3, 0, 6], pad: { wave: "triangle", cut: 1500, gain: 1, atk: 2.2 }, bass: { style: "sustain", wave: "sine", gain: 0.5 }, arp: { rate: 1, wave: "sine", gain: 0.45, pattern: "random", octaves: 3 }, lead: { style: "sparse", wave: "sine", gain: 0.4 }, drums: { pattern: "none", gain: 0 }, reverb: 0.9, delay: 0.35 },
  dark: { bpm: 70, key: "E", scale: "phrygian", prog: [0, 1, 0, 6], pad: { wave: "sawtooth", cut: 520, gain: 1, atk: 1.4 }, bass: { style: "sustain", wave: "sine", gain: 1 }, arp: null, lead: { style: "sparse", wave: "triangle", gain: 0.35 }, drums: { pattern: "heartbeat", gain: 0.8 }, reverb: 0.7, delay: 0.2 },
  tense: { bpm: 84, key: "B", scale: "phrygian", prog: [0, 0, 1, 0], pad: { wave: "sawtooth", cut: 700, gain: 0.9, atk: 0.9 }, bass: { style: "eighth", wave: "sine", gain: 0.85 }, arp: { rate: 0.25, wave: "square", gain: 0.3, pattern: "up", octaves: 1 }, lead: { style: "none" }, drums: { pattern: "heartbeat", gain: 1 }, reverb: 0.5, delay: 0.15 },
  mystery: { bpm: 68, key: "C#", scale: "dorian", prog: [0, 6, 3, 4], pad: { wave: "triangle", cut: 1300, gain: 1, atk: 1.2 }, bass: { style: "sustain", wave: "sine", gain: 0.7 }, arp: { rate: 0.5, wave: "sine", gain: 0.55, pattern: "random", octaves: 2 }, lead: { style: "sparse", wave: "triangle", gain: 0.45 }, drums: { pattern: "soft", gain: 0.5 }, reverb: 0.75, delay: 0.3 },
  happy: { bpm: 118, key: "C", scale: "major", prog: [0, 4, 5, 3], pad: { wave: "triangle", cut: 2800, gain: 0.8, atk: 0.3 }, bass: { style: "offbeat", wave: "triangle", gain: 0.8 }, arp: { rate: 0.5, wave: "triangle", gain: 0.6, pattern: "up", octaves: 2 }, lead: { style: "motif", wave: "triangle", gain: 0.6 }, drums: { pattern: "four", gain: 0.6 }, reverb: 0.3, delay: 0.15 },
  uplifting: { bpm: 106, key: "G", scale: "major", prog: [0, 4, 5, 3], pad: { wave: "sawtooth", cut: 2400, gain: 0.8, atk: 0.5 }, bass: { style: "eighth", wave: "triangle", gain: 0.75 }, arp: { rate: 0.5, wave: "triangle", gain: 0.55, pattern: "updown", octaves: 2 }, lead: { style: "motif", wave: "sawtooth", gain: 0.45, vibrato: 3 }, drums: { pattern: "four", gain: 0.65 }, reverb: 0.4, delay: 0.2 },
  playful: { bpm: 126, key: "D", scale: "pentatonic", prog: [0, 2, 3, 1], pad: { wave: "triangle", cut: 3000, gain: 0.5, atk: 0.1 }, bass: { style: "offbeat", wave: "triangle", gain: 0.9 }, arp: { rate: 0.25, wave: "square", gain: 0.25, pattern: "random", octaves: 2 }, lead: { style: "motif", wave: "triangle", gain: 0.7, staccato: true }, drums: { pattern: "boombap", gain: 0.7 }, reverb: 0.2, delay: 0.1 },
  lofi: { bpm: 78, key: "D", scale: "minor", prog: [1, 4, 0, 5], seventh: true, swing: 0.14, pad: { wave: "triangle", cut: 1500, gain: 1, atk: 0.2 }, bass: { style: "sync", wave: "sine", gain: 0.9 }, arp: null, lead: { style: "motif", wave: "triangle", gain: 0.5, staccato: true }, drums: { pattern: "boombap", gain: 0.6 }, reverb: 0.45, delay: 0.25 },
  synthwave: { bpm: 108, key: "A", scale: "minor", prog: [0, 5, 2, 6], pad: { wave: "sawtooth", cut: 2000, gain: 0.9, atk: 0.4 }, bass: { style: "eighth", wave: "sawtooth", gain: 0.7, cut: 700 }, arp: { rate: 0.25, wave: "sawtooth", gain: 0.4, pattern: "up", octaves: 2, cut: 3200 }, lead: { style: "motif", wave: "sawtooth", gain: 0.5, vibrato: 5 }, drums: { pattern: "four", gain: 0.85 }, reverb: 0.45, delay: 0.3 },
  techno: { bpm: 128, key: "F", scale: "minor", prog: [0, 0, 0, 6], pad: { wave: "sawtooth", cut: 900, gain: 0.5, atk: 0.2 }, bass: { style: "offbeat", wave: "sawtooth", gain: 0.9, cut: 500 }, arp: { rate: 0.25, wave: "square", gain: 0.3, pattern: "up", octaves: 1, cut: 2200 }, lead: { style: "none" }, drums: { pattern: "four", gain: 1 }, reverb: 0.3, delay: 0.25 },
  romantic: { bpm: 68, key: "Eb", scale: "major", prog: [0, 5, 3, 4], pad: { wave: "triangle", cut: 1600, gain: 0.7, atk: 0.9 }, bass: { style: "sustain", wave: "sine", gain: 0.6 }, arp: { rate: 0.5, wave: "piano", gain: 0.85, pattern: "updown", octaves: 2 }, lead: { style: "sparse", wave: "piano", gain: 0.6 }, drums: { pattern: "none", gain: 0 }, reverb: 0.6, delay: 0.2 },
  sad: { bpm: 62, key: "A", scale: "minor", prog: [0, 5, 3, 4], pad: { wave: "triangle", cut: 1100, gain: 0.8, atk: 1.1 }, bass: { style: "sustain", wave: "sine", gain: 0.6 }, arp: { rate: 0.5, wave: "piano", gain: 0.8, pattern: "updown", octaves: 2 }, lead: { style: "sparse", wave: "piano", gain: 0.55 }, drums: { pattern: "none", gain: 0 }, reverb: 0.7, delay: 0.2 },
  orchestral: { bpm: 84, key: "D", scale: "minor", prog: [0, 5, 2, 6], pad: { wave: "sawtooth", cut: 1400, gain: 1, atk: 1 }, bass: { style: "sustain", wave: "sawtooth", gain: 0.7, cut: 400 }, arp: { rate: 0.5, wave: "triangle", gain: 0.45, pattern: "up", octaves: 2 }, lead: { style: "motif", wave: "sawtooth", gain: 0.4, vibrato: 5 }, drums: { pattern: "timpani", gain: 0.9 }, reverb: 0.75, delay: 0.1 },
};
const ALIAS = { corporate: "uplifting", kids: "playful", fun: "playful", upbeat: "uplifting", action: "epic", sport: "epic", sports: "epic", hero: "epic", chill: "lofi", study: "lofi", retro: "synthwave", neon: "synthwave", cyberpunk: "synthwave", edm: "techno", horror: "dark", suspense: "tense", thriller: "tense", piano: "romantic", love: "romantic", emotional: "sad", sentimental: "sad", peaceful: "calm", relaxing: "calm", space: "ambient", dreamy: "ambient", nature: "calm", luxury: "cinematic", fantasy: "mystery", magical: "mystery", tech: "synthwave", news: "uplifting" };

const DRUMS = {
  four: { kick: "x...x...x...x...", snare: "....x.......x...", hat: "..x...x...x...x.", clap: "" },
  halftime: { kick: "x.........x.....", snare: "........x.......", hat: "x.x.x.x.x.x.x.x.", clap: "" },
  boombap: { kick: "x......x..x.....", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", clap: "" },
  soft: { kick: "x.......x.......", snare: "", hat: "..x...x...x...x.", clap: "" },
  heartbeat: { kick: "x.x.............", snare: "", hat: "", clap: "" },
  timpani: { kick: "x.......x.......", snare: "", hat: "", clap: "" },
};

export class AudioKit {
  constructor(ctx, duration) {
    this.ctx = ctx;
    this.duration = duration;
    this.used = false;
    this.rnd = rngFrom(7);
    this.noiseBuf = null;

    this.master = ctx.createGain();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.01;
    comp.release.value = 0.25;
    this.master.connect(comp);
    comp.connect(ctx.destination);
    const g = this.master.gain;
    g.setValueAtTime(0, 0);
    g.linearRampToValueAtTime(0.9, Math.min(0.5, duration / 4));
    g.setValueAtTime(0.9, Math.max(0.6, duration - 1.6));
    g.linearRampToValueAtTime(0, duration);

    // Shared effects: a room reverb and a tempo delay.
    this.revIn = ctx.createGain();
    const conv = ctx.createConvolver();
    conv.buffer = this._impulse(2.6);
    const revOut = ctx.createGain();
    revOut.gain.value = 0.55;
    this.revIn.connect(conv); conv.connect(revOut); revOut.connect(this.master);
    this.delIn = ctx.createGain();
    this.delay = ctx.createDelay(2);
    this.delay.delayTime.value = 0.375;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    const dlp = ctx.createBiquadFilter();
    dlp.type = "lowpass"; dlp.frequency.value = 3200;
    this.delIn.connect(this.delay); this.delay.connect(dlp); dlp.connect(fb); fb.connect(this.delay);
    dlp.connect(this.master);
  }

  _impulse(seconds) {
    const sr = this.ctx.sampleRate, len = Math.floor(sr * seconds);
    const buf = this.ctx.createBuffer(2, len, sr);
    const r = rngFrom(99);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const decay = Math.pow(1 - i / len, 2.6);
        lp += ((r() * 2 - 1) * decay - lp) * 0.55;
        d[i] = lp;
      }
    }
    return buf;
  }
  _noiseBuffer() {
    if (!this.noiseBuf) {
      const len = this.ctx.sampleRate * 2;
      const b = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = b.getChannelData(0);
      const r = rngFrom(1234567);
      for (let i = 0; i < len; i++) d[i] = r() * 2 - 1;
      this.noiseBuf = b;
    }
    return this.noiseBuf;
  }
  _clip(start, dur) {
    start = Math.max(0, +start || 0);
    if (start >= this.duration) return null;
    dur = Math.max(0.03, Math.min(+dur || 1, this.duration - start));
    return [start, dur];
  }
  _send(node, dry = 1, rev = 0, del = 0) {
    const d = this.ctx.createGain();
    d.gain.value = dry;
    node.connect(d); d.connect(this.master);
    if (rev > 0) { const r = this.ctx.createGain(); r.gain.value = rev; node.connect(r); r.connect(this.revIn); }
    if (del > 0) { const e = this.ctx.createGain(); e.gain.value = del; node.connect(e); e.connect(this.delIn); }
  }

  // One shaped note. Returns nothing; routes itself to the buses.
  _note({ type = "sine", freq, start, dur, peak = 0.1, atk = 0.01, rel = 0.1, cut = 0, detune = 0, vib = 0, pluck = false, dry = 1, rev = 0, del = 0 }) {
    if (start >= this.duration || dur <= 0) return;
    const ctx = this.ctx;
    const end = Math.min(this.duration, start + dur);
    const o = ctx.createOscillator();
    o.type = type === "piano" ? "triangle" : type;
    o.frequency.value = Math.max(20, Math.min(freq, 12000));
    if (detune) o.detune.value = detune;
    const g = ctx.createGain();
    atk = Math.min(atk, (end - start) / 2);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(peak, start + atk);
    if (pluck) {
      g.gain.setTargetAtTime(0, start + atk, Math.max(0.05, (end - start) * 0.28));
    } else {
      const r = Math.min(rel, (end - start) / 2);
      g.gain.setValueAtTime(peak, Math.max(start + atk, end - r));
      g.gain.linearRampToValueAtTime(0, end);
    }
    let node = o;
    if (cut) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass"; f.frequency.value = cut; f.Q.value = 0.7;
      o.connect(f); node = f;
    }
    node.connect(g);
    if (vib) {
      const l = ctx.createOscillator(); l.frequency.value = vib;
      const lg = ctx.createGain(); lg.gain.value = 9;
      l.connect(lg); lg.connect(o.detune); l.start(start); l.stop(end + 0.1);
    }
    this._send(g, dry, rev, del);
    o.start(start); o.stop(end + (pluck ? 0.6 : 0.05));
    if (type === "piano") {
      const o2 = ctx.createOscillator(); o2.type = "sine"; o2.frequency.value = Math.min(12000, freq * 2);
      const g2 = ctx.createGain(); g2.gain.setValueAtTime(0, start); g2.gain.linearRampToValueAtTime(peak * 0.35, start + 0.004);
      g2.gain.setTargetAtTime(0, start + 0.004, 0.12);
      o2.connect(g2); this._send(g2, dry, rev, del); o2.start(start); o2.stop(start + 1.2);
    }
  }

  // ---------------------------------------------------------- basic sounds
  tone(freq = 440, start = 0, dur = 1, type = "sine", vol = 0.3) {
    const c = this._clip(start, dur);
    if (!c) return;
    this.used = true;
    if (!["sine", "triangle", "square", "sawtooth"].includes(type)) type = "sine";
    this._note({ type, freq: +freq || 440, start: c[0], dur: c[1], peak: clamp(+vol || 0.3, 0, 1) * 0.5, atk: 0.03, rel: 0.25, rev: 0.15 });
  }
  noise(start = 0, dur = 1, vol = 0.2, cutoff = 1200) {
    const c = this._clip(start, dur);
    if (!c) return;
    this.used = true;
    const [s, d] = c;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer(); src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(Math.max(100, cutoff * 0.25), s);
    f.frequency.linearRampToValueAtTime(Math.max(200, cutoff), s + d * 0.7);
    const g = this.ctx.createGain();
    const peak = clamp(+vol || 0.2, 0, 1) * 0.55;
    g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(peak, s + d * 0.6); g.gain.linearRampToValueAtTime(0, s + d);
    src.connect(f); f.connect(g); this._send(g, 1, 0.2, 0);
    src.start(s); src.stop(s + d + 0.05);
  }
  hit(start = 0, vol = 0.8) {
    const c = this._clip(start, 1.6);
    if (!c) return;
    this.used = true;
    const s = c[0], peak = clamp(+vol || 0.8, 0, 1);
    const o = this.ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(140, s); o.frequency.exponentialRampToValueAtTime(32, s + 0.7);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(peak * 0.9, s); g.gain.exponentialRampToValueAtTime(0.001, s + 1.5);
    o.connect(g); this._send(g, 1, 0.35, 0);
    o.start(s); o.stop(s + 1.6);
    this._burst(s, 0.5, peak * 0.55, 1400, "lowpass");
  }
  _burst(start, dur, vol, freq, type = "lowpass", q = 0.8) {
    const c = this._clip(start, dur);
    if (!c) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer(); src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, c[0]); g.gain.exponentialRampToValueAtTime(0.001, c[0] + c[1]);
    src.connect(f); f.connect(g); this._send(g, 1, 0.12, 0);
    src.start(c[0], this.rnd() * 1.5); src.stop(c[0] + c[1] + 0.02);
  }

  // ----------------------------------------------------------------- sfx
  get sfx() {
    const self = this;
    const mark = () => { self.used = true; };
    return {
      impact: (s = 0, v = 0.8) => self.hit(s, v),
      riser(start = 0, len = 2, vol = 0.5) {
        const c = self._clip(start, len); if (!c) return; mark();
        const [s, d] = c, ctx = self.ctx;
        const src = ctx.createBufferSource(); src.buffer = self._noiseBuffer(); src.loop = true;
        const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.Q.value = 1.2;
        f.frequency.setValueAtTime(300, s); f.frequency.exponentialRampToValueAtTime(7000, s + d);
        const g = ctx.createGain(); g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(clamp(vol, 0, 1) * 0.5, s + d); g.gain.linearRampToValueAtTime(0, s + d + 0.05);
        src.connect(f); f.connect(g); self._send(g, 1, 0.2, 0); src.start(s, 0.3); src.stop(s + d + 0.1);
        const o = ctx.createOscillator(); o.type = "sawtooth";
        o.frequency.setValueAtTime(110, s); o.frequency.exponentialRampToValueAtTime(880, s + d);
        const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 1400;
        const g2 = ctx.createGain(); g2.gain.setValueAtTime(0, s); g2.gain.linearRampToValueAtTime(clamp(vol, 0, 1) * 0.12, s + d); g2.gain.linearRampToValueAtTime(0, s + d + 0.05);
        o.connect(lp); lp.connect(g2); self._send(g2, 1, 0.2, 0); o.start(s); o.stop(s + d + 0.1);
      },
      whoosh(start = 0, len = 0.6, vol = 0.5) {
        const c = self._clip(start, len); if (!c) return; mark();
        const [s, d] = c, ctx = self.ctx;
        const src = ctx.createBufferSource(); src.buffer = self._noiseBuffer(); src.loop = true;
        const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.Q.value = 0.9;
        f.frequency.setValueAtTime(350, s); f.frequency.exponentialRampToValueAtTime(3200, s + d * 0.45); f.frequency.exponentialRampToValueAtTime(500, s + d);
        const g = ctx.createGain(); g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(clamp(vol, 0, 1) * 0.6, s + d * 0.4); g.gain.linearRampToValueAtTime(0, s + d);
        src.connect(f); f.connect(g); self._send(g, 1, 0.15, 0); src.start(s, self.rnd()); src.stop(s + d + 0.05);
      },
      click(start = 0, vol = 0.4) { if (self._clip(start, 0.05)) { mark(); self._note({ type: "square", freq: 1800, start, dur: 0.03, peak: clamp(vol, 0, 1) * 0.25, atk: 0.001, rel: 0.02 }); } },
      pop(start = 0, vol = 0.4) {
        const c = self._clip(start, 0.18); if (!c) return; mark();
        const o = self.ctx.createOscillator(); o.type = "sine"; o.frequency.setValueAtTime(380, c[0]); o.frequency.exponentialRampToValueAtTime(980, c[0] + 0.07);
        const g = self.ctx.createGain(); g.gain.setValueAtTime(clamp(vol, 0, 1) * 0.5, c[0]); g.gain.exponentialRampToValueAtTime(0.001, c[0] + 0.16);
        o.connect(g); self._send(g, 1, 0.1, 0); o.start(c[0]); o.stop(c[0] + 0.2);
      },
      ding(start = 0, vol = 0.4, freq = 1318) {
        if (!self._clip(start, 1.4)) return; mark();
        [[1, 1], [2.76, 0.4], [5.4, 0.18]].forEach(([m, a]) => self._note({ type: "sine", freq: freq * m, start, dur: 1.4, peak: clamp(vol, 0, 1) * 0.3 * a, atk: 0.002, pluck: true, rev: 0.35 }));
      },
      sweepDown(start = 0, len = 1, vol = 0.4) {
        const c = self._clip(start, len); if (!c) return; mark();
        const o = self.ctx.createOscillator(); o.type = "sawtooth"; o.frequency.setValueAtTime(1200, c[0]); o.frequency.exponentialRampToValueAtTime(70, c[0] + c[1]);
        const f = self.ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 1800;
        const g = self.ctx.createGain(); g.gain.setValueAtTime(clamp(vol, 0, 1) * 0.25, c[0]); g.gain.linearRampToValueAtTime(0, c[0] + c[1]);
        o.connect(f); f.connect(g); self._send(g, 1, 0.25, 0); o.start(c[0]); o.stop(c[0] + c[1] + 0.05);
      },
      glitch(start = 0, len = 0.4, vol = 0.35) {
        const c = self._clip(start, len); if (!c) return; mark();
        const n = Math.max(3, Math.floor(c[1] / 0.04));
        for (let i = 0; i < n; i++) self._note({ type: "square", freq: 200 + self.rnd() * 2400, start: c[0] + i * 0.04, dur: 0.035, peak: clamp(vol, 0, 1) * 0.12, atk: 0.001, rel: 0.01 });
      },
      heartbeat(start = 0, count = 4, vol = 0.6, bpm = 60) {
        mark();
        for (let i = 0; i < count; i++) { const t = start + i * (60 / bpm); self._kick(t, clamp(vol, 0, 1) * 0.9, 60); self._kick(t + 0.22, clamp(vol, 0, 1) * 0.6, 55); }
      },
      swell(start = 0, len = 3, vol = 0.4) {
        const c = self._clip(start, len); if (!c) return; mark();
        [0, 7, 12, 16].forEach((m, i) => self._note({ type: "sawtooth", freq: hz(57 + m), start: c[0], dur: c[1], peak: clamp(vol, 0, 1) * 0.07, atk: c[1] * 0.8, rel: c[1] * 0.2, cut: 1600, detune: i * 3, rev: 0.4 }));
      },
    };
  }

  // -------------------------------------------------------------- drums
  _kick(t, v, f0 = 150) {
    if (t >= this.duration) return;
    const o = this.ctx.createOscillator(); o.type = "sine";
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.13);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
    o.connect(g); this._send(g, 1, 0.04, 0); o.start(t); o.stop(t + 0.35);
  }
  _snare(t, v) {
    if (t >= this.duration) return;
    this._burst(t, 0.2, v * 0.8, 1900, "bandpass", 0.9);
    const o = this.ctx.createOscillator(); o.type = "triangle"; o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(130, t + 0.1);
    const g = this.ctx.createGain(); g.gain.setValueAtTime(v * 0.4, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(g); this._send(g, 1, 0.18, 0); o.start(t); o.stop(t + 0.15);
  }
  _hat(t, v, open = false) { if (t < this.duration) this._burst(t, open ? 0.16 : 0.045, v * 0.35, 7500, "highpass", 0.7); }
  _clap(t, v) { for (let i = 0; i < 3; i++) this._burst(t + i * 0.011, 0.07, v * 0.5, 1300, "bandpass", 1.1); }

  // -------------------------------------------------------------- music
  /**
   * music('cinematic', 0.6)   or   music({ genre, bpm, key, scale, energy: [{at, level}], drums, bass, arp, lead, pad }, 0.6)
   * Returns { bpm, beat, bar, key, scale } so visuals can be synced to the beat.
   */
  music(spec = "cinematic", vol = 0.6) {
    const o = typeof spec === "string" ? { genre: spec } : { ...(spec || {}) };
    let name = String(o.genre || o.mood || "cinematic").toLowerCase();
    name = ALIAS[name] || name;
    const base = GENRES[name] || GENRES.cinematic;
    const cfg = { ...base, ...o, pad: { ...base.pad, ...(o.pad || {}) } };
    for (const k of ["bass", "arp", "lead", "drums"]) {
      if (o[k] === false) cfg[k] = k === "drums" ? { pattern: "none", gain: 0 } : k === "lead" ? { style: "none" } : k === "bass" ? { style: "none" } : null;
      else if (o[k] && typeof o[k] === "object") cfg[k] = { ...(base[k] || {}), ...o[k] };
    }
    vol = clamp(+vol || 0.6, 0, 1);
    this.used = true;
    const bpm = clamp(+cfg.bpm || 90, 40, 200);
    const beat = 60 / bpm, bar = beat * 4, step = beat / 4;
    const keyName = String(cfg.key || "C").toUpperCase();
    const keyPc = KEYS[keyName] ?? 0;
    const scaleName = String(cfg.scale || "minor").toLowerCase().replace(/[\s_-]/g, "");
    const sc = SCALES[scaleName] || SCALES.minor;
    const rootMidi = 48 + keyPc; // C3-based
    const degToMidi = (deg, oct = 0) => {
      const n = sc.length;
      const o2 = Math.floor(deg / n);
      const idx = ((deg % n) + n) % n;
      return rootMidi + sc[idx] + (o2 + oct) * 12;
    };
    const chordOf = (deg) => {
      const tones = [deg, deg + 2, deg + 4];
      if (cfg.seventh) tones.push(deg + 6);
      return tones;
    };
    const totalBars = Math.max(1, Math.ceil(this.duration / bar));
    const prog = (cfg.prog && cfg.prog.length ? cfg.prog : [0, 5, 2, 6]);
    const rnd = rngFrom(Math.round(bpm * 7 + keyPc * 13 + prog.length));

    // Energy curve: how full the music is at every moment (0 to 1).
    const curve = (() => {
      if (Array.isArray(o.energy) && o.energy.length) {
        const pts = o.energy.map((p) => [+p.at || 0, clamp(+(p.level ?? p.intensity ?? 0.7), 0, 1)]).sort((a, b) => a[0] - b[0]);
        return (t) => {
          if (t <= pts[0][0]) return pts[0][1];
          for (let i = 1; i < pts.length; i++) if (t <= pts[i][0]) { const k = (t - pts[i - 1][0]) / Math.max(0.001, pts[i][0] - pts[i - 1][0]); return pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k; }
          return pts[pts.length - 1][1];
        };
      }
      if (totalBars <= 10) {
        const P = [[0, 0.3], [0.14, 0.5], [0.32, 0.8], [0.55, 1], [0.84, 0.88], [0.95, 0.45], [1, 0.15]];
        return (t) => { const p = t / this.duration; for (let i = 1; i < P.length; i++) if (p <= P[i][0]) { const k = (p - P[i - 1][0]) / (P[i][0] - P[i - 1][0]); return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * k; } return 0.15; };
      }
      const blocks = [0.38, 0.62, 0.95, 0.55, 1, 1, 0.72, 0.5];
      return (t) => {
        const b = Math.floor(t / (bar * 8));
        const lvl = blocks[b % blocks.length];
        const last = this.duration - t;
        return last < bar * 2 ? lvl * clamp(last / (bar * 2), 0.15, 1) : lvl;
      };
    })();

    const sw = (i) => (i % 2 === 1 ? (cfg.swing || 0) * step * 2 : 0);

    for (let bi = 0; bi < totalBars; bi++) {
      const t0 = bi * bar;
      if (t0 >= this.duration) break;
      const inten = curve(t0 + bar / 2);
      const deg = prog[bi % prog.length];
      const tones = chordOf(deg);
      const chordMidi = tones.map((d) => degToMidi(d, 1));
      const rootNote = degToMidi(deg, -1);
      const phraseEnd = bi % 4 === 3;

      // Pad: slow, wide chord
      if (cfg.pad && cfg.pad.gain > 0) {
        const pg = vol * 0.052 * cfg.pad.gain * (0.45 + 0.75 * inten);
        chordMidi.forEach((m, k) => {
          for (const det of [-8, 8]) this._note({ type: cfg.pad.wave, freq: hz(m), start: t0, dur: bar + 0.35, peak: pg, atk: Math.min(cfg.pad.atk, bar * 0.6), rel: 0.9, cut: (cfg.pad.cut || 1500) * (0.55 + 0.9 * inten), detune: det + k * 2, rev: 0.5 * (cfg.reverb ?? 0.5), del: 0.05 });
        });
      }
      // Bass
      if (cfg.bass && cfg.bass.style !== "none" && inten > 0.18) {
        const bg = vol * 0.2 * (cfg.bass.gain ?? 1) * (0.5 + 0.6 * inten);
        const bw = cfg.bass.wave || "sine", bc = cfg.bass.cut || 0;
        const st = cfg.bass.style;
        if (st === "sustain") this._note({ type: bw, freq: hz(rootNote), start: t0, dur: bar + 0.1, peak: bg, atk: 0.04, rel: 0.4, cut: bc });
        else for (let s = 0; s < 16; s++) {
          const on = st === "eighth" ? s % 2 === 0 : st === "offbeat" ? s % 4 === 2 : st === "sync" ? [0, 3, 6, 10, 12].includes(s) : false;
          if (on) this._note({ type: bw, freq: hz(rootNote + (s % 8 === 6 ? 7 : 0)), start: t0 + s * step + sw(s), dur: step * (st === "eighth" ? 1.7 : 1.4), peak: bg, atk: 0.006, rel: 0.05, cut: bc });
        }
      }
      // Arpeggio
      if (cfg.arp && inten > 0.34) {
        const A = cfg.arp, rate = clamp(+A.rate || 0.5, 0.25, 2), n = Math.round(bar / (rate * beat));
        const oct = Math.max(1, A.octaves || 2), pool = [];
        for (let k = 0; k < oct; k++) tones.forEach((d) => pool.push(degToMidi(d, 1 + k)));
        for (let s = 0; s < n; s++) {
          let idx;
          if (A.pattern === "random") idx = Math.floor(rnd() * pool.length);
          else if (A.pattern === "updown") { const L = pool.length * 2 - 2; const p = s % Math.max(1, L); idx = p < pool.length ? p : L - p; }
          else idx = s % pool.length;
          this._note({ type: A.wave || "triangle", freq: hz(pool[idx]), start: t0 + s * rate * beat, dur: rate * beat * 1.6, peak: vol * 0.07 * (A.gain ?? 0.6) * (0.5 + 0.7 * inten), atk: 0.004, pluck: true, cut: A.cut || 3600, rev: 0.35 * (cfg.reverb ?? 0.5), del: 0.45 * (cfg.delay ?? 0.2) });
        }
      }
      // Lead
      if (cfg.lead && cfg.lead.style && cfg.lead.style !== "none") {
        const L = cfg.lead, lg = vol * 0.1 * (L.gain ?? 0.5);
        if (L.style === "sparse" && inten > 0.3) {
          const picks = [tones[2], tones[1] + 7, tones[0] + 7];
          const t1 = t0 + (bi % 2 === 0 ? 0 : beat * 2);
          this._note({ type: L.wave || "triangle", freq: hz(degToMidi(picks[bi % 3], 1)), start: t1, dur: beat * 2.6, peak: lg, atk: L.wave === "piano" ? 0.004 : 0.12, rel: 0.9, pluck: L.wave === "piano", cut: 3000, vib: L.vibrato || 0, rev: 0.6 * (cfg.reverb ?? 0.5), del: 0.4 * (cfg.delay ?? 0.2) });
        } else if (L.style === "motif" && inten > 0.52) {
          if (bi % 2 === 0) {
            const mr = rngFrom(bi * 31 + Math.round(bpm));
            const len = 5 + Math.floor(mr() * 3);
            let pos = 0, d0 = tones[Math.floor(mr() * 3)] + 7;
            for (let k = 0; k < len && pos < 8; k++) {
              const dur = [1, 1, 2, 0.5, 1.5][Math.floor(mr() * 5)];
              d0 += [-2, -1, 0, 1, 2, 3][Math.floor(mr() * 6)];
              d0 = clamp(d0, chordOf(deg)[0] + 4, chordOf(deg)[0] + 14);
              for (const rep of [0, 1]) {
                const tt = t0 + rep * bar + pos * beat * 0.5;
                if (rep === 1 && k > 3) continue;
                this._note({ type: L.wave || "triangle", freq: hz(degToMidi(d0, 1)), start: tt, dur: (L.staccato ? 0.4 : 0.92) * dur * beat * 0.5 * 2, peak: lg, atk: 0.01, rel: 0.12, cut: 3400, vib: L.vibrato || 0, rev: 0.45 * (cfg.reverb ?? 0.5), del: 0.5 * (cfg.delay ?? 0.2) });
              }
              pos += dur;
            }
          }
        }
      }
      // Drums
      const D = cfg.drums;
      if (D && D.pattern && D.pattern !== "none" && DRUMS[D.pattern]) {
        const P = DRUMS[D.pattern], dg = vol * (D.gain ?? 0.7);
        const kickOn = inten > 0.4, snareOn = inten > 0.5, hatOn = inten > 0.56;
        for (let s = 0; s < 16; s++) {
          const tt = t0 + s * step + sw(s);
          if (P.kick[s] === "x" && kickOn) this._kick(tt, dg * 0.55 * (0.6 + 0.5 * inten), D.pattern === "timpani" ? 90 : 150);
          if (P.snare[s] === "x" && snareOn) this._snare(tt, dg * 0.45);
          if (P.clap && P.clap[s] === "x" && snareOn) this._clap(tt, dg * 0.45);
          if (P.hat[s] === "x" && hatOn) this._hat(tt, dg * (s % 4 === 2 ? 0.8 : 0.5), s === 14);
        }
        if (phraseEnd && inten > 0.6 && D.pattern !== "heartbeat" && D.pattern !== "timpani") {
          for (let s = 0; s < 8; s++) this._snare(t0 + bar - (8 - s) * step * 0.5, dg * (0.18 + 0.05 * s));
        }
      }
      // Big moments: a riser into a strong bar, impact on arrival.
      const prev = bi > 0 ? curve(t0 - bar / 2) : 0;
      if (inten >= 0.85 && prev < 0.8 && bi > 0) {
        this.sfx.riser(Math.max(0, t0 - bar), Math.min(bar, t0), vol * 0.7);
        this.hit(t0, vol * 0.8);
      }
    }
    return { bpm, beat, bar, key: keyName, scale: scaleName };
  }
}
