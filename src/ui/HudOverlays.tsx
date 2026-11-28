import React, { useMemo, useState } from "react";
import { Search, Shield, Swords, X } from "lucide-react";
import { itemIconUrl, lookupItemVisual } from "../assets/items-p47";
import type {
  ChatMessage,
  CombatTelemetry,
  ItemSlot,
  ScoreboardView,
} from "../types";
import { formatTimeMs, McFormattedText } from "./mc-text";

export const TelemetryPanel: React.FC<{ telemetry: CombatTelemetry | null }> = React.memo(({
  telemetry,
}) => {
  if (!telemetry) return null;

  const reach = telemetry.eyeToHitboxDist;
  const reachColor =
    reach === null
      ? "text-slate-400"
      : reach > 3.2
        ? "text-rose-400"
        : reach > 3.0
          ? "text-amber-300"
          : "text-emerald-400";

  return (
    <>
      {/* Compact single-pill telemetry on phones (< sm) */}
      <div className="pointer-events-none flex items-center gap-2 rounded-lg border border-white/10 bg-slate-950/75 px-2.5 py-1 font-mono text-[11px] shadow-lg backdrop-blur-md sm:hidden">
        <Swords className="h-3 w-3 shrink-0 text-amber-400" />
        <span className={`font-bold ${reachColor}`}>
          {reach !== null ? `${reach.toFixed(2)}b` : "—"}
        </span>
        {telemetry.targetName && (
          <span className="max-w-[90px] truncate text-sky-300">{telemetry.targetName}</span>
        )}
        {telemetry.rayHit && (
          <span className="rounded bg-emerald-500/25 px-1 text-[9px] font-bold text-emerald-300">
            LOCK
          </span>
        )}
        {telemetry.targetHurt && (
          <span className="rounded bg-rose-500/30 px-1 text-[9px] font-bold text-rose-200">
            HIT
          </span>
        )}
      </div>

      {/* Full telemetry panel on tablets & desktop (sm+) */}
      <div className="pointer-events-none hidden w-64 rounded-xl border border-white/10 bg-slate-950/75 p-2.5 text-xs shadow-lg backdrop-blur-md sm:block">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="flex items-center gap-1.5 font-semibold text-slate-200">
            <Swords className="h-3.5 w-3.5 text-amber-400" />
            PvP Telemetry
          </span>
          <div className="flex items-center gap-1">
            {telemetry.rayHit && (
              <span className="rounded bg-emerald-500/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                LOCK
              </span>
            )}
            {telemetry.trackedSwinging && (
              <span className="rounded bg-amber-500/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                SWING
              </span>
            )}
            {telemetry.targetHurt && (
              <span className="rounded bg-rose-500/30 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-200">
                HIT
              </span>
            )}
          </div>
        </div>

        <div className="space-y-1 font-mono text-[11px]">
          <div className="flex justify-between">
            <span className="text-slate-400">Tracked</span>
            <span className="truncate font-semibold text-amber-200">{telemetry.trackedName}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Opponent</span>
            <span className="truncate text-sky-300">{telemetry.targetName ?? "—"}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Reach (Eye→Box)</span>
            <span className={`font-bold ${reachColor}`}>
              {reach !== null ? `${reach.toFixed(2)} b` : "—"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Center Dist</span>
            <span className="text-slate-200">
              {telemetry.eyeToCenterDist !== null
                ? `${telemetry.eyeToCenterDist.toFixed(2)} b`
                : "—"}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">Aim Offset</span>
            <span className="text-slate-200">
              {telemetry.aimErrorDeg !== null ? `${telemetry.aimErrorDeg.toFixed(1)}°` : "—"}
            </span>
          </div>
        </div>
      </div>
    </>
  );
});

export const ScoreboardOverlay: React.FC<{ scoreboard: ScoreboardView | null }> = React.memo(({
  scoreboard,
}) => {
  if (!scoreboard || scoreboard.lines.length === 0) return null;

  return (
    <div className="pointer-events-none max-w-[165px] rounded-lg border border-white/10 bg-slate-950/75 px-2 py-1.5 font-mono text-[10px] shadow-lg backdrop-blur-sm sm:min-w-[180px] sm:max-w-[260px] sm:px-2.5 sm:py-2 sm:text-xs">
      <div className="mb-1 border-b border-white/10 pb-1 text-center font-bold text-amber-300">
        <McFormattedText text={scoreboard.title} />
      </div>
      <div className="space-y-0.5 leading-tight">
        {scoreboard.lines.map((line, i) => (
          <div key={i} className="flex items-center justify-between gap-2 sm:gap-3">
            <McFormattedText text={line.text} className="truncate text-slate-100" />
            <span className="shrink-0 text-[10px] text-rose-400 sm:text-[11px]">{line.score}</span>
          </div>
        ))}
      </div>
    </div>
  );
});

export const ChatOverlay: React.FC<{
  recentChat: ChatMessage[];
  allChat: ChatMessage[];
  onSeek: (ms: number) => void;
}> = React.memo(({ recentChat, allChat, onSeek }) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");

  const visibleMessages = useMemo(() => {
    if (!searchOpen) {
      return recentChat.slice(-9);
    }
    const q = query.trim().toLowerCase();
    if (!q) return allChat.slice(-60);
    return allChat.filter((m) => m.text.toLowerCase().includes(q)).slice(-80);
  }, [searchOpen, query, recentChat, allChat]);

  return (
    <div className="pointer-events-auto flex w-[calc(100vw-24px)] max-w-[420px] flex-col rounded-xl border border-white/10 bg-slate-950/75 backdrop-blur-md">
      <div className="flex items-center justify-between border-b border-white/10 px-2.5 py-1 text-[11px] text-slate-400">
        <span>{searchOpen ? `Chat Search (${visibleMessages.length})` : "Live Chat"}</span>
        <button
          type="button"
          onClick={() => setSearchOpen((v) => !v)}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-slate-300 hover:bg-white/10 cursor-pointer"
        >
          {searchOpen ? <X className="h-3 w-3" /> : <Search className="h-3 w-3" />}
          <span>{searchOpen ? "Close" : "Search All"}</span>
        </button>
      </div>

      {searchOpen && (
        <div className="border-b border-white/10 px-2 py-1.5">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chat, kill messages, rooms..."
            className="w-full rounded bg-slate-900 px-2 py-1 text-xs text-white outline-none ring-1 ring-white/15 focus:ring-amber-400"
          />
        </div>
      )}

      <div
        className={`overflow-y-auto px-2.5 py-1.5 font-mono text-[11px] leading-snug ${
          searchOpen ? "max-h-52 sm:max-h-60" : "max-h-32 sm:max-h-40"
        }`}
      >
        {visibleMessages.length === 0 ? (
          <div className="py-2 text-slate-500">No chat messages yet.</div>
        ) : (
          visibleMessages.map((msg, idx) => (
            <button
              key={`${msg.tsMs}-${idx}`}
              type="button"
              onClick={() => onSeek(Math.max(0, msg.tsMs - (msg.isKillHighlight ? 3000 : 0)))}
              title="Click to jump to this timestamp"
              className={`block w-full rounded px-1 py-0.5 text-left transition hover:bg-white/10 cursor-pointer ${
                msg.isKillHighlight ? "bg-amber-500/15 ring-1 ring-amber-400/35" : ""
              }`}
            >
              <span className="mr-1.5 text-[10px] text-slate-500">{formatTimeMs(msg.tsMs)}</span>
              <McFormattedText text={msg.text} className="break-words text-slate-100" />
            </button>
          ))
        )}
      </div>
    </div>
  );
});

