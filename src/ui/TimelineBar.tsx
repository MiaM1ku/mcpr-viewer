import React, { useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Flame,
  List,
  MapPin,
  Pause,
  Play,
  SkipForward,
} from "lucide-react";
import type { HighlightMarker, RoomMarker } from "../types";
import { formatTimeMs } from "./mc-text";

const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];

interface TimelineBarProps {
  currentMs: number;
  durationMs: number;
  playing: boolean;
  speed: number;
  rooms: RoomMarker[];
  highlights: HighlightMarker[];
  onTogglePlay: () => void;
  onSeek: (targetMs: number) => void;
  onStepTick: (deltaTicks: number) => void;
  onSpeedChange: (speed: number) => void;
  onNextHighlight: () => void;
}

export const TimelineBar: React.FC<TimelineBarProps> = React.memo(({
  currentMs,
  durationMs,
  playing,
  speed,
  rooms,
  highlights,
  onTogglePlay,
  onSeek,
  onStepTick,
  onSpeedChange,
  onNextHighlight,
}) => {
  const [showHighlights, setShowHighlights] = useState(false);

  const safeDuration = Math.max(1, durationMs);
  const progressPct = Math.min(100, Math.max(0, (currentMs / safeDuration) * 100));

  const cycleSpeed = () => {
    const idx = SPEEDS.indexOf(speed);
    const next = SPEEDS[(idx + 1) % SPEEDS.length];
    onSpeedChange(next);
  };

  return (
    <div className="pointer-events-auto safe-bottom relative border-t border-white/10 bg-slate-950/90 px-3 pt-2 backdrop-blur-md sm:px-4 sm:pt-2.5">
      {/* Collapsible Highlights List Drawer */}
      {showHighlights && highlights.length > 0 && (
        <div className="absolute bottom-full right-3 mb-2 max-h-60 w-[calc(100vw-24px)] overflow-y-auto rounded-xl border border-white/15 bg-slate-950/95 p-2 shadow-2xl backdrop-blur-lg sm:right-4 sm:max-h-64 sm:w-96">
          <div className="mb-1.5 flex items-center justify-between px-2 py-1 text-xs font-semibold text-amber-300">
            <span className="flex items-center gap-1.5">
              <Flame className="h-3.5 w-3.5" />
              Kill Highlights ({highlights.length})
            </span>
            <span className="text-[11px] font-normal text-slate-400">Jumps to -3s</span>
          </div>
          <div className="space-y-1">
            {highlights.map((h, idx) => (
              <button
                key={`${h.tsMs}-${idx}`}
                type="button"
                onClick={() => {
                  onSeek(Math.max(0, h.tsMs - 3000));
                  setShowHighlights(false);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs hover:bg-white/10 cursor-pointer sm:py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        h.finalKill ? "bg-rose-500" : "bg-amber-400"
                      }`}
                    />
                    <span className="font-mono font-semibold text-white">{h.victim}</span>
                    {h.finalKill && (
                      <span className="rounded bg-rose-500/20 px-1 py-0.5 text-[10px] font-bold text-rose-300">
                        FINAL
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[11px] text-slate-400">{h.text}</div>
                </div>
                <span className="shrink-0 font-mono text-[11px] text-amber-300">
                  {formatTimeMs(h.tsMs)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Room ID jump chips + highlight summary row (single horizontally scrollable row on phones) */}
      {(rooms.length > 0 || highlights.length > 0) && (
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto whitespace-nowrap">
            {rooms.map((r) => (
              <button
                key={`${r.id}-${r.firstMs}`}
                type="button"
                onClick={() => onSeek(r.firstMs)}
                title={`Jump to room ${r.id} at ${formatTimeMs(r.firstMs)}`}
                className="flex shrink-0 items-center gap-1 rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-[11px] text-sky-200 ring-1 ring-sky-400/30 hover:bg-sky-500/25 cursor-pointer"
              >
                <MapPin className="h-3 w-3 text-sky-400" />
                <span>{r.shortId ?? r.id}</span>
                <span className="text-sky-400/80">{formatTimeMs(r.firstMs)}</span>
              </button>
            ))}
          </div>

          {highlights.length > 0 && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={onNextHighlight}
                title="Jump to next kill highlight -3s (N)"
                className="flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-1 text-xs font-medium text-amber-200 ring-1 ring-amber-400/40 hover:bg-amber-500/30 cursor-pointer sm:px-2.5 sm:py-0.5"
              >
                <SkipForward className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Next Kill [N]</span>
                <span className="sm:hidden">Next</span>
              </button>
              <button
                type="button"
                onClick={() => setShowHighlights((v) => !v)}
                className="flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-xs text-slate-200 ring-1 ring-white/10 hover:bg-slate-700 cursor-pointer sm:py-0.5"
              >
                <List className="h-3.5 w-3.5" />
                <span>{highlights.length}</span>
                <span className="hidden sm:inline">Kills</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Scrubber bar with kill highlight markers */}
      <div className="relative mb-2 flex h-7 items-center sm:h-5">
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-white/15">
          <div className="h-full bg-amber-400/90" style={{ width: `${progressPct}%` }} />
        </div>

        {highlights.map((h, idx) => {
          const pct = Math.min(100, Math.max(0, (h.tsMs / safeDuration) * 100));
          return (
            <button
              key={`dot-${h.tsMs}-${idx}`}
              type="button"
              onClick={() => onSeek(Math.max(0, h.tsMs - 3000))}
              title={`${formatTimeMs(h.tsMs)} · ${h.text} (click to jump -3s)`}
              style={{ left: `${pct}%` }}
              className={`absolute top-1/2 z-10 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-slate-950 transition hover:scale-150 cursor-pointer sm:h-3 sm:w-3 ${
                h.finalKill
                  ? "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.9)]"
                  : "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.9)]"
              }`}
            />
          );
        })}

        <input
          type="range"
          min={0}
          max={safeDuration}
          step={50}
          value={Math.min(currentMs, safeDuration)}
          onChange={(e) => onSeek(Number(e.target.value))}
          className="mcpr-scrubber relative z-0 w-full cursor-pointer"
        />
      </div>

      {/* Transport controls */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            title="Play / Pause (Space or K)"
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500 text-slate-950 shadow hover:bg-amber-400 cursor-pointer sm:h-8 sm:w-8"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 translate-x-0.5" />}
          </button>

          <button
            type="button"
            onClick={() => onStepTick(-1)}
            title="Step back 1 tick (-50ms) [,]"
            className="flex h-9 items-center gap-0.5 rounded-md bg-slate-800 px-2 font-mono text-xs text-slate-200 hover:bg-slate-700 cursor-pointer sm:h-8"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>-1t</span>
          </button>

          <button
            type="button"
            onClick={() => onStepTick(1)}
            title="Step forward 1 tick (+50ms) [.]"
            className="flex h-9 items-center gap-0.5 rounded-md bg-slate-800 px-2 font-mono text-xs text-slate-200 hover:bg-slate-700 cursor-pointer sm:h-8"
          >
            <span>+1t</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          <div className="ml-1 font-mono text-[11px] text-slate-200 sm:ml-2 sm:text-xs">
            <span className="font-semibold text-white">{formatTimeMs(currentMs, true)}</span>
            <span className="mx-0.5 text-slate-500 sm:mx-1">/</span>
            <span className="text-slate-400">{formatTimeMs(durationMs, false)}</span>
          </div>
        </div>

        {/* Mobile compact speed cycler */}
        <button
          type="button"
          onClick={cycleSpeed}
          title="Tap to change playback speed"
          className="flex h-9 items-center justify-center rounded-lg bg-amber-500/20 px-3 font-mono text-xs font-semibold text-amber-200 ring-1 ring-amber-400/50 sm:hidden"
        >
          {speed}x
        </button>

        {/* Desktop speed pills */}
        <div className="hidden items-center gap-1 sm:flex">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onSpeedChange(s)}
              className={`rounded-md px-2 py-1 font-mono text-xs transition cursor-pointer ${
                speed === s
                  ? "bg-amber-500/25 font-semibold text-amber-200 ring-1 ring-amber-400/50"
                  : "bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              }`}
            >
              {s}x
            </button>
          ))}
        </div>
      </div>
    </div>
  );
});
