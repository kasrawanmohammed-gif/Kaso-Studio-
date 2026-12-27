export type AssetCategory = 'raw_videos' | 'fonts' | 'references' | 'audio' | 'brief' | 'other';

export type TextDirection = 'ltr' | 'rtl' | 'auto';

export type EasingCurve =
  | 'cubic-out'
  | 'cubic-in-out'
  | 'expo-out'
  | 'spring-snappy'
  | 'linear';

export type TransitionType =
  | 'cut'
  | 'cross-dissolve'
  | 'whip-pan'
  | 'dip-to-black'
  | 'zoom-blur'
  | 'match-cut';

export type MotionLayerType =
  | 'kinetic-title'
  | 'lower-third'
  | 'callout'
  | 'mask-reveal'
  | 'caption';

export type AspectRatioPreset = '16:9' | '9:16' | '1:1';
export type ResolutionPreset = '1080p' | '4k' | '720p';

export interface VideoAsset {
  id: string;
  name: string;
  relativePath: string;
  url: string;
  thumbnailUrl: string;
  mimeType: string;
  isImageProxy: boolean; // True for sample stills or image clips treated as video plates
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sizeBytes: number;
  notes?: string;
  hasAudio?: boolean;
  cropRect?: { x: number; y: number; w: number; h: number };
}

export interface FontAsset {
  id: string;
  name: string;
  relativePath: string;
  familyName: string;
  format: 'ttf' | 'otf' | 'woff2' | 'google';
  supportsRtl: boolean;
  url?: string;
  sizeBytes: number;
  loaded: boolean;
}

export interface ReferenceAsset {
  id: string;
  name: string;
  relativePath: string;
  url: string;
  mimeType: string;
  width: number;
  height: number;
  palette: string[]; // Extracted hex colors
  lightingMood: string;
  typographyVibe: string;
  sizeBytes: number;
}

export interface AudioAsset {
  id: string;
  name: string;
  relativePath: string;
  url: string;
  durationSec: number;
  bpm: number;
  sizeBytes: number;
  waveformPeaks: number[];
}

export interface BriefAsset {
  filename: string;
  relativePath: string;
  content: string;
}

export interface ProjectAssets {
  projectName: string;
  rawVideos: VideoAsset[];
  fonts: FontAsset[];
  references: ReferenceAsset[];
  audio: AudioAsset[];
  brief: BriefAsset;
}

export interface CameraMotion {
  panXStart: number; // -0.15 to 0.15
  panYStart: number;
  panXEnd: number;
  panYEnd: number;
  zoomStart: number; // 1.0 to 1.35
  zoomEnd: number;
  easing: EasingCurve;
}

export interface Shot {
  id: string;
  index: number;
  label: string;
  clipId: string;
  timelineStartSec: number;
  durationSec: number;
  sourceInSec: number;
  sourceOutSec: number;
  pacing: 'slow-build' | 'steady' | 'energetic' | 'staccato' | 'hold';
  transitionIn: TransitionType;
  transitionDurationSec: number;
  camera: CameraMotion;
  directorNote: string;
  colorNodeId: string;
  stageStyle?: 'full-bleed' | 'editorial-dark' | 'editorial-cream';
  eyebrowLabel?: string;
  eyebrowRtl?: string;
}

export interface MotionLayer {
  id: string;
  shotId: string;
  type: MotionLayerType;
  startSec: number;
  durationSec: number;
  text: string;
  subtext?: string;
  direction: TextDirection;
  fontFamily: string;
  fontWeight: 400 | 600 | 700;
  fontSizeRatio: number; // Relative to canvas height, e.g. 0.08
  textColor: string;
  accentColor: string;
  positionX: number; // 0 to 1 normalized
  positionY: number; // 0 to 1 normalized
  alignment: 'left' | 'center' | 'right';
  maskStyle: 'wipe-up' | 'wipe-rtl' | 'fade-scale' | 'clip-box' | 'none';
  easing: EasingCurve;
  enterSec: number;
  exitSec: number;
  backdropOpacity: number;
  words?: Array<{ text: string; startSec: number; endSec: number }>;
  captionTheme?: 'obsidian-red' | 'cream-red' | 'amber-cinema';
  englishSubtext?: string;
}

export interface ColorGradeNode {
  id: string;
  name: string;
  referenceId?: string;
  lutPreset: 'vision3-500t' | 'desert-ochre' | 'cobalt-dusk' | 'neutral-log' | 'high-contrast-mono';
  exposure: number; // -1.0 to 1.0
  contrast: number; // 0.6 to 1.6
  saturation: number; // 0.0 to 1.8
  temperature: number; // -1.0 cool to 1.0 warm
  tint: number; // -1.0 green to 1.0 magenta
  shadowsHex: string;
  highlightsHex: string;
  filmGrain: number; // 0.0 to 1.0
  vignette: number; // 0.0 to 1.0
  halation: number; // 0.0 to 1.0
}

export interface BeatMarker {
  timeSec: number;
  label: string;
  kind: 'cut' | 'beat' | 'hit' | 'vo-duck';
}

export interface AudioMixPlan {
  trackId?: string;
  masterGainDb: number;
  musicBpm: number;
  duckingWindows: Array<{
    startSec: number;
    endSec: number;
    gainDb: number;
    reason: string;
  }>;
  syncNotes: string;
}

export interface EditDecisionList {
  version: '1.0';
  projectTitle: string;
  summary: string;
  aspectRatio: AspectRatioPreset;
  fps: number;
  totalDurationSec: number;
  targetMood: string;
  globalPalette: string[];
  beatMarkers: BeatMarker[];
  shots: Shot[];
  motionLayers: MotionLayer[];
  colorNodes: ColorGradeNode[];
  audioMix: AudioMixPlan;
  generatedBy: 'sample' | 'gemini' | 'node-rerun';
  generatedAt: string;
}

export interface ExportSettings {
  mode: 'ffmpeg-server' | 'browser-simulated';
  resolution: ResolutionPreset;
  aspectRatio: AspectRatioPreset;
  fps: 24 | 25 | 30 | 60;
  codec: 'h264' | 'h265';
  crf: number;
  burnInMotion: boolean;
  applyColorGrade: boolean;
  includeAudio: boolean;
}

export interface ExportJobStatus {
  jobId: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  mode: 'ffmpeg-server' | 'browser-simulated';
  progress: number;
  phase: string;
  logs: string[];
  filterComplex: string;
  outputUrl?: string;
  outputSizeBytes?: number;
  error?: string;
  durationSec?: number;
  startedAt: string;
  completedAt?: string;
}

export interface SystemCapabilities {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion: string | null;
  libx264: boolean;
  libass: boolean;
  libfribidi: boolean;
  geminiConfigured: boolean;
  nodeVersion: string;
}

export type WorkspaceTab = 'assets' | 'director' | 'timeline' | 'export';
