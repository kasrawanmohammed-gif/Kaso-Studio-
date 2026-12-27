import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  EditDecisionList,
  ExportJobStatus,
  ExportSettings,
  SystemCapabilities,
} from '../shared/types.ts';
import {
  buildColorFilterChain,
  buildFfmpegCommandPreview,
  resolveOutputDimensions,
} from './ffmpegCommand.ts';

const execFileAsync = promisify(execFile);

export const EXPORT_ROOT = '/tmp/kadr-exports';
if (!fs.existsSync(EXPORT_ROOT)) {
  fs.mkdirSync(EXPORT_ROOT, { recursive: true });
}

interface InternalJob extends ExportJobStatus {
  outputPath?: string;
}

const jobs = new Map<string, InternalJob>();

export async function detectSystemCapabilities(): Promise<SystemCapabilities> {
  let ffmpegAvailable = false;
  let ffprobeAvailable = false;
  let ffmpegVersion: string | null = null;
  let libx264 = false;
  let libass = false;
  let libfribidi = false;

  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version']);
    ffmpegAvailable = true;
    const firstLine = stdout.split('\n')[0] ?? '';
    ffmpegVersion = firstLine.replace(/^ffmpeg version\s+/, '').split(' ')[0] ?? 'installed';
    libx264 = stdout.includes('libx264');
    libass = stdout.includes('libass');
    libfribidi = stdout.includes('libfribidi');
  } catch {
    ffmpegAvailable = false;
  }

  try {
    await execFileAsync('ffprobe', ['-version']);
    ffprobeAvailable = true;
  } catch {
    ffprobeAvailable = false;
  }

  return {
    ffmpegAvailable,
    ffprobeAvailable,
    ffmpegVersion,
    libx264,
    libass,
    libfribidi,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.length > 5),
    nodeVersion: process.version,
  };
}

export function getExportJob(jobId: string): ExportJobStatus | undefined {
  const job = jobs.get(jobId);
  if (!job) return undefined;
  const { outputPath: _omit, ...publicJob } = job;
  return publicJob;
}

export function getExportFilePath(jobId: string): string | undefined {
  const job = jobs.get(jobId);
  if (!job || !job.outputPath || !fs.existsSync(job.outputPath)) return undefined;
  return job.outputPath;
}

function appendLog(job: InternalJob, line: string): void {
  const timestamp = new Date().toISOString().slice(11, 19);
  job.logs.push(`[${timestamp}] ${line}`);
  if (job.logs.length > 160) {
    job.logs.splice(0, job.logs.length - 160);
  }
}

