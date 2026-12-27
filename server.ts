import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { EDL_JSON_SCHEMA, NODE_RERUN_SCHEMA } from './src/shared/edlSchema.ts';
import type { EditDecisionList, ProjectAssets } from './src/shared/types.ts';
import {
  detectSystemCapabilities,
  getExportFilePath,
  getExportJob,
  startExportJob,
  type StartExportPayload,
} from './src/worker/ffmpegWorker.ts';

const PORT = Number(process.env.PORT ?? 3000);
const GEMINI_MODEL = 'gemini-helium';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function readLocalImageBase64(urlPath: string): { mime_type: string; data: string } | null {
  if (urlPath.startsWith('data:image/')) {
    const match = urlPath.match(/^data:(image\/[a-zA-Z0-9+]+);base64,(.+)$/);
    if (match) return { mime_type: match[1], data: match[2] };
    return null;
  }
  const cleanPath = urlPath.split('?')[0];
  if (cleanPath.startsWith('/src/assets/') || cleanPath.startsWith('/assets/')) {
    const candidates = cleanPath.startsWith('/src/assets/')
      ? [path.resolve(process.cwd(), cleanPath.slice(1))]
      : [
          path.resolve(process.cwd(), 'dist', cleanPath.slice(1)),
          path.resolve(process.cwd(), 'src', cleanPath.slice(1)),
        ];
    for (const full of candidates) {
      if (fs.existsSync(full)) {
        const ext = path.extname(full).toLowerCase();
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        return { mime_type: mime, data: fs.readFileSync(full).toString('base64') };
      }
    }
  }
  return null;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message: 'Please check your GEMINI_API_KEY in the Settings > Secrets panel.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Gemini quota reached. Check Settings > Secrets or retry shortly.',
    };
  }
  if (raw.includes('not configured')) {
    return {
      status: 503,
      message: 'GEMINI_API_KEY is missing. Add it in Settings > Secrets to run live AI directing.',
    };
  }
  return { status: 500, message: raw };
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '40mb' }));

  app.get('/api/system/capabilities', async (_req, res) => {
    try {
      const caps = await detectSystemCapabilities();
      res.json(caps);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Capability probe failed' });
    }
  });

  app.post('/api/director/plan', async (req, res) => {
    try {
      const { assets, customDirective } = req.body as {
        assets?: ProjectAssets;
        customDirective?: string;
      };
      if (!assets || !assets.rawVideos?.length) {
        res.status(400).json({ error: 'Project assets with at least one raw video clip are required.' });
        return;
      }

      const ai = getGeminiClient();

      const contentBlocks: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; mime_type: string; data: string }
      > = [];

      // Attach up to 3 reference images for multimodal style/lighting/color analysis
      for (const ref of assets.references.slice(0, 3)) {
        const img = readLocalImageBase64(ref.url);
        if (img) {
          contentBlocks.push({ type: 'image', mime_type: img.mime_type, data: img.data });
        }
      }

      const assetManifestText = JSON.stringify(
        {
          projectName: assets.projectName,
          brief: assets.brief.content,
          customDirective: customDirective ?? '',
          clips: assets.rawVideos.map((v) => ({
            id: v.id,
            name: v.name,
            durationSec: v.durationSec,
            resolution: `${v.width}x${v.height}`,
            fps: v.fps,
            notes: v.notes ?? '',
          })),
          fonts: assets.fonts.map((f) => ({
            familyName: f.familyName,
            supportsRtl: f.supportsRtl,
          })),
          references: assets.references.map((r) => ({
            id: r.id,
            name: r.name,
            palette: r.palette,
            lightingMood: r.lightingMood,
            typographyVibe: r.typographyVibe,
          })),
          audio: assets.audio.map((a) => ({
            id: a.id,
            name: a.name,
            durationSec: a.durationSec,
            bpm: a.bpm,
          })),
        },
        null,
        2
      );

      contentBlocks.push({
        type: 'text',
        text: `Plan a cohesive 16-second commercial video Edit Decision List (EDL) JSON using ONLY the provided clip IDs, font family names, and reference IDs.\n\nProject manifest:\n${assetManifestText}\n\nImportant:\n- Ensure timelineStartSec values are contiguous starting at 0 and sum to totalDurationSec (between 12 and 24 seconds).\n- Keep every shot clipId matching one of the provided clips[].id values.\n- Include motionLayers with tasteful kinetic typography, lower-thirds, or callouts. If the brief mentions Arabic, Kurdish, or RTL, include genuine RTL Kurdish Sorani or Arabic text with direction: "rtl" and an RTL-capable font family from fonts[].\n- Include 2-4 colorNodes referencing the lighting mood and palette of the attached reference images.\n- Keep text crisp, minimal, and cinematic (avoid cheesy buzzwords).`,
      });

      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction:
          'You are a senior film editor, motion-graphics director (After Effects), and colorist (DaVinci Resolve). Return strictly valid JSON matching the provided schema.',
        input: contentBlocks,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: EDL_JSON_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const parsed = JSON.parse(rawText) as Omit<EditDecisionList, 'generatedBy' | 'generatedAt'>;
      const edl: EditDecisionList = {
        ...parsed,
        version: '1.0',
        generatedBy: 'gemini',
        generatedAt: new Date().toISOString(),
      };

      res.json({ edl });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/director/rerun-node', async (req, res) => {
    try {
      const { prompt, shot, colorNode, motionLayer, references } = req.body as {
        prompt?: string;
        shot?: unknown;
        colorNode?: unknown;
        motionLayer?: unknown;
        references?: Array<{ id: string; name: string; url: string; palette: string[]; lightingMood: string }>;
      };

      if (!prompt?.trim()) {
        res.status(400).json({ error: 'Enter a direction prompt to re-run this node.' });
        return;
      }

      const ai = getGeminiClient();
      const blocks: Array<
        | { type: 'text'; text: string }
        | { type: 'image'; mime_type: string; data: string }
      > = [];

      if (references) {
        for (const ref of references.slice(0, 2)) {
          const img = readLocalImageBase64(ref.url);
          if (img) blocks.push({ type: 'image', mime_type: img.mime_type, data: img.data });
        }
      }

      blocks.push({
        type: 'text',
        text: `User tweak request for this single scene node: "${prompt.trim()}"\n\nCurrent shot:\n${JSON.stringify(shot ?? null)}\n\nCurrent color node:\n${JSON.stringify(colorNode ?? null)}\n\nCurrent motion layer:\n${JSON.stringify(motionLayer ?? null)}\n\nAvailable references:\n${JSON.stringify((references ?? []).map((r) => ({ id: r.id, name: r.name, palette: r.palette, lightingMood: r.lightingMood })))}\n\nReturn updated fields ONLY for the elements that should change to satisfy the request, plus a crisp 1-sentence explanation. Keep numeric values inside safe grading ranges (exposure -1..1, contrast 0.6..1.6, saturation 0..1.8, temperature -1..1, filmGrain/vignette/halation 0..1).`,
      });

      const interaction = await ai.interactions.create({
        model: GEMINI_MODEL,
        system_instruction:
          'You are a precision film finisher. Edit only the requested scene node properties without rewriting the rest of the timeline. Output strictly valid JSON matching the schema.',
        input: blocks,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: NODE_RERUN_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      const patch = JSON.parse(rawText);
      res.json(patch);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/export/start', async (req, res) => {
    try {
      const payload = req.body as StartExportPayload;
      if (!payload?.edl?.shots?.length) {
        res.status(400).json({ error: 'A valid EDL with at least one shot is required to export.' });
        return;
      }
      const job = await startExportJob(payload);
      res.status(202).json(job);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to start export job' });
    }
  });

  app.get('/api/export/:jobId', (req, res) => {
    const job = getExportJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Export job not found.' });
      return;
    }
    res.json(job);
  });

  app.get('/api/export/:jobId/download', (req, res) => {
    const filePath = getExportFilePath(req.params.jobId);
    if (!filePath) {
      res.status(404).json({ error: 'Rendered MP4 file not available.' });
      return;
    }
    const filename = path.basename(filePath);
    res.download(filePath, filename);
  });

  // Mount Vite middleware in dev, or serve dist in prod
  if (process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(process.cwd(), 'dist'))) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kadr Studio server listening on http://localhost:${PORT}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to boot Kadr Studio server:', err);
  process.exit(1);
});
