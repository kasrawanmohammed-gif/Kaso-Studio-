import {
  ChevronLeft,
  ChevronRight,
  Grid,
  Pause,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AspectRatioPreset,
  ColorGradeNode,
  EasingCurve,
  EditDecisionList,
  MotionLayer,
  ProjectAssets,
  TextDirection,
  TransitionType,
} from '../shared/types.ts';
import { detectTextDirection, formatTimecode } from '../data/sampleProject.ts';
import { getActiveShotAtTime, renderFrameToCanvas, type CropRect } from '../utils/canvasCompositor.ts';
import { safeFetchJson } from '../utils/safeFetchJson.ts';

interface TimelineStudioViewProps {
  assets: ProjectAssets;
  edl: EditDecisionList;
  onEdlChange: (next: EditDecisionList) => void;
}

const SPEED_OPTIONS = [0.5, 1, 1.5] as const;
type PlaybackSpeed = (typeof SPEED_OPTIONS)[number];

function formatShortTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const LUT_PRESETS: Record<ColorGradeNode['lutPreset'], Partial<ColorGradeNode>> = {
  'vision3-500t': { exposure: -0.04, contrast: 1.25, saturation: 1.06, temperature: 0.28, tint: -0.02, shadowsHex: '#101B1E', highlightsHex: '#F0BC6E', filmGrain: 0.2, vignette: 0.42, halation: 0.38 },
  'desert-ochre': { exposure: 0.03, contrast: 1.2, saturation: 0.88, temperature: 0.22, tint: 0.03, shadowsHex: '#1C1610', highlightsHex: '#DFC59A', filmGrain: 0.22, vignette: 0.28, halation: 0.14 },
  'cobalt-dusk': { exposure: -0.08, contrast: 1.15, saturation: 0.92, temperature: -0.24, tint: 0.04, shadowsHex: '#0F1E26', highlightsHex: '#E5B278', filmGrain: 0.16, vignette: 0.34, halation: 0.18 },
  'neutral-log': { exposure: 0.0, contrast: 0.92, saturation: 0.8, temperature: 0.0, tint: 0.0, shadowsHex: '#181B20', highlightsHex: '#E5E7EB', filmGrain: 0.04, vignette: 0.08, halation: 0.04 },
  'high-contrast-mono': { exposure: -0.02, contrast: 1.38, saturation: 0.0, temperature: 0.0, tint: 0.0, shadowsHex: '#0E0E10', highlightsHex: '#F5F5F7', filmGrain: 0.32, vignette: 0.48, halation: 0.12 },
};

