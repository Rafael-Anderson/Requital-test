// The sound of a new order. Made here instead of played from a file, so it works
// with no connection and loops without a gap. A browser stays silent until the
// person has touched the page once: `unlockSound` runs on every first tap.
let audio: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

export async function unlockSound(): Promise<boolean> {
  const Ctx = typeof window === "undefined" ? undefined : (window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctx) return false;
  audio ??= new Ctx();
  if (audio.state !== "running") await Promise.race([audio.resume().catch(() => undefined), new Promise((r) => setTimeout(r, 300))]);
  return soundReady();
}

export const soundReady = () => audio?.state === "running";

function chime() {
  if (!audio || audio.state !== "running") return;
  const now = audio.currentTime;
  [784, 1047, 784, 1047].forEach((frequency, i) => {
    const at = now + i * 0.18;
    const tone = audio!.createOscillator();
    const volume = audio!.createGain();
    tone.type = "triangle";
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, at);
    volume.gain.exponentialRampToValueAtTime(0.8, at + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.17);
    tone.connect(volume).connect(audio!.destination);
    tone.start(at);
    tone.stop(at + 0.18);
  });
}

function once() {
  chime();
  try {
    // Android only; iPhones have no vibration for web pages.
    navigator.vibrate?.([350, 150, 350]);
  } catch {
    // Refused before the first tap.
  }
}

export function startRinging() {
  if (timer) return;
  once();
  timer = setInterval(once, 1800);
}

export function stopRinging() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  try {
    navigator.vibrate?.(0);
  } catch {
    // Nothing was vibrating.
  }
}

export async function testRing(): Promise<boolean> {
  const ready = await unlockSound();
  once();
  return ready;
}
