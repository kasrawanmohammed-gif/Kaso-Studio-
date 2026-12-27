import { Check, Copy, Download, Play, Wand2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { EditDecisionList, ProjectAssets, SystemCapabilities } from '../shared/types.ts';
import { detectTextDirection, formatTimecode } from '../data/sampleProject.ts';
import { safeFetchJson } from '../utils/safeFetchJson.ts';

interface DirectorViewProps {
  assets: ProjectAssets;
  edl: EditDecisionList;
  capabilities: SystemCapabilities | null;
  onEdlChange: (next: EditDecisionList) => void;
  onOpenTimeline: () => void;
}

export function DirectorView({
  assets,
  edl,
  capabilities,
  onEdlChange,
  onOpenTimeline,
}: DirectorViewProps) {
  const [directive, setDirective] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [jsonDraft, setJsonDraft] = useState(() => JSON.stringify(edl, null, 2));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setJsonDraft(JSON.stringify(edl, null, 2));
  }, [edl]);

  async function handlePlanWithGemini() {
    setLoading(true);
    setError(null);
    try {
      const result = await safeFetchJson<{ edl?: EditDecisionList; error?: string }>(
        '/api/director/plan',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assets, customDirective: directive }),
        }
      );
      if (!result.ok) {
        throw new Error(
          result.isJson
            ? result.error || 'AI Director request failed.'
            : 'AI Director API is unavailable on this static preview host. Edit the EDL directly below or run the full-stack server locally.'
        );
      }
      if (result.data?.edl) {
        onEdlChange(result.data.edl);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Director API.');
    } finally {
      setLoading(false);
    }
  }

  function handleApplyJson() {
    try {
      const parsed = JSON.parse(jsonDraft) as EditDecisionList;
      if (!Array.isArray(parsed.shots) || parsed.shots.length === 0) {
        throw new Error('EDL JSON must contain a non-empty shots array.');
      }
      setJsonError(null);
      onEdlChange(parsed);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'Invalid JSON syntax.');
    }
  }

  async function handleCopyJson() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(edl, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard fallback omitted
    }
  }

  function handleDownloadJson() {
    const blob = new Blob([JSON.stringify(edl, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${assets.projectName}_edl.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-7 space-y-7">
      {/* Top Planner Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[#232832]">
        <div className="space-y-1.5 max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-[#F0F2F5] text-balance">
            AI Director &amp; Scene Graph
          </h1>
          <p className="text-sm text-[#8C96A6] leading-relaxed">
            Gemini reads your brief, reference images, font capabilities, and clip metadata to produce a strict JSON Edit Decision List for live compositing and FFmpeg rendering.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenTimeline}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#F0F2F5] bg-[#1C212A] hover:bg-[#252B36] border border-[#2F3744] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Play className="w-3.5 h-3.5" />
          Open Timeline Studio
        </button>
      </div>

      {/* Prompt & Generate Strip */}
      <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3 p-4 bg-[#15181E] border border-[#232832] rounded-lg">
        <input
          type="text"
          dir="auto"
          value={directive}
          onChange={(e) => setDirective(e.target.value)}
          placeholder="Optional direction note — e.g. faster cuts on downbeats, warmer tungsten grade matching ref 1, Kurdish title opener..."
          className="flex-1 min-w-0 px-3.5 py-2 text-sm bg-[#0F1216] border border-[#282E3A] rounded-md text-[#F0F2F5] placeholder:text-[#667082] focus:outline-none focus:border-[#E5A43B]"
        />
        <button
          type="button"
          disabled={loading}
          onClick={handlePlanWithGemini}
          className="inline-flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold text-[#111317] bg-[#E5A43B] hover:bg-[#EEB454] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <Wand2 className="w-3.5 h-3.5" />
          {loading ? 'Directing EDL...' : 'Generate EDL with Gemini'}
        </button>
      </div>

      {!capabilities?.geminiConfigured && (
        <p className="text-xs text-[#D5A35A]">
          No server-side Gemini key detected yet. Add <span className="font-mono">GEMINI_API_KEY</span> in Settings &gt; Secrets to run live AI directing; the sample EDL below is ready for editing and FFmpeg export.
        </p>
      )}

      {error && (
        <div className="px-4 py-3 text-xs text-[#F2B8B5] bg-[#2B1718] border border-[#5B292B] rounded-md">
          {error}
        </div>
      )}

      {/* Split View: Visual Shot Breakdown + Raw Strict JSON */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        {/* Visual Editorial Breakdown */}
        <div className="lg:col-span-6 space-y-6">
          <div className="space-y-2 pb-4 border-b border-[#232832]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#F0F2F5]">{edl.projectTitle}</h2>
              <span className="text-xs font-mono text-[#8C96A6] tabular-nums">
                {edl.aspectRatio} · {edl.fps}fps · {edl.totalDurationSec.toFixed(1)}s
              </span>
            </div>
            <p className="text-xs text-[#9AA4B4] leading-relaxed">{edl.summary}</p>
            <div className="flex items-center gap-3 pt-2">
              <span className="text-[11px] text-[#7C8698]">Global palette</span>
              <div className="flex items-center gap-1">
                {edl.globalPalette.map((hex) => (
                  <span
                    key={hex}
                    className="w-5 h-3.5 rounded-[2px] border border-white/10"
                    style={{ backgroundColor: hex }}
                    title={hex}
                  />
                ))}
              </div>
              <span className="text-[11px] text-[#7C8698] truncate">· {edl.targetMood}</span>
            </div>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-[#C2C9D6]">Shot Sequence &amp; Pacing</h3>
            <div className="divide-y divide-[#232832] border border-[#232832] rounded-lg bg-[#15181E]">
              {edl.shots.map((shot) => {
                const clip = assets.rawVideos.find((v) => v.id === shot.clipId);
                const grade = edl.colorNodes.find((n) => n.id === shot.colorNodeId);
                const layers = edl.motionLayers.filter((l) => l.shotId === shot.id);
                return (
                  <div key={shot.id} className="p-3.5 flex gap-3.5 items-start">
                    <div className="w-28 aspect-video bg-[#0B0D11] rounded overflow-hidden shrink-0">
                      {clip?.thumbnailUrl ? (
                        <img
                          src={clip.thumbnailUrl}
                          alt={shot.label}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-[#6F7887]">
                          {shot.clipId}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-xs font-semibold text-[#F0F2F5] truncate">
                          {String(shot.index + 1).padStart(2, '0')}. {shot.label}
                        </p>
                        <span className="text-[11px] font-mono text-[#E5A43B] tabular-nums shrink-0">
                          {formatTimecode(shot.timelineStartSec, edl.fps)} · {shot.durationSec.toFixed(1)}s
                        </span>
                      </div>
                      <p className="text-[11px] text-[#8C96A6] leading-relaxed">{shot.directorNote}</p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono text-[#6F7887]">
                        <span>{shot.transitionIn}</span>
                        <span>·</span>
                        <span>{shot.pacing}</span>
                        {grade && (
                          <>
                            <span>·</span>
                            <span>{grade.lutPreset}</span>
                          </>
                        )}
                        {layers.length > 0 && (
                          <>
                            <span>·</span>
                            <span dir={detectTextDirection(layers[0].text)} className="text-[#C2C9D6]">
                              {layers[0].text}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-2 border border-[#232832] rounded-lg bg-[#15181E] p-4">
            <h3 className="text-xs font-semibold text-[#C2C9D6]">Audio Sync &amp; Ducking</h3>
            <p className="text-xs text-[#9AA4B4] leading-relaxed">{edl.audioMix.syncNotes}</p>
            <div className="divide-y divide-[#232832] pt-2">
              {edl.audioMix.duckingWindows.map((w, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between gap-3 py-1.5 text-[11px] font-mono tabular-nums"
                >
                  <span className="text-[#C2C9D6]">
                    {w.startSec.toFixed(1)}s – {w.endSec.toFixed(1)}s
                  </span>
                  <span className="text-[#8C96A6] font-sans truncate flex-1">{w.reason}</span>
                  <span className="text-[#E5A43B]">{w.gainDb} dB</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Strict JSON EDL Inspector/Editor */}
        <div className="lg:col-span-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#C2C9D6]">
              Strict JSON EDL / Scene Graph
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyJson}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-[#C2C9D6] bg-[#1A1E25] hover:bg-[#232832] border border-[#2B313C] rounded transition-colors cursor-pointer"
              >
                {copied ? <Check className="w-3 h-3 text-[#E5A43B]" /> : <Copy className="w-3 h-3" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownloadJson}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-[#C2C9D6] bg-[#1A1E25] hover:bg-[#232832] border border-[#2B313C] rounded transition-colors cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Download
              </button>
              <button
                type="button"
                onClick={handleApplyJson}
                className="px-3 py-1.5 text-[11px] font-semibold text-[#111317] bg-[#E5A43B] hover:bg-[#EEB454] rounded transition-colors cursor-pointer"
              >
                Apply JSON
              </button>
            </div>
          </div>
          {jsonError && (
            <p className="text-xs text-[#F2B8B5]">{jsonError}</p>
          )}
          <textarea
            value={jsonDraft}
            onChange={(e) => setJsonDraft(e.target.value)}
            spellCheck={false}
            rows={29}
            className="w-full p-4 bg-[#111419] border border-[#232832] rounded-lg text-[11px] font-mono leading-relaxed text-[#CBD5E1] focus:outline-none focus:border-[#E5A43B] resize-y"
          />
        </div>
      </div>
    </div>
  );
}
