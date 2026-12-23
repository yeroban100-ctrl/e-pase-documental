'use client';

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import styles from './OcrProcessMotion.module.css';

const STEPS = [
  { phase: 'ORIGEN', title: 'Papeleta recibida', caption: 'Imagen o PDF',
    detail: 'La papeleta se adjunta como imagen o PDF y se conserva como evidencia de origen.' },
  { phase: 'ANÁLISIS', title: 'Lectura OCR', caption: 'Texto y evidencia extraídos',
    detail: 'El OCR identifica texto y campos y conserva su referencia al documento de origen.' },
  { phase: 'REVISIÓN', title: 'Ficha de trámite', caption: '12 campos para validar',
    detail: 'La ficha tiene doce espacios: unos reciben propuestas, los inciertos requieren revisión humana y los datos sin fuente permanecen vacíos.' },
  { phase: 'EMISIÓN', title: 'Documentos oficiales', caption: 'Informe · Resolución · Cédula',
    detail: 'La ficha validada permite generar el informe final de instrucción, la resolución y la cédula.' },
];

const STEP_ACTIONS = [
  'La papeleta de ejemplo se incorpora como evidencia de origen.',
  'El OCR localiza y extrae un dato de ejemplo de la papeleta.',
  'La ficha distingue propuestas, campos por revisar y espacios sin fuente.',
  'Tras la revisión de la ficha aparecen informe, resolución y cédula.',
];
const TRANSFER_ACTIONS = [
  'La evidencia pasa de la papeleta a la lectura OCR.',
  'El texto extraído pasa a los campos propuestos de la ficha.',
  'La ficha revisada da paso a los documentos oficiales.',
];
const FIELD_KINDS = ['empty', 'empty', 'proposed', 'proposed', 'proposed', 'proposed',
  'proposed', 'proposed', 'proposed', 'proposed', 'review', 'review'];

const motionQuery = '(prefers-reduced-motion: reduce)';
const subscribeMotion = (notify) => {
  const media = window.matchMedia(motionQuery);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
};
const getReducedMotion = () => window.matchMedia(motionQuery).matches;

function ArtDefinitions({ id }) {
  return (
    <defs>
      <linearGradient id={id + '-glass'} x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="#81eee5" stopOpacity=".32" />
        <stop offset=".46" stopColor="#167a78" stopOpacity=".5" />
        <stop offset="1" stopColor="#003b3c" stopOpacity=".82" />
      </linearGradient>
      <linearGradient id={id + '-edge'} x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="#dcfffb" />
        <stop offset=".5" stopColor="#77e0d7" />
        <stop offset="1" stopColor="#d0fffa" />
      </linearGradient>
      <linearGradient id={id + '-panel'} x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="#046b68" stopOpacity=".83" />
        <stop offset="1" stopColor="#003333" stopOpacity=".92" />
      </linearGradient>
      <linearGradient id={id + '-sweep'} x1="0" y1="0" x2="1" y2="1">
        <stop stopColor="#8ffff1" />
        <stop offset=".44" stopColor="#39edda" stopOpacity=".87" />
        <stop offset="1" stopColor="#10c8b8" stopOpacity=".12" />
      </linearGradient>
      <radialGradient id={id + '-halo'}>
        <stop stopColor="#30e6d3" stopOpacity=".24" />
        <stop offset="1" stopColor="#20bdad" stopOpacity="0" />
      </radialGradient>
      <filter id={id + '-glow'} x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="3" />
      </filter>
    </defs>
  );
}

function Brackets({ x, y, width, height, length = 14, className }) {
  return (
    <path className={className || styles.artBrackets}
      d={`M${x + length} ${y}h${-length + 4}q-4 0-4 4v${length - 4}
         M${x + width - length} ${y}h${length - 4}q4 0 4 4v${length - 4}
         M${x} ${y + height - length}v${length - 4}q0 4 4 4h${length - 4}
         M${x + width} ${y + height - length}v${length - 4}q0 4-4 4h${-length + 4}`} />
  );
}

