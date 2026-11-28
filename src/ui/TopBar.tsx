import React, { useMemo, useState } from "react";
import {
  Box,
  Crosshair,
  Eye,
  FolderOpen,
  Layers,
  MessageSquare,
  Navigation,
  Ruler,
  SlidersHorizontal,
  Tag,
  User,
  Video,
  X,
} from "lucide-react";
import { isNpcUuid } from "../renderer/player-model";
import type { CameraMode, EntityState, LoadSummary, PvpOverlayConfig } from "../types";

interface TopBarProps {
  summary: LoadSummary;
  loadedChunks: number;
  cameraMode: CameraMode;
  onCameraModeChange: (mode: CameraMode) => void;
  onTeleportToTracked: () => void;
  players: EntityState[];
  trackedEntityId: number;
  onSelectTracked: (id: number) => void;
  overlays: PvpOverlayConfig;
  onToggleOverlay: (key: keyof PvpOverlayConfig) => void;
  onOpenFile: () => void;
  atlasStatus: string;
}

export const TopBar: React.FC<TopBarProps> = React.memo(({
  summary,
  loadedChunks,
  cameraMode,
  onCameraModeChange,
  onTeleportToTracked,
  players,
  trackedEntityId,
  onSelectTracked,
  overlays,
  onToggleOverlay,
  onOpenFile,
  atlasStatus,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Order tracked player selector: ★ self first, real players alphabetically, NPCs last.
  const sortedPlayers = useMemo(() => {
    return [...players].sort((a, b) => {
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      const aNpc = isNpcUuid(a.uuid);
      const bNpc = isNpcUuid(b.uuid);
      if (aNpc !== bNpc) return aNpc ? 1 : -1;
      return a.name.localeCompare(b.name);
    });
  }, [players]);

  const overlayItems: {
    key: keyof PvpOverlayConfig;
    label: string;
    icon: React.ReactNode;
    hotkey?: string;
  }[] = [
    { key: "hitboxes", label: "Hitbox", icon: <Box className="h-3.5 w-3.5" />, hotkey: "B" },
    { key: "lookRays", label: "Look Ray", icon: <Crosshair className="h-3.5 w-3.5" />, hotkey: "V" },
    { key: "reachLine", label: "Reach", icon: <Ruler className="h-3.5 w-3.5" />, hotkey: "R" },
    { key: "nametags", label: "Tags", icon: <Tag className="h-3.5 w-3.5" /> },
    { key: "scoreboard", label: "Board", icon: <Layers className="h-3.5 w-3.5" /> },
    { key: "chat", label: "Chat", icon: <MessageSquare className="h-3.5 w-3.5" /> },
    { key: "hotbar", label: "HUD", icon: <Eye className="h-3.5 w-3.5" /> },
  ];

  return (
    <header className="pointer-events-auto safe-top relative flex items-center justify-between gap-1.5 border-b border-white/10 bg-slate-950/85 px-2.5 pb-2 backdrop-blur-md sm:gap-2 sm:px-3">
      {/* Left: Replay identity (compact on phones, full on md+) */}
      <div className="hidden items-center gap-2.5 md:flex">
        <div className="flex items-center gap-1.5 rounded-md bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-300 ring-1 ring-amber-400/30">
          <Video className="h-3.5 w-3.5" />
          <span>MCPR Studio</span>
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <span className="font-mono font-semibold text-white">{summary.player || "Unknown"}</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-400">
            {summary.mcVersion} · p{summary.protocol}
          </span>
          <span className="hidden font-mono text-[11px] text-slate-400 lg:inline">
            {loadedChunks} chunks · {atlasStatus}
          </span>
        </div>
      </div>

      {/* Center: Camera modes + tracked player */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 md:flex-none md:gap-2">
        <div className="flex shrink-0 items-center rounded-lg bg-slate-900/90 p-0.5 ring-1 ring-white/10">
          {(
            [
              ["freecam", "Free", "Freecam", "1"],
              ["follow", "Follow", "Follow", "2"],
              ["first_person", "1st", "1st POV", "3"],
            ] as [CameraMode, string, string, string][]
          ).map(([mode, shortLbl, fullLbl, hk]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onCameraModeChange(mode)}
              title={`Switch to ${fullLbl} (${hk})`}
              className={`rounded-md px-2 py-1 text-xs font-medium transition cursor-pointer sm:px-2.5 ${
                cameraMode === mode
                  ? "bg-amber-500 text-slate-950 shadow-sm"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <span className="sm:hidden">{shortLbl}</span>
              <span className="hidden sm:inline">{fullLbl}</span>
            </button>
          ))}
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-1 rounded-lg bg-slate-900/90 px-2 py-1 ring-1 ring-white/10 md:flex-none">
          <User className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <select
            value={trackedEntityId}
            onChange={(e) => onSelectTracked(Number(e.target.value))}
            className="w-full max-w-[140px] truncate bg-transparent font-mono text-xs text-slate-100 outline-none cursor-pointer"
            title="Select tracked player"
          >
            {sortedPlayers.length === 0 ? (
              <option value={-1} className="bg-slate-900">
                No players
              </option>
            ) : (
              sortedPlayers.map((p) => (
                <option key={p.id} value={p.id} className="bg-slate-900">
                  {p.isSelf ? `★ ${p.name}` : isNpcUuid(p.uuid) ? `[NPC] ${p.name.replace(/§./g, "")}` : p.name}
                </option>
              ))
            )}
          </select>
        </div>

        <button
          type="button"
          onClick={onTeleportToTracked}
          title="Teleport Freecam to Tracked Player (T)"
          className="hidden items-center gap-1 rounded-md bg-slate-800/80 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer sm:flex"
        >
          <Navigation className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">TP</span>
        </button>
      </div>

      {/* Desktop Right: PvP overlays + open local file */}
      <div className="hidden items-center gap-1.5 md:flex">
        {overlayItems.map((item) => {
          const active = overlays[item.key];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onToggleOverlay(item.key)}
              title={item.hotkey ? `${item.label} (${item.hotkey})` : item.label}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition cursor-pointer ${
                active
                  ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50"
                  : "bg-slate-800/70 text-slate-400 hover:bg-slate-700/80 hover:text-slate-200"
              }`}
            >
              {item.icon}
              <span className="hidden xl:inline">{item.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={onOpenFile}
          title="Open another local .mcpr file"
          className="ml-1 flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 ring-1 ring-white/10 hover:bg-slate-700 cursor-pointer"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Open</span>
        </button>
      </div>

      {/* Mobile Right: Compact Overlays & Tools Popover Button */}
      <div className="flex shrink-0 items-center gap-1 md:hidden">
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-label="Overlays and tools"
          className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 transition cursor-pointer ${
            mobileMenuOpen
              ? "bg-amber-500 text-slate-950 ring-amber-400"
              : "bg-slate-900/90 text-slate-200 ring-white/15"
          }`}
        >
          {mobileMenuOpen ? (
            <X className="h-4 w-4" />
          ) : (
            <SlidersHorizontal className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Mobile Floating Controls Sheet */}
      {mobileMenuOpen && (
        <div className="absolute right-2.5 top-full z-40 mt-2 w-72 max-w-[calc(100vw-20px)] rounded-xl border border-white/15 bg-slate-950/95 p-3 shadow-2xl backdrop-blur-xl md:hidden">
          <div className="mb-2.5 flex items-center justify-between border-b border-white/10 pb-2 text-xs">
            <div className="min-w-0">
              <div className="truncate font-mono font-semibold text-white">
                {summary.player || "Unknown"}
              </div>
              <div className="font-mono text-[10px] text-slate-400">
                {summary.mcVersion} · {loadedChunks} chunks · {atlasStatus}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onOpenFile();
              }}
              className="flex shrink-0 items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 ring-1 ring-white/10"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Open</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {overlayItems.map((item) => {
              const active = overlays[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onToggleOverlay(item.key)}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                    active
                      ? "bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50"
                      : "bg-slate-900 text-slate-400 ring-1 ring-white/10"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                onTeleportToTracked();
                setMobileMenuOpen(false);
              }}
              className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-2.5 py-2 text-xs font-medium text-sky-300 ring-1 ring-sky-400/30"
            >
              <Navigation className="h-3.5 w-3.5" />
              <span>TP Player</span>
            </button>
          </div>
        </div>
      )}
    </header>
  );
});
