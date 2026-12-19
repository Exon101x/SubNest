import { useEffect, useMemo, useRef, useState } from 'react';
import { BookmarkPlus, Check, Code2, RotateCcw, Save, Trash2 } from 'lucide-react';
import type {
  BotSettings,
  CustomStylePreset,
  SubtitleAlignment,
  SubtitleStyle,
  WatermarkPosition,
} from '../shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  getAlignmentLabel,
  getPresetStyle,
  hexToAssColor,
  hexToRgba,
  sanitizeSubtitleStyle,
  SUBTITLE_FONTS,
  SUBTITLE_STYLE_PRESETS,
  type SubtitleFontFamily,
} from '../shared/subtitleStyles.ts';
import { api } from '../lib/api.ts';
import { SubtitlePreviewCanvas } from './SubtitlePreviewCanvas.tsx';

interface SubtitleStyleStudioViewProps {
  settings: BotSettings | null;
  authToken: string | null;
  onToast: (tone: 'info' | 'success' | 'error', msg: string) => void;
}

const TEXT_SWATCHES = ['#FFFFFF', '#FDE047', '#38BDF8', '#4ADE80', '#F8FAFC'];
const HIGHLIGHT_SWATCHES = ['#FDE047', '#38BDF8', '#4ADE80', '#FB7185', '#FFFFFF'];
const BACKDROP_SWATCHES = ['#000000', '#0F172A', '#1E293B', '#18181B'];
const WATERMARK_POSITIONS: ReadonlyArray<{ id: WatermarkPosition; label: string }> = [
  { id: 'tl', label: 'Top Left' },
  { id: 'tr', label: 'Top Right' },
  { id: 'bl', label: 'Bottom Left' },
  { id: 'br', label: 'Bottom Right' },
];

const ALIGNMENT_GRID: ReadonlyArray<{ id: SubtitleAlignment; short: string }> = [
  { id: 7, short: 'TL' },
  { id: 8, short: 'TC' },
  { id: 9, short: 'TR' },
  { id: 4, short: 'ML' },
  { id: 5, short: 'MC' },
  { id: 6, short: 'MR' },
  { id: 1, short: 'BL' },
  { id: 2, short: 'BC' },
  { id: 3, short: 'BR' },
];

const ENGINE_OPTIMIZATIONS = [
  {
    name: 'Adaptive RMS Speech Windowing',
    detail: 'Skips silent stretches and cuts 18–29s Whisper windows at natural low-energy speech pauses.',
  },
  {
    name: 'Hallucination & Duplicate Cleanup',
    detail: 'Strips blank-audio artifacts, repetitive token loops, and overlapping boundary cues.',
  },
  {
    name: 'Reading-Speed Pacing & Balanced Wrapping',
    detail: 'Splits long clauses proportionally, balances multi-line widths, and closes sub-120ms flicker gaps.',
  },
  {
    name: 'Resolution-Calibrated ASS Burn-In',
    detail: 'Renders native ASS scripts with probed video PlayRes, multi-threaded x264, and AAC stream copy.',
  },
];