const SlotBox: React.FC<{
  slot: ItemSlot | null | undefined;
  active?: boolean;
  label?: string;
}> = React.memo(({ slot, active, label }) => {
  const [useAlternateCdn, setUseAlternateCdn] = useState(false);
  const url = itemIconUrl(slot, useAlternateCdn);
  const info = lookupItemVisual(slot);

  return (
    <div
      title={info ? `${info.label}${slot?.enchanted ? " (Enchanted)" : ""}` : label}
      className={`relative flex h-7 w-7 items-center justify-center rounded-md border sm:h-9 sm:w-9 ${
        active
          ? "border-amber-400 bg-amber-500/25 shadow-[0_0_10px_rgba(245,158,11,0.45)]"
          : "border-white/15 bg-slate-900/80"
      }`}
    >
      {url && slot ? (
        <>
          <img
            src={url}
            alt={info?.label ?? ""}
            onError={() => {
              if (!useAlternateCdn) setUseAlternateCdn(true);
            }}
            className={`h-5 w-5 [image-rendering:pixelated] sm:h-6 sm:w-6 ${
              slot.enchanted ? "drop-shadow-[0_0_6px_rgba(192,132,252,0.95)]" : ""
            }`}
          />
          {slot.count > 1 && (
            <span className="absolute bottom-0 right-0.5 font-mono text-[9px] font-bold text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.95)] sm:text-[10px]">
              {slot.count}
            </span>
          )}
        </>
      ) : (
        label && <span className="text-[8px] text-slate-600 sm:text-[9px]">{label}</span>
      )}
    </div>
  );
});

export const HotbarArmorHud: React.FC<{
  hotbar: (ItemSlot | null)[];
  armor: (ItemSlot | null)[];
  heldSlot: number;
}> = React.memo(({ hotbar, armor, heldSlot }) => {
  return (
    <div className="pointer-events-none flex flex-col items-center gap-1 sm:flex-row sm:items-end sm:gap-2">
      {/* self_armor order from Rust: [0]=boots, [1]=legs, [2]=chest, [3]=helmet */}
      <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-slate-950/75 p-1 backdrop-blur-md sm:p-1.5">
        <Shield className="mx-0.5 h-3 w-3 text-sky-400 sm:h-3.5 sm:w-3.5" />
        {(
          [
            ["H", 3],
            ["C", 2],
            ["L", 1],
            ["B", 0],
          ] as const
        ).map(([lbl, idx]) => (
          <SlotBox key={lbl} slot={armor[idx]} label={lbl} />
        ))}
      </div>

      {/* 9-slot Hotbar */}
      <div className="flex items-center gap-0.5 rounded-xl border border-white/10 bg-slate-950/75 p-1 backdrop-blur-md sm:gap-1 sm:p-1.5">
        {Array.from({ length: 9 }, (_, i) => (
          <SlotBox key={i} slot={hotbar[i]} active={i === heldSlot} />
        ))}
      </div>
    </div>
  );
});
