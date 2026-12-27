import type { EditDecisionList, ProjectAssets } from '../shared/types.ts';
import clipArtisanHands from '../assets/images/clip_artisan_hands_1798398085460.jpg';
import clipCityDusk from '../assets/images/clip_city_dusk_1798398085965.jpg';
import clipMountainRoad from '../assets/images/clip_mountain_road_1798398085486.jpg';
import clipRoasteryPour from '../assets/images/clip_roastery_pour_1798398085258.jpg';
import refMoodboardEditorial from '../assets/images/ref_moodboard_editorial_1798398086260.jpg';
import refMoodboardNoir from '../assets/images/ref_moodboard_noir_1798398086392.jpg';

function generateWaveform(seed: number, length = 96): number[] {
  const peaks: number[] = [];
  for (let i = 0; i < length; i++) {
    const t = i / length;
    const envelope = Math.sin(t * Math.PI) * 0.65 + 0.35;
    const beatPulse = i % 8 === 0 ? 0.32 : i % 4 === 0 ? 0.16 : 0;
    const wave = Math.abs(Math.sin(i * 0.43 + seed) * Math.cos(i * 0.17 + seed * 0.7));
    peaks.push(Math.min(1, Math.max(0.12, Number(((wave * 0.62 + beatPulse) * envelope).toFixed(2)))));
  }
  return peaks;
}