function StageArtwork({ index, prefix }) {
  const id = prefix + '-' + index;
  const glass = 'url(#' + id + '-glass)';
  const edge = 'url(#' + id + '-edge)';
  const glow = 'url(#' + id + '-glow)';

  if (index === 0) return (
    <svg viewBox="19 25 116 170" fill="none" aria-hidden="true">
      <ArtDefinitions id={id} />
      <Brackets x={22} y={29} width={106} height={161} />
      <ellipse cx="76" cy="165" rx="70" ry="40" fill={'url(#' + id + '-halo)'} />
      <g className={styles.paperTrail} stroke="#56cfc5" strokeWidth="1">
        <path d="M29 154 99 150 124 180 19 187Z" fill="#10cbbb" fillOpacity=".04" />
        <path d="M31 142 104 139 121 170 26 177Z" fill="#20bcaf" fillOpacity=".05" />
        <path d="M38 133 109 129 116 158 32 166Z" opacity=".6" />
        <path d="M40 62 105 58 124 177 60 187Z" opacity=".35" />
      </g>
      <g className={styles.paperGroup}>
        <path d="M36 55 100 51Q104 51 105 56L124 156Q125 161 120 162L61 174Q55 175 54 170L32 61Q31 56 36 55Z"
          stroke="#74ffe9" strokeWidth="5" filter={glow} opacity=".34" />
        <path d="M36 55 100 51Q104 51 105 56L124 156Q125 161 120 162L61 174Q55 175 54 170L32 61Q31 56 36 55Z"
          fill={glass} stroke={edge} strokeWidth="2.5" />
        <path d="M39 60 99 56 118 155 59 167Z" stroke="#b7fff2" strokeOpacity=".2" />
        <g stroke="#b8f7ed" strokeWidth="4" strokeLinecap="round">
          <path d="m51 76 19-2M53 87l41-4M55 98l42-4M57 109l29-3" />
          <path d="m63 139 40-5M65 149l16-2" opacity=".52" />
        </g>
        <path className={styles.evidenceMarker} d="M48 82 100 78 103 100 52 104Z"
          fill="#62e6d0" fillOpacity=".12" stroke="#b4fff1" strokeWidth="1.2" />
      </g>
      <g className={styles.uploadCloud}>
        <path d="M57 50h41a8 8 0 0 0 0-16 12 12 0 0 0-22-5 11 11 0 0 0-20 5 8 8 0 0 0 1 16Z"
          fill="#064e4d" stroke={edge} strokeWidth="1.8" />
        <path d="M80 44V35m-4 4 4-4 4 4" stroke="#b8fff3" strokeWidth="1.7"
          strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );

  if (index === 1) return (
    <svg viewBox="0 0 220 220" fill="none" aria-hidden="true">
      <ArtDefinitions id={id} />
      <Brackets x={35} y={22} width={150} height={176} length={14} className={styles.scannerBrackets} />
      <circle cx="110" cy="110" r="108" fill={'url(#' + id + '-halo)'} />
      <g stroke="#64d4cc">
        <circle cx="110" cy="110" r="94" strokeWidth=".7" strokeDasharray="66 19 41 23" opacity=".65" />
        <circle cx="110" cy="110" r="81" strokeWidth="9" opacity=".11" />
        <circle cx="110" cy="110" r="78" strokeWidth="2" opacity=".8" />
        <circle cx="110" cy="110" r="73" strokeWidth="1" opacity=".35" />
        <circle cx="110" cy="110" r="58" strokeWidth="1" opacity=".57" />
        <circle cx="110" cy="110" r="39" strokeWidth="1.2" opacity=".68" />
        <path d="M110 17v28M110 174v29M16 110h30M174 110h30" strokeWidth="1" opacity=".6" />
        <path d="M110 52v10M110 157v10M52 110h10M157 110h10" opacity=".65" />
      </g>
      <g className={styles.scannerRotor}>
        <path d="M110 28A82 82 0 0 1 169 53L146 77A49 49 0 0 0 110 61Z"
          fill="#47f5dc" filter={glow} opacity=".58" />
        <path d="M110 28A82 82 0 0 1 169 53L146 77A49 49 0 0 0 110 61Z"
          fill={'url(#' + id + '-sweep)'} />
        <path d="M110 29A81 81 0 0 1 168 53" stroke="#9affed" strokeWidth="2" />
      </g>
      <g fill="#7cf8e8">
        <circle cx="40" cy="110" r="4.3" /><circle cx="180" cy="110" r="4.3" />
        <circle cx="110" cy="38" r="3.8" /><circle cx="110" cy="181" r="3.8" />
        <circle cx="57" cy="110" r="2" />
      </g>
      <g className={styles.ocrPage} stroke="#d8fffa" strokeWidth="2.8" strokeLinejoin="round">
        <path d="M97 90h17l9 9v29H97Z" fill="#07524f" />
        <path d="M114 90v10h9M103 108h13M103 116h10" />
      </g>
      <path className={styles.evidenceMarker} d="M100 112h20v9h-20z"
        fill="#62e6d0" fillOpacity=".15" stroke="#b4fff1" strokeWidth="1" />
      <path className={styles.scanBeam} d="M79 110h62" stroke="#8affed" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );

  if (index === 2) return (
    <svg viewBox="0 0 220 230" fill="none" aria-hidden="true">
      <ArtDefinitions id={id} />
      <Brackets x={12} y={10} width={196} height={212} />
      <rect x="14" y="11" width="192" height="211" rx="20"
        fill={'url(#' + id + '-panel)'} stroke="#69d9cf" strokeOpacity=".46" />
      <rect x="17" y="14" width="186" height="205" rx="18" stroke="#8bfbea" strokeOpacity=".08" />
      {Array.from({ length: 12 }, (_, cell) => {
        const x = 30 + (cell % 3) * 57;
        const y = 57 + Math.floor(cell / 3) * 39;
        const kind = FIELD_KINDS[cell];
        return (
          <g key={cell} className={styles.fieldCell} data-kind={kind}>
            <rect x={x} y={y} width="44" height="28" rx="5" fill={glass} stroke="#b5f6ec" strokeOpacity=".64" />
            {kind === 'empty' ?
              <path d={`M${x + 10} ${y + 14}h24`} stroke="#b5d7d2" strokeWidth="1.5" strokeDasharray="3 3" /> :
              <path d={`M${x + 10} ${y + 10}h23M${x + 10} ${y + 18}h13`}
                stroke={kind === 'review' ? '#d4e4e1' : '#8cfff0'} strokeWidth="2.5" strokeLinecap="square" />}
            {kind === 'review' && <circle cx={x + 36} cy={y + 19} r="2.3" fill="#edfffc" />}
            {cell === 2 && <rect className={styles.evidenceMarker} x={x + 4} y={y + 4}
              width="36" height="20" rx="3" fill="none" stroke="#b4fff1" strokeWidth="1.5" />}
          </g>
        );
      })}
    </svg>
  );

  return (
    <svg viewBox="0 0 260 280" fill="none" aria-hidden="true">
      <ArtDefinitions id={id} />
      <Brackets x={8} y={2} width={244} height={276} />
      <ellipse cx="130" cy="194" rx="119" ry="62" fill={'url(#' + id + '-halo)'} />
      <g className={styles.emissionPlatform} strokeLinejoin="round">
        <path d="M7 231 123 162 257 189 140 259Z"
          fill="#10cbbb" fillOpacity=".035" stroke="#54d9cd" strokeWidth="1.2" opacity=".56" />
        <path d="M3 245 123 174 257 201 137 271Z"
          fill="#20bcaf" fillOpacity=".09" stroke="#73eadc" strokeWidth="1.9" />
        <path d="M3 245v7l134 26v-7Z"
          fill="#0f7773" fillOpacity=".22" stroke="#68dcd1" strokeWidth="1.4" />
        <path d="M137 271 257 201v7l-120 70Z"
          fill="#09706d" fillOpacity=".26" stroke="#7ceadd" strokeWidth="1.4" />
        <path d="M26 240 124 182 235 205 137 263Z"
          stroke="#7fe9de" strokeWidth="1" opacity=".7" />
        <path d="M46 233 124 189 215 207 136 255Z"
          stroke="#69d6cb" strokeWidth=".9" opacity=".55" />
        <path d="M17 255 130 277M145 273 246 213"
          stroke="#a3fff0" strokeWidth="1.4" opacity=".62" />
      </g>
      {[
        { order: 2, title: 'CÉDULA' },
        { order: 1, title: 'RESOLUCIÓN' },
        { order: 0, title: 'INFORME' },
      ].map(({ order, title }) => (
    <g key={order} transform={`translate(${16 + order * 54} ${75 - order * 36}) skewY(12)`}>
          <g className={styles.documentSheet} style={{ '--sheet-delay': `${order * 110}ms` }}>
            <rect x="0" y="0" width="116" height="172" rx="4" fill="#003d3b" />
            <rect x="0" y="0" width="116" height="172" rx="4" fill={glass} stroke={edge} strokeWidth="2.1" />
            <rect x="4" y="4" width="108" height="164" rx="2" stroke="#91e9df" strokeOpacity=".18" />
            <rect x="5" y="5" width="106" height="38" rx="2" fill="#003734" fillOpacity=".55" />
            <text x="9" y="31" fill="#e6fffb" fontSize="14.5" fontWeight="700" fontFamily="Arial, Helvetica, sans-serif">{title}</text>
            {order === 0 && <path d="M15 49h13m-13 5h20" stroke="#c4f1ea" strokeWidth="2" />}
            {order === 1 && <path d="m15 50 4 4 8-9m6 9h10" stroke="#c4f1ea" strokeWidth="2" fill="none" />}
            {order === 2 && <path d="M15 47h22v12H15zm0 0 11 8 11-8" stroke="#c4f1ea" strokeWidth="1.7" fill="none" />}
            <path className={styles.evidenceMarker} d="M14 64h84" stroke="#b4fff1" strokeWidth="2.2" />
            <g stroke="#a1e4dc" strokeWidth="3.8" opacity=".62">
              <path d="M15 66h81M15 78h81M15 90h81M15 102h67M15 114h67M61 146h34" />
            </g>
          </g>
        </g>
      ))}
    </svg>
  );
}