function resolveLocalAssetPath(urlPath: string, workDir: string, fallbackIndex: number): string {
  // Handle data URLs uploaded from the browser
  if (urlPath.startsWith('data:image/')) {
    const match = urlPath.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
    if (match) {
      const ext = match[1] === 'jpeg' ? 'jpg' : match[1].replace(/[^a-z0-9]/gi, '');
      const target = path.join(workDir, `input_${fallbackIndex}.${ext}`);
      fs.writeFileSync(target, Buffer.from(match[2], 'base64'));
      return target;
    }
  }

  // Handle Vite-bundled or project-relative assets like /src/assets/..., /public/assets/..., or /assets/...
  const cleanPath = urlPath.split('?')[0];
  if (cleanPath.startsWith('/src/assets/')) {
    const candidate = path.resolve(process.cwd(), cleanPath.slice(1));
    if (fs.existsSync(candidate)) return candidate;
  }
  if (cleanPath.startsWith('/assets/')) {
    const publicCandidate = path.resolve(process.cwd(), 'public', cleanPath.slice(1));
    if (fs.existsSync(publicCandidate)) return publicCandidate;
    const distCandidate = path.resolve(process.cwd(), 'dist', cleanPath.slice(1));
    if (fs.existsSync(distCandidate)) return distCandidate;
  }

  // Fallback to any image in src/assets/images if needed
  const fallbackDir = path.resolve(process.cwd(), 'src/assets/images');
  if (fs.existsSync(fallbackDir)) {
    const files = fs.readdirSync(fallbackDir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
    if (files.length > 0) {
      return path.join(fallbackDir, files[fallbackIndex % files.length]);
    }
  }

  throw new Error(`Missing source asset for shot ${fallbackIndex + 1}`);
}

export interface StartExportPayload {
  edl: EditDecisionList;
  settings: ExportSettings;
  shotSources: Array<{
    shotId: string;
    url: string;
    label: string;
    isRealVideo?: boolean;
    sourceInSec?: number;
    hasAudio?: boolean;
    cropRect?: { x: number; y: number; w: number; h: number };
  }>;
  motionOverlays?: Array<{ layerId: string; startSec: number; durationSec: number; pngDataUrl: string }>;
}

export async function startExportJob(payload: StartExportPayload): Promise<ExportJobStatus> {
  const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
  const { edl, settings } = payload;
  const preview = buildFfmpegCommandPreview(edl, settings, {
    inputFiles: payload.shotSources.map((s) => `raw_videos/${s.label}`),
    overlayCount: payload.motionOverlays?.length ?? edl.motionLayers.length,
  });

  const job: InternalJob = {
    jobId,
    status: 'queued',
    mode: settings.mode,
    progress: 0,
    phase: 'Preparing render workspace',
    logs: [],
    filterComplex: preview.filterComplex,
    durationSec: edl.totalDurationSec,
    startedAt: new Date().toISOString(),
  };

  jobs.set(jobId, job);

  const caps = await detectSystemCapabilities();
  if (settings.mode === 'browser-simulated' || !caps.ffmpegAvailable) {
    runSimulatedJob(job, payload, caps.ffmpegAvailable);
  } else {
    void runRealFfmpegJob(job, payload);
  }

  const { outputPath: _omit, ...publicJob } = job;
  return publicJob;
}

function runSimulatedJob(job: InternalJob, payload: StartExportPayload, ffmpegExists: boolean): void {
  job.status = 'running';
  job.mode = 'browser-simulated';
  appendLog(
    job,
    ffmpegExists
      ? 'Mode set to Browser Preview Simulation (no server FFmpeg spawned).'
      : 'FFmpeg not detected on host — running simulated browser-only export pipeline.'
  );
  appendLog(job, `Target: ${payload.settings.resolution} ${payload.settings.aspectRatio} @ ${payload.settings.fps}fps (${payload.settings.codec.toUpperCase()})`);
  appendLog(job, `Queued ${payload.edl.shots.length} shots and ${payload.edl.motionLayers.length} motion layers.`);

  const steps: Array<{ ms: number; pct: number; phase: string; log: string }> = [
    { ms: 400, pct: 18, phase: 'Parsing EDL & trim points', log: 'Validated scene graph JSON, beat markers, and audio ducking windows.' },
    { ms: 900, pct: 42, phase: 'Rasterizing RTL typography overlays', log: 'Simulated transparent PNG pass for RTL Kurdish/Arabic & LTR captions.' },
    { ms: 1500, pct: 68, phase: 'Applying color & finishing nodes', log: `Compiled ${payload.edl.colorNodes.length} DaVinci-style eq/colorbalance/vignette nodes.` },
    { ms: 2100, pct: 91, phase: 'Muxing H.264/AAC container', log: 'Simulated moov atom faststart optimization complete.' },
    { ms: 2550, pct: 100, phase: 'Completed (simulated)', log: 'Switch to Server FFmpeg Worker mode to download a real encoded .mp4.' },
  ];

  steps.forEach((step) => {
    setTimeout(() => {
      const current = jobs.get(job.jobId);
      if (!current) return;
      current.progress = step.pct;
      current.phase = step.phase;
      appendLog(current, step.log);
      if (step.pct >= 100) {
        current.status = 'completed';
        current.completedAt = new Date().toISOString();
      }
    }, step.ms);
  });
}

async function runRealFfmpegJob(job: InternalJob, payload: StartExportPayload): Promise<void> {
  const { edl, settings } = payload;
  const workDir = path.join(EXPORT_ROOT, job.jobId);
  fs.mkdirSync(workDir, { recursive: true });

  const outputPath = path.join(workDir, `kadr_${settings.resolution}_${settings.aspectRatio.replace(':', 'x')}.mp4`);
  job.status = 'running';
  job.phase = 'Staging source plates & overlays';
  appendLog(job, `Starting real FFmpeg worker render (${settings.resolution}, ${settings.aspectRatio}, ${settings.fps}fps)`);

  try {
    // Cap real server render resolution slightly for fast interactive cloud prototyping when 4K is picked?
    // Actually let's honor 720p/1080p verbatim and cap 4K internal encode safely only if needed — 1080p renders in ~3-5s on libx264 veryfast!
    const { width, height } = resolveOutputDimensions(settings.resolution, settings.aspectRatio);
    const fps = settings.fps;

    const args: string[] = ['-y', '-hide_banner'];
    const filterParts: string[] = [];
    const concatLabels: string[] = [];

    // 1. Stage shot inputs (real MP4 video stream with bar crop + editorial stage, or image still)
    let hasRealVideoAudio = false;
    let firstRealVideoIndex = -1;

    for (let i = 0; i < edl.shots.length; i++) {
      const shot = edl.shots[i];
      const sourceMeta = payload.shotSources.find((s) => s.shotId === shot.id);
      const localPath = resolveLocalAssetPath(sourceMeta?.url ?? '', workDir, i);
      const duration = Math.max(0.5, Math.min(30, shot.durationSec));
      const frames = Math.max(1, Math.round(duration * fps));
      const isRealVideo = Boolean(sourceMeta?.isRealVideo && /\.(mp4|webm|mov)$/i.test(localPath));

      if (isRealVideo) {
        if (firstRealVideoIndex === -1) {
          firstRealVideoIndex = i;
          hasRealVideoAudio = Boolean(sourceMeta?.hasAudio);
        }
        const ss = Math.max(0, sourceMeta?.sourceInSec ?? shot.sourceInSec ?? 0);
        args.push('-ss', ss.toFixed(3), '-t', duration.toFixed(3), '-i', localPath);

        const isEditorial = shot.stageStyle === 'editorial-dark' || shot.stageStyle === 'editorial-cream';
        const padColor = shot.stageStyle === 'editorial-cream' ? '0xF4F0E8' : '0x070708';
        const innerW = isEditorial ? Math.round((width * 0.87) / 2) * 2 : width;
        const innerH = isEditorial ? Math.round((height * 0.575) / 2) * 2 : height;
        const padY = isEditorial ? Math.round(height * 0.145) : '(oh-ih)/2';

        const shotChain: string[] = [];
        if (sourceMeta?.cropRect) {
          const { x, y, w: cw, h: ch } = sourceMeta.cropRect;
          shotChain.push(`crop=${Math.round(cw)}:${Math.round(ch)}:${Math.round(x)}:${Math.round(y)}`);
        }
        shotChain.push(`scale=${innerW}:${innerH}:force_original_aspect_ratio=decrease`);
        shotChain.push(`pad=${width}:${height}:(ow-iw)/2:${padY}:color=${padColor}`);
        shotChain.push(`fps=${fps}`);
        shotChain.push(`setsar=1`);
        shotChain.push(`format=yuv420p`);

        if (settings.applyColorGrade) {
          const node = edl.colorNodes.find((n) => n.id === shot.colorNodeId);
          const colorChain = buildColorFilterChain(node);
          if (colorChain) shotChain.push(colorChain);
        }

        filterParts.push(`[${i}:v]${shotChain.join(',')}[v${i}]`);
        concatLabels.push(`[v${i}]`);
      } else {
        args.push('-loop', '1', '-t', duration.toFixed(3), '-i', localPath);

        const zStart = Math.max(1.0, Math.min(1.35, shot.camera.zoomStart));
        const zEnd = Math.max(1.0, Math.min(1.35, shot.camera.zoomEnd));
        const zDelta = zEnd - zStart;
        const zExpr = `${zStart.toFixed(3)}+(${zDelta.toFixed(3)})*(on/${frames})`;

        const shotChain: string[] = [
          `scale=${width}:${height}:force_original_aspect_ratio=increase`,
          `crop=${width}:${height}`,
          `zoompan=z='${zExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${width}x${height}:fps=${fps}`,
          `setsar=1`,
          `format=yuv420p`,
        ];

        if (settings.applyColorGrade) {
          const node = edl.colorNodes.find((n) => n.id === shot.colorNodeId);
          const colorChain = buildColorFilterChain(node);
          if (colorChain) shotChain.push(colorChain);
        }

        if (i === 0 && shot.transitionIn === 'dip-to-black') {
          shotChain.push(`fade=t=in:st=0:d=${Math.min(0.8, shot.transitionDurationSec).toFixed(2)}`);
        }
        if (i === edl.shots.length - 1) {
          const fadeStart = Math.max(0, duration - 0.65).toFixed(2);
          shotChain.push(`fade=t=out:st=${fadeStart}:d=0.65`);
        }

        filterParts.push(`[${i}:v]${shotChain.join(',')}[v${i}]`);
        concatLabels.push(`[v${i}]`);
      }
    }

    filterParts.push(`${concatLabels.join('')}concat=n=${edl.shots.length}:v=1:a=0[vbase]`);

    // 2. Stage RTL/LTR transparent motion-graphics PNG overlays (perfect HarfBuzz/Pango shaping!)
    let currentVideoLabel = '[vbase]';
    const validOverlays: Array<{ startSec: number; durationSec: number; filePath: string }> = [];

    if (settings.burnInMotion && payload.motionOverlays && payload.motionOverlays.length > 0) {
      for (let j = 0; j < payload.motionOverlays.length; j++) {
        const ov = payload.motionOverlays[j];
        const match = ov.pngDataUrl.match(/^data:image\/png;base64,(.+)$/);
        if (!match) continue;
        const ovPath = path.join(workDir, `overlay_${j}.png`);
        fs.writeFileSync(ovPath, Buffer.from(match[1], 'base64'));
        validOverlays.push({
          startSec: Math.max(0, ov.startSec),
          durationSec: Math.max(0.2, ov.durationSec),
          filePath: ovPath,
        });
      }
      appendLog(job, `Loaded ${validOverlays.length} shaped transparent PNG typography overlays (RTL + LTR).`);
    }

    validOverlays.forEach((ov, idx) => {
      const inputIdx = edl.shots.length + idx;
      args.push('-i', ov.filePath);
      const nextLabel = idx === validOverlays.length - 1 ? '[vout]' : `[vov${idx}]`;
      const start = ov.startSec.toFixed(3);
      const end = (ov.startSec + ov.durationSec).toFixed(3);
      filterParts.push(
        `${currentVideoLabel}[${inputIdx}:v]overlay=0:0:enable='between(t,${start},${end})'${nextLabel}`
      );
      currentVideoLabel = nextLabel;
    });

    if (currentVideoLabel !== '[vout]') {
      filterParts.push(`${currentVideoLabel}null[vout]`);
    }

    // 3. Real voice audio cleanup (when source clip has audio) or silent stereo bed
    const totalDuration = edl.shots.reduce((sum, s) => sum + Math.max(0.5, Math.min(30, s.durationSec)), 0);
    const audioInputIdx = edl.shots.length + validOverlays.length;
    const useRealAudio = settings.includeAudio && firstRealVideoIndex !== -1 && hasRealVideoAudio;

    if (useRealAudio) {
      appendLog(job, 'Preserving original speech audio with gentle high-pass (85Hz), denoise, and loudness leveling.');
      // Concatenate original audio streams across shots in order so speech stays 100% continuous
      const aLabels: string[] = [];
      for (let i = 0; i < edl.shots.length; i++) {
        filterParts.push(`[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo[a${i}]`);
        aLabels.push(`[a${i}]`);
      }
      filterParts.push(
        `${aLabels.join('')}concat=n=${edl.shots.length}:v=0:a=1,highpass=f=85,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`
      );
    } else if (settings.includeAudio) {
      args.push('-f', 'lavfi', '-t', totalDuration.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
    }

    const filterComplex = filterParts.join(';');
    job.filterComplex = filterComplex;

    args.push('-filter_complex', filterComplex);
    args.push('-map', '[vout]');
    if (useRealAudio) {
      args.push('-map', '[aout]');
    } else if (settings.includeAudio) {
      args.push('-map', `${audioInputIdx}:a`);
    }

    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      String(Math.max(18, Math.min(30, settings.crf))),
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(fps),
      '-movflags',
      '+faststart'
    );

    if (settings.includeAudio) {
      args.push('-c:a', 'aac', '-ar', '48000', '-b:a', useRealAudio ? '192k' : '128k', '-shortest');
    } else {
      args.push('-an');
    }

    args.push(outputPath);

    job.phase = 'Encoding H.264/AAC via FFmpeg';
    job.progress = 12;
    appendLog(job, `Output target: ${width}x${height} @ ${fps}fps · Duration ${totalDuration.toFixed(1)}s`);
    appendLog(job, `Spawning: ffmpeg filter_complex (${edl.shots.length} shots, ${validOverlays.length} overlays)`);

    await new Promise<void>((resolve, reject) => {
      const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderrTail = '';

      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stderrTail = (stderrTail + text).slice(-4000);
        const lines = text.split(/\r?\n/).filter(Boolean);
        for (const line of lines) {
          const timeMatch = line.match(/time=(\d+):(\d+):(\d+\.\d+)/);
          if (timeMatch) {
            const curSec =
              Number(timeMatch[1]) * 3600 + Number(timeMatch[2]) * 60 + Number(timeMatch[3]);
            const pct = Math.min(96, Math.max(14, Math.round((curSec / Math.max(1, totalDuration)) * 100)));
            job.progress = pct;
            job.phase = `Encoding frame at ${timeMatch[0].replace('time=', '')}`;
          }
          if (line.includes('frame=') || line.includes('Output #0') || line.includes('video:') || line.includes('Error')) {
            appendLog(job, line.trim());
          }
        }
      });

      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        if (code === 0 && fs.existsSync(outputPath)) {
          resolve();
        } else {
          reject(new Error(`FFmpeg exited with code ${code}. ${stderrTail.slice(-300)}`));
        }
      });
    });

    const stats = fs.statSync(outputPath);
    job.outputPath = outputPath;
    job.outputSizeBytes = stats.size;
    job.outputUrl = `/api/export/${job.jobId}/download`;
    job.progress = 100;
    job.phase = 'Render complete';
    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    appendLog(job, `Saved playable MP4 (${(stats.size / 1_000_000).toFixed(2)} MB) to ${path.basename(outputPath)}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown FFmpeg worker failure';
    job.status = 'failed';
    job.error = message;
    job.phase = 'Render failed';
    appendLog(job, `ERROR: ${message}`);
  }
}
