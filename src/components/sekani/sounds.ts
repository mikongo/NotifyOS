/** Short tones made in the browser, so there are no audio files to load. Silent until the person has used the page. */
const TONES = {
  wake: [[523, 0], [784, 0.09]],
  heard: [[659, 0]],
  message: [[587, 0], [880, 0.12], [1175, 0.24]],
  pause: [[523, 0], [349, 0.1]],
} as const;

let context: AudioContext | null = null;

export async function playTone(name: keyof typeof TONES) {
  if (typeof AudioContext === "undefined" || !navigator.userActivation?.hasBeenActive) return;
  context ??= new AudioContext();
  if (context.state !== "running") await context.resume().catch(() => undefined);
  if (context.state !== "running") return;
  for (const [frequency, delay] of TONES[name]) {
    const at = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.07, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.35);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.4);
  }
}