function FrameArtwork() {
  return (
    <svg className={styles.frame} viewBox="0 0 936 550" fill="none" preserveAspectRatio="none" aria-hidden="true">
      <rect x=".7" y=".7" width="934.6" height="548.6" rx="21" stroke="#67dbd0" strokeOpacity=".8" strokeWidth="1.3" />
      <rect x="4" y="4" width="928" height="542" rx="18" stroke="#226964" strokeOpacity=".26" />
      <Brackets x={20} y={19} width={895} height={510} length={21} />
      <path d="m57 51 5 5h230l9-10M22 512h250M663 512h249" stroke="#8ce3d9" strokeOpacity=".58" />
      <g stroke="#a0f4e7" strokeOpacity=".56">
        {Array.from({ length: 11 }, (_, i) => (
          <path key={i} d={`M${40 + i * 11} 529v${i % 2 ? -5 : -10}M${765 + i * 11} 529v${i % 2 ? -5 : -10}`} />
        ))}
      </g>
    </svg>
  );
}

const STAGE_DURATION = 2000;
const TRANSFER_DURATION = 1000;
const CYCLE = STEPS.length * STAGE_DURATION + (STEPS.length - 1) * TRANSFER_DURATION;
// Each conduit begins only after its source has finished and ends where the next stage starts.
const STAGE_WINDOWS = STEPS.map((_, index) => {
  const start = index * (STAGE_DURATION + TRANSFER_DURATION);
  return { start, end: start + STAGE_DURATION };
});
const EMISSION_CLOSING_START = STAGE_WINDOWS[3].start + 1100;
const TRANSFERS = STAGE_WINDOWS.slice(0, -1).map((stage, index) => ({
  start: stage.end,
  end: STAGE_WINDOWS[index + 1].start,
}));
const RADAR_START = STAGE_WINDOWS[1].start;
const RADAR_PASS = 900;
const ORIGIN_UPLOAD_COMPLETE = 1780;
const FIELD_STAGGER = 150;
const FIELD_REVEAL = 180;
const PACKET_DOCUMENT_REVEAL = 360;
const SHEET_STAGGER = 400;
const SHEET_REVEAL = 240;
// Kenney samples are CC0; the HUD cues are original WAVs generated in scripts/.
const SOUND_BASE = '/sounds/';
const SOUND_ACTIVATE_CUE = { file: 'kenney/select_001.ogg', volume: .18 };
const SOUND_CUES = [
  { at: STAGE_WINDOWS[0].start, file: 'kenney/open_001.ogg', volume: .42 },
  { at: ORIGIN_UPLOAD_COMPLETE, file: 'hud/upload-complete.wav', volume: .32 },
  { at: TRANSFERS[0].start + 80, file: 'hud/conductor-1.wav', volume: .38 },
  { at: RADAR_START + 80, file: 'hud/radar-scan.wav', volume: .36 },
  { at: RADAR_START + RADAR_PASS + 80, file: 'hud/radar-scan.wav', volume: .36 },
  { at: TRANSFERS[1].start + 80, file: 'hud/conductor-2.wav', volume: .38 },
  ...Array.from({ length: 12 }, (_, index) => ({
    at: STAGE_WINDOWS[2].start + index * FIELD_STAGGER + FIELD_REVEAL / 3,
    file: index === 11 ? 'hud/field-complete.wav' : `hud/field-fill-${index % 3 + 1}.wav`,
    volume: index === 11 ? .23 : .2,
  })),
  { at: TRANSFERS[2].start + 80, file: 'hud/conductor-3.wav', volume: .38 },
  { at: STAGE_WINDOWS[3].start + SHEET_REVEAL / 2, file: 'kenney/confirmation_001.ogg', volume: .42, allowOverlap: true },
  { at: STAGE_WINDOWS[3].start + SHEET_STAGGER + SHEET_REVEAL / 2, file: 'kenney/confirmation_001.ogg', volume: .42, allowOverlap: true },
  { at: STAGE_WINDOWS[3].start + SHEET_STAGGER * 2 + SHEET_REVEAL / 2, file: 'kenney/confirmation_001.ogg', volume: .42, allowOverlap: true },
];
function cueIndexAt(time) {
  return SOUND_CUES.reduce((active, cue, index) => time >= cue.at ? index : active, -1);
}

