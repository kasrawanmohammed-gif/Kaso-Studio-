# Kadr Studio — AI Video Editing & Motion Graphics Prototype

Kadr Studio is a full-stack prototype inspired by **After Effects** and **DaVinci Resolve**. It ingests a project folder (`raw_videos/`, `fonts/`, `references/`, `audio/`, `brief.md`), asks **Gemini** to produce a strict JSON Edit Decision List (EDL), lets you preview and refine scenes on a live HTML5 Canvas compositor with **RTL (Kurdish Sorani / Arabic) + LTR typography**, and renders a downloadable **H.264/AAC `.mp4`** via a real Node.js **FFmpeg `filter_complex`** worker.

## Architecture

```text
server.ts                     Express server + Vite middleware + Gemini API routes
src/shared/types.ts           Domain schema for assets, EDL, motion layers, color nodes, exports
src/shared/edlSchema.ts       Strict JSON Schema passed to Gemini Interactions API
src/data/sampleProject.ts     First-load sample folder ("hawler-roastery-brand-film")
src/utils/folderParser.ts     Drag-and-drop nested folder parser, FontFace loader, palette extractor
src/utils/canvasCompositor.ts Live preview compositor + transparent PNG RTL overlay rasterizer
src/worker/ffmpegCommand.ts   Shared pure FFmpeg filter_complex command generator
src/worker/ffmpegWorker.ts    Real Node.js FFmpeg child_process worker + simulated fallback
src/components/               Assets, Director, Timeline Studio, and Export views
```

## Core Capabilities

1. **Folder Ingestion & Asset Parser**
   - Drag and drop a nested project folder (or pick via directory browser).
   - Auto-classifies `raw_videos/`, `fonts/` (`.ttf`, `.otf`, `.woff2`), `references/`, `audio/`, and `brief.md` / `brief.txt`.
   - Extracts video thumbnails/durations/dimensions, registers uploaded fonts via the browser `FontFace` API, and extracts color palettes from reference images using canvas quantization.

2. **AI Director & Structured EDL Planner**
   - Calls `ai.interactions.create` server-side (`POST /api/director/plan`) using `gemini-helium` with reference images attached as multimodal input and strict `response_format` JSON schema output.
   - Per-scene node re-runs (`POST /api/director/rerun-node`) update only the selected shot, color node, or motion layer without overwriting the rest of the timeline.

3. **Interactive Timeline & Live Canvas Preview**
   - Multi-track NLE timeline: **V1 Video**, **G1 Motion/RTL**, **C1 Color Nodes**, and **A1 Audio Waveform & Ducking**.
   - Live frame compositor supporting Ken Burns pan/zoom, easing curves, transitions (`cut`, `cross-dissolve`, `dip-to-black`, `whip-pan`), LUT-style finishing, halation, vignette, and film grain.

4. **RTL Typography (Kurdish Sorani / Arabic)**
   - Uses `dir="rtl" | "ltr" | "auto"` across controls and Canvas 2D `ctx.direction` for proper ligature shaping and reading-order alignment.
   - During real FFmpeg MP4 exports, motion overlays are rasterized to transparent PNGs via the browser's HarfBuzz/CoreText/Pango text shaper and composited with FFmpeg `overlay`, eliminating broken RTL shaping common in raw FFmpeg `drawtext`.

5. **Real MP4 Export Pipeline + Simulated Fallback**
   - `GET /api/system/capabilities` probes the host for `ffmpeg`, `ffprobe`, `libx264`, `libass`, and `libfribidi`.
   - **FFmpeg Worker Mode**: Spawns `ffmpeg` with the generated `filter_complex` graph (`scale`, `crop`, `zoompan`, `eq`, `colorbalance`, `noise`, `vignette`, `concat`, `overlay`, `libx264`, `aac`, `+faststart`) and serves the real `.mp4` download.
   - **Simulated Fallback Mode**: Runs safe client-visible progress states and logs when FFmpeg is unavailable in a browser-only or restricted host.

## Wiring Gemini API Calls

All Gemini calls run server-side inside `server.ts` using `@google/genai`:

- Configure `GEMINI_API_KEY` in **Settings > Secrets** (never hardcode keys in client code).
- Endpoints:
  - `POST /api/director/plan` — Multimodal brief + references + clip metadata → strict EDL JSON.
  - `POST /api/director/rerun-node` — Natural language prompt tweak → partial patch for one scene node.

## Local & Cloud FFmpeg Worker Setup

Install FFmpeg with `libx264` and `libass`/`libfribidi`:

```bash
# macOS
brew install ffmpeg

# Ubuntu / Debian
sudo apt-get update && sudo apt-get install -y ffmpeg
```

For high-volume production rendering, extract `src/worker/ffmpegWorker.ts` into a dedicated queue worker (e.g., Cloud Run Jobs, AWS ECS/Fargate, or Redis/BullMQ worker) with:
- Shared object storage (GCS/S3) for uploaded 4K source video clips, fonts, and rendered masters.
- Hardware acceleration (`-c:v h264_nvenc` on NVIDIA GPUs or `h264_videotoolbox` on Apple Silicon).
- Optional **Remotion** headless Chromium renderer for complex React/WebGL motion graphics frames piped straight to FFmpeg stdin.

## System Limits vs. After Effects & DaVinci Resolve

| Capability | Kadr Studio Prototype | After Effects / DaVinci Resolve |
| --- | --- | --- |
| Color Grading | `eq`, `colorbalance`, LUT presets, vignette, grain, halation | Full ACES/DWG float pipelines, qualifiers, power windows, optical flow |
| Motion Graphics | Kinetic titles, lower-thirds, callouts, masks, easing curves, RTL | 3D cameras, particle systems, rotoscoping, expression rigs |
| Video Compositing | Image/video plate `zoompan` + FFmpeg `filter_complex` | Frame-accurate multi-GPU timeline caching & ProRes/RAW decode |
| Audio Mixing | Waveform preview & ducking plan metadata (silent AAC bed in sample) | Fairlight/Audition real-time VST plugins, sidechain compression |
| File Handling | Browser memory / Data URLs suited for short clips & stills | Multi-terabyte local NVMe / SAN proxy workflows |