export const SAMPLE_PROJECT_ASSETS: ProjectAssets = {
  projectName: 'hawler-roastery-brand-film',
  rawVideos: [
    {
      id: 'clip-01',
      name: '01_roastery_pour_4k.mp4',
      relativePath: 'raw_videos/01_roastery_pour_4k.mp4',
      url: clipRoasteryPour,
      thumbnailUrl: clipRoasteryPour,
      mimeType: 'video/mp4',
      isImageProxy: true,
      durationSec: 6.4,
      width: 3840,
      height: 2160,
      fps: 24,
      sizeBytes: 48_240_000,
      notes: 'Close-up pour-over with rising steam and warm tungsten rim light.',
    },
    {
      id: 'clip-02',
      name: '02_zagros_dawn_drone.mp4',
      relativePath: 'raw_videos/02_zagros_dawn_drone.mp4',
      url: clipMountainRoad,
      thumbnailUrl: clipMountainRoad,
      mimeType: 'video/mp4',
      isImageProxy: true,
      durationSec: 8.2,
      width: 3840,
      height: 2160,
      fps: 24,
      sizeBytes: 72_180_000,
      notes: 'Aerial twilight mountain road curving into misty peaks.',
    },
    {
      id: 'clip-03',
      name: '03_artisan_beans_sift.mp4',
      relativePath: 'raw_videos/03_artisan_beans_sift.mp4',
      url: clipArtisanHands,
      thumbnailUrl: clipArtisanHands,
      mimeType: 'video/mp4',
      isImageProxy: true,
      durationSec: 5.6,
      width: 1920,
      height: 1080,
      fps: 25,
      sizeBytes: 31_920_000,
      notes: 'Documentary window-lit shot of roaster sifting freshly roasted beans.',
    },
    {
      id: 'clip-04',
      name: '04_citadel_bluehour.mp4',
      relativePath: 'raw_videos/04_citadel_bluehour.mp4',
      url: clipCityDusk,
      thumbnailUrl: clipCityDusk,
      mimeType: 'video/mp4',
      isImageProxy: true,
      durationSec: 7.0,
      width: 3840,
      height: 2160,
      fps: 24,
      sizeBytes: 64_510_000,
      notes: 'Wide blue-hour architectural silhouette with glowing stone arches.',
    },
  ],
  fonts: [
    {
      id: 'font-01',
      name: 'Vazirmatn-Bold.ttf',
      relativePath: 'fonts/Vazirmatn-Bold.ttf',
      familyName: 'Vazirmatn',
      format: 'google',
      supportsRtl: true,
      sizeBytes: 184_320,
      loaded: true,
    },
    {
      id: 'font-02',
      name: 'PlusJakartaSans-SemiBold.otf',
      relativePath: 'fonts/PlusJakartaSans-SemiBold.otf',
      familyName: 'Plus Jakarta Sans',
      format: 'google',
      supportsRtl: false,
      sizeBytes: 142_640,
      loaded: true,
    },
    {
      id: 'font-03',
      name: 'NotoSansArabic-Regular.ttf',
      relativePath: 'fonts/NotoSansArabic-Regular.ttf',
      familyName: 'Noto Sans Arabic',
      format: 'google',
      supportsRtl: true,
      sizeBytes: 212_980,
      loaded: true,
    },
  ],
  references: [
    {
      id: 'ref-01',
      name: 'ref_01_tungsten_noir.jpg',
      relativePath: 'references/ref_01_tungsten_noir.jpg',
      url: refMoodboardNoir,
      mimeType: 'image/jpeg',
      width: 1200,
      height: 900,
      palette: ['#10191C', '#24353A', '#7A542A', '#C98A3E', '#F0C987'],
      lightingMood: 'Low-key tungsten bulbs with cool teal-slate shadow separation and gentle halation.',
      typographyVibe: 'Editorial grotesk paired with crisp RTL Sorani titles, sparse lower-thirds.',
      sizeBytes: 642_000,
    },
    {
      id: 'ref-02',
      name: 'ref_02_limestone_editorial.jpg',
      relativePath: 'references/ref_02_limestone_editorial.jpg',
      url: refMoodboardEditorial,
      mimeType: 'image/jpeg',
      width: 1200,
      height: 900,
      palette: ['#1B1916', '#5E503D', '#A78A62', '#D4C3A3', '#E7E1D6'],
      lightingMood: 'Hard architectural desert daylight with warm ochre midtones and clean shadow blocks.',
      typographyVibe: 'Minimalist museum-catalog spacing, high contrast, unhurried wipe reveals.',
      sizeBytes: 718_400,
    },
  ],
  audio: [
    {
      id: 'aud-01',
      name: 'oud_ambient_pulse_96bpm.wav',
      relativePath: 'audio/oud_ambient_pulse_96bpm.wav',
      url: '',
      durationSec: 18.0,
      bpm: 96,
      sizeBytes: 5_184_000,
      waveformPeaks: generateWaveform(2.4, 96),
    },
  ],
  brief: {
    filename: 'brief.md',
    relativePath: 'brief.md',
    content: `# Hawler Dawn — 16s Artisan Roastery Film

Create a tactile, cinematic 16-second launch film blending **English** and **Kurdish Sorani (RTL)** motion typography.

## Tone & Pacing
- Open wide over the misty mountain pass at dusk, slow breathing zoom.
- Cut on beat to intimate hands sifting freshly roasted beans, crisp documentary contrast.
- Build into the slow pour-over shot with warm amber halation matching \`ref_01_tungsten_noir.jpg\`.
- Close over the blue-hour stone citadel with a balanced bilingual title lockup.

## Typography
- Primary Kurdish Sorani headlines (RTL): **Vazirmatn** (must shape connected letters cleanly with zero clipping).
- Secondary English captions (LTR): **Plus Jakarta Sans**.

## Color & Finishing
- Deep slate-teal shadows, restrained tungsten amber highlights.
- Subtle 35mm film grain (18%), gentle vignette, and soft bloom on practical lights.
- Duck music bed -8 dB under the key bilingual title reveal.`,
  },
};