function PacketGlyph({ type }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {type === 0 && <><path d="M6 2.8h8l4 4V21H6zM14 2.8v4h4M9 11h6M9 14h6M9 17h4" /></>}
      {type === 1 && <><path d="M3.5 7V4.5H7M17 4.5h3.5V7M3.5 17v2.5H7M17 19.5h3.5V17M7 9h10M7 12h7M7 15h10" /></>}
      {type === 2 && <><rect x="3.5" y="4" width="17" height="16" rx="2" /><path d="M7 9h5M7 13h4m3 1 2 2 3-4" /></>}
      {type === 3 && <><path d="M6 2.8h8l4 4V21H6zM14 2.8v4h4M9 12h6M9 15h6M9 18h4" /></>}
    </svg>
  );
}

function pathBetween(stages, index, mobile) {
  const source = stages[index];
  const target = stages[index + 1];
  if (!source || !target) return '';
  if (mobile && index === 1) {
    const sx = source.x + source.w * .5;
    const sy = source.y + source.h - 6;
    const tx = target.x + target.w * .5;
    const ty = target.y + 6;
    const middle = (sy + ty) / 2;
    return `M${sx} ${sy} V${middle - 5} Q${sx} ${middle} ${sx - 6} ${middle} H${tx + 6} Q${tx} ${middle} ${tx} ${middle + 5} V${ty}`;
  }
  const y = mobile ? source.y + source.h * .7 : source.y + source.h * .76;
  const endY = mobile ? target.y + target.h * .7 : target.y + target.h * .76;
  const sx = source.x + source.w * .83;
  const tx = target.x + target.w * .12;
  return `M${sx} ${y} C${sx + (tx - sx) * .35} ${y} ${tx - (tx - sx) * .35} ${endY} ${tx} ${endY}`;
}

function packetFrames(paths) {
  const frames = [{ offset: 0, transform: 'translate(-24px, -24px)', opacity: 0 }];
  paths.forEach((path, index) => {
    const length = path.getTotalLength();
    const { start, end } = TRANSFERS[index];
    for (let sample = 0; sample <= 12; sample += 1) {
      const point = path.getPointAtLength(length * sample / 12);
      frames.push({
        offset: (start + (end - start) * sample / 12) / CYCLE,
        transform: `translate(${point.x - 16}px, ${point.y - 16}px)`,
        opacity: sample === 0 || sample === 12 ? 0 : 1,
      });
    }
  });
  const last = paths[2].getPointAtLength(paths[2].getTotalLength());
  frames.push({ offset: 1, transform: `translate(${last.x - 16}px, ${last.y - 16}px)`, opacity: 0 });
  return frames;
}