export function SubtitleStyleStudioView({
  settings,
  authToken,
  onToast,
}: SubtitleStyleStudioViewProps) {
  const savedStyle = useMemo(
    () => sanitizeSubtitleStyle(settings?.defaultSubtitleStyle, DEFAULT_SUBTITLE_STYLE),
    [settings?.defaultSubtitleStyle],
  );

  const [draft, setDraft] = useState<SubtitleStyle>(savedStyle);
  const [sampleText, setSampleText] = useState(
    'Local Whisper transcribes speech on-device, then renders crisp styled captions without cloud uploads.',
  );
  const [saving, setSaving] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [codeTab, setCodeTab] = useState<'ass' | 'vtt' | null>(null);

  const customPresets = useMemo<CustomStylePreset[]>(
    () => settings?.customStylePresets ?? [],
    [settings?.customStylePresets],
  );

  const hydratedRef = useRef(false);
  const isDirtyRef = useRef(false);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(savedStyle),
    [draft, savedStyle],
  );

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  useEffect(() => {
    if (!settings) return;
    if (!hydratedRef.current || !isDirtyRef.current) {
      hydratedRef.current = true;
      setDraft(savedStyle);
    }
  }, [settings, savedStyle]);

  const patchDraft = (partial: Partial<SubtitleStyle>, keepPreset = false) => {
    setDraft((prev) => ({
      ...prev,
      ...partial,
      presetId: keepPreset ? (partial.presetId ?? prev.presetId) : 'custom',
    }));
  };

  const applyPreset = (id: 'classic' | 'cinema' | 'creator_box' | 'minimal') => {
    setDraft(getPresetStyle(id));
  };

  const handleSaveCustomPreset = async () => {
    const trimmed = newPresetName.trim().slice(0, 40);
    if (!trimmed || savingPreset) return;
    if (customPresets.length >= 24) {
      onToast('error', 'Maximum of 24 saved custom presets reached.');
      return;
    }
    setSavingPreset(true);
    try {
      const id = `cp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const entry: CustomStylePreset = {
        id,
        name: trimmed,
        style: { ...sanitizeSubtitleStyle(draft, DEFAULT_SUBTITLE_STYLE), presetId: 'custom' },
      };
      await api.updateSettings(authToken, {
        customStylePresets: [...customPresets, entry],
      });
      setNewPresetName('');
      onToast('success', `Saved preset "${trimmed}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save custom preset');
    } finally {
      setSavingPreset(false);
    }
  };

  const handleDeleteCustomPreset = async (preset: CustomStylePreset) => {
    if (savingPreset) return;
    setSavingPreset(true);
    try {
      await api.updateSettings(authToken, {
        customStylePresets: customPresets.filter((p) => p.id !== preset.id),
      });
      onToast('info', `Deleted preset "${preset.name}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to delete custom preset');
    } finally {
      setSavingPreset(false);
    }
  };

  const handleSave = async () => {
    if (saving || !isDirty) return;
    setSaving(true);
    try {
      const res = await api.updateSettings(authToken, { defaultSubtitleStyle: draft });
      setDraft(sanitizeSubtitleStyle(res.settings.defaultSubtitleStyle, DEFAULT_SUBTITLE_STYLE));
      isDirtyRef.current = false;
      onToast('success', 'Saved default subtitle design for new jobs and Telegram chats.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save subtitle style');
    } finally {
      setSaving(false);
    }
  };

  const generatedStyleSnippet = useMemo(() => {
    if (codeTab === 'ass') {
      const isKaraoke = draft.highlightMode === 'karaoke';
      const primary = hexToAssColor(isKaraoke ? (draft.highlightColor || '#FDE047') : draft.textColor, 100);
      const secondary = hexToAssColor(draft.textColor, 100);
      const outline =
        draft.backgroundMode === 'box'
          ? hexToAssColor(draft.backgroundColor, draft.backgroundOpacity)
          : hexToAssColor(draft.outlineColor, 100);
      const back =
        draft.backgroundMode === 'box'
          ? hexToAssColor(draft.backgroundColor, draft.backgroundOpacity)
          : hexToAssColor(draft.outlineColor, 72);
      const borderStyle = draft.backgroundMode === 'box' ? 3 : 1;
      const assFontSize = Math.round(draft.fontSize * 2);
      const lines = [
        '[V4+ Styles]',
        `Style: Default,${draft.fontFamily},${assFontSize},${primary},${secondary},${outline},${back},${draft.bold ? -1 : 0},${draft.italic ? -1 : 0},0,0,100,100,0,0,${borderStyle},${draft.backgroundMode === 'box' ? 8 : draft.outlineWidth},${draft.backgroundMode === 'box' ? 0 : draft.shadowDepth},${draft.alignment},${draft.marginH},${draft.marginH},${draft.marginV},1`,
      ];
      if ((draft.watermarkText ?? '').trim()) {
        const wmPos = draft.watermarkPosition ?? 'tr';
        const wmAlign = wmPos === 'tl' ? 7 : wmPos === 'bl' ? 1 : wmPos === 'br' ? 3 : 9;
        const wmColor = hexToAssColor('#FFFFFF', draft.watermarkOpacity ?? 65);
        lines.push(
          `Style: Watermark,${draft.fontFamily},28,${wmColor},${wmColor},&H60000000,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,${wmAlign},32,32,28,1`,
        );
      }
      if (isKaraoke) {
        lines.push('; Events emit word-timed {\\kf<cs>} karaoke sweep tags');
      }
      return lines.join('\n');
    }

    if (codeTab === 'vtt') {
      const bgCss =
        draft.backgroundMode === 'box'
          ? hexToRgba(draft.backgroundColor, draft.backgroundOpacity)
          : 'transparent';
      return [
        'STYLE',
        '::cue {',
        `  font-family: "${draft.fontFamily}", sans-serif;`,
        `  font-size: ${draft.fontSize}px;`,
        `  font-weight: ${draft.bold ? '700' : '400'};`,
        `  font-style: ${draft.italic ? 'italic' : 'normal'};`,
        `  color: ${draft.textColor};`,
        `  background-color: ${bgCss};`,
        '}',
      ].join('\n');
    }
    return '';
  }, [codeTab, draft]);

  return (
    <div className="space-y-6">
      {/* Studio Action Header */}
      <div className="flex flex-col justify-between gap-3 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:px-5 dark:border-[#1E293B] dark:bg-[#0F172A]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Default Subtitle Design &amp; Engine Studio
            </h2>
            {isDirty && (
              <span className="text-xs font-medium text-[#D97706] dark:text-[#FBBF24]">
                Unsaved changes
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            Applied to burned-in MP4, styled ASS, WebVTT, and new Telegram chats (override per chat via{' '}
            <span className="font-mono text-[#334155] dark:text-[#CBD5E1]">/style</span>)
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isDirty && (
            <button
              type="button"
              onClick={() => setDraft(savedStyle)}
              disabled={saving}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#475569] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155] dark:hover:text-[#F8FAFC]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || !isDirty}
            className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 sm:flex-initial ${
              isDirty
                ? 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                : 'bg-[#0F172A] text-white hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]'
            }`}
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Default Style'}
          </button>
        </div>
      </div>

      {/* Main 2-Column Studio Workspace */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
        {/* Left Sticky Stage + Engine Optimization Spec */}
        <div className="space-y-6 xl:sticky xl:top-20">
          <SubtitlePreviewCanvas
            style={draft}
            sampleText={sampleText}
            onSampleTextChange={setSampleText}
          />

          {/* Generated ASS / WebVTT Output Inspector */}
          <section className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-3 dark:border-[#1E293B]">
              <div className="flex items-center gap-2">
                <Code2 className="h-4 w-4 text-[#475569] dark:text-[#94A3B8]" />
                <h3 className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Local Engine Optimizations &amp; Output Directives
                </h3>
              </div>
              <div className="flex items-center gap-1 rounded-md bg-[#F1F5F9] p-0.5 dark:bg-[#1E293B]">
                {(['ass', 'vtt'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setCodeTab((prev) => (prev === fmt ? null : fmt))}
                    className={`whitespace-nowrap rounded px-2 py-1 font-mono text-[11px] font-medium uppercase transition-colors ${
                      codeTab === fmt
                        ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                        : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    {fmt === 'ass' ? 'ASS Header' : 'VTT Style'}
                  </button>
                ))}
              </div>
            </div>

            {codeTab && (
              <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 dark:border-[#1E293B] dark:bg-[#0B1120]">
                <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-[#0F172A] dark:text-[#E2E8F0]">
                  {generatedStyleSnippet}
                </pre>
              </div>
            )}

            <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
              {ENGINE_OPTIMIZATIONS.map((opt) => (
                <div key={opt.name} className="px-4 py-2.5">
                  <p className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    {opt.name}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                    {opt.detail}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Right Controls Column */}
        <div className="space-y-5">
          {/* 1. One-Tap Style Presets */}
          <section className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 dark:border-[#1E293B] dark:bg-[#0F172A]">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569] dark:text-[#94A3B8]">
              One-Tap Style Presets
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {SUBTITLE_STYLE_PRESETS.map((preset) => {
                const active = draft.presetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset.id)}
                    className={`flex flex-col rounded-md border p-3 text-left transition-colors ${
                      active
                        ? 'border-[#2563EB] bg-[#EFF6FF] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/50'
                        : 'border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#CBD5E1] hover:bg-[#F8FAFC] dark:border-[#1E293B] dark:bg-[#1E293B]/50 dark:hover:border-[#334155] dark:hover:bg-[#1E293B]'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2">
                      <span
                        className={`text-xs font-semibold ${
                          active
                            ? 'text-[#1D4ED8] dark:text-[#93C5FD]'
                            : 'text-[#0F172A] dark:text-[#F8FAFC]'
                        }`}
                      >
                        {preset.name}
                      </span>
                      {active && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#2563EB] dark:text-[#60A5FA]" />
                      )}
                    </div>
                    <p className="mt-1 text-[11px] leading-snug text-[#64748B] dark:text-[#94A3B8]">
                      {preset.description}
                    </p>
                    <p className="mt-2 font-mono text-[10px] text-[#475569] tabular-nums dark:text-[#CBD5E1]">
                      {preset.style.fontFamily} · {preset.style.fontSize}px ·{' '}
                      {preset.style.backgroundMode === 'box' ? 'Box' : 'Outline'}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Saved Custom Presets */}
            <div className="mt-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveCustomPreset();
                    }
                  }}
                  maxLength={40}
                  placeholder="Save current style as preset..."
                  className="min-h-[38px] flex-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveCustomPreset()}
                  disabled={savingPreset || !newPresetName.trim()}
                  className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                >
                  <BookmarkPlus className="h-3.5 w-3.5" />
                  Save Preset
                </button>
              </div>

              {customPresets.length > 0 && (
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {customPresets.map((preset) => (
                    <div
                      key={preset.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 dark:border-[#1E293B] dark:bg-[#1E293B]/60"
                    >
                      <button
                        type="button"
                        onClick={() => setDraft(sanitizeSubtitleStyle(preset.style, DEFAULT_SUBTITLE_STYLE))}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-xs font-medium text-[#0F172A] hover:text-[#2563EB] dark:text-[#F8FAFC] dark:hover:text-[#60A5FA]">
                          {preset.name}
                        </p>
                        <p className="truncate font-mono text-[10px] text-[#64748B] dark:text-[#94A3B8]">
                          {preset.style.fontFamily} · {preset.style.fontSize}px
                          {preset.style.highlightMode === 'karaoke' ? ' · Karaoke' : ''}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCustomPreset(preset)}
                        disabled={savingPreset}
                        aria-label={`Delete preset ${preset.name}`}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#64748B] transition-colors hover:bg-[#FEE2E2] hover:text-[#B91C1C] dark:text-[#94A3B8] dark:hover:bg-[#450A0A]/60 dark:hover:text-[#F87171]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* 2. Typography */}
          <section className="space-y-4 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 dark:border-[#1E293B] dark:bg-[#0F172A]">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569] dark:text-[#94A3B8]">
              Typography
            </h3>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="style-font-family"
                  className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Host Font Family
                </label>
                <select
                  id="style-font-family"
                  value={draft.fontFamily}
                  onChange={(e) =>
                    patchDraft({ fontFamily: e.target.value as SubtitleFontFamily })
                  }
                  className="min-h-[40px] w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                >
                  {SUBTITLE_FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label} ({f.category})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <label
                    htmlFor="style-font-size"
                    className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                  >
                    Font Size
                  </label>
                  <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                    {draft.fontSize}px
                  </span>
                </div>
                <input
                  id="style-font-size"
                  type="range"
                  min={14}
                  max={48}
                  value={draft.fontSize}
                  onChange={(e) => patchDraft({ fontSize: Number(e.target.value) })}
                  className="mt-1.5 w-full accent-[#2563EB] dark:accent-[#3B82F6]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ['bold', 'Bold'],
                  ['italic', 'Italic'],
                  ['uppercase', 'ALL CAPS'],
                ] as const
              ).map(([key, label]) => {
                const on = draft[key];
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => patchDraft({ [key]: !on })}
                    className={`min-h-[38px] whitespace-nowrap rounded-md border px-3.5 py-1.5 text-xs font-medium transition-colors sm:min-h-0 sm:px-3 ${
                      on
                        ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                        : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#475569] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. Colors, Outline & Background Box */}
          <section className="space-y-4 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 dark:border-[#1E293B] dark:bg-[#0F172A]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569] dark:text-[#94A3B8]">
                Color &amp; Backdrop
              </h3>
              <div className="flex items-center gap-0.5 rounded-md bg-[#F1F5F9] p-0.5 dark:bg-[#1E293B]">
                {(
                  [
                    ['outline', 'Text Outline'],
                    ['box', 'Background Box'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() =>
                      patchDraft({
                        backgroundMode: mode,
                        backgroundOpacity:
                          mode === 'box' ? Math.max(55, draft.backgroundOpacity || 75) : 0,
                      })
                    }
                    className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                      draft.backgroundMode === mode
                        ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                        : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Text Color */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label
                  htmlFor="style-text-color"
                  className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Text Color
                </label>
                <span className="font-mono text-[#64748B] dark:text-[#94A3B8]">
                  {draft.textColor}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  id="style-text-color"
                  type="color"
                  value={draft.textColor}
                  onChange={(e) => patchDraft({ textColor: e.target.value.toUpperCase() })}
                  className="h-9 w-11 cursor-pointer rounded border border-[#CBD5E1] bg-[#FFFFFF] p-0.5 sm:h-8 sm:w-10 dark:border-[#334155] dark:bg-[#1E293B]"
                />
                {TEXT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => patchDraft({ textColor: hex })}
                    aria-label={`Set text color ${hex}`}
                    className={`h-9 w-9 rounded border transition-transform sm:h-7 sm:w-7 ${
                      draft.textColor === hex
                        ? 'scale-105 border-[#2563EB] ring-2 ring-[#2563EB]/30 dark:border-[#60A5FA]'
                        : 'border-[#CBD5E1] dark:border-[#475569]'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            {draft.backgroundMode === 'outline' ? (
              <div className="space-y-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label
                      htmlFor="style-outline-color"
                      className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                    >
                      Outline &amp; Shadow Color
                    </label>
                    <span className="font-mono text-[#64748B] dark:text-[#94A3B8]">
                      {draft.outlineColor}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="style-outline-color"
                      type="color"
                      value={draft.outlineColor}
                      onChange={(e) => patchDraft({ outlineColor: e.target.value.toUpperCase() })}
                      className="h-9 w-11 cursor-pointer rounded border border-[#CBD5E1] bg-[#FFFFFF] p-0.5 sm:h-8 sm:w-10 dark:border-[#334155] dark:bg-[#1E293B]"
                    />
                    {BACKDROP_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => patchDraft({ outlineColor: hex })}
                        aria-label={`Set outline color ${hex}`}
                        className={`h-9 w-9 rounded border transition-transform sm:h-7 sm:w-7 ${
                          draft.outlineColor === hex
                            ? 'scale-105 border-[#2563EB] ring-2 ring-[#2563EB]/30 dark:border-[#60A5FA]'
                            : 'border-[#CBD5E1] dark:border-[#475569]'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <label
                        htmlFor="style-outline-width"
                        className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                      >
                        Outline Thickness
                      </label>
                      <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                        {draft.outlineWidth}px
                      </span>
                    </div>
                    <input
                      id="style-outline-width"
                      type="range"
                      min={0}
                      max={4}
                      value={draft.outlineWidth}
                      onChange={(e) => patchDraft({ outlineWidth: Number(e.target.value) })}
                      className="w-full accent-[#2563EB] dark:accent-[#3B82F6]"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <label
                        htmlFor="style-shadow-depth"
                        className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                      >
                        Drop Shadow Depth
                      </label>
                      <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                        {draft.shadowDepth}px
                      </span>
                    </div>
                    <input
                      id="style-shadow-depth"
                      type="range"
                      min={0}
                      max={4}
                      value={draft.shadowDepth}
                      onChange={(e) => patchDraft({ shadowDepth: Number(e.target.value) })}
                      className="w-full accent-[#2563EB] dark:accent-[#3B82F6]"
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label
                      htmlFor="style-box-color"
                      className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                    >
                      Background Box Color
                    </label>
                    <span className="font-mono text-[#64748B] dark:text-[#94A3B8]">
                      {draft.backgroundColor}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="style-box-color"
                      type="color"
                      value={draft.backgroundColor}
                      onChange={(e) =>
                        patchDraft({ backgroundColor: e.target.value.toUpperCase() })
                      }
                      className="h-9 w-11 cursor-pointer rounded border border-[#CBD5E1] bg-[#FFFFFF] p-0.5 sm:h-8 sm:w-10 dark:border-[#334155] dark:bg-[#1E293B]"
                    />
                    {BACKDROP_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => patchDraft({ backgroundColor: hex })}
                        aria-label={`Set box color ${hex}`}
                        className={`h-9 w-9 rounded border transition-transform sm:h-7 sm:w-7 ${
                          draft.backgroundColor === hex
                            ? 'scale-105 border-[#2563EB] ring-2 ring-[#2563EB]/30 dark:border-[#60A5FA]'
                            : 'border-[#CBD5E1] dark:border-[#475569]'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label
                      htmlFor="style-box-opacity"
                      className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                    >
                      Box Opacity
                    </label>
                    <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                      {draft.backgroundOpacity}%
                    </span>
                  </div>
                  <input
                    id="style-box-opacity"
                    type="range"
                    min={15}
                    max={100}
                    value={draft.backgroundOpacity}
                    onChange={(e) => patchDraft({ backgroundOpacity: Number(e.target.value) })}
                    className="w-full accent-[#2563EB] dark:accent-[#3B82F6]"
                  />
                </div>
              </div>
            )}
          </section>

          {/* 4. Placement & Margins */}
          <section className="space-y-4 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 dark:border-[#1E293B] dark:bg-[#0F172A]">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569] dark:text-[#94A3B8]">
                Placement &amp; Safe Margins
              </h3>
              <span className="font-mono text-xs text-[#2563EB] dark:text-[#60A5FA]">
                {getAlignmentLabel(draft.alignment)}
              </span>
            </div>

            <div className="grid grid-cols-1 items-center gap-5 sm:grid-cols-[156px_minmax(0,1fr)]">
              <div
                role="group"
                aria-label="9-point subtitle placement grid"
                className="grid grid-cols-3 gap-1.5 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-2 dark:border-[#1E293B] dark:bg-[#0B1120]"
              >
                {ALIGNMENT_GRID.map((cell) => {
                  const active = draft.alignment === cell.id;
                  return (
                    <button
                      key={cell.id}
                      type="button"
                      onClick={() => patchDraft({ alignment: cell.id })}
                      title={getAlignmentLabel(cell.id)}
                      className={`flex h-11 items-center justify-center rounded border font-mono text-[11px] font-medium transition-colors sm:h-10 ${
                        active
                          ? 'border-[#2563EB] bg-[#2563EB] text-white'
                          : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#475569] hover:border-[#94A3B8] hover:text-[#0F172A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:border-[#475569] dark:hover:text-[#F8FAFC]'
                      }`}
                    >
                      {cell.short}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-4">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label
                      htmlFor="style-margin-v"
                      className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                    >
                      Vertical Margin
                    </label>
                    <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                      {draft.marginV}px
                    </span>
                  </div>
                  <input
                    id="style-margin-v"
                    type="range"
                    min={8}
                    max={180}
                    value={draft.marginV}
                    onChange={(e) => patchDraft({ marginV: Number(e.target.value) })}
                    className="w-full accent-[#2563EB] dark:accent-[#3B82F6]"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label
                      htmlFor="style-margin-h"
                      className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                    >
                      Horizontal Margin
                    </label>
                    <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                      {draft.marginH}px
                    </span>
                  </div>
                  <input
                    id="style-margin-h"
                    type="range"
                    min={12}
                    max={160}
                    value={draft.marginH}
                    onChange={(e) => patchDraft({ marginH: Number(e.target.value) })}
                    className="w-full accent-[#2563EB] dark:accent-[#3B82F6]"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 5. Line Wrapping & Cue Density */}
          <section className="space-y-4 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 dark:border-[#1E293B] dark:bg-[#0F172A]">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569] dark:text-[#94A3B8]">
              Line Wrapping &amp; Cue Pacing
            </h3>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <label
                    htmlFor="style-max-chars"
                    className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                  >
                    Max Chars / Line
                  </label>
                  <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                    {draft.maxCharsPerLine}
                  </span>
                </div>
                <input
                  id="style-max-chars"
                  type="range"
                  min={24}
                  max={64}
                  value={draft.maxCharsPerLine}
                  onChange={(e) => patchDraft({ maxCharsPerLine: Number(e.target.value) })}
                  className="mt-1.5 w-full accent-[#2563EB] dark:accent-[#3B82F6]"
                />
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                  Max Lines / Cue
                </span>
                <div className="flex items-center gap-1 rounded-md bg-[#F1F5F9] p-1 dark:bg-[#1E293B]">
                  {([1, 2, 3] as const).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => patchDraft({ maxLines: n })}
                      className={`min-h-[36px] flex-1 rounded py-1 font-mono text-xs font-medium tabular-nums transition-colors sm:min-h-0 ${
                        draft.maxLines === n
                          ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                          : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                      }`}
                    >
                      {n} {n === 1 ? 'Line' : 'Lines'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 6. Karaoke Word Highlight & Burn-In Watermark */}
          <section className="space-y-4 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] p-4 sm:p-5 dark:border-[#1E293B] dark:bg-[#0F172A]">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[#475569] dark:text-[#94A3B8]">
              Creator Karaoke &amp; Watermark
            </h3>

            {/* Karaoke Highlight */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    Karaoke Word-by-Word Highlight
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                    Emits timed ASS <span className="font-mono">\kf</span> sweep tags across every cue
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.highlightMode === 'karaoke'}
                  onClick={() =>
                    patchDraft({
                      highlightMode: draft.highlightMode === 'karaoke' ? 'none' : 'karaoke',
                    })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                    draft.highlightMode === 'karaoke'
                      ? 'border-[#2563EB] bg-[#2563EB]'
                      : 'border-[#CBD5E1] bg-[#E2E8F0] dark:border-[#334155] dark:bg-[#334155]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                      draft.highlightMode === 'karaoke' ? 'translate-x-5.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {draft.highlightMode === 'karaoke' && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs">
                    <label
                      htmlFor="style-highlight-color"
                      className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                    >
                      Active Word Highlight Color
                    </label>
                    <span className="font-mono text-[#64748B] dark:text-[#94A3B8]">
                      {draft.highlightColor ?? '#FDE047'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="style-highlight-color"
                      type="color"
                      value={draft.highlightColor ?? '#FDE047'}
                      onChange={(e) => patchDraft({ highlightColor: e.target.value.toUpperCase() })}
                      className="h-9 w-11 cursor-pointer rounded border border-[#CBD5E1] bg-[#FFFFFF] p-0.5 sm:h-8 sm:w-10 dark:border-[#334155] dark:bg-[#1E293B]"
                    />
                    {HIGHLIGHT_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => patchDraft({ highlightColor: hex })}
                        aria-label={`Set highlight color ${hex}`}
                        className={`h-9 w-9 rounded border transition-transform sm:h-7 sm:w-7 ${
                          (draft.highlightColor ?? '#FDE047') === hex
                            ? 'scale-105 border-[#2563EB] ring-2 ring-[#2563EB]/30 dark:border-[#60A5FA]'
                            : 'border-[#CBD5E1] dark:border-[#475569]'
                        }`}
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Burn-in Watermark */}
            <div className="space-y-3 border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
              <div>
                <label
                  htmlFor="style-watermark-text"
                  className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Burn-In Watermark / Channel Handle
                </label>
                <input
                  id="style-watermark-text"
                  type="text"
                  value={draft.watermarkText ?? ''}
                  onChange={(e) => patchDraft({ watermarkText: e.target.value })}
                  maxLength={60}
                  placeholder="@yourchannel (leave empty to hide)"
                  className="min-h-[38px] w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
                />
              </div>

              {(draft.watermarkText ?? '').trim().length > 0 && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <span className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                      Corner Position
                    </span>
                    <div className="grid grid-cols-2 gap-1.5">
                      {WATERMARK_POSITIONS.map((pos) => {
                        const active = (draft.watermarkPosition ?? 'tr') === pos.id;
                        return (
                          <button
                            key={pos.id}
                            type="button"
                            onClick={() => patchDraft({ watermarkPosition: pos.id })}
                            className={`rounded border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                              active
                                ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                                : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#475569] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1]'
                            }`}
                          >
                            {pos.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-xs">
                      <label
                        htmlFor="style-watermark-opacity"
                        className="font-medium text-[#334155] dark:text-[#CBD5E1]"
                      >
                        Watermark Opacity
                      </label>
                      <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                        {draft.watermarkOpacity ?? 65}%
                      </span>
                    </div>
                    <input
                      id="style-watermark-opacity"
                      type="range"
                      min={10}
                      max={100}
                      value={draft.watermarkOpacity ?? 65}
                      onChange={(e) => patchDraft({ watermarkOpacity: Number(e.target.value) })}
                      className="mt-2 w-full accent-[#2563EB] dark:accent-[#3B82F6]"
                    />
                  </div>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
