import type {
  ColorGradeNode,
  EasingCurve,
  EditDecisionList,
  MotionLayer,
  Shot,
} from '../shared/types.ts';
import { detectTextDirection } from '../data/sampleProject.ts';

export function applyEasing(t: number, curve: EasingCurve): number {
  const x = Math.max(0, Math.min(1, t));
  switch (curve) {
    case 'linear':
      return x;
    case 'cubic-out':
      return 1 - Math.pow(1 - x, 3);
    case 'cubic-in-out':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'expo-out':
      return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
    case 'spring-snappy': {
      const c1 = 1.70158;
      const c3 = c1 + 1;
      return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
    }
    default:
      return x;
  }
}

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function getActiveShotAtTime(edl: EditDecisionList, timeSec: number): Shot | undefined {
  return (
    edl.shots.find(
      (s) => timeSec >= s.timelineStartSec && timeSec < s.timelineStartSec + s.durationSec
    ) ?? edl.shots[edl.shots.length - 1]
  );
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  canvasW: number,
  canvasH: number,
  zoom: number,
  panX: number,
  panY: number
): void {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const canvasRatio = canvasW / Math.max(1, canvasH);
  let baseW = canvasW;
  let baseH = canvasH;
  if (imgRatio > canvasRatio) {
    baseW = canvasH * imgRatio;
  } else {
    baseH = canvasW / imgRatio;
  }
  const drawW = baseW * zoom;
  const drawH = baseH * zoom;
  const offsetX = (canvasW - drawW) / 2 + panX * canvasW;
  const offsetY = (canvasH - drawH) / 2 + panY * canvasH;
  ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
}