export default function OcrProcessMotion() {
  const containerRef = useRef(null);
  const flowRef = useRef(null);
  const packetRef = useRef(null);
  const progressRef = useRef(null);
  const stagesRef = useRef([]);
  const routesRef = useRef([]);
  const brightRef = useRef([]);
  const animationsRef = useRef([]);
  const prefix = useId().replace(/:/g, '');
  const [inView, setInView] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [step, setStep] = useState(0);
  const stepRef = useRef(0);
  const [activeStage, setActiveStage] = useState(0);
  const activeStageRef = useRef(0);
  const [completedCount, setCompletedCount] = useState(0);
  const completedCountRef = useRef(0);
  const [glyph, setGlyph] = useState(0);
  const glyphRef = useRef(0);
  const [geometry, setGeometry] = useState(null);
  const [hovered, setHovered] = useState(null);
  const [focused, setFocused] = useState(null);
  const [locked, setLocked] = useState(null);
  const [replayingStep, setReplayingStep] = useState(null);
  const elapsedRef = useRef(0);
  const audioContextRef = useRef(null);
  const soundBuffersRef = useRef(new Map());
  const activeSoundsRef = useRef(new Set());
  const soundGenerationRef = useRef(0);
  const soundCueRef = useRef(-1);
  const soundEnabledRef = useRef(false);
  const soundBlockedRef = useRef(false);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [soundBlocked, setSoundBlocked] = useState(false);
  const reducedMotion = useSyncExternalStore(subscribeMotion, getReducedMotion, () => false);
  const preview = hovered ?? focused;
  const detailStep = locked ?? preview;
  const spotlight = locked ?? focused ?? (reducedMotion ? null : activeStage);
  const inspecting = focused !== null || (locked !== null && replayingStep === null);
  const animating = inView && playing && !reducedMotion && !inspecting;
  const actionText = detailStep !== null ? STEPS[detailStep].detail : reducedMotion
    ? 'Selecciona una etapa para explorar esta demostración.'
    : activeStage >= 0 ? STEP_ACTIONS[activeStage] : TRANSFER_ACTIONS[step];

  const stopSound = useCallback(() => {
    soundGenerationRef.current += 1;
    for (const source of activeSoundsRef.current) {
      try { source.stop(); } catch { /* Already finished. */ }
    }
    activeSoundsRef.current.clear();
  }, []);
  const loadSound = useCallback((file) => {
    let pending = soundBuffersRef.current.get(file);
    if (!pending) {
      const context = audioContextRef.current;
      pending = fetch(SOUND_BASE + file)
        .then((response) => {
          if (!response.ok) throw new Error(`No se pudo cargar el sonido: ${file}`);
          return response.arrayBuffer();
        })
        .then((data) => context.decodeAudioData(data))
        .catch((error) => {
          soundBuffersRef.current.delete(file);
          throw error;
        });
      soundBuffersRef.current.set(file, pending);
    }
    return pending;
  }, []);
  const playSoundCue = useCallback((index, cue = SOUND_CUES[index]) => {
    const context = audioContextRef.current;
    if (!cue || !context || !soundEnabledRef.current || soundBlockedRef.current) return;
    // The three document confirmations may overlap; other cues replace the previous one.
    if (!cue.allowOverlap) stopSound();
    const generation = soundGenerationRef.current;
    loadSound(cue.file).then(async (buffer) => {
      if (generation !== soundGenerationRef.current || !soundEnabledRef.current) return;
      if (context.state !== 'running') await context.resume();
      if (generation !== soundGenerationRef.current || !soundEnabledRef.current) return;
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      gain.gain.value = cue.volume;
      source.connect(gain);
      gain.connect(context.destination);
      source.onended = () => {
        activeSoundsRef.current.delete(source);
        source.disconnect();
        gain.disconnect();
      };
      activeSoundsRef.current.add(source);
      source.start();
    }).catch((error) => {
      if (generation !== soundGenerationRef.current || !soundEnabledRef.current) return;
      if (error.name === 'NotAllowedError') {
        soundBlockedRef.current = true;
        soundEnabledRef.current = false;
        stopSound();
        setSoundBlocked(true);
        setSoundEnabled(false);
      } else {
        console.warn('No se pudo reproducir un sonido del recorrido documental.', error);
      }
    });
  }, [loadSound, stopSound]);
  useEffect(() => () => {
    soundEnabledRef.current = false;
    stopSound();
    soundBuffersRef.current.clear();
    const context = audioContextRef.current;
    audioContextRef.current = null;
    if (context) void context.close();
  }, [stopSound]);
  useEffect(() => { if (!animating) stopSound(); }, [animating, stopSound]);

  useEffect(() => {
    let visible = false;
    const sync = () => setInView(visible && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= .25;
      sync();
    }, { threshold: .25 });
    if (containerRef.current) observer.observe(containerRef.current);
    document.addEventListener('visibilitychange', sync);
    return () => {
      observer.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  useEffect(() => {
    const flow = flowRef.current;
    if (!flow) return;
    const measure = () => {
      const bounds = flow.getBoundingClientRect();
      if (!bounds.width || !bounds.height || stagesRef.current.some((stage) => !stage)) return;
      const stages = stagesRef.current.map((stage) => {
        const rect = stage.getBoundingClientRect();
        return { x: rect.left - bounds.left, y: rect.top - bounds.top, w: rect.width, h: rect.height };
      });
      const mobile = window.matchMedia('(max-width: 700px)').matches;
      const ends = [1, 2, 3].map((index) => {
        const target = stages[index];
        if (mobile && index === 2) return { x: target.x + target.w * .5, y: target.y + 6, down: true };
        return { x: target.x + target.w * .12,
          y: target.y + target.h * (mobile ? .7 : .76), down: false };
      });
      setGeometry({ width: bounds.width, height: bounds.height,
        paths: [0, 1, 2].map((index) => pathBetween(stages, index, mobile)), ends });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(flow);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    animationsRef.current.forEach((animation) => animation.cancel());
    animationsRef.current = [];
    if (!geometry || reducedMotion || !packetRef.current || routesRef.current.some((path) => !path)) return;
    const cells = [...containerRef.current.querySelectorAll(`.${styles.fieldCell}`)];
    const sheets = [...containerRef.current.querySelectorAll(`.${styles.documentSheet}`)].reverse();
    const emissionPlatform = containerRef.current.querySelector(`.${styles.emissionPlatform}`);
    const paper = containerRef.current.querySelector(`.${styles.paperGroup}`);
    const uploadCloud = containerRef.current.querySelector(`.${styles.uploadCloud}`);
    const scannerRotor = containerRef.current.querySelector(`.${styles.scannerRotor}`);
    const scanBeam = containerRef.current.querySelector(`.${styles.scanBeam}`);
    const arrivalPorts = [...containerRef.current.querySelectorAll(`.${styles.arrivalPort}`)];
    const arrivalHalos = [...containerRef.current.querySelectorAll(`.${styles.arrivalHalo}`)];
    if (arrivalPorts.length !== TRANSFERS.length || arrivalHalos.length !== TRANSFERS.length ||
      !paper || !uploadCloud || !emissionPlatform) return;
    // Fast Refresh can retain DOM nodes while replacing component refs.
    [packetRef.current, paper, uploadCloud, emissionPlatform,
      ...brightRef.current, ...arrivalPorts, ...arrivalHalos,
      scannerRotor, scanBeam, ...cells, ...sheets].forEach((node) => {
      node?.getAnimations().forEach((animation) => animation.cancel());
    });
    const packet = packetRef.current.animate(packetFrames(routesRef.current),
      { duration: CYCLE, iterations: Infinity, easing: 'linear', fill: 'both' });
    const origin = paper.animate([
      { offset: 0, opacity: 1, transform: 'translateY(0) scale(.72)', easing: 'cubic-bezier(0.77, 0, 0.175, 1)' },
      { offset: 1600 / CYCLE, opacity: 1, transform: 'translateY(-48px) scale(.48)' },
      { offset: ORIGIN_UPLOAD_COMPLETE / CYCLE, opacity: 0, transform: 'translateY(-57px) scale(.4)' },
      { offset: (ORIGIN_UPLOAD_COMPLETE + 1) / CYCLE, opacity: 0, transform: 'translateY(0) scale(.72)' },
      { offset: 1950 / CYCLE, opacity: 1, transform: 'translateY(0) scale(.72)' },
      { offset: 1, opacity: 1, transform: 'translateY(0) scale(.72)' },
    ], { duration: CYCLE, iterations: Infinity, easing: 'linear', fill: 'both' });
    const cloud = uploadCloud.animate([
      { offset: 0, opacity: .65, transform: 'scale(1)' },
      { offset: 1600 / CYCLE, opacity: .65, transform: 'scale(1)', easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
      { offset: ORIGIN_UPLOAD_COMPLETE / CYCLE, opacity: 1, transform: 'scale(1.06)' },
      { offset: STAGE_WINDOWS[0].end / CYCLE, opacity: .65, transform: 'scale(1)' },
      { offset: 1, opacity: .65, transform: 'scale(1)' },
    ], { duration: CYCLE, iterations: Infinity, easing: 'linear', fill: 'both' });
    const routes = brightRef.current.map((path, index) => {
      const { start, end } = TRANSFERS[index];
      return path.animate([
        { offset: 0, strokeDashoffset: 100, opacity: 0 },
        { offset: start / CYCLE, strokeDashoffset: 100, opacity: 0 },
        { offset: (start + 80) / CYCLE, strokeDashoffset: 94, opacity: 1 },
        { offset: (end - 90) / CYCLE, strokeDashoffset: 8, opacity: 1 },
        { offset: end / CYCLE, strokeDashoffset: 0, opacity: 0 },
        { offset: 1, strokeDashoffset: 0, opacity: 0 },
      ], { duration: CYCLE, iterations: Infinity, easing: 'linear', fill: 'both' });
    });
    const arrivals = arrivalPorts.flatMap((port, index) => {
      const end = TRANSFERS[index].end;
      const pulse = port.animate([
        { offset: 0, opacity: .7, transform: 'scale(1)' },
        { offset: end / CYCLE, opacity: .7, transform: 'scale(1)' },
        { offset: (end + 80) / CYCLE, opacity: 1, transform: 'scale(1.55)' },
        { offset: (end + 240) / CYCLE, opacity: .7, transform: 'scale(1)' },
        { offset: 1, opacity: .7, transform: 'scale(1)' },
      ], { duration: CYCLE, iterations: Infinity, easing: 'linear', fill: 'both' });
      const halo = arrivalHalos[index].animate([
        { offset: 0, opacity: 0, transform: 'scale(.7)' },
        { offset: end / CYCLE, opacity: 0, transform: 'scale(.7)' },
        { offset: (end + 80) / CYCLE, opacity: .7, transform: 'scale(1)' },
        { offset: (end + 240) / CYCLE, opacity: 0, transform: 'scale(1.3)' },
        { offset: 1, opacity: 0, transform: 'scale(1.3)' },
      ], { duration: CYCLE, iterations: Infinity, easing: 'linear', fill: 'both' });
      return [pulse, halo];
    });
    // The OCR radar uses the packet clock, so its sweep stops on the same frame as the flow.
    const radar = scannerRotor.animate([
      { offset: 0, opacity: .3, transform: 'rotate(0deg)' },
      { offset: RADAR_START / CYCLE, opacity: .3, transform: 'rotate(0deg)' },
      { offset: (RADAR_START + 80) / CYCLE, opacity: .9, transform: 'rotate(50deg)' },
      { offset: (RADAR_START + RADAR_PASS) / CYCLE, opacity: .9, transform: 'rotate(360deg)' },
      { offset: (RADAR_START + RADAR_PASS * 2) / CYCLE, opacity: .9, transform: 'rotate(720deg)' },
      { offset: STAGE_WINDOWS[1].end / CYCLE, opacity: .3, transform: 'rotate(720deg)' },
      { offset: 1, opacity: .3, transform: 'rotate(720deg)' },
    ], { duration: CYCLE, iterations: Infinity, easing: 'linear', fill: 'both' });
    const beam = scanBeam.animate([
      { offset: 0, opacity: 0, transform: 'translateY(-24px)' },
      { offset: RADAR_START / CYCLE, opacity: 0, transform: 'translateY(-24px)' },
      { offset: (RADAR_START + 100) / CYCLE, opacity: .82, transform: 'translateY(-18px)' },
      { offset: (RADAR_START + RADAR_PASS - 100) / CYCLE, opacity: .82, transform: 'translateY(18px)' },
      { offset: (RADAR_START + RADAR_PASS) / CYCLE, opacity: 0, transform: 'translateY(24px)' },
      { offset: (RADAR_START + RADAR_PASS + 1) / CYCLE, opacity: 0, transform: 'translateY(-24px)' },
      { offset: (RADAR_START + RADAR_PASS + 100) / CYCLE, opacity: .82, transform: 'translateY(-18px)' },
      { offset: (RADAR_START + RADAR_PASS * 2 - 100) / CYCLE, opacity: .82, transform: 'translateY(18px)' },
      { offset: (RADAR_START + RADAR_PASS * 2) / CYCLE, opacity: 0, transform: 'translateY(24px)' },
      { offset: 1, opacity: 0, transform: 'translateY(24px)' },
    ], { duration: CYCLE, iterations: Infinity, easing: 'linear', fill: 'both' });
    const cellAnimations = cells.map((cell, index) => {
      const start = STAGE_WINDOWS[2].start + index * FIELD_STAGGER;
      return cell.animate([
        { offset: 0, opacity: .22 },
        { offset: start / CYCLE, opacity: .22 },
        { offset: (start + FIELD_REVEAL) / CYCLE, opacity: 1 },
        { offset: 1, opacity: 1 },
      ], { duration: CYCLE, iterations: Infinity, fill: 'both' });
    });
    const sheetAnimations = sheets.map((sheet, index) => {
      const start = STAGE_WINDOWS[3].start + index * SHEET_STAGGER;
      const closeStart = EMISSION_CLOSING_START + index * 80;
      return sheet.animate([
        { offset: 0, opacity: 0, transform: 'translateY(5px)' },
        { offset: start / CYCLE, opacity: 0, transform: 'translateY(5px)' },
        { offset: (start + SHEET_REVEAL) / CYCLE, opacity: 1, transform: 'translateY(0)' },
        { offset: closeStart / CYCLE, opacity: 1, transform: 'translateY(0)', easing: 'cubic-bezier(0.77, 0, 0.175, 1)' },
        { offset: (closeStart + 280) / CYCLE, opacity: 1, transform: 'translateY(-5px)', easing: 'cubic-bezier(0.77, 0, 0.175, 1)' },
        { offset: (closeStart + 650) / CYCLE, opacity: 1, transform: 'translateY(0)' },
        { offset: 1, opacity: 1, transform: 'translateY(0)' },
      ], { duration: CYCLE, iterations: Infinity, fill: 'both' });
    });
    const platformAnimation = emissionPlatform.animate([
      { offset: 0, opacity: .72 },
      { offset: EMISSION_CLOSING_START / CYCLE, opacity: .72 },
      { offset: (EMISSION_CLOSING_START + 450) / CYCLE, opacity: 1 },
      { offset: 1, opacity: .72 },
    ], { duration: CYCLE, iterations: Infinity, fill: 'both' });
    const animations = [packet, origin, cloud,
      ...routes, ...arrivals, radar, beam, ...cellAnimations, ...sheetAnimations, platformAnimation];
    animations.forEach((animation) => { animation.pause(); animation.currentTime = elapsedRef.current; });
    animationsRef.current = animations;
    return () => {
      elapsedRef.current = packet.currentTime % CYCLE || 0;
      animations.forEach((animation) => animation.cancel());
      if (animationsRef.current === animations) animationsRef.current = [];
    };
  }, [geometry, reducedMotion]);

  useEffect(() => {
    const animations = animationsRef.current;
    if (!animations.length) return;
    if (!animating) {
      animations.forEach((animation) => animation.pause());
      elapsedRef.current = animations[0].currentTime % CYCLE || 0;
      return;
    }
    animations.forEach((animation) => animation.play());
    let aligned = false;
    let frame;
    const follow = () => {
      if (!aligned && animations.every((animation) => Number.isFinite(animation.startTime))) {
        const startTime = animations[0].startTime;
        animations.slice(1).forEach((animation) => { animation.startTime = startTime; });
        aligned = true;
      }
      const rawTime = animations[0].currentTime || 0;
      if (replayingStep !== null && rawTime >= STAGE_WINDOWS[replayingStep].end) {
        const end = STAGE_WINDOWS[replayingStep].end - 1;
        animations.forEach((animation) => { animation.pause(); animation.currentTime = end; });
        elapsedRef.current = end;
        if (progressRef.current) progressRef.current.style.transform = `scaleX(${end / CYCLE})`;
        setReplayingStep(null);
        setPlaying(false);
        return;
      }
      const time = rawTime % CYCLE;
      elapsedRef.current = time;
      if (progressRef.current) progressRef.current.style.transform = `scaleX(${time / CYCLE})`;
      // All animations share the packet clock; only labels and audio need this frame.
      const reached = TRANSFERS.reduce((count, transfer) => count + Number(time >= transfer.end), 0);
      const currentStage = STAGE_WINDOWS.findIndex(({ start, end }) => time >= start && time < end);
      const completed = STAGE_WINDOWS.reduce((count, window) => count + Number(time >= window.end), 0);
      if (activeStageRef.current !== currentStage) {
        activeStageRef.current = currentStage;
        setActiveStage(currentStage);
      }
      if (completedCountRef.current !== completed) {
        completedCountRef.current = completed;
        setCompletedCount(completed);
      }
      if (stepRef.current !== reached) {
        stepRef.current = reached;
        setStep(reached);
      }
      const nextGlyph = time >= TRANSFERS[2].end - PACKET_DOCUMENT_REVEAL &&
        time < TRANSFERS[2].end ? 3 : reached;
      if (glyphRef.current !== nextGlyph) {
        glyphRef.current = nextGlyph;
        setGlyph(nextGlyph);
      }
      const cueIndex = cueIndexAt(time);
      if (soundCueRef.current !== cueIndex) {
        soundCueRef.current = cueIndex;
        playSoundCue(cueIndex);
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => {
      cancelAnimationFrame(frame);
      animations.forEach((animation) => animation.pause());
      elapsedRef.current = animations[0].currentTime % CYCLE || 0;
    };
  }, [animating, geometry, reducedMotion, playSoundCue, replayingStep]);

  const resume = () => {
    animationsRef.current.forEach((animation) => { animation.currentTime = 0; });
    elapsedRef.current = 0;
    soundCueRef.current = -1;
    stopSound();
    activeStageRef.current = 0;
    setActiveStage(0);
    completedCountRef.current = 0;
    setCompletedCount(0);
    stepRef.current = 0;
    setStep(0);
    glyphRef.current = 0;
    setGlyph(0);
    if (progressRef.current) progressRef.current.style.transform = 'scaleX(0)';
    setReplayingStep(null);
    setLocked(null);
    setHovered(null);
    setFocused(null);
    setPlaying(true);
  };
  const replayStage = (index) => {
    const start = STAGE_WINDOWS[index].start;
    animationsRef.current.forEach((animation) => { animation.pause(); animation.currentTime = start; });
    elapsedRef.current = start;
    soundCueRef.current = cueIndexAt(start - 1);
    stopSound();
    activeStageRef.current = index;
    setActiveStage(index);
    completedCountRef.current = index;
    setCompletedCount(index);
    stepRef.current = index;
    setStep(index);
    glyphRef.current = index;
    setGlyph(index);
    if (progressRef.current) progressRef.current.style.transform = `scaleX(${start / CYCLE})`;
    setReplayingStep(index);
    setPlaying(true);
  };
  const togglePlayback = () => {
    if (inspecting) resume();
    else setPlaying((current) => !current);
  };
  const toggleSound = () => {
    if (soundEnabled && !soundBlocked) {
      soundEnabledRef.current = false;
      setSoundEnabled(false);
      stopSound();
      return;
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      soundBlockedRef.current = true;
      setSoundBlocked(true);
      return;
    }
    let context = audioContextRef.current;
    if (!context) {
      try { context = new AudioContextClass(); }
      catch (error) {
        soundBlockedRef.current = true;
        setSoundBlocked(true);
        console.warn('No se pudo iniciar el audio del recorrido documental.', error);
        return;
      }
      audioContextRef.current = context;
    }
    soundEnabledRef.current = true;
    soundBlockedRef.current = false;
    setSoundEnabled(true);
    setSoundBlocked(false);
    soundCueRef.current = cueIndexAt(elapsedRef.current);
    // Resume inside the user gesture; the running context remains available on later loops.
    context.resume().then(() => {
      if (!soundEnabledRef.current) return;
      for (const file of new Set([...SOUND_CUES.map((cue) => cue.file), SOUND_ACTIVATE_CUE.file])) {
        void loadSound(file).catch((error) =>
          console.warn('No se pudo precargar un sonido del recorrido documental.', error));
      }
      playSoundCue(-1, SOUND_ACTIVATE_CUE);
    }).catch((error) => {
      soundBlockedRef.current = true;
      soundEnabledRef.current = false;
      setSoundBlocked(true);
      setSoundEnabled(false);
      console.warn('El navegador bloque� el audio del recorrido documental.', error);
    });
  };
  const playbackLabel = !playing || inspecting ? 'Reproducir' : 'Pausar';

  return (
    <section ref={containerRef} className={styles.motion}
      aria-label="Recorrido documental ilustrativo de E-PASE"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          resume();
        }
      }}>
      <div className={styles.hud} data-animating={animating} data-reduced={reducedMotion} data-inspecting={inspecting}>
        <FrameArtwork />
        <div className={styles.header}>
          <span>RECORRIDO DOCUMENTAL</span>
          <span className={styles.stageCount}><i aria-hidden="true" /><span>04 ETAPAS</span></span>
        </div>
        <div className={styles.progressTrack} aria-hidden="true">
          <span ref={progressRef} className={styles.progressFill} />
          {TRANSFERS.flatMap((transfer) => [transfer.start, transfer.end]).map((boundary) =>
            <span key={boundary} className={styles.progressTick} style={{ left: `${boundary / CYCLE * 100}%` }} />)}
        </div>
        <div className={styles.flow} ref={flowRef}>
          {geometry && <svg className={styles.conduits} viewBox={`0 0 ${geometry.width} ${geometry.height}`}
            preserveAspectRatio="none" fill="none" aria-hidden="true">
            {geometry.paths.map((d, index) => (
              <g key={index} data-selected={locked === index + 1 || focused === index + 1}>
                <path ref={(node) => { routesRef.current[index] = node; }} d={d} className={styles.routeRail} />
                <path ref={(node) => { brightRef.current[index] = node; }} d={d} pathLength="100" className={styles.routeFill} />
                <circle className={styles.arrivalHalo} cx={geometry.ends[index].x} cy={geometry.ends[index].y} r="8" />
                <circle className={styles.arrivalPort} cx={geometry.ends[index].x} cy={geometry.ends[index].y} r="2.6" />
                <path className={styles.routeHead} d={geometry.ends[index].down
                  ? `M${geometry.ends[index].x - 5} ${geometry.ends[index].y - 6}l5 6 5-6`
                  : `M${geometry.ends[index].x - 6} ${geometry.ends[index].y - 5}l6 5-6 5`} />
              </g>
            ))}
          </svg>}
          <span ref={packetRef} className={styles.packet} data-visible={Boolean(geometry) && !reducedMotion && !inspecting}
            data-glyph={glyph} aria-hidden="true">
            {[0, 1, 2, 3].map((type) => <span key={type} className={styles.packetIcon} data-type={type}><PacketGlyph type={type} /></span>)}
          </span>
          {STEPS.map((item, index) => (<div className={styles.flowItem} key={item.phase}>
            <button type="button" className={styles.stage} data-stage={index}
              ref={(node) => { stagesRef.current[index] = node; }}
              data-active={spotlight === index} data-complete={!reducedMotion && completedCount > index}
              aria-pressed={locked === index}
              aria-label={`Etapa ${index + 1}: ${item.title}. ${item.caption}. ${item.detail}`}
              onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHovered(index); }}
              onPointerLeave={() => setHovered(null)}
              onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) setFocused(index); }}
              onBlur={() => setFocused(null)}
              onClick={() => { if (locked === index) resume(); else { setReplayingStep(null); setLocked(index); } }}>
              <span className={styles.completedMark} aria-hidden="true">✓</span>
              <span className={styles.stageHeading}>
                <span className={styles.stageNumber}>{String(index + 1).padStart(2, '0')}</span>
                <span>{item.phase}</span>
              </span>
              <strong className={styles.stageTitle}>{item.title}</strong>
              <span className={styles.stageCaption}>
                {item.caption}
              </span>
              <span className={styles.visual}>
                <span className={styles.artCanvas}>
                  <StageArtwork index={index} prefix={prefix} />
                  {index === 2 && <span className={styles.matrixLabel} aria-hidden="true">FICHA · 12 CAMPOS</span>}
                </span>
              </span>
            </button>
          </div>))}
        </div>
        <p className={styles.footer}>DE LA EVIDENCIA AL DOCUMENTO VIGENTE</p>
      </div>
      <div className={styles.controls}>
        <p className={styles.explanation} aria-live="off">
          <span className={styles.actionText}>{actionText}</span>
          <span className={styles.demoNote}>Demostración del flujo documental · Sin datos reales</span>
        </p>
        {locked !== null && !reducedMotion && <button type="button" className={`${styles.playback} ${styles.replayStep}`}
          onClick={() => replayStage(locked)} aria-label={`Repetir animación de la etapa ${locked + 1}: ${STEPS[locked].title}`}>
          <span className={styles.replayFull}>Repetir etapa</span>
          <span className={styles.replayShort}>Repetir</span>
          {String(locked + 1).padStart(2, '0')}
        </button>}
        <button type="button" className={`${styles.playback} ${styles.soundToggle}`}
          onClick={toggleSound} disabled={reducedMotion} data-blocked={soundBlocked}
          data-enabled={soundEnabled && !soundBlocked}
          aria-pressed={!reducedMotion && soundEnabled && !soundBlocked}
          aria-label={reducedMotion ? 'Sin sonido por movimiento reducido' :
            soundBlocked ? 'Reintentar sonido del recorrido' :
              soundEnabled ? 'Silenciar recorrido' : 'Activar sonido del recorrido'}>
          <svg viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.6"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 8h3l4-3v12l-4-3H3z" />
            {soundEnabled && !soundBlocked && !reducedMotion
              ? <path d="M13 8a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10" />
              : <path d="m13 8 5 6m0-6-5 6" />}
          </svg>
          {reducedMotion ? 'Sin sonido' : soundEnabled && !soundBlocked ? 'Silenciar' :
            soundBlocked ? 'Reintentar sonido' : 'Activar sonido'}
        </button>
        <button type="button" className={styles.playback} onClick={togglePlayback}
          disabled={reducedMotion} aria-label={reducedMotion ? 'Movimiento reducido: diagrama estático' : playbackLabel + ' recorrido'}>
          {reducedMotion ? <span aria-hidden="true">−</span> :
            <span className={playbackLabel === 'Pausar' ? styles.pauseGlyph : styles.playGlyph} aria-hidden="true" />}
          {reducedMotion ? 'Vista estática' : playbackLabel}
        </button>
      </div>
    </section>
  );
}
