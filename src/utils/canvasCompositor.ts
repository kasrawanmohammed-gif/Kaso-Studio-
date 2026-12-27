import type {
  ColorGradeNode,
  EasingCurve,
  EditDecisionList,
  MotionLayer,
  Shot,
} from '../shared/types.ts';
import { detectTextDirection } from '../data/sampleProject.ts';

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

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

type VisualSource =
  | { kind: 'video'; el: HTMLVideoElement; width: number; height: number }
  | { kind: 'image'; el: HTMLImageElement; width: number; height: number };

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawCoverSource(
  ctx: CanvasRenderingContext2D,
  source: VisualSource,
  dstX: number,
  dstY: number,
  dstW: number,
  dstH: number,
  zoom: number,
  panX: number,
  panY: number,
  crop?: CropRect
): void {
  const sx = crop ? crop.x : 0;
  const sy = crop ? crop.y : 0;
  const sw = crop ? crop.w : source.width;
  const sh = crop ? crop.h : source.height;
  const srcRatio = sw / Math.max(1, sh);
  const dstRatio = dstW / Math.max(1, dstH);

  let baseW = dstW;
  let baseH = dstH;
  if (srcRatio > dstRatio) {
    baseW = dstH * srcRatio;
  } else {
    baseH = dstW / srcRatio;
  }
  const drawW = baseW * zoom;
  const drawH = baseH * zoom;
  const offsetX = dstX + (dstW - drawW) / 2 + panX * dstW;
  const offsetY = dstY + (dstH - drawH) / 2 + panY * dstH;
  ctx.drawImage(source.el, sx, sy, sw, sh, offsetX, offsetY, drawW, drawH);
}

