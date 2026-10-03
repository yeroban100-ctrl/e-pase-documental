let audioContext;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  try {
    audioContext ||= new AudioContextClass();
  } catch {
    return null;
  }
  return audioContext;
}

/** Reproduce una señal breve y discreta para comunicar estados de la interfaz. */
export function playNotificationSound(kind = 'success') {
  const context = getAudioContext();
  if (!context) return;
  const notes = kind === 'error' ? [220, 165] : kind === 'start' ? [330] : [523, 659];
  // Aumenta el nivel respecto al volumen base en un 150% (2.5x final),
  // manteniéndolo por debajo de 1 para evitar saturación del AudioContext.
  const volumeMultiplier = 2.5;
  const basePeak = kind === 'error' ? 0.0825 : 0.0675;
  const peakGain = Math.min(0.95, basePeak * volumeMultiplier);
  const now = context.currentTime;

  if (context.state === 'suspended') void context.resume().catch(() => {});
  notes.forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = now + index * 0.1;
    oscillator.type = kind === 'error' ? 'sawtooth' : 'sine';
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peakGain, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + (kind === 'start' ? 0.14 : 0.18));
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start);
    oscillator.stop(start + (kind === 'start' ? 0.15 : 0.2));
  });
}