export function TimelineStudioView({ assets, edl, onEdlChange }: TimelineStudioViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const videoCacheRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const timelineRef = useRef<HTMLDivElement>(null);
  const isScrubbingRef = useRef(false);
  const wasPlayingBeforeScrubRef = useRef(false);

  const [currentTime, setCurrentTime] = useState(0.35);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [showSafeGuides, setShowSafeGuides] = useState(false);
  const [selectedShotId, setSelectedShotId] = useState<string>(edl.shots[0]?.id ?? '');
  const [selectedLayerId, setSelectedLayerId] = useState<string>(edl.motionLayers[0]?.id ?? '');
  const [inspectorTab, setInspectorTab] = useState<'scene' | 'motion' | 'color'>('motion');

  const [nodePrompt, setNodePrompt] = useState('');
  const [rerunning, setRerunning] = useState(false);
  const [rerunMessage, setRerunMessage] = useState<string | null>(null);
  const [rerunError, setRerunError] = useState<string | null>(null);
  const [imagesReadyTick, setImagesReadyTick] = useState(0);
  const [fontsReadyTick, setFontsReadyTick] = useState(0);

  const playbackSpeedRef = useRef(playbackSpeed);
  const totalDurationRef = useRef(edl.totalDurationSec);
  const fpsRef = useRef(edl.fps);

  useEffect(() => {
    playbackSpeedRef.current = playbackSpeed;
  }, [playbackSpeed]);

  useEffect(() => {
    totalDurationRef.current = Math.max(0.1, edl.totalDurationSec);
    fpsRef.current = Math.max(1, edl.fps);
  }, [edl.totalDurationSec, edl.fps]);

  const clipUrlsById = useMemo(() => {
    const map = new Map<string, string>();
    assets.rawVideos.forEach((v) => {
      const isRealVideo = !v.isImageProxy && Boolean(v.url) && /\.(mp4|webm|mov)(\?|$)/i.test(v.url || v.name);
      map.set(v.id, isRealVideo ? v.url : v.thumbnailUrl || v.url);
    });
    return map;
  }, [assets.rawVideos]);

  const clipCropRectsById = useMemo(() => {
    const map = new Map<string, CropRect>();
    assets.rawVideos.forEach((v) => {
      if (v.cropRect) map.set(v.id, v.cropRect);
    });
    return map;
  }, [assets.rawVideos]);

  const hasRealVideo = useMemo(
    () =>
      assets.rawVideos.some(
        (v) => !v.isImageProxy && Boolean(v.url) && /\.(mp4|webm|mov)(\?|$)/i.test(v.url || v.name)
      ),
    [assets.rawVideos]
  );

  // Preload clip images and real HTMLVideoElement sources
  useEffect(() => {
    let active = true;
    assets.rawVideos.forEach((clip) => {
      const isRealVideo =
        !clip.isImageProxy && Boolean(clip.url) && /\.(mp4|webm|mov)(\?|$)/i.test(clip.url || clip.name);
      if (isRealVideo) {
        if (!videoCacheRef.current.has(clip.url)) {
          const video = document.createElement('video');
          video.crossOrigin = 'anonymous';
          video.playsInline = true;
          video.preload = 'auto';
          video.muted = isMuted;
          video.src = clip.url;
          video.onloadeddata = () => {
            if (active) setImagesReadyTick((t) => t + 1);
          };
          video.onseeked = () => {
            if (active) setImagesReadyTick((t) => t + 1);
          };
          videoCacheRef.current.set(clip.url, video);
        }
      } else {
        const url = clip.thumbnailUrl || clip.url;
        if (!url || imageCacheRef.current.has(url)) return;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (active) setImagesReadyTick((t) => t + 1);
        };
        img.src = url;
        imageCacheRef.current.set(url, img);
      }
    });
    return () => {
      active = false;
    };
  }, [assets.rawVideos]);

  // Keep video audio mute and playbackRate synced
  useEffect(() => {
    videoCacheRef.current.forEach((video) => {
      video.muted = isMuted;
      video.playbackRate = playbackSpeed;
    });
  }, [isMuted, playbackSpeed]);

  // Pause and clean up video elements on unmount
  useEffect(() => {
    const cache = videoCacheRef.current;
    return () => {
      cache.forEach((v) => {
        try {
          v.pause();
        } catch {
          // ignore
        }
      });
    };
  }, []);

  // Preload Vazirmatn RTL and project typography so frame 0 renders crisp Kurdish/Arabic shaping
  useEffect(() => {
    if (typeof document === 'undefined' || !('fonts' in document)) return;
    let active = true;
    const families = new Set<string>([
      'Vazirmatn',
      'Plus Jakarta Sans',
      'Noto Sans Arabic',
      'IBM Plex Mono',
    ]);
    edl.motionLayers.forEach((layer) => {
      if (layer.fontFamily) families.add(layer.fontFamily);
    });
    Promise.allSettled(
      Array.from(families).flatMap((family) => [
        document.fonts.load(`400 32px "${family}"`),
        document.fonts.load(`700 48px "${family}"`),
      ])
    ).then(() => {
      document.fonts.ready.then(() => {
        if (active) setFontsReadyTick((t) => t + 1);
      });
    });
    return () => {
      active = false;
    };
  }, [edl.motionLayers]);

  // Keep valid selection when EDL changes
  useEffect(() => {
    if (!edl.shots.some((s) => s.id === selectedShotId)) {
      setSelectedShotId(edl.shots[0]?.id ?? '');
    }
    if (selectedLayerId && !edl.motionLayers.some((l) => l.id === selectedLayerId)) {
      setSelectedLayerId(edl.motionLayers[0]?.id ?? '');
    }
  }, [edl, selectedShotId, selectedLayerId]);

  // Keep active Scene Node and active Motion Layer synced with current playhead during playback/scrubbing
  useEffect(() => {
    const activeShot = getActiveShotAtTime(edl, currentTime);
    if (activeShot && activeShot.id !== selectedShotId && (isPlaying || isScrubbing)) {
      setSelectedShotId(activeShot.id);
    }
    if (isPlaying || isScrubbing) {
      const activeLayer = edl.motionLayers.find(
        (l) => currentTime >= l.startSec && currentTime <= l.startSec + l.durationSec
      );
      if (activeLayer && activeLayer.id !== selectedLayerId) {
        setSelectedLayerId(activeLayer.id);
      }
    }
  }, [currentTime, edl, isPlaying, isScrubbing, selectedShotId, selectedLayerId]);

  // Synchronized playback loop via requestAnimationFrame (locked to real video clock when available)
  useEffect(() => {
    const activeShot = getActiveShotAtTime(edl, currentTime);
    const activeUrl = activeShot ? clipUrlsById.get(activeShot.clipId) : undefined;
    const activeVideo = activeUrl ? videoCacheRef.current.get(activeUrl) : undefined;

    if (!isPlaying) {
      videoCacheRef.current.forEach((v) => {
        if (!v.paused) v.pause();
      });
      return;
    }

    if (activeVideo) {
      activeVideo.muted = isMuted;
      activeVideo.playbackRate = playbackSpeedRef.current;
      if (Math.abs(activeVideo.currentTime - currentTime) > 0.12) {
        try {
          activeVideo.currentTime = currentTime;
        } catch {
          // ignore seek errors before metadata loads
        }
      }
      void activeVideo.play().catch(() => {});
    }

    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const rawDt = (now - last) / 1000;
      const dt = Math.min(0.1, Math.max(0, rawDt));
      last = now;

      if (activeVideo && !activeVideo.paused && activeVideo.readyState >= 2) {
        if (activeVideo.ended || activeVideo.currentTime >= totalDurationRef.current - 0.03) {
          activeVideo.currentTime = 0;
          setCurrentTime(0);
          void activeVideo.play().catch(() => {});
        } else {
          setCurrentTime(activeVideo.currentTime);
        }
      } else {
        setCurrentTime((prev) => {
          const next = prev + dt * playbackSpeedRef.current;
          return next >= totalDurationRef.current ? 0 : next;
        });
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, hasRealVideo]);

  // Seek underlying video element accurately when paused/scrubbing/stepping frames
  useEffect(() => {
    if (isPlaying) return;
    const activeShot = getActiveShotAtTime(edl, currentTime);
    const activeUrl = activeShot ? clipUrlsById.get(activeShot.clipId) : undefined;
    const activeVideo = activeUrl ? videoCacheRef.current.get(activeUrl) : undefined;
    if (activeVideo && activeVideo.readyState >= 1) {
      const target = Math.max(0, Math.min(activeVideo.duration || edl.totalDurationSec, currentTime));
      if (Math.abs(activeVideo.currentTime - target) > 0.025) {
        try {
          activeVideo.currentTime = target;
        } catch {
          // ignore
        }
      }
    }
  }, [currentTime, isPlaying, edl, clipUrlsById]);

  const handleStopReset = useCallback(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    videoCacheRef.current.forEach((v) => {
      try {
        v.pause();
        v.currentTime = 0;
      } catch {
        // ignore
      }
    });
    if (edl.shots[0]) setSelectedShotId(edl.shots[0].id);
  }, [edl.shots]);

  const handleStepFrame = useCallback(
    (deltaFrames: number) => {
      setIsPlaying(false);
      setCurrentTime((prev) => {
        const next = prev + deltaFrames / fpsRef.current;
        return Math.max(0, Math.min(totalDurationRef.current, next));
      });
    },
    []
  );

  // Keyboard shortcuts: Space = play/pause, Left/Right = step frame, Home = stop/reset
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handleStepFrame(e.shiftKey ? -fpsRef.current : -1);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleStepFrame(e.shiftKey ? fpsRef.current : 1);
      } else if (e.code === 'Home') {
        e.preventDefault();
        handleStopReset();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleStepFrame, handleStopReset]);

  // Recompute canvas frame whenever time, EDL, aspect ratio, or images change
  const canvasDims = useMemo(() => {
    if (edl.aspectRatio === '9:16') return { w: 540, h: 960 };
    if (edl.aspectRatio === '1:1') return { w: 720, h: 720 };
    return { w: 960, h: 540 };
  }, [edl.aspectRatio]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderFrameToCanvas(
      ctx,
      canvasDims.w,
      canvasDims.h,
      edl,
      currentTime,
      imageCacheRef.current,
      clipUrlsById,
      {
        showSafeGuides,
        videoCache: videoCacheRef.current,
        clipCropRectsById,
      }
    );
  }, [canvasDims, edl, currentTime, clipUrlsById, clipCropRectsById, showSafeGuides, imagesReadyTick, fontsReadyTick]);

  const selectedShot =
    edl.shots.find((s) => s.id === selectedShotId) ?? getActiveShotAtTime(edl, currentTime) ?? edl.shots[0];
  const selectedLayer =
    edl.motionLayers.find((l) => l.id === selectedLayerId) ??
    edl.motionLayers.find((l) => l.shotId === selectedShot?.id);
  const selectedColorNode =
    edl.colorNodes.find((n) => n.id === selectedShot?.colorNodeId) ?? edl.colorNodes[0];

  function updateShot(shotId: string, patch: Partial<EditDecisionList['shots'][number]>) {
    let cursor = 0;
    const updatedShots = edl.shots.map((s) => {
      const next = s.id === shotId ? { ...s, ...patch } : { ...s };
      const withStart = { ...next, timelineStartSec: Number(cursor.toFixed(2)) };
      cursor += Math.max(0.5, next.durationSec);
      return withStart;
    });
    onEdlChange({
      ...edl,
      shots: updatedShots,
      totalDurationSec: Number(cursor.toFixed(2)),
    });
  }

  function updateMotionLayer(layerId: string, patch: Partial<MotionLayer>) {
    onEdlChange({
      ...edl,
      motionLayers: edl.motionLayers.map((l) => (l.id === layerId ? { ...l, ...patch } : l)),
    });
  }

  function addMotionLayer() {
    if (!selectedShot) return;
    const id = `mfx-${Date.now().toString(36)}`;
    const newLayer: MotionLayer = {
      id,
      shotId: selectedShot.id,
      type: 'lower-third',
      startSec: Number((selectedShot.timelineStartSec + 0.3).toFixed(2)),
      durationSec: Math.min(2.8, Math.max(1.2, selectedShot.durationSec - 0.5)),
      text: 'سەردێڕی نوێ',
      subtext: 'CAPTION · NEW LAYER',
      direction: 'rtl',
      fontFamily: assets.fonts.find((f) => f.supportsRtl)?.familyName ?? 'Vazirmatn',
      fontWeight: 600,
      fontSizeRatio: 0.052,
      textColor: '#F5EFE4',
      accentColor: '#E5A43B',
      positionX: 0.9,
      positionY: 0.78,
      alignment: 'right',
      maskStyle: 'wipe-rtl',
      easing: 'cubic-out',
      enterSec: 0.4,
      exitSec: 0.3,
      backdropOpacity: 0.52,
    };
    onEdlChange({ ...edl, motionLayers: [...edl.motionLayers, newLayer] });
    setSelectedLayerId(id);
    setInspectorTab('motion');
    setCurrentTime(newLayer.startSec + 0.6);
  }

  function deleteMotionLayer(id: string) {
    const rest = edl.motionLayers.filter((l) => l.id !== id);
    onEdlChange({ ...edl, motionLayers: rest });
    setSelectedLayerId(rest[0]?.id ?? '');
  }

  function updateColorNode(nodeId: string, patch: Partial<ColorGradeNode>) {
    onEdlChange({
      ...edl,
      colorNodes: edl.colorNodes.map((n) => (n.id === nodeId ? { ...n, ...patch } : n)),
    });
  }

  async function handleRerunNode() {
    if (!selectedShot || !nodePrompt.trim()) return;
    setRerunning(true);
    setRerunMessage(null);
    setRerunError(null);
    try {
      const result = await safeFetchJson<{
        shot?: Partial<EditDecisionList['shots'][number]>;
        colorNode?: Partial<ColorGradeNode>;
        motionLayer?: Partial<MotionLayer>;
        explanation?: string;
        error?: string;
      }>('/api/director/rerun-node', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: nodePrompt,
          shot: selectedShot,
          colorNode: selectedColorNode,
          motionLayer: selectedLayer,
          references: assets.references.slice(0, 2).map((r) => ({
            id: r.id,
            name: r.name,
            url: r.url,
            palette: r.palette,
            lightingMood: r.lightingMood,
          })),
        }),
      });
      if (!result.ok || !result.data) {
        throw new Error(
          result.isJson
            ? result.error || 'Node re-run failed.'
            : 'Node AI re-run API is unavailable on this static host. Tweak the sliders below directly.'
        );
      }
      const data = result.data;

      const nextShots = edl.shots.map((s) =>
        s.id === selectedShot.id && data.shot ? { ...s, ...data.shot } : s
      );
      const nextNodes = edl.colorNodes.map((n) =>
        n.id === selectedColorNode?.id && data.colorNode ? { ...n, ...data.colorNode } : n
      );
      const nextLayers = edl.motionLayers.map((l) =>
        l.id === selectedLayer?.id && data.motionLayer ? { ...l, ...data.motionLayer } : l
      );
      onEdlChange({
        ...edl,
        shots: nextShots,
        colorNodes: nextNodes,
        motionLayers: nextLayers,
        generatedBy: 'node-rerun',
        generatedAt: new Date().toISOString(),
      });
      setRerunMessage(data.explanation || 'Updated this scene node.');
      setNodePrompt('');
    } catch (err) {
      setRerunError(err instanceof Error ? err.message : 'Unable to re-run node.');
    } finally {
      setRerunning(false);
    }
  }

  function seekFromClientX(clientX: number) {
    const el = timelineRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextTime = ratio * edl.totalDurationSec;
    setCurrentTime(nextTime);
    const activeShot = getActiveShotAtTime(edl, nextTime);
    if (activeShot && activeShot.id !== selectedShotId) {
      setSelectedShotId(activeShot.id);
    }
  }

  function handleRulerPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    isScrubbingRef.current = true;
    setIsScrubbing(true);
    wasPlayingBeforeScrubRef.current = isPlaying;
    setIsPlaying(false);
    seekFromClientX(e.clientX);
  }

  function handleRulerPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!isScrubbingRef.current) return;
    seekFromClientX(e.clientX);
  }

  function handleRulerPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (!isScrubbingRef.current) return;
    isScrubbingRef.current = false;
    setIsScrubbing(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (wasPlayingBeforeScrubRef.current) {
      setIsPlaying(true);
    }
  }

  const playheadPct = (currentTime / Math.max(0.1, edl.totalDurationSec)) * 100;
  const audioTrack = assets.audio[0];
  const waveformPeaks = audioTrack?.waveformPeaks ?? Array.from({ length: 96 }, () => 0.35);

  return (
    <div className="flex flex-col lg:h-[calc(100vh-3.5rem)] lg:min-h-[680px] bg-[#0E1013]">
      {/* Upper Workspace: Canvas Monitor + Node Inspector */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 border-b border-[#232832]">
        {/* Left/Center: Live Compositor Monitor */}
        <div className="lg:col-span-8 flex flex-col min-h-0 bg-[#0B0D10]">
          {/* Monitor Toolbar */}
          <div className="flex items-center justify-between gap-3 px-4 py-2 border-b border-[#1E222A] bg-[#111419]">
            <div className="flex items-center gap-3 min-w-0">
              <span className="text-xs font-medium text-[#E5E9F0] truncate">
                {selectedShot?.label ?? edl.projectTitle}
              </span>
              <span className="hidden sm:inline text-[11px] font-mono text-[#7C8698] whitespace-nowrap">
                Live Canvas Preview
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex items-center p-0.5 bg-[#0B0D10] border border-[#232832] rounded">
                {(['16:9', '9:16', '1:1'] as AspectRatioPreset[]).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => onEdlChange({ ...edl, aspectRatio: ratio })}
                    className={`px-2 py-0.5 text-[11px] font-mono rounded transition-colors cursor-pointer whitespace-nowrap ${
                      edl.aspectRatio === ratio
                        ? 'bg-[#252B36] text-[#F0F2F5]'
                        : 'text-[#7C8698] hover:text-[#D5DBE5]'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowSafeGuides((v) => !v)}
                aria-label="Toggle title safe guides"
                className={`p-1.5 rounded border transition-colors cursor-pointer ${
                  showSafeGuides
                    ? 'bg-[#E5A43B]/15 border-[#E5A43B]/50 text-[#E5A43B]'
                    : 'bg-[#171B22] border-[#262C37] text-[#8C96A6] hover:text-[#F0F2F5]'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Viewport */}
          <div className="flex-1 min-h-[220px] sm:min-h-[280px] flex items-center justify-center p-3 sm:p-4 overflow-hidden">
            <canvas
              ref={canvasRef}
              width={canvasDims.w}
              height={canvasDims.h}
              onClick={() => setIsPlaying((p) => !p)}
              className="max-w-full max-h-full rounded border border-[#232832] bg-[#090B0E] shadow-2xl cursor-pointer"
            />
          </div>

          {/* Transport Bar */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-3 sm:px-4 py-2.5 border-t border-[#1E222A] bg-[#111419]">
            {/* Timecode readout */}
            <div className="flex items-baseline gap-2 font-mono tabular-nums whitespace-nowrap shrink-0">
              <span className="text-xs font-medium text-[#E5A43B]">
                {formatShortTime(currentTime)}
              </span>
              <span className="text-xs text-[#6F7887]">
                / {formatShortTime(edl.totalDurationSec)}
              </span>
              <span className="hidden md:inline text-[10px] text-[#5E6776]">
                {formatTimecode(currentTime, edl.fps)}
              </span>
            </div>

            {/* Playback controls */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-label="Stop and reset to start"
                title="Stop / Reset to 0s (Home)"
                onClick={handleStopReset}
                className="inline-flex items-center justify-center w-8 h-8 text-[#9AA4B4] hover:text-[#F0F2F5] hover:bg-[#1D222C] rounded transition-colors cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Step back one frame"
                title="Step -1 frame (Left arrow)"
                onClick={() => handleStepFrame(-1)}
                className="inline-flex items-center justify-center w-8 h-8 text-[#9AA4B4] hover:text-[#F0F2F5] hover:bg-[#1D222C] rounded transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label={isPlaying ? 'Pause' : 'Play'}
                title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                onClick={() => setIsPlaying((p) => !p)}
                className="inline-flex items-center justify-center gap-1.5 min-w-[44px] h-8 px-3 bg-[#E5A43B] hover:bg-[#EEB454] text-[#111317] text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap"
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{isPlaying ? 'Pause' : 'Play'}</span>
              </button>
              <button
                type="button"
                aria-label="Step forward one frame"
                title="Step +1 frame (Right arrow)"
                onClick={() => handleStepFrame(1)}
                className="inline-flex items-center justify-center w-8 h-8 text-[#9AA4B4] hover:text-[#F0F2F5] hover:bg-[#1D222C] rounded transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Speed & Audio Mute selector */}
            <div className="flex items-center gap-2 shrink-0">
              {hasRealVideo && (
                <button
                  type="button"
                  onClick={() => setIsMuted((m) => !m)}
                  aria-label={isMuted ? 'Unmute original voice' : 'Mute original voice'}
                  title={isMuted ? 'Unmute original speech audio' : 'Mute original speech audio'}
                  className={`inline-flex items-center justify-center w-8 h-8 rounded border transition-colors cursor-pointer ${
                    isMuted
                      ? 'bg-[#1A1D24] border-[#2C3340] text-[#7C8698]'
                      : 'bg-[#E5A43B]/15 border-[#E5A43B]/45 text-[#E5A43B]'
                  }`}
                >
                  {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                </button>
              )}
              <div
                role="group"
                aria-label="Playback speed"
                className="inline-flex items-center p-0.5 bg-[#0B0D10] border border-[#232832] rounded"
              >
                {SPEED_OPTIONS.map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setPlaybackSpeed(spd)}
                    className={`px-2 py-1 text-[11px] font-mono rounded transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                      playbackSpeed === spd
                        ? 'bg-[#252B36] text-[#E5A43B]'
                        : 'text-[#7C8698] hover:text-[#D5DBE5]'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
              <span className="hidden xl:inline text-[11px] font-mono text-[#7C8698] tabular-nums whitespace-nowrap">
                {edl.fps} fps
              </span>
            </div>
          </div>
        </div>

        {/* Right: Node Inspector (Scene / Motion / Color) */}
        <aside className="lg:col-span-4 flex flex-col min-h-0 border-l border-[#232832] bg-[#13161C]">
          {/* Inspector Segmented Tabs */}
          <div className="grid grid-cols-3 border-b border-[#232832] bg-[#111419]">
            {(
              [
                { id: 'scene', label: 'Scene Node' },
                { id: 'motion', label: 'Motion / RTL' },
                { id: 'color', label: 'Color Grade' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setInspectorTab(tab.id)}
                className={`py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                  inspectorTab === tab.id
                    ? 'border-[#E5A43B] text-[#F0F2F5]'
                    : 'border-transparent text-[#8C96A6] hover:text-[#D5DBE5]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Per-node AI Prompt Tweak (always visible for quick iteration) */}
            <div className="pb-4 border-b border-[#232832] space-y-2">
              <label className="text-[11px] font-medium text-[#C2C9D6] block">
                Re-run Selected Node Only
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  dir="auto"
                  value={nodePrompt}
                  onChange={(e) => setNodePrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleRerunNode();
                  }}
                  placeholder="e.g. snappier transition, match reference 2..."
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5] placeholder:text-[#667082] focus:outline-none focus:border-[#E5A43B]"
                />
                <button
                  type="button"
                  disabled={rerunning || !nodePrompt.trim()}
                  onClick={handleRerunNode}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#222833] hover:bg-[#2C3442] text-[#F0F2F5] border border-[#343C4B] rounded whitespace-nowrap cursor-pointer disabled:opacity-45"
                >
                  <Sparkles className="w-3 h-3 text-[#E5A43B]" />
                  {rerunning ? 'Updating...' : 'Apply'}
                </button>
              </div>
              {rerunMessage && <p className="text-[11px] text-[#E5A43B]">{rerunMessage}</p>}
              {rerunError && <p className="text-[11px] text-[#F2B8B5]">{rerunError}</p>}
            </div>

            {inspectorTab === 'scene' && selectedShot && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[#8C96A6]">Shot Label</label>
                  <input
                    type="text"
                    value={selectedShot.label}
                    onChange={(e) => updateShot(selectedShot.id, { label: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5] focus:outline-none focus:border-[#E5A43B]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] text-[#8C96A6]">Source Clip Swap</label>
                  <select
                    value={selectedShot.clipId}
                    onChange={(e) => updateShot(selectedShot.id, { clipId: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5] focus:outline-none focus:border-[#E5A43B]"
                  >
                    {assets.rawVideos.map((clip) => (
                      <option key={clip.id} value={clip.id}>
                        {clip.name} ({clip.durationSec.toFixed(1)}s)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-[11px] text-[#8C96A6]">Transition In</label>
                    <select
                      value={selectedShot.transitionIn}
                      onChange={(e) =>
                        updateShot(selectedShot.id, { transitionIn: e.target.value as TransitionType })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5] focus:outline-none focus:border-[#E5A43B]"
                    >
                      <option value="cut">Cut</option>
                      <option value="cross-dissolve">Cross Dissolve</option>
                      <option value="dip-to-black">Dip to Black</option>
                      <option value="whip-pan">Whip Pan</option>
                      <option value="match-cut">Match Cut</option>
                      <option value="zoom-blur">Zoom Blur</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-[11px] text-[#8C96A6]">Camera Easing</label>
                    <select
                      value={selectedShot.camera.easing}
                      onChange={(e) =>
                        updateShot(selectedShot.id, {
                          camera: { ...selectedShot.camera, easing: e.target.value as EasingCurve },
                        })
                      }
                      className="w-full px-2 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5] focus:outline-none focus:border-[#E5A43B]"
                    >
                      <option value="cubic-out">Cubic Out</option>
                      <option value="cubic-in-out">Cubic In-Out</option>
                      <option value="expo-out">Expo Out</option>
                      <option value="spring-snappy">Spring Snappy</option>
                      <option value="linear">Linear</option>
                    </select>
                  </div>
                </div>

                <SliderRow
                  label="Duration"
                  value={selectedShot.durationSec}
                  min={1.0}
                  max={10.0}
                  step={0.1}
                  suffix="s"
                  onChange={(v) => updateShot(selectedShot.id, { durationSec: v })}
                />
                <SliderRow
                  label="Zoom Start"
                  value={selectedShot.camera.zoomStart}
                  min={1.0}
                  max={1.35}
                  step={0.01}
                  suffix="x"
                  onChange={(v) =>
                    updateShot(selectedShot.id, { camera: { ...selectedShot.camera, zoomStart: v } })
                  }
                />
                <SliderRow
                  label="Zoom End"
                  value={selectedShot.camera.zoomEnd}
                  min={1.0}
                  max={1.35}
                  step={0.01}
                  suffix="x"
                  onChange={(v) =>
                    updateShot(selectedShot.id, { camera: { ...selectedShot.camera, zoomEnd: v } })
                  }
                />

                <div className="space-y-1.5 pt-2 border-t border-[#232832]">
                  <label className="text-[11px] text-[#8C96A6]">Frame Stage Style</label>
                  <select
                    value={selectedShot.stageStyle ?? 'full-bleed'}
                    onChange={(e) =>
                      updateShot(selectedShot.id, {
                        stageStyle: e.target.value as 'full-bleed' | 'editorial-dark' | 'editorial-cream',
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5] focus:outline-none focus:border-[#E5A43B]"
                  >
                    <option value="editorial-dark">Editorial Obsidian (Dark Ref)</option>
                    <option value="editorial-cream">Editorial Cream (Light Ref)</option>
                    <option value="full-bleed">Full-Bleed Cinema</option>
                  </select>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[#232832]">
                  <label className="text-[11px] text-[#8C96A6]">Assigned Color Node</label>
                  <select
                    value={selectedShot.colorNodeId}
                    onChange={(e) => updateShot(selectedShot.id, { colorNodeId: e.target.value })}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5] focus:outline-none focus:border-[#E5A43B]"
                  >
                    {edl.colorNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {inspectorTab === 'motion' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#C2C9D6]">Motion Layers</span>
                  <button
                    type="button"
                    onClick={addMotionLayer}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#E5A43B] hover:bg-[#E5A43B]/10 rounded cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Add Layer
                  </button>
                </div>

                {selectedLayer ? (
                  <>
                    <div className="flex items-center gap-2">
                      <select
                        value={selectedLayer.id}
                        onChange={(e) => {
                          setSelectedLayerId(e.target.value);
                          const target = edl.motionLayers.find((l) => l.id === e.target.value);
                          if (target) setCurrentTime(target.startSec + target.enterSec + 0.2);
                        }}
                        className="flex-1 px-2.5 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5]"
                      >
                        {edl.motionLayers.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.type} — {l.text.slice(0, 26)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => deleteMotionLayer(selectedLayer.id)}
                        aria-label="Delete motion layer"
                        className="p-1.5 text-[#7C8698] hover:text-[#E06C75] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] text-[#8C96A6]">Primary Text</label>
                        <div className="inline-flex items-center p-0.5 bg-[#0B0D10] border border-[#232832] rounded">
                          {(['rtl', 'ltr', 'auto'] as TextDirection[]).map((dir) => (
                            <button
                              key={dir}
                              type="button"
                              onClick={() =>
                                updateMotionLayer(selectedLayer.id, {
                                  direction: dir,
                                  alignment: dir === 'rtl' ? 'right' : dir === 'ltr' ? 'left' : selectedLayer.alignment,
                                })
                              }
                              className={`px-2 py-0.5 text-[10px] font-mono uppercase rounded cursor-pointer ${
                                selectedLayer.direction === dir
                                  ? 'bg-[#252B36] text-[#E5A43B]'
                                  : 'text-[#7C8698]'
                              }`}
                            >
                              {dir}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        type="text"
                        dir={selectedLayer.direction === 'auto' ? detectTextDirection(selectedLayer.text) : selectedLayer.direction}
                        value={selectedLayer.text}
                        onChange={(e) => {
                          const nextText = e.target.value;
                          if (selectedLayer.words && selectedLayer.words.length > 0) {
                            const tokens = nextText.trim().split(/\s+/).filter(Boolean);
                            const span = Math.max(0.4, selectedLayer.durationSec - 0.15);
                            const perWord = span / Math.max(1, tokens.length);
                            const nextWords = tokens.map((tok, i) => ({
                              text: tok,
                              startSec: Number((selectedLayer.startSec + i * perWord).toFixed(2)),
                              endSec: Number((selectedLayer.startSec + (i + 1) * perWord).toFixed(2)),
                            }));
                            updateMotionLayer(selectedLayer.id, { text: nextText, words: nextWords });
                          } else {
                            updateMotionLayer(selectedLayer.id, { text: nextText });
                          }
                        }}
                        className="w-full px-3 py-2 text-sm bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5] font-rtl focus:outline-none focus:border-[#E5A43B]"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-[11px] text-[#8C96A6]">English Cue / Subtext</label>
                      <input
                        type="text"
                        dir="auto"
                        value={selectedLayer.englishSubtext ?? selectedLayer.subtext ?? ''}
                        onChange={(e) =>
                          updateMotionLayer(selectedLayer.id, {
                            subtext: e.target.value,
                            englishSubtext: e.target.value,
                          })
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5] focus:outline-none focus:border-[#E5A43B]"
                      />
                    </div>

                    {selectedLayer.words && selectedLayer.words.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-[#232832]">
                        <div className="flex items-center justify-between">
                          <label className="text-[11px] font-medium text-[#C2C9D6]">
                            Word-by-Word Karaoke Timings
                          </label>
                          <span className="text-[10px] font-mono text-[#7C8698]">Click word to seek</span>
                        </div>
                        <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                          {selectedLayer.words.map((word, idx) => {
                            const isActiveWord =
                              currentTime >= word.startSec && currentTime < word.endSec;
                            return (
                              <div
                                key={`${selectedLayer.id}-w-${idx}`}
                                className={`flex items-center gap-1.5 p-1.5 rounded border ${
                                  isActiveWord
                                    ? 'border-[#F21B23]/60 bg-[#F21B23]/10'
                                    : 'border-[#232832] bg-[#0E1115]'
                                }`}
                              >
                                <input
                                  type="text"
                                  dir="rtl"
                                  value={word.text}
                                  onFocus={() => {
                                    setIsPlaying(false);
                                    setCurrentTime(word.startSec + 0.05);
                                  }}
                                  onChange={(e) => {
                                    const nextWords = selectedLayer.words!.map((w, i) =>
                                      i === idx ? { ...w, text: e.target.value } : w
                                    );
                                    updateMotionLayer(selectedLayer.id, {
                                      words: nextWords,
                                      text: nextWords.map((w) => w.text).join(' '),
                                    });
                                  }}
                                  className="flex-1 min-w-0 px-2 py-1 text-xs bg-transparent text-[#F0F2F5] font-rtl focus:outline-none"
                                />
                                <input
                                  type="number"
                                  step={0.05}
                                  value={word.startSec}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value) || 0);
                                    const nextWords = selectedLayer.words!.map((w, i) =>
                                      i === idx ? { ...w, startSec: Number(val.toFixed(2)) } : w
                                    );
                                    updateMotionLayer(selectedLayer.id, { words: nextWords });
                                  }}
                                  className="w-14 px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#15181E] border border-[#282E3A] rounded text-[#C2C9D6] text-right"
                                />
                                <input
                                  type="number"
                                  step={0.05}
                                  value={word.endSec}
                                  onChange={(e) => {
                                    const val = Math.max(word.startSec + 0.05, Number(e.target.value) || 0);
                                    const nextWords = selectedLayer.words!.map((w, i) =>
                                      i === idx ? { ...w, endSec: Number(val.toFixed(2)) } : w
                                    );
                                    updateMotionLayer(selectedLayer.id, { words: nextWords });
                                  }}
                                  className="w-14 px-1 py-0.5 text-[10px] font-mono tabular-nums bg-[#15181E] border border-[#282E3A] rounded text-[#C2C9D6] text-right"
                                />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className="text-[11px] text-[#8C96A6]">Font Family</label>
                        <select
                          value={selectedLayer.fontFamily}
                          onChange={(e) => updateMotionLayer(selectedLayer.id, { fontFamily: e.target.value })}
                          className="w-full px-2 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5]"
                        >
                          {assets.fonts.map((f) => (
                            <option key={f.id} value={f.familyName}>
                              {f.familyName} {f.supportsRtl ? '(RTL)' : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <label className="text-[11px] text-[#8C96A6]">Mask Reveal</label>
                        <select
                          value={selectedLayer.maskStyle}
                          onChange={(e) =>
                            updateMotionLayer(selectedLayer.id, {
                              maskStyle: e.target.value as MotionLayer['maskStyle'],
                            })
                          }
                          className="w-full px-2 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5]"
                        >
                          <option value="wipe-rtl">Wipe RTL</option>
                          <option value="wipe-up">Wipe Up</option>
                          <option value="fade-scale">Fade Scale</option>
                          <option value="clip-box">Clip Box</option>
                          <option value="none">None</option>
                        </select>
                      </div>
                    </div>

                    <SliderRow
                      label="Font Size"
                      value={selectedLayer.fontSizeRatio}
                      min={0.03}
                      max={0.14}
                      step={0.005}
                      suffix=""
                      onChange={(v) => updateMotionLayer(selectedLayer.id, { fontSizeRatio: v })}
                    />
                    <SliderRow
                      label="Vertical Pos"
                      value={selectedLayer.positionY}
                      min={0.12}
                      max={0.88}
                      step={0.02}
                      suffix=""
                      onChange={(v) => updateMotionLayer(selectedLayer.id, { positionY: v })}
                    />
                    <SliderRow
                      label="Backdrop Scrim"
                      value={selectedLayer.backdropOpacity}
                      min={0}
                      max={0.85}
                      step={0.05}
                      suffix=""
                      onChange={(v) => updateMotionLayer(selectedLayer.id, { backdropOpacity: v })}
                    />
                  </>
                ) : (
                  <p className="text-xs text-[#7C8698]">Select or add a motion graphics layer to edit typography and RTL shaping.</p>
                )}
              </div>
            )}

            {inspectorTab === 'color' && selectedColorNode && (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[11px] text-[#8C96A6]">Active Grade Node</label>
                  <select
                    value={selectedColorNode.id}
                    onChange={(e) => {
                      if (selectedShot) updateShot(selectedShot.id, { colorNodeId: e.target.value });
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5]"
                  >
                    {edl.colorNodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] text-[#8C96A6]">LUT Film Emulation Preset</label>
                  <select
                    value={selectedColorNode.lutPreset}
                    onChange={(e) => {
                      const preset = e.target.value as ColorGradeNode['lutPreset'];
                      updateColorNode(selectedColorNode.id, {
                        lutPreset: preset,
                        ...LUT_PRESETS[preset],
                      });
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#0E1115] border border-[#282E3A] rounded text-[#F0F2F5]"
                  >
                    <option value="vision3-500t">Vision3 500T Tungsten</option>
                    <option value="cobalt-dusk">Cobalt Dusk Slate</option>
                    <option value="desert-ochre">Desert Limestone Ochre</option>
                    <option value="neutral-log">Neutral Log</option>
                    <option value="high-contrast-mono">High-Contrast Silver Mono</option>
                  </select>
                </div>

                <SliderRow
                  label="Exposure"
                  value={selectedColorNode.exposure}
                  min={-0.8}
                  max={0.8}
                  step={0.02}
                  suffix=""
                  onChange={(v) => updateColorNode(selectedColorNode.id, { exposure: v })}
                />
                <SliderRow
                  label="Contrast"
                  value={selectedColorNode.contrast}
                  min={0.6}
                  max={1.6}
                  step={0.02}
                  suffix=""
                  onChange={(v) => updateColorNode(selectedColorNode.id, { contrast: v })}
                />
                <SliderRow
                  label="Saturation"
                  value={selectedColorNode.saturation}
                  min={0}
                  max={1.8}
                  step={0.02}
                  suffix=""
                  onChange={(v) => updateColorNode(selectedColorNode.id, { saturation: v })}
                />
                <SliderRow
                  label="Temperature"
                  value={selectedColorNode.temperature}
                  min={-0.8}
                  max={0.8}
                  step={0.02}
                  suffix=""
                  onChange={(v) => updateColorNode(selectedColorNode.id, { temperature: v })}
                />
                <SliderRow
                  label="Film Grain"
                  value={selectedColorNode.filmGrain}
                  min={0}
                  max={1}
                  step={0.02}
                  suffix=""
                  onChange={(v) => updateColorNode(selectedColorNode.id, { filmGrain: v })}
                />
                <SliderRow
                  label="Vignette"
                  value={selectedColorNode.vignette}
                  min={0}
                  max={1}
                  step={0.02}
                  suffix=""
                  onChange={(v) => updateColorNode(selectedColorNode.id, { vignette: v })}
                />
                <SliderRow
                  label="Halation Bloom"
                  value={selectedColorNode.halation}
                  min={0}
                  max={1}
                  step={0.02}
                  suffix=""
                  onChange={(v) => updateColorNode(selectedColorNode.id, { halation: v })}
                />
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Lower Multi-Track NLE Timeline */}
      <div className="bg-[#111419] px-4 py-3 space-y-2 overflow-x-auto select-none shrink-0">
        <div className="min-w-[760px] flex flex-col gap-1.5">
          {/* Ruler Row (Click & Drag Scrubbable) */}
          <div className="grid grid-cols-[92px_1fr] sm:grid-cols-[108px_1fr] gap-2 items-end">
            <span className="text-[10px] font-mono text-[#6F7887] pb-1.5">TIMELINE</span>
            <div
              ref={timelineRef}
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerUp}
              onPointerCancel={handleRulerPointerUp}
              role="slider"
              aria-label="Timeline playhead scrubber"
              aria-valuemin={0}
              aria-valuemax={edl.totalDurationSec}
              aria-valuenow={Number(currentTime.toFixed(2))}
              className="relative h-7 bg-[#0C0E12] border border-[#232832] rounded cursor-ew-resize touch-none"
            >
              {Array.from({ length: Math.ceil(edl.totalDurationSec / 2) + 1 }).map((_, idx) => {
                const sec = idx * 2;
                if (sec > edl.totalDurationSec) return null;
                const left = (sec / edl.totalDurationSec) * 100;
                return (
                  <div
                    key={sec}
                    className="absolute top-0 bottom-0 border-l border-[#262C37] pl-1 pt-0.5 text-[9px] font-mono text-[#6F7887] tabular-nums pointer-events-none"
                    style={{ left: `${left}%` }}
                  >
                    {sec}s
                  </div>
                );
              })}
              {/* Beat / cut markers */}
              {edl.beatMarkers.map((m, idx) => (
                <div
                  key={idx}
                  title={`${m.label} (${m.timeSec.toFixed(1)}s)`}
                  className={`absolute bottom-0 w-1.5 h-1.5 -translate-x-1/2 rotate-45 pointer-events-none ${
                    m.kind === 'hit'
                      ? 'bg-[#E5A43B]'
                      : m.kind === 'vo-duck'
                        ? 'bg-[#5B8FA3]'
                        : 'bg-[#7C8698]'
                  }`}
                  style={{ left: `${(m.timeSec / Math.max(0.1, edl.totalDurationSec)) * 100}%` }}
                />
              ))}
              {/* Playhead handle & cap */}
              <div
                className="absolute top-0 bottom-0 w-[2px] bg-[#E5A43B] pointer-events-none z-30"
                style={{ left: `${playheadPct}%` }}
              >
                <div className="w-2.5 h-2.5 -ml-[4px] -mt-[1px] bg-[#E5A43B] rounded-[2px]" />
              </div>
            </div>
          </div>

          {/* Track 1: Video */}
          <div className="grid grid-cols-[92px_1fr] sm:grid-cols-[108px_1fr] gap-2 items-center">
            <span className="text-[11px] font-medium text-[#8C96A6]">V1 · Video</span>
            <div className="relative h-12 bg-[#0C0E12] rounded overflow-hidden">
              {edl.shots.map((shot) => {
                const left = (shot.timelineStartSec / edl.totalDurationSec) * 100;
                const width = (shot.durationSec / edl.totalDurationSec) * 100;
                const clip = assets.rawVideos.find((v) => v.id === shot.clipId);
                const isSelected = shot.id === selectedShot?.id;
                return (
                  <button
                    key={shot.id}
                    type="button"
                    onClick={() => {
                      setSelectedShotId(shot.id);
                      setCurrentTime(shot.timelineStartSec + 0.4);
                      setInspectorTab('scene');
                    }}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    className={`absolute top-0.5 bottom-0.5 rounded overflow-hidden border text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#E5A43B] ring-1 ring-[#E5A43B]/40'
                        : 'border-[#334155] hover:border-[#64748B]'
                    }`}
                  >
                    {clip?.thumbnailUrl && (
                      <img
                        src={clip.thumbnailUrl}
                        alt=""
                        className="absolute inset-0 w-full h-full object-cover opacity-55"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-r from-[#0F172A]/85 via-[#0F172A]/40 to-transparent" />
                    <span className="relative z-10 block px-2 text-[10px] font-medium text-[#F0F2F5] truncate">
                      {shot.index + 1}. {shot.label}
                    </span>
                  </button>
                );
              })}
              <div
                className="absolute top-0 bottom-0 w-[2px] bg-[#E5A43B] pointer-events-none z-20"
                style={{ left: `${playheadPct}%` }}
              />
            </div>
          </div>

          {/* Track 2: Motion Graphics / RTL */}
          <div className="grid grid-cols-[92px_1fr] sm:grid-cols-[108px_1fr] gap-2 items-center">
            <span className="text-[11px] font-medium text-[#8C96A6]">G1 · Motion</span>
            <div className="relative h-8 bg-[#0C0E12] rounded overflow-hidden">
              {edl.motionLayers.map((layer) => {
                const left = (layer.startSec / edl.totalDurationSec) * 100;
                const width = Math.max(4, (layer.durationSec / edl.totalDurationSec) * 100);
                const isSelected = layer.id === selectedLayerId;
                return (
                  <button
                    key={layer.id}
                    type="button"
                    onClick={() => {
                      setSelectedLayerId(layer.id);
                      setSelectedShotId(layer.shotId);
                      setCurrentTime(layer.startSec + layer.enterSec + 0.15);
                      setInspectorTab('motion');
                    }}
                    style={{ left: `${left}%`, width: `${width}%` }}
                    className={`absolute top-1 bottom-1 px-2 rounded border text-[10px] truncate cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#E5A43B]/25 border-[#E5A43B] text-[#F5EFE4]'
                        : 'bg-[#3D2F18] border-[#785B2A] text-[#E9D1A7] hover:border-[#C9973E]'
                    }`}
                  >
                    <span dir={layer.direction === 'auto' ? detectTextDirection(layer.text) : layer.direction}>
                      {layer.text}
                    </span>
                  </button>
                );
              })}
              <div
                className="absolute top-0 bottom-0 w-[2px] bg-[#E5A43B] pointer-events-none z-20"
                style={{ left: `${playheadPct}%` }}
              />
            </div>
          </div>

          {/* Track 3: Color Nodes */}
          <div className="grid grid-cols-[92px_1fr] sm:grid-cols-[108px_1fr] gap-2 items-center">
            <span className="text-[11px] font-medium text-[#8C96A6]">C1 · Color</span>
            <div className="relative h-7 bg-[#0C0E12] rounded overflow-hidden">
              {edl.shots.map((shot) => {
                const node = edl.colorNodes.find((n) => n.id === shot.colorNodeId);
                const left = (shot.timelineStartSec / edl.totalDurationSec) * 100;
                const width = (shot.durationSec / edl.totalDurationSec) * 100;
                return (
                  <button
                    key={shot.id}
                    type="button"
                    onClick={() => {
                      setSelectedShotId(shot.id);
                      setInspectorTab('color');
                    }}
                    style={{
                      left: `${left}%`,
                      width: `${width}%`,
                      backgroundColor: node?.shadowsHex ?? '#1C222D',
                    }}
                    className="absolute top-1 bottom-1 px-2 rounded border border-[#3B4250] text-[10px] font-mono text-[#D5DBE5] truncate text-left cursor-pointer hover:border-[#E5A43B]/70"
                  >
                    {node?.lutPreset ?? 'neutral'}
                  </button>
                );
              })}
              <div
                className="absolute top-0 bottom-0 w-[2px] bg-[#E5A43B] pointer-events-none z-20"
                style={{ left: `${playheadPct}%` }}
              />
            </div>
          </div>

          {/* Track 4: Audio Waveform & Ducking (click/drag scrubbable + synced cursor coloring) */}
          <div className="grid grid-cols-[92px_1fr] sm:grid-cols-[108px_1fr] gap-2 items-center">
            <span className="text-[11px] font-medium text-[#8C96A6]">A1 · Audio</span>
            <div
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerUp}
              onPointerCancel={handleRulerPointerUp}
              className="relative h-8 bg-[#0C0E12] rounded overflow-hidden flex items-end gap-[2px] px-1 cursor-ew-resize touch-none"
            >
              {waveformPeaks.map((p, idx) => {
                const barPct = ((idx + 0.5) / Math.max(1, waveformPeaks.length)) * 100;
                const isPlayed = barPct <= playheadPct;
                return (
                  <div
                    key={idx}
                    className={`flex-1 rounded-[1px] transition-colors duration-75 pointer-events-none ${
                      isPlayed ? 'bg-[#E5A43B]/80' : 'bg-[#3D6372]/70'
                    }`}
                    style={{ height: `${Math.max(15, Math.round(p * 86))}%` }}
                  />
                );
              })}
              {edl.audioMix.duckingWindows.map((win, idx) => (
                <div
                  key={idx}
                  title={`Duck ${win.gainDb} dB: ${win.reason}`}
                  className="absolute top-0 bottom-0 bg-[#E5A43B]/10 border-t border-[#E5A43B]/60 pointer-events-none"
                  style={{
                    left: `${(win.startSec / edl.totalDurationSec) * 100}%`,
                    width: `${((win.endSec - win.startSec) / edl.totalDurationSec) * 100}%`,
                  }}
                />
              ))}
              <div
                className="absolute top-0 bottom-0 w-[2px] bg-[#E5A43B] pointer-events-none z-20"
                style={{ left: `${playheadPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  suffix,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-[#8C96A6]">{label}</span>
        <span className="font-mono text-[#E5E9F0] tabular-nums">
          {value.toFixed(step < 0.01 ? 3 : step < 0.1 ? 2 : 1)}
          {suffix}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-1.5 bg-[#232832] rounded cursor-pointer"
      />
    </div>
  );
}
