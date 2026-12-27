import type {
  AspectRatioPreset,
  ColorGradeNode,
  EditDecisionList,
  ExportSettings,
  ResolutionPreset,
} from '../shared/types.ts';

export function resolveOutputDimensions(
  resolution: ResolutionPreset,
  aspectRatio: AspectRatioPreset,
  previewCap = false
): { width: number; height: number } {
  const scale = previewCap ? 0.5 : 1;
  const base = resolution === '4k' ? 2160 : resolution === '720p' ? 720 : 1080;
  let width = Math.round((base * 16) / 9);
  let height = base;
  if (aspectRatio === '9:16') {
    width = base;
    height = Math.round((base * 16) / 9);
  } else if (aspectRatio === '1:1') {
    width = base;
    height = base;
  }
  const w = Math.max(320, Math.round((width * scale) / 2) * 2);
  const h = Math.max(320, Math.round((height * scale) / 2) * 2);
  return { width: w, height: h };
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function buildColorFilterChain(node: ColorGradeNode | undefined): string {
  if (!node) return '';
  const parts: string[] = [];

  const brightness = clamp(node.exposure * 0.25, -0.35, 0.35).toFixed(3);
  const contrast = clamp(node.contrast, 0.5, 1.8).toFixed(3);
  const saturation = clamp(node.saturation, 0, 2.0).toFixed(3);
  parts.push(`eq=brightness=${brightness}:contrast=${contrast}:saturation=${saturation}`);

  const temp = clamp(node.temperature, -1, 1);
  const tint = clamp(node.tint, -1, 1);
  if (Math.abs(temp) > 0.01 || Math.abs(tint) > 0.01) {
    const rm = clamp(temp * 0.14, -0.3, 0.3).toFixed(3);
    const gm = clamp(-tint * 0.08, -0.2, 0.2).toFixed(3);
    const bm = clamp(-temp * 0.16, -0.3, 0.3).toFixed(3);
    const rs = clamp(-temp * 0.06, -0.2, 0.2).toFixed(3);
    const bs = clamp(temp * 0.08, -0.2, 0.2).toFixed(3);
    parts.push(`colorbalance=rm=${rm}:gm=${gm}:bm=${bm}:rs=${rs}:bs=${bs}`);
  }

  if (node.filmGrain > 0.02) {
    const strength = Math.round(clamp(node.filmGrain * 18, 1, 20));
    parts.push(`noise=alls=${strength}:allf=t+u`);
  }

  if (node.vignette > 0.05) {
    const angle = (clamp(node.vignette, 0.05, 1) * (Math.PI / 3.4)).toFixed(3);
    parts.push(`vignette=angle=${angle}`);
  }

  return parts.join(',');
}

export function buildFfmpegCommandPreview(
  edl: EditDecisionList,
  settings: ExportSettings,
  options?: { inputFiles?: string[]; overlayCount?: number; outputFilename?: string }
): { filterComplex: string; command: string } {
  const { width, height } = resolveOutputDimensions(settings.resolution, settings.aspectRatio);
  const fps = settings.fps;
  const outputFile = options?.outputFilename ?? `kadr_export_${settings.resolution}_${settings.aspectRatio.replace(':', 'x')}.mp4`;

  const inputArgs: string[] = [];
  const filterChains: string[] = [];
  const concatInputs: string[] = [];

  const isRealVideoClip = (options?.inputFiles ?? []).some((f) => /\.(mp4|webm|mov)$/i.test(f) && f.includes('VID_'));

  edl.shots.forEach((shot, i) => {
    const file = options?.inputFiles?.[i] ?? `raw_videos/${shot.clipId}.mp4`;
    const frames = Math.max(1, Math.round(shot.durationSec * fps));
    const isEditorial = shot.stageStyle === 'editorial-dark' || shot.stageStyle === 'editorial-cream';

    if (isRealVideoClip) {
      inputArgs.push(`-ss ${shot.sourceInSec.toFixed(2)} -t ${shot.durationSec.toFixed(2)} -i "${file}"`);
      const padColor = shot.stageStyle === 'editorial-cream' ? '0xF4F0E8' : '0x070708';
      const innerW = isEditorial ? Math.round((width * 0.87) / 2) * 2 : width;
      const innerH = isEditorial ? Math.round((height * 0.575) / 2) * 2 : height;
      const baseChain = [
        `crop=464:592:2:130`,
        `scale=${innerW}:${innerH}:force_original_aspect_ratio=decrease`,
        `pad=${width}:${height}:(ow-iw)/2:${isEditorial ? Math.round(height * 0.145) : '(oh-ih)/2'}:color=${padColor}`,
        `fps=${fps}`,
        `setsar=1`,
        `format=yuv420p`,
      ];
      if (settings.applyColorGrade) {
        const node = edl.colorNodes.find((n) => n.id === shot.colorNodeId);
        const colorChain = buildColorFilterChain(node);
        if (colorChain) baseChain.push(colorChain);
      }
      filterChains.push(`[${i}:v]${baseChain.join(',')}[v${i}]`);
    } else {
      inputArgs.push(`-loop 1 -t ${shot.durationSec.toFixed(2)} -i "${file}"`);

      const zStart = clamp(shot.camera.zoomStart, 1, 1.35);
      const zEnd = clamp(shot.camera.zoomEnd, 1, 1.35);
      const zDelta = zEnd - zStart;
      const zExpr = `${zStart.toFixed(3)}+(${zDelta.toFixed(3)})*(on/${frames})`;

      const baseChain = [
        `scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase`,
        `crop=${width * 2}:${height * 2}`,
        `zoompan=z='${zExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`,
        `setsar=1`,
        `format=yuv420p`,
      ];

      if (settings.applyColorGrade) {
        const node = edl.colorNodes.find((n) => n.id === shot.colorNodeId);
        const colorChain = buildColorFilterChain(node);
        if (colorChain) baseChain.push(colorChain);
      }

      filterChains.push(`[${i}:v]${baseChain.join(',')}[v${i}]`);
    }
    concatInputs.push(`[v${i}]`);
  });

  filterChains.push(`${concatInputs.join('')}concat=n=${edl.shots.length}:v=1:a=0[vconcat]`);

  let lastVideoLabel = '[vconcat]';
  if (settings.burnInMotion && (options?.overlayCount ?? edl.motionLayers.length) > 0) {
    const count = options?.overlayCount ?? edl.motionLayers.length;
    edl.motionLayers.slice(0, count).forEach((layer, idx) => {
      const inputIdx = edl.shots.length + idx;
      inputArgs.push(`-i "overlays/${layer.id}_${layer.direction}.png"`);
      const nextLabel = idx === count - 1 ? '[vout]' : `[vov${idx}]`;
      const start = layer.startSec.toFixed(2);
      const end = (layer.startSec + layer.durationSec).toFixed(2);
      filterChains.push(
        `${lastVideoLabel}[${inputIdx}:v]overlay=0:0:enable='between(t,${start},${end})'${nextLabel}`
      );
      lastVideoLabel = nextLabel;
    });
  } else {
    filterChains.push(`${lastVideoLabel}null[vout]`);
    lastVideoLabel = '[vout]';
  }

  if (settings.includeAudio && !isRealVideoClip) {
    inputArgs.push(`-f lavfi -t ${edl.totalDurationSec.toFixed(2)} -i "anullsrc=channel_layout=stereo:sample_rate=48000"`);
  }

  const codecArg = settings.codec === 'h265' ? 'libx265 -tag:v hvc1' : 'libx264 -profile:v high -level 4.1';
  const audioArgs = settings.includeAudio
    ? isRealVideoClip
      ? `-af "highpass=f=85,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11" -c:a aac -b:a 192k -shortest`
      : `-c:a aac -b:a 192k -shortest`
    : `-an`;
  const filterComplex = filterChains.join('; \\\n  ');

  const command = [
    `ffmpeg -y`,
    ...inputArgs,
    `-filter_complex "${filterChains.join(';')}"`,
    `-map "[vout]"`,
    settings.includeAudio
      ? isRealVideoClip
        ? `-map 0:a`
        : `-map ${edl.shots.length + (settings.burnInMotion ? (options?.overlayCount ?? edl.motionLayers.length) : 0)}:a`
      : '',
    `-c:v ${codecArg} -preset medium -crf ${settings.crf} -pix_fmt yuv420p -movflags +faststart`,
    audioArgs,
    `"${outputFile}"`,
  ]
    .filter(Boolean)
    .join(' \\\n  ');

  return { filterComplex, command };
}
