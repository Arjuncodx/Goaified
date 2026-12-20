// Hands-free conversation: listen until the person stops talking, answer aloud, then listen again.
const QUIET_MS = 1300, WAIT_MS = 8000, LONGEST_MS = 25000;

// ---------- Speaking ----------
let player = null, turn = 0, finish = null;
const FEMALE = /neerja|heera|pallavi|swara|aria|jenny|zira|sonia|female/i;
function bestVoice(language) {
  const score = (v) => {
    const at = v.lang.replace("_", "-").toLowerCase(), want = language.toLowerCase();
    if (at.slice(0, 2) !== want.slice(0, 2)) return -1;
    return (at === want ? 100 : 30) + (/natural|neural|online/i.test(v.name) ? 45 : 0) + (/google/i.test(v.name) ? 20 : 0) + (FEMALE.test(v.name) ? 10 : 0);
  };
  return speechSynthesis.getVoices().map((v) => [score(v), v]).filter(([n]) => n >= 0).sort((a, b) => b[0] - a[0])[0]?.[1];
}
if ("speechSynthesis" in window) speechSynthesis.getVoices(); // browsers list voices late; asking early has them ready

export function quiet() {
  turn++; player?.pause(); player = null;
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  finish?.(); finish = null;
}
// Resolves when finished or interrupted. `r` is audio from the server, or {say: [sentences], language}.
export function play(r) {
  quiet();
  const mine = turn;
  return new Promise((resolve, reject) => {
    finish = resolve;
    if (r instanceof Blob) {
      player = new Audio(URL.createObjectURL(r)); player.onended = resolve; player.play().catch(reject);
      return;
    }
    if (!("speechSynthesis" in window)) return reject(new Error("This browser can't read answers aloud."));
    const voice = bestVoice(r.language);
    if (!voice && speechSynthesis.getVoices().length && !r.language.startsWith("en")) return reject(new Error("This device has no voice for that language, so the answer is on screen only."));
    const lines = [...r.say]; // one sentence at a time: Chrome cuts off long speech
    const next = () => {
      if (mine !== turn) return;
      if (!lines.length) return resolve();
      const u = new SpeechSynthesisUtterance(lines.shift());
      u.lang = voice?.lang ?? r.language; if (voice) u.voice = voice;
      u.onend = next;
      u.onerror = (e) => (e.error === "not-allowed" ? reject(new Error("Click the page once so the browser may speak.")) : next());
      speechSynthesis.speak(u);
    };
    next();
  });
}

// ---------- Listening ----------
let current = null;
export const stopListening = (keep = false) => current?.stop(keep);
// Resolves with the recording, or null when nothing was said. `level` gets 0 to 1 for the moving ring.
export async function listen(level) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const ctx = new AudioContext(), meter = ctx.createAnalyser(), samples = new Float32Array(1024), parts = [];
  await ctx.resume();
  meter.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(meter);
  const rec = new MediaRecorder(stream), began = performance.now();
  let floor = 0.01, loud = 0, spoke = false, last = began, keep = false;
  rec.ondataavailable = (e) => parts.push(e.data);
  return new Promise((resolve) => {
    const stop = (send) => { if (rec.state === "recording") { keep = send; rec.stop(); } };
    const watch = setInterval(() => {
      meter.getFloatTimeDomainData(samples);
      const now = performance.now(), volume = Math.sqrt(samples.reduce((a, x) => a + x * x, 0) / samples.length);
      if (!spoke) floor = Math.min(0.03, floor * 0.95 + volume * 0.05); // learn the room's own noise
      const talking = volume > Math.max(0.012, floor * 2.2);
      loud = talking ? loud + 1 : 0;
      if (loud >= 3) spoke = true;
      if (talking) last = now;
      level(Math.min(1, volume * 8));
      if (spoke && now - last > QUIET_MS) stop(true);
      else if (!spoke && now - began > WAIT_MS) stop(false);
      else if (now - began > LONGEST_MS) stop(spoke);
    }, 60);
    rec.onstop = () => {
      clearInterval(watch); stream.getTracks().forEach((t) => t.stop()); ctx.close(); current = null; level(0);
      resolve(keep ? new Blob(parts, { type: rec.mimeType }) : null);
    };
    current = { stop: (send) => stop(send && spoke) };
    rec.start();
  });
}