function drawColorFinishing(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  node: ColorGradeNode | undefined,
  timeSec: number
): void {
  if (!node) return;

  // Temperature & tint wash
  if (node.temperature > 0.02) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = `rgba(240, 174, 88, ${Math.min(0.45, node.temperature * 0.45)})`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  } else if (node.temperature < -0.02) {
    ctx.save();
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = `rgba(74, 146, 188, ${Math.min(0.45, Math.abs(node.temperature) * 0.45)})`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Halation warm bloom around center-upper highlights
  if (node.halation > 0.04) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const grad = ctx.createRadialGradient(w * 0.56, h * 0.38, w * 0.04, w * 0.56, h * 0.38, w * 0.55);
    grad.addColorStop(0, hexToRgba(node.highlightsHex, node.halation * 0.22));
    grad.addColorStop(0.6, hexToRgba(node.highlightsHex, node.halation * 0.06));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Subtle shadow split tint
  if (node.shadowsHex) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = hexToRgba(node.shadowsHex, 0.14);
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Vignette
  if (node.vignette > 0.04) {
    ctx.save();
    const grad = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.28, w / 2, h / 2, Math.max(w, h) * 0.72);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(4,5,7,${Math.min(0.85, node.vignette * 0.85)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Organic 35mm grain speckles (deterministic per frame bucket so scrubbing feels alive)
  if (node.filmGrain > 0.03) {
    ctx.save();
    const count = Math.round(node.filmGrain * 380);
    const seedBase = Math.floor(timeSec * 12) * 131;
    ctx.fillStyle = `rgba(245, 240, 232, ${Math.min(0.18, node.filmGrain * 0.22)})`;
    for (let i = 0; i < count; i++) {
      const rx = ((Math.sin(seedBase + i * 12.9898) * 43758.5453) % 1 + 1) % 1;
      const ry = ((Math.sin(seedBase + i * 78.233) * 19341.123) % 1 + 1) % 1;
      const size = (i % 3 === 0 ? 1.8 : 1.0) * (w / 960);
      ctx.fillRect(rx * w, ry * h, size, size);
    }
    ctx.restore();
  }
}

export function drawMotionLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  layer: MotionLayer,
  timeSec: number,
  forceFullOpacity = false
): void {
  const localT = timeSec - layer.startSec;
  if (!forceFullOpacity && (localT < 0 || localT > layer.durationSec)) return;

  const enterDur = Math.max(0.05, layer.enterSec);
  const exitDur = Math.max(0.05, layer.exitSec);
  const enterProgress = forceFullOpacity ? 1 : applyEasing(localT / enterDur, layer.easing);
  const exitProgress = forceFullOpacity
    ? 1
    : localT > layer.durationSec - exitDur
      ? Math.max(0, (layer.durationSec - localT) / exitDur)
      : 1;
  const alpha = forceFullOpacity ? 1 : Math.min(enterProgress, exitProgress);

  const effectiveDir =
    layer.direction === 'auto' ? detectTextDirection(layer.text) : layer.direction;
  const isRtl = effectiveDir === 'rtl';

  const mainFontSize = Math.max(16, Math.round(h * layer.fontSizeRatio));
  const subFontSize = Math.max(10, Math.round(mainFontSize * 0.34));
  const primaryFont = isRtl
    ? `"${layer.fontFamily}", "Vazirmatn", "Noto Sans Arabic", sans-serif`
    : `"${layer.fontFamily}", "Plus Jakarta Sans", sans-serif`;

  const anchorX = layer.positionX * w;
  const anchorY = layer.positionY * h;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.direction = effectiveDir;
  ctx.textBaseline = 'middle';

  // Measure text bounds cleanly for scrim / mask reveal
  ctx.font = `${layer.fontWeight} ${mainFontSize}px ${primaryFont}`;
  const mainMetrics = ctx.measureText(layer.text);
  const mainW = mainMetrics.width;

  const subFont =
    layer.subtext && detectTextDirection(layer.subtext) === 'rtl'
      ? `"Vazirmatn", "Noto Sans Arabic", sans-serif`
      : `"IBM Plex Mono", "Plus Jakarta Sans", monospace`;
  ctx.font = `500 ${subFontSize}px ${subFont}`;
  const subW = layer.subtext ? ctx.measureText(layer.subtext).width : 0;

  const padX = Math.round(h * 0.032);
  const padY = Math.round(h * 0.022);
  const boxW = Math.max(mainW, subW) + padX * 2;
  const boxH = mainFontSize + (layer.subtext ? subFontSize * 1.9 : 0) + padY * 1.6;

  let textAlign: CanvasTextAlign = layer.alignment;
  if (layer.alignment === 'left' && isRtl && layer.type !== 'callout') {
    textAlign = 'right';
  }
  ctx.textAlign = textAlign;

  let boxLeft = anchorX - boxW / 2;
  if (textAlign === 'left') boxLeft = anchorX - padX;
  if (textAlign === 'right') boxLeft = anchorX - boxW + padX;
  const boxTop = anchorY - boxH / 2;

  // Mask & slide animation transform + subtle hold-phase drift so playback feels alive
  let translateX = 0;
  let translateY = 0;
  let scale = 1;
  if (!forceFullOpacity) {
    const holdRatio = Math.max(0, Math.min(1, localT / Math.max(0.1, layer.durationSec)));
    const subtleDrift = (holdRatio - 0.5) * (isRtl ? -10 : 10);
    if (layer.maskStyle === 'wipe-up') {
      translateY = (1 - enterProgress) * mainFontSize * 0.7 - holdRatio * 6;
    } else if (layer.maskStyle === 'wipe-rtl') {
      translateX = (1 - enterProgress) * (isRtl ? 36 : -36) + subtleDrift * 0.6;
    } else if (layer.maskStyle === 'fade-scale') {
      scale = 0.94 + 0.06 * enterProgress + holdRatio * 0.03;
    } else if (layer.maskStyle === 'clip-box') {
      ctx.beginPath();
      const revealW = boxW * enterProgress;
      if (isRtl) {
        ctx.rect(boxLeft + boxW - revealW, boxTop - 8, revealW, boxH + 16);
      } else {
        ctx.rect(boxLeft, boxTop - 8, revealW, boxH + 16);
      }
      ctx.clip();
      translateX = subtleDrift * 0.35;
    } else {
      translateX = subtleDrift * 0.4;
    }
  }

  ctx.translate(anchorX, anchorY);
  ctx.scale(scale, scale);
  ctx.translate(-anchorX + translateX, -anchorY + translateY);

  // Scrim / backing plate for reliable WCAG contrast over any video frame
  if (layer.type === 'lower-third' || layer.type === 'callout' || layer.backdropOpacity > 0.05) {
    const bgAlpha = layer.type === 'kinetic-title' ? Math.min(0.42, layer.backdropOpacity) : Math.max(0.4, layer.backdropOpacity);
    if (layer.type === 'kinetic-title') {
      const grad = ctx.createRadialGradient(anchorX, anchorY, 10, anchorX, anchorY, Math.max(boxW * 0.75, h * 0.35));
      grad.addColorStop(0, `rgba(8, 10, 14, ${bgAlpha})`);
      grad.addColorStop(1, 'rgba(8, 10, 14, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(boxLeft - w * 0.25, boxTop - h * 0.16, boxW + w * 0.5, boxH + h * 0.32);
    } else {
      ctx.fillStyle = `rgba(11, 13, 17, ${bgAlpha})`;
      ctx.fillRect(boxLeft, boxTop, boxW, boxH);
      // Thin accent hairline rule on the reading-start edge (right for RTL, left for LTR)
      ctx.fillStyle = layer.accentColor;
      if (isRtl) {
        ctx.fillRect(boxLeft + boxW - 3, boxTop, 3, boxH);
      } else {
        ctx.fillRect(boxLeft, boxTop, 3, boxH);
      }
    }
  }

  // Primary shaped text (RTL Kurdish/Arabic or LTR Latin)
  ctx.font = `${layer.fontWeight} ${mainFontSize}px ${primaryFont}`;
  ctx.fillStyle = layer.textColor;
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = layer.type === 'kinetic-title' ? 18 : 6;
  const mainY = layer.subtext ? anchorY - subFontSize * 0.75 : anchorY;
  ctx.fillText(layer.text, anchorX, mainY);

  // Subtle subtext / metadata line
  if (layer.subtext) {
    const subDir = detectTextDirection(layer.subtext);
    ctx.direction = subDir;
    ctx.shadowBlur = 0;
    ctx.font = `500 ${subFontSize}px ${subFont}`;
    ctx.fillStyle = layer.type === 'kinetic-title' ? layer.accentColor : 'rgba(232, 236, 242, 0.78)';
    const subY = mainY + mainFontSize * 0.78;
    ctx.fillText(layer.subtext, anchorX, subY);
  }

  ctx.restore();
}

export function renderFrameToCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  edl: EditDecisionList,
  timeSec: number,
  imageCache: Map<string, HTMLImageElement>,
  clipUrlsById: Map<string, string>,
  options?: {
    showSafeGuides?: boolean;
    applyColorGrade?: boolean;
    burnInMotion?: boolean;
  }
): void {
  const applyGrade = options?.applyColorGrade !== false;
  const drawMotion = options?.burnInMotion !== false;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#090B0E';
  ctx.fillRect(0, 0, w, h);

  const shot = getActiveShotAtTime(edl, timeSec);
  if (!shot) return;

  const localT = Math.max(0, timeSec - shot.timelineStartSec);
  const progress = Math.min(1, localT / Math.max(0.01, shot.durationSec));
  const eased = applyEasing(progress, shot.camera.easing);

  const zoom = shot.camera.zoomStart + (shot.camera.zoomEnd - shot.camera.zoomStart) * eased;
  const panX = shot.camera.panXStart + (shot.camera.panXEnd - shot.camera.panXStart) * eased;
  const panY = shot.camera.panYStart + (shot.camera.panYEnd - shot.camera.panYStart) * eased;

  const colorNode = applyGrade ? edl.colorNodes.find((n) => n.id === shot.colorNodeId) : undefined;
  const clipUrl = clipUrlsById.get(shot.clipId);
  const img = clipUrl ? imageCache.get(clipUrl) : undefined;

  if (img && img.complete && img.naturalWidth > 0) {
    ctx.save();
    if (colorNode) {
      const brightness = Math.max(0.4, 1 + colorNode.exposure * 0.45);
      const contrast = Math.max(0.5, colorNode.contrast);
      const saturate = Math.max(0, colorNode.saturation);
      const sepia = colorNode.lutPreset === 'desert-ochre' ? 0.14 : colorNode.lutPreset === 'high-contrast-mono' ? 0 : 0.04;
      const gray = colorNode.lutPreset === 'high-contrast-mono' ? 1 : 0;
      ctx.filter = `brightness(${brightness.toFixed(2)}) contrast(${contrast.toFixed(2)}) saturate(${saturate.toFixed(2)}) sepia(${sepia}) grayscale(${gray})`;
    }
    drawCoverImage(ctx, img, w, h, zoom, panX, panY);
    ctx.restore();
  } else {
    // Styled fallback slate if asset is still loading
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#141920');
    grad.addColorStop(1, '#1E242D');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#8F98A8';
    ctx.font = `500 ${Math.round(h * 0.036)}px "IBM Plex Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(shot.label, w / 2, h / 2);
  }

  // Transition in effect
  if (localT < shot.transitionDurationSec && shot.transitionIn !== 'cut') {
    const tr = Math.max(0, Math.min(1, localT / Math.max(0.05, shot.transitionDurationSec)));
    const easedTr = applyEasing(tr, 'cubic-out');
    if (shot.transitionIn === 'dip-to-black') {
      ctx.fillStyle = `rgba(0,0,0,${1 - easedTr})`;
      ctx.fillRect(0, 0, w, h);
    } else if (shot.transitionIn === 'cross-dissolve' && shot.index > 0) {
      const prevShot = edl.shots[shot.index - 1];
      const prevUrl = prevShot ? clipUrlsById.get(prevShot.clipId) : undefined;
      const prevImg = prevUrl ? imageCache.get(prevUrl) : undefined;
      if (prevImg && prevImg.complete && prevImg.naturalWidth > 0) {
        ctx.save();
        ctx.globalAlpha = 1 - easedTr;
        drawCoverImage(ctx, prevImg, w, h, prevShot.camera.zoomEnd, prevShot.camera.panXEnd, prevShot.camera.panYEnd);
        ctx.restore();
      }
    } else if (shot.transitionIn === 'whip-pan' && shot.index > 0) {
      const prevShot = edl.shots[shot.index - 1];
      const prevUrl = prevShot ? clipUrlsById.get(prevShot.clipId) : undefined;
      const prevImg = prevUrl ? imageCache.get(prevUrl) : undefined;
      if (prevImg && prevImg.complete && prevImg.naturalWidth > 0) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - easedTr * 1.15);
        drawCoverImage(ctx, prevImg, w, h, prevShot.camera.zoomEnd + 0.04, prevShot.camera.panXEnd - easedTr * 0.45, prevShot.camera.panYEnd);
        ctx.restore();
      }
      ctx.fillStyle = `rgba(229, 164, 59, ${(1 - easedTr) * 0.1})`;
      ctx.fillRect(0, 0, w, h);
    } else if (shot.transitionIn === 'zoom-blur' && img && img.complete && img.naturalWidth > 0) {
      ctx.save();
      ctx.globalAlpha = (1 - easedTr) * 0.5;
      drawCoverImage(ctx, img, w, h, zoom + (1 - easedTr) * 0.22, panX, panY);
      ctx.restore();
    } else if (shot.transitionIn === 'match-cut') {
      ctx.fillStyle = `rgba(245, 239, 228, ${(1 - easedTr) * 0.12})`;
      ctx.fillRect(0, 0, w, h);
    }
  }

  // Color finishing pass (halations, grain, vignette, temperature wash)
  drawColorFinishing(ctx, w, h, colorNode, timeSec);

  // Motion Graphics Layers
  if (drawMotion) {
    for (const layer of edl.motionLayers) {
      drawMotionLayer(ctx, w, h, layer, timeSec);
    }
  }

  // Optional title-safe / action-safe guides
  if (options?.showSafeGuides) {
    ctx.save();
    ctx.strokeStyle = 'rgba(229, 164, 59, 0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 5]);
    ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
    ctx.strokeStyle = 'rgba(240, 242, 245, 0.2)';
    ctx.strokeRect(w * 0.1, h * 0.1, w * 0.8, h * 0.8);
    ctx.restore();
  }
}

/**
 * Rasterize a single motion layer to a transparent PNG at target render resolution.
 * Using the browser canvas guarantees authentic HarfBuzz/CoreText/Pango shaping for
 * Kurdish Sorani & Arabic RTL ligatures before FFmpeg composites the overlay track.
 */
export function renderMotionOverlayPng(
  layer: MotionLayer,
  width: number,
  height: number
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.clearRect(0, 0, width, height);
  drawMotionLayer(ctx, width, height, layer, layer.startSec + layer.enterSec + 0.2, true);
  return canvas.toDataURL('image/png');
}