function drawColorFinishing(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  node: ColorGradeNode | undefined,
  timeSec: number,
  skipVignette = false
): void {
  if (!node) return;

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

  if (node.shadowsHex && !skipVignette) {
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = hexToRgba(node.shadowsHex, 0.14);
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  if (node.vignette > 0.04 && !skipVignette) {
    ctx.save();
    const grad = ctx.createRadialGradient(
      w / 2,
      h / 2,
      Math.min(w, h) * 0.28,
      w / 2,
      h / 2,
      Math.max(w, h) * 0.72
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, `rgba(4,5,7,${Math.min(0.85, node.vignette * 0.85)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  if (node.filmGrain > 0.03) {
    ctx.save();
    const count = Math.round(node.filmGrain * 280);
    const seedBase = Math.floor(timeSec * 12) * 131;
    ctx.fillStyle = `rgba(245, 240, 232, ${Math.min(0.14, node.filmGrain * 0.18)})`;
    for (let i = 0; i < count; i++) {
      const rx = ((Math.sin(seedBase + i * 12.9898) * 43758.5453) % 1 + 1) % 1;
      const ry = ((Math.sin(seedBase + i * 78.233) * 19341.123) % 1 + 1) % 1;
      const size = (i % 3 === 0 ? 1.8 : 1.0) * (w / 960);
      ctx.fillRect(rx * w, ry * h, size, size);
    }
    ctx.restore();
  }
}

function drawEditorialBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  isCream: boolean,
  shot: Shot,
  timeSec: number,
  totalDurationSec: number
): void {
  // Base matte editorial paper or obsidian noir (matching Motion_inspiration reference video)
  ctx.fillStyle = isCream ? '#F4F0E8' : '#070708';
  ctx.fillRect(0, 0, w, h);

  // Subtle radial atmosphere wash
  ctx.save();
  const glow = ctx.createRadialGradient(w * 0.5, h * 0.44, w * 0.05, w * 0.5, h * 0.44, Math.max(w, h) * 0.7);
  if (isCream) {
    glow.addColorStop(0, 'rgba(255, 253, 248, 0.85)');
    glow.addColorStop(1, 'rgba(226, 219, 206, 0.65)');
  } else {
    glow.addColorStop(0, 'rgba(28, 30, 36, 0.45)');
    glow.addColorStop(1, 'rgba(5, 5, 7, 0.0)');
  }
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  // Faint technical micro-grid matching the reference video's drafting aesthetic
  const gridStep = Math.max(28, Math.round(Math.min(w, h) * 0.075));
  ctx.save();
  ctx.strokeStyle = isCream ? 'rgba(18, 20, 24, 0.055)' : 'rgba(255, 255, 255, 0.045)';
  ctx.lineWidth = Math.max(0.75, w / 900);
  ctx.beginPath();
  for (let x = gridStep / 2; x < w; x += gridStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let y = gridStep / 2; y < h; y += gridStep) {
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  // Registration crosshairs at 4 outer corners
  const margin = Math.round(w * 0.065);
  const arm = Math.round(Math.min(w, h) * 0.018);
  ctx.strokeStyle = isCream ? 'rgba(17, 18, 21, 0.28)' : 'rgba(255, 255, 255, 0.26)';
  ctx.lineWidth = Math.max(1, w / 540);
  const corners = [
    [margin, margin],
    [w - margin, margin],
    [margin, h - margin],
    [w - margin, h - margin],
  ];
  for (const [cx, cy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx - arm, cy);
    ctx.lineTo(cx + arm, cy);
    ctx.moveTo(cx, cy - arm);
    ctx.lineTo(cx, cy + arm);
    ctx.stroke();
  }
  ctx.restore();

  // Top editorial eyebrow row (English LTR on left + Sorani RTL on right)
  const headerY = Math.round(h * 0.088);
  const accent = isCream ? '#E11D24' : '#F21B23';
  const inkMuted = isCream ? 'rgba(17, 18, 21, 0.72)' : 'rgba(244, 240, 232, 0.78)';
  const fontSize = Math.max(11, Math.round(h * 0.02));

  if (shot.eyebrowLabel) {
    ctx.save();
    ctx.fillStyle = accent;
    const dotR = Math.max(3, Math.round(fontSize * 0.26));
    ctx.beginPath();
    ctx.arc(margin + dotR, headerY, dotR, 0, Math.PI * 2);
    ctx.fill();

    ctx.direction = 'ltr';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${fontSize}px "IBM Plex Mono", "Plus Jakarta Sans", monospace`;
    ctx.fillStyle = inkMuted;
    ctx.fillText(shot.eyebrowLabel, margin + dotR * 3.4, headerY + 0.5);
    ctx.restore();
  }

  if (shot.eyebrowRtl) {
    ctx.save();
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(fontSize * 1.15)}px "Vazirmatn", "Noto Sans Arabic", sans-serif`;
    ctx.fillStyle = isCream ? '#111215' : '#F5F2EB';
    ctx.fillText(shot.eyebrowRtl, w - margin, headerY);
    ctx.restore();
  }

  // Thin editorial rule beneath header
  ctx.save();
  ctx.fillStyle = isCream ? 'rgba(17, 18, 21, 0.12)' : 'rgba(255, 255, 255, 0.12)';
  ctx.fillRect(margin, Math.round(h * 0.115), w - margin * 2, Math.max(1, h / 960));
  ctx.restore();

  // Bottom progress bar hairline in signal red
  const progress = Math.max(0, Math.min(1, timeSec / Math.max(0.1, totalDurationSec)));
  const barY = Math.round(h * 0.945);
  const barW = w - margin * 2;
  const barH = Math.max(2, Math.round(h * 0.004));
  ctx.save();
  ctx.fillStyle = isCream ? 'rgba(17, 18, 21, 0.14)' : 'rgba(255, 255, 255, 0.14)';
  ctx.fillRect(margin, barY, barW, barH);
  ctx.fillStyle = accent;
  ctx.fillRect(margin, barY, barW * progress, barH);
  ctx.restore();
}

/**
 * Draws word-by-word animated RTL Kurdish (Sorani) karaoke captions with full ligature shaping.
 * Each full word is shaped intact via ctx.direction = 'rtl' and laid out right-to-left.
 * The active spoken word pops in Signal Red with soft glow/contrast matching the reference video.
 */
function drawWordByWordKaraokeCaption(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  layer: MotionLayer,
  timeSec: number,
  isCreamStage: boolean,
  forceFullOpacity = false
): void {
  const words = layer.words ?? [];
  if (words.length === 0) return;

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
  const layerAlpha = forceFullOpacity ? 1 : Math.min(1, Math.min(enterProgress, exitProgress));

  const useCream = layer.captionTheme === 'cream-red' || (isCreamStage && layer.captionTheme !== 'obsidian-red');
  const activeColor = layer.accentColor || (useCream ? '#E11D24' : '#FF2B34');
  const spokenColor = useCream ? '#111215' : '#F7F5F0';
  const upcomingColor = useCream ? 'rgba(17, 18, 21, 0.42)' : 'rgba(247, 245, 240, 0.48)';

  const effectiveDir =
    layer.direction === 'auto' ? detectTextDirection(layer.text) : layer.direction;
  const isRtl = effectiveDir === 'rtl';

  const baseFontSize = Math.max(20, Math.round(h * layer.fontSizeRatio));
  const primaryFont = isRtl
    ? `"${layer.fontFamily}", "Vazirmatn", "Noto Sans Arabic", sans-serif`
    : `"${layer.fontFamily}", "Plus Jakarta Sans", sans-serif`;

  ctx.save();
  ctx.globalAlpha = layerAlpha;
  ctx.direction = effectiveDir;
  ctx.textBaseline = 'middle';
  ctx.font = `${layer.fontWeight} ${baseFontSize}px ${primaryFont}`;

  const maxLineWidth = w * 0.86;
  const spaceW = Math.max(baseFontSize * 0.34, ctx.measureText(' ').width * 1.15);

  // Measure every intact word and wrap into balanced lines
  type MeasuredWord = {
    word: { text: string; startSec: number; endSec: number };
    width: number;
    index: number;
  };
  const lines: MeasuredWord[][] = [];
  let currentLine: MeasuredWord[] = [];
  let currentLineW = 0;

  words.forEach((word, idx) => {
    const ww = ctx.measureText(word.text).width;
    const projectedW = currentLine.length === 0 ? ww : currentLineW + spaceW + ww;
    if (currentLine.length > 0 && projectedW > maxLineWidth) {
      lines.push(currentLine);
      currentLine = [{ word, width: ww, index: idx }];
      currentLineW = ww;
    } else {
      currentLine.push({ word, width: ww, index: idx });
      currentLineW = projectedW;
    }
  });
  if (currentLine.length > 0) lines.push(currentLine);

  const lineHeight = baseFontSize * 1.48;
  const blockH = lines.length * lineHeight;
  const centerX = layer.positionX * w;
  const centerY = layer.positionY * h;
  const firstLineY = centerY - blockH / 2 + lineHeight / 2;

  // Render subtle entrance lift
  const liftY = forceFullOpacity ? 0 : (1 - enterProgress) * baseFontSize * 0.28;
  ctx.translate(0, liftY);

  // Determine active word index cleanly
  let activeIdx = -1;
  for (let i = 0; i < words.length; i++) {
    if (timeSec >= words[i].startSec && timeSec < words[i].endSec) {
      activeIdx = i;
      break;
    }
  }
  if (activeIdx === -1 && forceFullOpacity && words.length > 0) {
    activeIdx = Math.min(1, words.length - 1);
  }

  lines.forEach((line, lineIdx) => {
    const lineY = firstLineY + lineIdx * lineHeight;
    const totalLineW =
      line.reduce((sum, item) => sum + item.width, 0) + spaceW * Math.max(0, line.length - 1);

    // For RTL, start cursor on the right edge of the centered line and advance leftward
    let cursorX = isRtl ? centerX + totalLineW / 2 : centerX - totalLineW / 2;

    line.forEach((item) => {
      const wordCenterX = isRtl ? cursorX - item.width / 2 : cursorX + item.width / 2;
      const isActive = item.index === activeIdx;
      const isSpoken =
        activeIdx !== -1 ? item.index < activeIdx : timeSec >= item.word.endSec;

      let scale = 1;
      if (isActive && !forceFullOpacity) {
        const wDur = Math.max(0.08, item.word.endSec - item.word.startSec);
        const wProg = Math.min(1, Math.max(0, (timeSec - item.word.startSec) / Math.min(0.2, wDur)));
        scale = 1 + 0.14 * applyEasing(wProg, 'spring-snappy');
      } else if (isActive) {
        scale = 1.1;
      }

      ctx.save();
      ctx.translate(wordCenterX, lineY);
      ctx.scale(scale, scale);
      ctx.direction = effectiveDir;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `${isActive ? 700 : layer.fontWeight} ${baseFontSize}px ${primaryFont}`;

      if (isActive) {
        if (!useCream) {
          // Soft signal-red glow halo matching Motion_inspiration reference dark frames
          ctx.shadowColor = hexToRgba(activeColor, 0.85);
          ctx.shadowBlur = Math.round(baseFontSize * 0.48);
        } else {
          ctx.shadowColor = 'rgba(225, 29, 36, 0.22)';
          ctx.shadowBlur = Math.round(baseFontSize * 0.22);
        }
        ctx.fillStyle = activeColor;
        // Thin crisp outline for high contrast against any background
        ctx.lineWidth = Math.max(1.5, baseFontSize * 0.06);
        ctx.strokeStyle = useCream ? 'rgba(244, 240, 232, 0.92)' : 'rgba(7, 7, 8, 0.85)';
        ctx.strokeText(item.word.text, 0, 0);
        ctx.fillText(item.word.text, 0, 0);
      } else {
        ctx.shadowColor = useCream ? 'rgba(244, 240, 232, 0.6)' : 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = useCream ? 4 : 10;
        ctx.lineWidth = Math.max(1.2, baseFontSize * 0.05);
        ctx.strokeStyle = useCream ? 'rgba(244, 240, 232, 0.85)' : 'rgba(7, 7, 8, 0.78)';
        ctx.strokeText(item.word.text, 0, 0);
        ctx.fillStyle = isSpoken ? spokenColor : upcomingColor;
        ctx.fillText(item.word.text, 0, 0);
      }
      ctx.restore();

      cursorX = isRtl ? cursorX - item.width - spaceW : cursorX + item.width + spaceW;
    });
  });

  // Clean bilingual English cue below the Sorani karaoke caption
  const engCue = layer.englishSubtext || layer.subtext;
  if (engCue) {
    const subSize = Math.max(11, Math.round(baseFontSize * 0.34));
    const subY = firstLineY + (lines.length - 1) * lineHeight + baseFontSize * 0.88;
    ctx.save();
    ctx.direction = detectTextDirection(engCue);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowBlur = 0;
    ctx.font = `500 ${subSize}px "IBM Plex Mono", "Plus Jakarta Sans", monospace`;
    ctx.fillStyle = useCream ? 'rgba(17, 18, 21, 0.62)' : 'rgba(244, 240, 232, 0.66)';
    ctx.fillText(engCue, centerX, subY);
    ctx.restore();
  }

  ctx.restore();
}

export function drawMotionLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  layer: MotionLayer,
  timeSec: number,
  forceFullOpacity = false,
  isCreamStage = false
): void {
  // Route word-timed karaoke captions through the dedicated RTL word-by-word renderer
  if (layer.words && layer.words.length > 0) {
    drawWordByWordKaraokeCaption(ctx, w, h, layer, timeSec, isCreamStage, forceFullOpacity);
    return;
  }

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

  if (layer.type === 'lower-third' || layer.type === 'callout' || layer.backdropOpacity > 0.05) {
    const bgAlpha =
      layer.type === 'kinetic-title'
        ? Math.min(0.42, layer.backdropOpacity)
        : Math.max(0.4, layer.backdropOpacity);
    if (layer.type === 'kinetic-title') {
      const grad = ctx.createRadialGradient(
        anchorX,
        anchorY,
        10,
        anchorX,
        anchorY,
        Math.max(boxW * 0.75, h * 0.35)
      );
      grad.addColorStop(0, `rgba(8, 10, 14, ${bgAlpha})`);
      grad.addColorStop(1, 'rgba(8, 10, 14, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(boxLeft - w * 0.25, boxTop - h * 0.16, boxW + w * 0.5, boxH + h * 0.32);
    } else {
      ctx.fillStyle = `rgba(11, 13, 17, ${bgAlpha})`;
      ctx.fillRect(boxLeft, boxTop, boxW, boxH);
      ctx.fillStyle = layer.accentColor;
      if (isRtl) {
        ctx.fillRect(boxLeft + boxW - 3, boxTop, 3, boxH);
      } else {
        ctx.fillRect(boxLeft, boxTop, 3, boxH);
      }
    }
  }

  ctx.font = `${layer.fontWeight} ${mainFontSize}px ${primaryFont}`;
  ctx.fillStyle = layer.textColor;
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = layer.type === 'kinetic-title' ? 18 : 6;
  const mainY = layer.subtext ? anchorY - subFontSize * 0.75 : anchorY;
  ctx.fillText(layer.text, anchorX, mainY);

  if (layer.subtext) {
    const subDir = detectTextDirection(layer.subtext);
    ctx.direction = subDir;
    ctx.shadowBlur = 0;
    ctx.font = `500 ${subFontSize}px ${subFont}`;
    ctx.fillStyle =
      layer.type === 'kinetic-title' ? layer.accentColor : 'rgba(232, 236, 242, 0.78)';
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
    videoCache?: Map<string, HTMLVideoElement>;
    clipCropRectsById?: Map<string, CropRect>;
  }
): void {
  const applyGrade = options?.applyColorGrade !== false;
  const drawMotion = options?.burnInMotion !== false;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#090B0E';
  ctx.fillRect(0, 0, w, h);

  const shot = getActiveShotAtTime(edl, timeSec);
  if (!shot) return;

  const isEditorial = shot.stageStyle === 'editorial-dark' || shot.stageStyle === 'editorial-cream';
  const isCreamStage = shot.stageStyle === 'editorial-cream';

  const localT = Math.max(0, timeSec - shot.timelineStartSec);
  const progress = Math.min(1, localT / Math.max(0.01, shot.durationSec));
  const eased = applyEasing(progress, shot.camera.easing);

  const zoom = shot.camera.zoomStart + (shot.camera.zoomEnd - shot.camera.zoomStart) * eased;
  const panX = shot.camera.panXStart + (shot.camera.panXEnd - shot.camera.panXStart) * eased;
  const panY = shot.camera.panYStart + (shot.camera.panYEnd - shot.camera.panYStart) * eased;

  const colorNode = applyGrade ? edl.colorNodes.find((n) => n.id === shot.colorNodeId) : undefined;
  const clipUrl = clipUrlsById.get(shot.clipId);
  const videoEl = clipUrl ? options?.videoCache?.get(clipUrl) : undefined;
  const imgEl = clipUrl ? imageCache.get(clipUrl) : undefined;
  const cropRect = options?.clipCropRectsById?.get(shot.clipId);

  const source: VisualSource | null =
    videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0
      ? { kind: 'video', el: videoEl, width: videoEl.videoWidth, height: videoEl.videoHeight }
      : imgEl && imgEl.complete && imgEl.naturalWidth > 0
        ? { kind: 'image', el: imgEl, width: imgEl.naturalWidth, height: imgEl.naturalHeight }
        : null;

  if (isEditorial) {
    // Draw reference-matched obsidian or warm cream editorial stage with micro-grid & eyebrow
    drawEditorialBackdrop(ctx, w, h, isCreamStage, shot, timeSec, edl.totalDurationSec);

    // Centered safe video frame preserving aspect ratio so the child is NEVER cropped
    const safePadX = Math.round(w * 0.065);
    const frameTop = Math.round(h * 0.145);
    const frameMaxH = Math.round(h * 0.575);
    const frameMaxW = w - safePadX * 2;
    const srcRatio = cropRect
      ? cropRect.w / Math.max(1, cropRect.h)
      : source
        ? source.width / Math.max(1, source.height)
        : 4 / 5;

    let cardW = frameMaxW;
    let cardH = Math.round(cardW / srcRatio);
    if (cardH > frameMaxH) {
      cardH = frameMaxH;
      cardW = Math.round(cardH * srcRatio);
    }
    const cardX = Math.round((w - cardW) / 2);
    const cardY = Math.round(frameTop + (frameMaxH - cardH) / 2);
    const cornerR = Math.round(Math.min(cardW, cardH) * 0.042);

    // Subtle elevation shadow beneath centered video card
    ctx.save();
    ctx.shadowColor = isCreamStage ? 'rgba(17, 18, 21, 0.24)' : 'rgba(0, 0, 0, 0.65)';
    ctx.shadowBlur = Math.round(w * 0.055);
    ctx.shadowOffsetY = Math.round(h * 0.012);
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, cornerR);
    ctx.fillStyle = isCreamStage ? '#18181B' : '#101216';
    ctx.fill();
    ctx.restore();

    // Clip and render real video/image inside rounded editorial frame
    ctx.save();
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, cornerR);
    ctx.clip();

    if (source) {
      if (colorNode) {
        const brightness = Math.max(0.4, 1 + colorNode.exposure * 0.45);
        const contrast = Math.max(0.5, colorNode.contrast);
        const saturate = Math.max(0, colorNode.saturation);
        if ('filter' in ctx) {
          ctx.filter = `brightness(${brightness.toFixed(2)}) contrast(${contrast.toFixed(2)}) saturate(${saturate.toFixed(2)})`;
        }
      }
      drawCoverSource(ctx, source, cardX, cardY, cardW, cardH, zoom, panX, panY, cropRect);
      ctx.filter = 'none';
      if (colorNode && Math.abs(colorNode.exposure) > 0.02) {
        ctx.fillStyle =
          colorNode.exposure > 0
            ? `rgba(255,250,242,${Math.min(0.18, colorNode.exposure * 0.2)})`
            : `rgba(6,8,12,${Math.min(0.24, Math.abs(colorNode.exposure) * 0.25)})`;
        ctx.fillRect(cardX, cardY, cardW, cardH);
      }
    } else {
      ctx.fillStyle = isCreamStage ? '#26282E' : '#151820';
      ctx.fillRect(cardX, cardY, cardW, cardH);
      ctx.fillStyle = '#9AA4B4';
      ctx.font = `500 ${Math.round(h * 0.024)}px "IBM Plex Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Loading video frame...', w / 2, cardY + cardH / 2);
    }

    // Gentle finishing inside card only so editorial paper/obsidian stays razor pure
    drawColorFinishing(ctx, w, h, colorNode, timeSec, true);
    ctx.restore();

    // Crisp hairline border + subtle signal-red corner brackets on frame
    ctx.save();
    drawRoundedRectPath(ctx, cardX, cardY, cardW, cardH, cornerR);
    ctx.strokeStyle = isCreamStage ? 'rgba(17, 18, 21, 0.22)' : 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = Math.max(1.2, w / 520);
    ctx.stroke();

    // Minimal transition flash on stage switches
    if (localT < shot.transitionDurationSec && shot.transitionIn === 'match-cut' && shot.index > 0) {
      const tr = Math.max(0, Math.min(1, localT / Math.max(0.05, shot.transitionDurationSec)));
      ctx.fillStyle = isCreamStage
        ? `rgba(244, 240, 232, ${(1 - tr) * 0.4})`
        : `rgba(242, 27, 35, ${(1 - tr) * 0.12})`;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  } else {
    // Full-bleed cinema compositor (used by Hawler Dawn sample & full-bleed uploads)
    if (source) {
      ctx.save();
      if (colorNode) {
        const brightness = Math.max(0.4, 1 + colorNode.exposure * 0.45);
        const contrast = Math.max(0.5, colorNode.contrast);
        const saturate = Math.max(0, colorNode.saturation);
        const sepia =
          colorNode.lutPreset === 'desert-ochre'
            ? 0.14
            : colorNode.lutPreset === 'high-contrast-mono'
              ? 0
              : 0.04;
        const gray = colorNode.lutPreset === 'high-contrast-mono' ? 1 : 0;
        if ('filter' in ctx) {
          ctx.filter = `brightness(${brightness.toFixed(2)}) contrast(${contrast.toFixed(2)}) saturate(${saturate.toFixed(2)}) sepia(${sepia}) grayscale(${gray})`;
        }
      }
      drawCoverSource(ctx, source, 0, 0, w, h, zoom, panX, panY, cropRect);
      ctx.restore();
      if (colorNode && Math.abs(colorNode.exposure) > 0.02) {
        ctx.save();
        ctx.fillStyle =
          colorNode.exposure > 0
            ? `rgba(255,248,236,${Math.min(0.28, colorNode.exposure * 0.24)})`
            : `rgba(6,8,12,${Math.min(0.32, Math.abs(colorNode.exposure) * 0.28)})`;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    } else {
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
          drawCoverSource(
            ctx,
            { kind: 'image', el: prevImg, width: prevImg.naturalWidth, height: prevImg.naturalHeight },
            0,
            0,
            w,
            h,
            prevShot.camera.zoomEnd,
            prevShot.camera.panXEnd,
            prevShot.camera.panYEnd
          );
          ctx.restore();
        }
      } else if (shot.transitionIn === 'whip-pan' && shot.index > 0) {
        const prevShot = edl.shots[shot.index - 1];
        const prevUrl = prevShot ? clipUrlsById.get(prevShot.clipId) : undefined;
        const prevImg = prevUrl ? imageCache.get(prevUrl) : undefined;
        if (prevImg && prevImg.complete && prevImg.naturalWidth > 0) {
          ctx.save();
          ctx.globalAlpha = Math.max(0, 1 - easedTr * 1.15);
          drawCoverSource(
            ctx,
            { kind: 'image', el: prevImg, width: prevImg.naturalWidth, height: prevImg.naturalHeight },
            0,
            0,
            w,
            h,
            prevShot.camera.zoomEnd + 0.04,
            prevShot.camera.panXEnd - easedTr * 0.45,
            prevShot.camera.panYEnd
          );
          ctx.restore();
        }
        ctx.fillStyle = `rgba(229, 164, 59, ${(1 - easedTr) * 0.1})`;
        ctx.fillRect(0, 0, w, h);
      } else if (shot.transitionIn === 'zoom-blur' && source) {
        ctx.save();
        ctx.globalAlpha = (1 - easedTr) * 0.5;
        drawCoverSource(ctx, source, 0, 0, w, h, zoom + (1 - easedTr) * 0.22, panX, panY, cropRect);
        ctx.restore();
      } else if (shot.transitionIn === 'match-cut') {
        ctx.fillStyle = `rgba(245, 239, 228, ${(1 - easedTr) * 0.12})`;
        ctx.fillRect(0, 0, w, h);
      }
    }

    drawColorFinishing(ctx, w, h, colorNode, timeSec);
  }

  // Motion Graphics & Word-by-Word RTL Karaoke Captions
  if (drawMotion) {
    for (const layer of edl.motionLayers) {
      drawMotionLayer(ctx, w, h, layer, timeSec, false, isCreamStage);
    }
  }

  // Optional title-safe / action-safe guides
  if (options?.showSafeGuides) {
    ctx.save();
    ctx.strokeStyle = 'rgba(229, 164, 59, 0.35)';
    ctx.lineWidth = 1;
    ctx.setLineDash([5, 5]);
    ctx.strokeRect(w * 0.05, h * 0.05, w * 0.9, h * 0.9);
    ctx.strokeStyle = 'rgba(240, 242, 245, 0.24)';
    ctx.strokeRect(w * 0.1, h * 0.1, w * 0.8, h * 0.8);
    ctx.restore();
  }
}

export function renderMotionOverlayPng(
  layer: MotionLayer,
  width: number,
  height: number,
  timeSec?: number
): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.clearRect(0, 0, width, height);
  drawMotionLayer(
    ctx,
    width,
    height,
    layer,
    timeSec ?? layer.startSec + layer.enterSec + 0.2,
    timeSec === undefined,
    layer.captionTheme === 'cream-red'
  );
  return canvas.toDataURL('image/png');
}
