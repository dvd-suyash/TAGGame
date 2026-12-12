// Small synthesized sound effects (no audio files). Starts on the first tap or key press,
// as browsers require.
let ctx = null;
let master = null;
let noiseBuf = null;
let enabled = localStorage.getItem('tag.sound') !== 'off';

function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = enabled ? 0.55 : 0;
    master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
}

export function unlockAudio() {
    const c = ensure();
    if (c && c.state === 'suspended') c.resume();
}

export function soundEnabled() {
    return enabled;
}

export function setSound(on) {
    enabled = on;
    localStorage.setItem('tag.sound', on ? 'on' : 'off');
    if (master) master.gain.value = on ? 0.55 : 0;
}

function tone({ type = 'sine', from, to = from, dur = 0.15, vol = 0.3, delay = 0 }) {
    const c = ensure();
    if (!c || !enabled) return;
    const t = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.02);
}

function noise({ dur = 0.15, vol = 0.25, freq = 1200, q = 0.8, to = freq, type = 'bandpass', delay = 0 }) {
    const c = ensure();
    if (!c || !enabled) return;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = noiseBuf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(40, to), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t);
    src.stop(t + dur + 0.02);
}

export const sfx = {
    jump(v = 1) { tone({ type: 'square', from: 260, to: 520, dur: 0.11, vol: 0.06 * v }); },
    land(v = 1) { noise({ dur: 0.09, vol: 0.16 * v, freq: 600, to: 200, type: 'lowpass' }); },
    dash(v = 1) { noise({ dur: 0.22, vol: 0.2 * v, freq: 500, to: 3200, q: 1.2 }); },
    pad(v = 1) {
        tone({ type: 'sine', from: 180, to: 720, dur: 0.32, vol: 0.22 * v });
        tone({ type: 'triangle', from: 360, to: 1100, dur: 0.24, vol: 0.08 * v, delay: 0.03 });
    },
    splash(v = 1) { noise({ dur: 0.3, vol: 0.18 * v, freq: 2200, to: 500, q: 0.6 }); },
    tag(v = 1) {
        tone({ type: 'square', from: 880, to: 220, dur: 0.22, vol: 0.12 * v });
        noise({ dur: 0.12, vol: 0.25 * v, freq: 3000, to: 800, q: 0.7 });
    },
    youreIt() {
        tone({ type: 'sawtooth', from: 520, to: 500, dur: 0.14, vol: 0.12 });
        tone({ type: 'sawtooth', from: 390, to: 370, dur: 0.22, vol: 0.12, delay: 0.15 });
    },
    escaped() {
        tone({ type: 'triangle', from: 520, to: 780, dur: 0.16, vol: 0.14 });
        tone({ type: 'triangle', from: 780, to: 1040, dur: 0.18, vol: 0.12, delay: 0.12 });
    },
    count() { tone({ type: 'sine', from: 660, dur: 0.12, vol: 0.2 }); },
    go() { tone({ type: 'sine', from: 990, to: 1320, dur: 0.3, vol: 0.22 }); },
    buzzer() {
        tone({ type: 'sawtooth', from: 160, to: 140, dur: 0.7, vol: 0.18 });
        tone({ type: 'square', from: 120, to: 110, dur: 0.7, vol: 0.08 });
    },
    tick() { tone({ type: 'sine', from: 1400, dur: 0.05, vol: 0.08 }); },
    click() { tone({ type: 'triangle', from: 700, to: 900, dur: 0.06, vol: 0.06 }); },
    win() {
        [523, 659, 784, 1046].forEach((f, i) => tone({ type: 'triangle', from: f, dur: 0.22, vol: 0.14, delay: i * 0.1 }));
    },
    lose() {
        [392, 330, 262].forEach((f, i) => tone({ type: 'triangle', from: f, to: f * 0.97, dur: 0.3, vol: 0.13, delay: i * 0.16 }));
    }
};
