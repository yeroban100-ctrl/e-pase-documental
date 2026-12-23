import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Original, deterministic PCM cues for the explanatory HUD; no stock audio is used.
const RATE = 44_100;
const TAU = Math.PI * 2;
const outputDir = resolve(dirname(fileURLToPath(import.meta.url)), '../public/sounds/hud');

function wav(samples) {
  const dataLength = samples.length * 2;
  const bytes = Buffer.alloc(44 + dataLength);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(36 + dataLength, 4);
  bytes.write('WAVE', 8);
  bytes.write('fmt ', 12);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(dataLength, 40);
  const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  const normalization = peak ? .58 / peak : 1;
  samples.forEach((value, index) => {
    bytes.writeInt16LE(Math.round(value * normalization * 32767), 44 + index * 2);
  });
  return bytes;
}

function render(duration, sampleAt) {
  const samples = new Float32Array(Math.round(duration * RATE));
  let seed = 0x4a72b913;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x80000000 - 1;
  };
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = sampleAt(index / RATE, noise());
  }
  return wav(samples);
}

function conductor(variant) {
  const duration = .86;
  const base = 280 + variant * 58;
  let phase = 0;
  let filteredNoise = 0;
  return render(duration, (time, random) => {
    const progress = time / duration;
    const envelope = Math.sin(Math.PI * progress) ** 1.4;
    phase += TAU * (base + 570 * progress ** 1.5) / RATE;
    filteredNoise += (random - filteredNoise) * (.035 + progress * .12);
    let dataPulses = 0;
    for (let pulse = 0; pulse < 3; pulse += 1) {
      const elapsed = time - (.13 + pulse * .19);
      if (elapsed >= 0 && elapsed < .14) {
        dataPulses += .052 * Math.exp(-24 * elapsed) *
          Math.sin(TAU * (690 + variant * 75 + pulse * 120) * elapsed);
      }
    }
    const arrival = time - .67;
    const arrivalPing = arrival >= 0 && arrival < .17
      ? .11 * Math.exp(-28 * arrival) * Math.sin(TAU * 990 * arrival) : 0;
    return .09 * envelope * Math.sin(phase) +
      .042 * envelope * (random - filteredNoise) + dataPulses + arrivalPing;
  });
}

function radar() {
  const duration = .72;
  let phase = 0;
  let filteredNoise = 0;
  return render(duration, (time, random) => {
    const progress = time / duration;
    const envelope = Math.sin(Math.PI * progress) ** 2;
    phase += TAU * (1180 - 620 * progress) / RATE;
    filteredNoise += (random - filteredNoise) * .075;
    const pingTime = time - .04;
    const ping = pingTime >= 0
      ? .18 * Math.exp(-11 * pingTime) *
        Math.sin(TAU * (970 * pingTime - 100 * pingTime ** 2)) : 0;
    const echoTime = time - .34;
    const echo = echoTime >= 0
      ? .055 * Math.exp(-15 * echoTime) * Math.sin(TAU * 760 * echoTime) : 0;
    return .07 * envelope * Math.sin(phase) +
      .022 * envelope * (random - filteredNoise) + ping + echo;
  });
}

function fieldFill(variant) {
  const duration = .13;
  const base = [523.25, 587.33, 659.25][variant];
  const majorThird = 2 ** (4 / 12);
  const tone = (elapsed, frequency) => {
    if (elapsed < 0 || elapsed >= .09) return 0;
    const envelope = Math.min(1, elapsed / .004) * Math.exp(-22 * elapsed) * (1 - elapsed / .09);
    return envelope * (Math.sin(TAU * frequency * elapsed) + .12 * Math.sin(TAU * frequency * 2 * elapsed));
  };
  return render(duration, (time) => {
    return .11 * tone(time, base) + .16 * tone(time - .04, base * majorThird);
  });
}

function uploadComplete() {
  const duration = .19;
  const tone = (elapsed, frequency, length) => {
    if (elapsed < 0 || elapsed >= length) return 0;
    const envelope = Math.min(1, elapsed / .005) * Math.exp(-14 * elapsed) * (1 - elapsed / length);
    return envelope * (Math.sin(TAU * frequency * elapsed) + .13 * Math.sin(TAU * frequency * 2 * elapsed));
  };
  return render(duration, (time) =>
    .11 * tone(time, 523.25, .11) + .16 * tone(time - .055, 783.99, .135));
}

function fieldComplete() {
  const duration = .17;
  const tone = (elapsed, frequency, length) => {
    if (elapsed < 0 || elapsed >= length) return 0;
    const envelope = Math.min(1, elapsed / .004) * Math.exp(-20 * elapsed) * (1 - elapsed / length);
    return envelope * (Math.sin(TAU * frequency * elapsed) + .1 * Math.sin(TAU * frequency * 2 * elapsed));
  };
  return render(duration, (time) =>
    .09 * tone(time, 659.25, .08) +
    .12 * tone(time - .04, 830.61, .09) +
    .14 * tone(time - .09, 987.77, .08));
}

await mkdir(outputDir, { recursive: true });
for (let index = 0; index < 3; index += 1) {
  await writeFile(resolve(outputDir, 'conductor-' + (index + 1) + '.wav'), conductor(index));
}
await writeFile(resolve(outputDir, 'radar-scan.wav'), radar());
await writeFile(resolve(outputDir, 'upload-complete.wav'), uploadComplete());
await writeFile(resolve(outputDir, 'field-complete.wav'), fieldComplete());
for (let index = 0; index < 3; index += 1) {
  await writeFile(resolve(outputDir, 'field-fill-' + (index + 1) + '.wav'), fieldFill(index));
}
console.log('Generated 3 conductor, 1 radar, 1 upload, 3 field-fill and 1 field-complete cue in public/sounds/hud.');