export const SAMPLE_EDL: EditDecisionList = {
  version: '1.0',
  projectTitle: 'Hawler Dawn — Artisan Roastery',
  summary:
    'Four-shot 16s launch cut pacing from misty aerial altitude down to tactile roast craft, warm pour-over steam, and blue-hour architectural resolve with RTL Sorani & English typography.',
  aspectRatio: '16:9',
  fps: 24,
  totalDurationSec: 16,
  targetMood: 'Tactile Vision3 500T tungsten amber & cool slate dusk',
  globalPalette: ['#10191C', '#24353A', '#7A542A', '#C98A3E', '#E7E1D6'],
  beatMarkers: [
    { timeSec: 0, label: 'Open', kind: 'beat' },
    { timeSec: 2.5, label: 'RTL Title In', kind: 'vo-duck' },
    { timeSec: 4.0, label: 'Cut 01', kind: 'cut' },
    { timeSec: 7.5, label: 'Beat Hit', kind: 'hit' },
    { timeSec: 8.0, label: 'Cut 02', kind: 'cut' },
    { timeSec: 12.0, label: 'Cut 03', kind: 'cut' },
    { timeSec: 14.5, label: 'Resolve', kind: 'vo-duck' },
  ],
  colorNodes: [
    {
      id: 'grade-01',
      name: 'Node 01 — Dusk Slate',
      referenceId: 'ref-01',
      lutPreset: 'cobalt-dusk',
      exposure: -0.08,
      contrast: 1.14,
      saturation: 0.92,
      temperature: -0.22,
      tint: 0.04,
      shadowsHex: '#0F1E26',
      highlightsHex: '#E5B278',
      filmGrain: 0.16,
      vignette: 0.34,
      halation: 0.18,
    },
    {
      id: 'grade-02',
      name: 'Node 02 — Limestone Ochre',
      referenceId: 'ref-02',
      lutPreset: 'desert-ochre',
      exposure: 0.02,
      contrast: 1.22,
      saturation: 0.88,
      temperature: 0.18,
      tint: 0.02,
      shadowsHex: '#181410',
      highlightsHex: '#DFC59A',
      filmGrain: 0.22,
      vignette: 0.28,
      halation: 0.14,
    },
    {
      id: 'grade-03',
      name: 'Node 03 — Vision3 Tungsten',
      referenceId: 'ref-01',
      lutPreset: 'vision3-500t',
      exposure: -0.04,
      contrast: 1.25,
      saturation: 1.06,
      temperature: 0.28,
      tint: -0.02,
      shadowsHex: '#101B1E',
      highlightsHex: '#F0BC6E',
      filmGrain: 0.2,
      vignette: 0.42,
      halation: 0.38,
    },
  ],
  shots: [
    {
      id: 'shot-01',
      index: 0,
      label: 'Zagros Dusk Establisher',
      clipId: 'clip-02',
      timelineStartSec: 0,
      durationSec: 4,
      sourceInSec: 0.8,
      sourceOutSec: 4.8,
      pacing: 'slow-build',
      transitionIn: 'dip-to-black',
      transitionDurationSec: 0.6,
      camera: {
        panXStart: -0.02,
        panYStart: 0.01,
        panXEnd: 0.02,
        panYEnd: -0.02,
        zoomStart: 1.04,
        zoomEnd: 1.14,
        easing: 'cubic-out',
      },
      directorNote: 'Establish vast cool horizon before introducing warm RTL opener.',
      colorNodeId: 'grade-01',
    },
    {
      id: 'shot-02',
      index: 1,
      label: 'Roaster Hands Craft',
      clipId: 'clip-03',
      timelineStartSec: 4,
      durationSec: 4,
      sourceInSec: 0.5,
      sourceOutSec: 4.5,
      pacing: 'steady',
      transitionIn: 'match-cut',
      transitionDurationSec: 0.3,
      camera: {
        panXStart: 0.03,
        panYStart: 0.0,
        panXEnd: -0.03,
        panYEnd: 0.0,
        zoomStart: 1.08,
        zoomEnd: 1.02,
        easing: 'expo-out',
      },
      directorNote: 'Cut cleanly on 96 BPM downbeat; lean into tactile roasted bean texture.',
      colorNodeId: 'grade-02',
    },
    {
      id: 'shot-03',
      index: 2,
      label: 'Pour-Over Steam Peak',
      clipId: 'clip-01',
      timelineStartSec: 8,
      durationSec: 4,
      sourceInSec: 1.0,
      sourceOutSec: 5.0,
      pacing: 'energetic',
      transitionIn: 'cross-dissolve',
      transitionDurationSec: 0.45,
      camera: {
        panXStart: 0.0,
        panYStart: 0.03,
        panXEnd: 0.0,
        panYEnd: -0.02,
        zoomStart: 1.02,
        zoomEnd: 1.16,
        easing: 'cubic-in-out',
      },
      directorNote: 'Hero tungsten frame — let amber halation breathe behind steam.',
      colorNodeId: 'grade-03',
    },
    {
      id: 'shot-04',
      index: 3,
      label: 'Citadel Blue-Hour Resolve',
      clipId: 'clip-04',
      timelineStartSec: 12,
      durationSec: 4,
      sourceInSec: 0.4,
      sourceOutSec: 4.4,
      pacing: 'hold',
      transitionIn: 'cross-dissolve',
      transitionDurationSec: 0.65,
      camera: {
        panXStart: -0.015,
        panYStart: 0.0,
        panXEnd: 0.015,
        panYEnd: 0.0,
        zoomStart: 1.1,
        zoomEnd: 1.03,
        easing: 'cubic-out',
      },
      directorNote: 'Hold wide silhouette for bilingual Kurdish/English end lockup.',
      colorNodeId: 'grade-01',
    },
  ],
  motionLayers: [
    {
      id: 'mfx-01',
      shotId: 'shot-01',
      type: 'kinetic-title',
      startSec: 0.5,
      durationSec: 3.1,
      text: 'بەیانیی هەولێر',
      subtext: 'ORIGIN SERIES · ZAGROS HIGHLANDS',
      direction: 'rtl',
      fontFamily: 'Vazirmatn',
      fontWeight: 700,
      fontSizeRatio: 0.095,
      textColor: '#F5EFE4',
      accentColor: '#E5A43B',
      positionX: 0.5,
      positionY: 0.5,
      alignment: 'center',
      maskStyle: 'wipe-rtl',
      easing: 'expo-out',
      enterSec: 0.55,
      exitSec: 0.45,
      backdropOpacity: 0.28,
    },
    {
      id: 'mfx-02',
      shotId: 'shot-02',
      type: 'lower-third',
      startSec: 4.35,
      durationSec: 3.2,
      text: 'دەستڕەنگینی لە برژاندنی دەنکە قاوە',
      subtext: 'SMALL-BATCH ROAST · 212°C FIRST CRACK',
      direction: 'rtl',
      fontFamily: 'Vazirmatn',
      fontWeight: 600,
      fontSizeRatio: 0.048,
      textColor: '#F0F2F5',
      accentColor: '#E5A43B',
      positionX: 0.92,
      positionY: 0.8,
      alignment: 'right',
      maskStyle: 'wipe-rtl',
      easing: 'cubic-out',
      enterSec: 0.42,
      exitSec: 0.35,
      backdropOpacity: 0.56,
    },
    {
      id: 'mfx-03',
      shotId: 'shot-03',
      type: 'callout',
      startSec: 8.4,
      durationSec: 3.0,
      text: '93°C Slow Extraction',
      subtext: 'پوختەکردن بە هێواشی · 02:45',
      direction: 'ltr',
      fontFamily: 'Plus Jakarta Sans',
      fontWeight: 600,
      fontSizeRatio: 0.042,
      textColor: '#F5EFE4',
      accentColor: '#E5A43B',
      positionX: 0.08,
      positionY: 0.24,
      alignment: 'left',
      maskStyle: 'clip-box',
      easing: 'spring-snappy',
      enterSec: 0.32,
      exitSec: 0.3,
      backdropOpacity: 0.5,
    },
    {
      id: 'mfx-04',
      shotId: 'shot-04',
      type: 'kinetic-title',
      startSec: 12.45,
      durationSec: 3.3,
      text: 'لە دڵی قەڵاوە',
      subtext: 'HAWLER ROASTERY · EST. 2026',
      direction: 'rtl',
      fontFamily: 'Vazirmatn',
      fontWeight: 700,
      fontSizeRatio: 0.088,
      textColor: '#F5EFE4',
      accentColor: '#E5A43B',
      positionX: 0.5,
      positionY: 0.54,
      alignment: 'center',
      maskStyle: 'fade-scale',
      easing: 'cubic-out',
      enterSec: 0.6,
      exitSec: 0.4,
      backdropOpacity: 0.35,
    },
  ],
  audioMix: {
    trackId: 'aud-01',
    masterGainDb: -1.5,
    musicBpm: 96,
    duckingWindows: [
      {
        startSec: 0.5,
        endSec: 3.5,
        gainDb: -7,
        reason: 'Opening RTL title legibility',
      },
      {
        startSec: 12.4,
        endSec: 15.8,
        gainDb: -6,
        reason: 'Closing brand lockup tail',
      },
    ],
    syncNotes: 'Hard cuts align with 96 BPM 4-bar phrases (every 4.0s). Keep soft oud transient ringing through the cross-dissolve into shot 03.',
  },
  generatedBy: 'sample',
  generatedAt: '2026-12-27T11:00:00Z',
};

export function formatTimecode(seconds: number, fps = 24): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * fps);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  if (bytes >= 1_000) return `${Math.round(bytes / 1_000)} KB`;
  return `${bytes} B`;
}

export function detectTextDirection(text: string): 'rtl' | 'ltr' {
  // Detects Arabic, Kurdish Sorani, Persian, Hebrew Unicode blocks
  return /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/.test(text) ? 'rtl' : 'ltr';
}
