import { FolderUp, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ProjectAssets } from '../shared/types.ts';
import { formatBytes } from '../data/sampleProject.ts';
import {
  fileListToScannedFiles,
  parseProjectFolder,
  traverseDataTransferItems,
} from '../utils/folderParser.ts';

interface AssetsViewProps {
  assets: ProjectAssets;
  onUpdateAssets: (next: ProjectAssets) => void;
  onResetSample: () => void;
  onProceedToDirector: () => void;
}

export function AssetsView({
  assets,
  onUpdateAssets,
  onResetSample,
  onProceedToDirector,
}: AssetsViewProps) {
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [ingesting, setIngesting] = useState(false);
  const [ingestNotice, setIngestNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'raw_videos' | 'fonts' | 'references' | 'audio'>('all');

  async function handleIngest(
    loader: () => Promise<{ assets: ProjectAssets; importedCount: number; skippedCount: number }>
  ) {
    setIngesting(true);
    setIngestNotice(null);
    try {
      const result = await loader();
      onUpdateAssets(result.assets);
      setIngestNotice(
        `Ingested ${result.importedCount} asset${result.importedCount === 1 ? '' : 's'}${
          result.skippedCount > 0 ? ` · ${result.skippedCount} ignored` : ''
        }.`
      );
    } catch (err) {
      setIngestNotice(err instanceof Error ? err.message : 'Folder ingestion failed.');
    } finally {
      setIngesting(false);
    }
  }

  async function onDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const items = e.dataTransfer.items;
    if (!items?.length) return;
    await handleIngest(async () => {
      const scanned = await traverseDataTransferItems(items);
      return parseProjectFolder(scanned, assets);
    });
  }

  async function onInputFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files?.length) return;
    await handleIngest(async () => {
      const scanned = fileListToScannedFiles(files);
      return parseProjectFolder(scanned, assets);
    });
    e.target.value = '';
  }

  function removeClip(id: string) {
    onUpdateAssets({ ...assets, rawVideos: assets.rawVideos.filter((v) => v.id !== id) });
  }

  function removeReference(id: string) {
    onUpdateAssets({ ...assets, references: assets.references.filter((r) => r.id !== id) });
  }

  function removeFont(id: string) {
    onUpdateAssets({ ...assets, fonts: assets.fonts.filter((f) => f.id !== id) });
  }

  const totalSize =
    assets.rawVideos.reduce((s, v) => s + v.sizeBytes, 0) +
    assets.fonts.reduce((s, f) => s + f.sizeBytes, 0) +
    assets.references.reduce((s, r) => s + r.sizeBytes, 0) +
    assets.audio.reduce((s, a) => s + a.sizeBytes, 0);

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-7 space-y-8">
      {/* Page Title & Folder Summary */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[#232832]">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold tracking-tight text-[#F0F2F5] text-balance">
            Project Folder &amp; Asset Manifest
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#8C96A6] tabular-nums">
            <span className="font-mono text-[#D5DBE5]">{assets.projectName}/</span>
            <span aria-hidden="true">·</span>
            <span>{assets.rawVideos.length} clips</span>
            <span aria-hidden="true">·</span>
            <span>{assets.fonts.length} fonts</span>
            <span aria-hidden="true">·</span>
            <span>{assets.references.length} references</span>
            <span aria-hidden="true">·</span>
            <span>{assets.audio.length} audio</span>
            <span aria-hidden="true">·</span>
            <span>{formatBytes(totalSize)}</span>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onResetSample}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#C2C9D6] bg-[#1A1E25] hover:bg-[#222730] border border-[#2B313C] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Sample
          </button>
          <button
            type="button"
            onClick={onProceedToDirector}
            className="px-4 py-2 text-xs font-semibold text-[#111317] bg-[#E5A43B] hover:bg-[#EEB454] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Plan Edit with AI
          </button>
        </div>
      </div>

      {/* Drag & Drop Folder Ingestion Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-5 rounded-lg border border-dashed transition-colors ${
          dragging
            ? 'border-[#E5A43B] bg-[#E5A43B]/8'
            : 'border-[#2E3542] bg-[#14171D]'
        }`}
      >
        <div className="flex items-start gap-4">
          <div className="p-2.5 rounded-md bg-[#1C212A] text-[#E5A43B] shrink-0">
            <FolderUp className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium text-[#F0F2F5]">
              Drop a project folder (supports nested subfolders)
            </p>
            <p className="text-xs text-[#8C96A6]">
              Auto-classifies <span className="font-mono text-[#C2C9D6]">raw_videos/</span>,{' '}
              <span className="font-mono text-[#C2C9D6]">fonts/</span> (.ttf/.otf/.woff2),{' '}
              <span className="font-mono text-[#C2C9D6]">references/</span>,{' '}
              <span className="font-mono text-[#C2C9D6]">audio/</span>, and{' '}
              <span className="font-mono text-[#C2C9D6]">brief.md</span>.
            </p>
            {ingestNotice && (
              <p className="text-xs text-[#E5A43B] pt-1">{ingestNotice}</p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={onInputFiles}
          />
          <button
            type="button"
            disabled={ingesting}
            onClick={() => folderInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-[#F0F2F5] bg-[#1E232C] hover:bg-[#272D38] border border-[#323A47] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            {ingesting ? 'Parsing Folder...' : 'Select Folder'}
          </button>
        </div>
      </div>

      {/* Category Filter Segmented Control */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-[#14171D] border border-[#232832] rounded-lg">
          {(
            [
              { id: 'all', label: 'All Assets' },
              { id: 'raw_videos', label: `Videos (${assets.rawVideos.length})` },
              { id: 'references', label: `References (${assets.references.length})` },
              { id: 'fonts', label: `Fonts (${assets.fonts.length})` },
              { id: 'audio', label: `Audio (${assets.audio.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                filter === tab.id
                  ? 'bg-[#232832] text-[#F0F2F5]'
                  : 'text-[#8C96A6] hover:text-[#D5DBE5]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split: Asset Grid & Brief Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-8 space-y-8">
          {/* raw_videos/ */}
          {(filter === 'all' || filter === 'raw_videos') && (
            <section className="space-y-4">
              <div className="flex items-baseline justify-between border-b border-[#232832] pb-2">
                <h2 className="text-sm font-semibold text-[#F0F2F5]">Raw Footage</h2>
                <span className="text-xs font-mono text-[#7C8698]">raw_videos/</span>
              </div>
              {assets.rawVideos.length === 0 ? (
                <p className="text-sm text-[#7C8698] py-6">No video clips ingested yet.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {assets.rawVideos.map((clip) => (
                    <article
                      key={clip.id}
                      className="group bg-[#15181E] border border-[#232832] rounded-lg overflow-hidden"
                    >
                      <div className="relative aspect-video bg-[#0B0D11] overflow-hidden">
                        {clip.thumbnailUrl ? (
                          <img
                            src={clip.thumbnailUrl}
                            alt={clip.name}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs font-mono text-[#6F7887]">
                            {clip.name}
                          </div>
                        )}
                        <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/80 to-transparent" />
                        <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-[11px] font-mono text-[#F0F2F5] tabular-nums">
                          <span>{clip.durationSec.toFixed(1)}s</span>
                          <span>
                            {clip.width}x{clip.height} · {clip.fps}fps
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#F0F2F5] truncate font-mono">
                            {clip.name}
                          </p>
                          <p className="text-[11px] text-[#7C8698] truncate mt-0.5 tabular-nums">
                            {formatBytes(clip.sizeBytes)} · {clip.isImageProxy ? 'Sample plate' : 'Video stream'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => removeClip(clip.id)}
                          aria-label={`Remove ${clip.name}`}
                          className="p-1.5 text-[#6F7887] hover:text-[#E06C75] transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* references/ with extracted color palettes */}
          {(filter === 'all' || filter === 'references') && (
            <section className="space-y-4">
              <div className="flex items-baseline justify-between border-b border-[#232832] pb-2">
                <h2 className="text-sm font-semibold text-[#F0F2F5]">References &amp; Extracted Palettes</h2>
                <span className="text-xs font-mono text-[#7C8698]">references/</span>
              </div>
              {assets.references.length === 0 ? (
                <p className="text-sm text-[#7C8698] py-6">Drop moodboard stills or color-grade references.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {assets.references.map((ref) => (
                    <article
                      key={ref.id}
                      className="bg-[#15181E] border border-[#232832] rounded-lg overflow-hidden"
                    >
                      <div className="aspect-[4/3] bg-[#0B0D11] overflow-hidden">
                        <img
                          src={ref.url}
                          alt={ref.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="p-3.5 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[#F0F2F5] font-mono truncate">
                              {ref.name}
                            </p>
                            <p className="text-[11px] text-[#8C96A6] mt-1 leading-relaxed">
                              {ref.lightingMood}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeReference(ref.id)}
                            aria-label={`Remove ${ref.name}`}
                            className="p-1 text-[#6F7887] hover:text-[#E06C75] transition-colors cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {/* Extracted swatches */}
                        <div className="space-y-1.5">
                          <div className="grid grid-cols-5 h-5 rounded overflow-hidden">
                            {ref.palette.map((hex) => (
                              <div key={hex} style={{ backgroundColor: hex }} title={hex} />
                            ))}
                          </div>
                          <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] font-mono text-[#7C8698]">
                            {ref.palette.map((hex) => (
                              <span key={hex}>{hex}</span>
                            ))}
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* fonts/ with RTL sample preview */}
          {(filter === 'all' || filter === 'fonts') && (
            <section className="space-y-4">
              <div className="flex items-baseline justify-between border-b border-[#232832] pb-2">
                <h2 className="text-sm font-semibold text-[#F0F2F5]">Detected Fonts &amp; RTL Shaping</h2>
                <span className="text-xs font-mono text-[#7C8698]">fonts/</span>
              </div>
              <div className="divide-y divide-[#232832] border border-[#232832] rounded-lg bg-[#15181E]">
                {assets.fonts.map((font) => (
                  <div
                    key={font.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-4 py-3.5"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-[#F0F2F5]">{font.familyName}</span>
                        <span className="text-[#4B5563]">·</span>
                        <span className="font-mono text-[#8C96A6]">{font.name}</span>
                        <span className="text-[#4B5563]">·</span>
                        <span className="text-[#8C96A6]">{font.supportsRtl ? 'RTL + LTR' : 'LTR'}</span>
                      </div>
                      <p
                        dir={font.supportsRtl ? 'rtl' : 'ltr'}
                        className="text-base text-[#E5E9F0] leading-normal"
                        style={{ fontFamily: `"${font.familyName}", "Vazirmatn", "Plus Jakarta Sans", sans-serif` }}
                      >
                        {font.supportsRtl
                          ? 'بەیانیی هەولێر — جوانترین چیرۆکی ڕەنگ و ڕووناکی'
                          : 'Origin Series — Frame-accurate kinetic typography'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFont(font.id)}
                      aria-label={`Remove ${font.name}`}
                      className="p-1.5 text-[#6F7887] hover:text-[#E06C75] transition-colors cursor-pointer self-end sm:self-center shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* audio/ */}
          {(filter === 'all' || filter === 'audio') && (
            <section className="space-y-4">
              <div className="flex items-baseline justify-between border-b border-[#232832] pb-2">
                <h2 className="text-sm font-semibold text-[#F0F2F5]">Audio Stems</h2>
                <span className="text-xs font-mono text-[#7C8698]">audio/</span>
              </div>
              {assets.audio.length === 0 ? (
                <p className="text-sm text-[#7C8698] py-4">Optional — drop a music bed or voiceover WAV/MP3.</p>
              ) : (
                <div className="space-y-3">
                  {assets.audio.map((track) => (
                    <div
                      key={track.id}
                      className="p-4 bg-[#15181E] border border-[#232832] rounded-lg space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-[#F0F2F5] truncate">{track.name}</span>
                        <span className="font-mono text-[#8C96A6] tabular-nums shrink-0">
                          {track.durationSec.toFixed(1)}s · {track.bpm} BPM · {formatBytes(track.sizeBytes)}
                        </span>
                      </div>
                      <div className="flex items-end gap-[2px] h-10">
                        {track.waveformPeaks.map((p, idx) => (
                          <div
                            key={idx}
                            className="flex-1 bg-[#4B6B7A]/80 rounded-[1px]"
                            style={{ height: `${Math.max(12, Math.round(p * 100))}%` }}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Right Column: Editable Creative Brief */}
        <aside className="lg:col-span-4 space-y-3 lg:sticky lg:top-20">
          <div className="flex items-baseline justify-between border-b border-[#232832] pb-2">
            <h2 className="text-sm font-semibold text-[#F0F2F5]">Creative Brief</h2>
            <span className="text-xs font-mono text-[#7C8698]">{assets.brief.filename}</span>
          </div>
          <textarea
            dir="auto"
            value={assets.brief.content}
            onChange={(e) =>
              onUpdateAssets({
                ...assets,
                brief: { ...assets.brief, content: e.target.value },
              })
            }
            rows={18}
            className="w-full p-4 bg-[#15181E] border border-[#232832] rounded-lg text-xs font-mono leading-relaxed text-[#E2E7EF] focus:outline-none focus:border-[#E5A43B] resize-y"
            placeholder="Write your film concept, pacing goals, RTL language requirements, and grading references..."
          />
          <p className="text-[11px] text-[#7C8698] leading-relaxed">
            Auto-detects direction (`dir=&quot;auto&quot;`) so Kurdish Sorani, Arabic, and English brief notes edit cleanly side by side.
          </p>
        </aside>
      </div>
    </div>
  );
}
