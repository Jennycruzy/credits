// Acoustic fingerprint in the browser: Chromaprint (the same C library as
// fpcalc, compiled to WebAssembly) over audio decoded by the browser.
// Returns the raw fingerprint: an array of 32-bit frames, ~8 per second.
import createModule from "/vendor/chromaprint/chromaprint.js";

let M;
const ready = createModule().then(m => (M = m));
const MAX_SECONDS = 120; // same as fpcalc -length 120

export async function fingerprint(arrayBuffer) {
  await ready;
  // decode at 44.1 kHz, stereo kept as-is (Chromaprint mixes down itself)
  const probe = new OfflineAudioContext(1, 1, 44100);
  const audio = await probe.decodeAudioData(arrayBuffer.slice(0));
  const rate = audio.sampleRate, ch = Math.min(2, audio.numberOfChannels);
  const n = Math.min(audio.length, MAX_SECONDS * rate);
  const pcm = new Int16Array(n * ch);
  const chans = [...Array(ch)].map((_, c) => audio.getChannelData(c));
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
    const v = Math.max(-1, Math.min(1, chans[c][i]));
    pcm[i * ch + c] = v < 0 ? v * 32768 : v * 32767;
  }
  const ctx = M._chromaprint_new(1); // TEST2, the fpcalc default
  if (!ctx) throw new Error("chromaprint_new failed");
  const buf = M._malloc(pcm.length * 2), pp = M._malloc(4), ps = M._malloc(4);
  try {
    M.HEAP16.set(pcm, buf >> 1);
    if (!M._chromaprint_start(ctx, rate, ch)) throw new Error("chromaprint_start failed");
    if (!M._chromaprint_feed(ctx, buf, pcm.length)) throw new Error("chromaprint_feed failed");
    if (!M._chromaprint_finish(ctx)) throw new Error("chromaprint_finish failed");
    if (!M._chromaprint_get_raw_fingerprint(ctx, pp, ps)) throw new Error("no fingerprint");
    const ptr = M.HEAP32[pp >> 2], len = M.HEAP32[ps >> 2];
    const out = new Array(len);
    for (let i = 0; i < len; i++) out[i] = M.HEAP32[(ptr >> 2) + i] >>> 0;
    M._free(ptr);
    return { frames: out, seconds: n / rate };
  } finally { M._free(buf); M._free(pp); M._free(ps); M._chromaprint_free(ctx); }
}

// the contract's exact match rule (Fingerprint.berBps, 64-frame minimum overlap)
export function berBps(a, b, off) {
  let diff = 0, cnt = 0;
  for (let i = 0; i < a.length; i++) { const j = i + off; if (j < 0 || j >= b.length) continue; let x = (a[i] ^ b[j]) >>> 0; x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); diff += (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; cnt++; }
  return cnt < 64 ? 10000 : Math.floor(diff * 10000 / (cnt * 32));
}
export function bestMatch(a, b, span = 400) {
  let best = { bps: 10001, offset: 0 };
  for (let o = -span; o <= span; o++) { const v = berBps(a, b, o); if (v < best.bps) best = { bps: v, offset: o }; }
  return best;
}
