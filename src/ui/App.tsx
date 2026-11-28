import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileUp, Link2, Loader2, ShieldAlert, Sparkles } from "lucide-react";
import { buildBlockTextureAtlas } from "../assets/texture-atlas";
import { ReplayScene } from "../renderer/scene";
import type {
  CameraMode,
  ChatMessage,
  CombatTelemetry,
  FrameSnapshotView,
  LoadSummary,
  PvpOverlayConfig,
} from "../types";
import { ReplayWorkerClient } from "../worker/client";
import {
  ChatOverlay,
  HotbarArmorHud,
  ScoreboardOverlay,
  TelemetryPanel,
} from "./HudOverlays";
import { TimelineBar } from "./TimelineBar";
import { TopBar } from "./TopBar";
import { TouchFreecamPad } from "./TouchFreecamPad";

function detectTouchDevice(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(pointer: coarse)").matches ||
    "ontouchstart" in window ||
    navigator.maxTouchPoints > 0
  );
}

function initialOverlayConfig(): PvpOverlayConfig {
  const isNarrow = typeof window !== "undefined" && window.innerWidth < 768;
  return {
    hitboxes: true,
    lookRays: true,
    reachLine: true,
    nametags: true,
    // Keep narrow phone viewports unobstructed by default; all 3 remain 1-tap toggleable
    scoreboard: !isNarrow,
    chat: !isNarrow,
    hotbar: !isNarrow,
  };
}

export const App: React.FC = () => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sceneRef = useRef<ReplayScene | null>(null);
  const workerRef = useRef<ReplayWorkerClient | null>(null);

  const [isTouch] = useState<boolean>(() => detectTouchDevice());
  const [summary, setSummary] = useState<LoadSummary | null>(null);
  const [frame, setFrame] = useState<FrameSnapshotView | null>(null);
  const [allChat, setAllChat] = useState<ChatMessage[]>([]);
  const [telemetry, setTelemetry] = useState<CombatTelemetry | null>(null);

  const [loading, setLoading] = useState(false);
  const [progressStage, setProgressStage] = useState("");
  const [progressPct, setProgressPct] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [atlasStatus, setAtlasStatus] = useState("textures loading...");

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [cameraMode, setCameraMode] = useState<CameraMode>("follow");
  const [trackedEntityId, setTrackedEntityId] = useState(-1);
  const [overlays, setOverlays] = useState<PvpOverlayConfig>(() => initialOverlayConfig());

  const [urlInput, setUrlInput] = useState("");
  const [playerInput, setPlayerInput] = useState("");
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const playTimeRef = useRef(0);
  const playingRef = useRef(false);
  const speedRef = useRef(1);
  const durationRef = useRef(0);
  const busyRef = useRef(false);
  const seekInFlightRef = useRef(false);
  const pendingSeekMsRef = useRef<number | null>(null);
  const seekEpochRef = useRef(0);
  const followSelfRef = useRef(true);
  const trackedEntityIdRef = useRef(-1);
  const cameraModeRef = useRef<CameraMode>("follow");
  const frameRef = useRef<FrameSnapshotView | null>(null);

  playingRef.current = playing;
  speedRef.current = speed;
  cameraModeRef.current = cameraMode;
  frameRef.current = frame;
  trackedEntityIdRef.current = trackedEntityId;

  const applyWorkerStep = useCallback(
    (
      nextFrame: FrameSnapshotView,
      meshes: Parameters<ReplayScene["applyChunkUpdates"]>[0],
      isSeek: boolean,
    ) => {
      playTimeRef.current = nextFrame.currentMs;
      // Auto-follow the recorded player across Hypixel server switches where selfEntityId changes.
      if (
        followSelfRef.current &&
        nextFrame.selfEntityId >= 0 &&
        nextFrame.selfEntityId !== trackedEntityIdRef.current
      ) {
        trackedEntityIdRef.current = nextFrame.selfEntityId;
        setTrackedEntityId(nextFrame.selfEntityId);
        sceneRef.current?.setTrackedEntity(nextFrame.selfEntityId);
      }
      setFrame(nextFrame);
      const scene = sceneRef.current;
      if (scene) {
        scene.applyChunkUpdates(meshes, nextFrame.removedChunks);
        scene.applySnapshot(nextFrame, isSeek);
      }
    },
    [],
  );

  const seekTo = useCallback(
    async (targetMs: number) => {
      const worker = workerRef.current;
      if (!worker || !durationRef.current) return;
      const clamped = Math.max(0, Math.min(durationRef.current, Math.round(targetMs)));
      playTimeRef.current = clamped;
      seekEpochRef.current += 1;

      // Latest-wins seek coalescing keeps timeline dragging smooth without queuing 50 seeks.
      if (seekInFlightRef.current) {
        pendingSeekMsRef.current = clamped;
        return;
      }

      seekInFlightRef.current = true;
      let nextTarget: number | null = clamped;
      try {
        while (nextTarget !== null) {
          const runMs = nextTarget;
          const runEpoch = seekEpochRef.current;
          pendingSeekMsRef.current = null;
          const res = await worker.seek(runMs);
          if (pendingSeekMsRef.current === null && runEpoch === seekEpochRef.current) {
            applyWorkerStep(res.frame, res.meshes, true);
          }
          nextTarget = pendingSeekMsRef.current;
        }
      } catch (e) {
        console.error("Seek failed:", e);
      } finally {
        seekInFlightRef.current = false;
      }
    },
    [applyWorkerStep],
  );

  const stepTick = useCallback(
    async (deltaTicks: number) => {
      const worker = workerRef.current;
      if (!worker || !durationRef.current || seekInFlightRef.current) return;
      setPlaying(false);
      seekEpochRef.current += 1;
      seekInFlightRef.current = true;
      try {
        const res = await worker.stepTick(deltaTicks);
        applyWorkerStep(res.frame, res.meshes, true);
      } catch (e) {
        console.error("Step tick failed:", e);
      } finally {
        seekInFlightRef.current = false;
      }
    },
    [applyWorkerStep],
  );

  const loadFromBytes = useCallback(
    async (bytes: ArrayBuffer, playerHint: string, startMs = 0) => {
      const worker = workerRef.current;
      if (!worker) return;
      setLoading(true);
      setError(null);
      setPlaying(false);
      seekEpochRef.current += 1;
      pendingSeekMsRef.current = null;
      followSelfRef.current = true;
      setProgressStage("Reading .mcpr archive...");
      setProgressPct(20);
      try {
        sceneRef.current?.clearWorld();
        const res = await worker.loadBytes(bytes, playerHint, startMs);
        durationRef.current = res.summary.durationMs;
        setSummary(res.summary);
        setAllChat(res.chatLog);
        const activeSelfId = res.frame.selfEntityId >= 0 ? res.frame.selfEntityId : res.summary.selfEntityId;
        trackedEntityIdRef.current = activeSelfId;
        setTrackedEntityId(activeSelfId);
        sceneRef.current?.setTrackedEntity(activeSelfId);
        sceneRef.current?.teleportFreecamTo(
          res.frame.selfPos[0],
          res.frame.selfPos[1],
          res.frame.selfPos[2],
        );
        applyWorkerStep(res.frame, res.meshes, true);
        setPlaying(true);
        window.parent?.postMessage({ type: "mcpr-viewer:loaded", summary: res.summary }, "*");
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [applyWorkerStep],
  );

  const loadFromUrl = useCallback(
    async (url: string, playerHint: string, startMs = 0) => {
      const worker = workerRef.current;
      if (!worker || !url.trim()) return;
      setLoading(true);
      setError(null);
      setPlaying(false);
      seekEpochRef.current += 1;
      pendingSeekMsRef.current = null;
      followSelfRef.current = true;
      setProgressStage("Connecting...");
      setProgressPct(5);
      try {
        sceneRef.current?.clearWorld();
        const res = await worker.loadUrl(url.trim(), playerHint, startMs);
        durationRef.current = res.summary.durationMs;
        setSummary(res.summary);
        setAllChat(res.chatLog);
        const activeSelfId = res.frame.selfEntityId >= 0 ? res.frame.selfEntityId : res.summary.selfEntityId;
        trackedEntityIdRef.current = activeSelfId;
        setTrackedEntityId(activeSelfId);
        sceneRef.current?.setTrackedEntity(activeSelfId);
        sceneRef.current?.teleportFreecamTo(
          res.frame.selfPos[0],
          res.frame.selfPos[1],
          res.frame.selfPos[2],
        );
        applyWorkerStep(res.frame, res.meshes, true);
        setPlaying(true);
        window.parent?.postMessage({ type: "mcpr-viewer:loaded", summary: res.summary }, "*");
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [applyWorkerStep],
  );

  // Initialize Three.js scene, Rust WASM Worker, and 1.8.8 jsdmirror texture atlas
  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;

    const scene = new ReplayScene(container, (t) => setTelemetry(t));
    sceneRef.current = scene;

    const worker = new ReplayWorkerClient();
    worker.onProgress = (stage, pct) => {
      setProgressStage(stage);
      setProgressPct(pct);
    };
    worker.onChunkBatch = (meshes) => {
      if (!cancelled) {
        scene.applyChunkUpdates(meshes, []);
      }
    };
    workerRef.current = worker;

    let cancelled = false;

    const boot = async () => {
      await worker.init();

      buildBlockTextureAtlas((loaded, total) => {
        if (!cancelled) setAtlasStatus(`${loaded}/${total} tex`);
      })
        .then(async (atlas) => {
          if (cancelled) return;
          scene.setBlockAtlasTexture(atlas.texture);
          setAtlasStatus(`${atlas.loadedCount}/${atlas.totalCount} ${atlas.cdnLabel}`);
          await worker.setAtlas(atlas.tileMap, atlas.cols, atlas.rows);
          if (durationRef.current > 0) {
            const res = await worker.seek(playTimeRef.current);
            if (!cancelled) {
              applyWorkerStep(res.frame, res.meshes, true);
            }
          }
        })
        .catch(() => {
          if (!cancelled) setAtlasStatus("fallback colors");
        });

      const initialCfg = window.__MCPR_INITIAL_CONFIG__;
      const params = new URLSearchParams(window.location.search);
      const qUrl = initialCfg?.url || params.get("url");
      const qPlayer = initialCfg?.player || params.get("player") || "";
      const qStartMs = Number(initialCfg?.startMs ?? params.get("t") ?? 0) || 0;
      if (qUrl && !cancelled) {
        setUrlInput(qUrl);
        setPlayerInput(qPlayer);
        await loadFromUrl(qUrl, qPlayer, qStartMs);
      }

      window.parent?.postMessage({ type: "mcpr-viewer:ready" }, "*");
    };

    boot();

    const onMessage = (ev: MessageEvent) => {
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "mcpr-viewer:load" && typeof msg.url === "string") {
        void loadFromUrl(
          msg.url,
          typeof msg.player === "string" ? msg.player : "",
          Number(msg.startMs || 0),
        );
      } else if (msg.type === "mcpr-viewer:seek" && typeof msg.ms === "number") {
        void seekTo(msg.ms);
      }
    };
    window.addEventListener("message", onMessage);

    return () => {
      cancelled = true;
      window.removeEventListener("message", onMessage);
      worker.dispose();
      scene.dispose();
      workerRef.current = null;
      sceneRef.current = null;
    };
  }, [applyWorkerStep, loadFromUrl, seekTo]);

  // Playback advance pump (drift-clamped, tab-visibility safe, seek-epoch guarded)
  useEffect(() => {
    let lastWall = performance.now();
    const timer = window.setInterval(async () => {
      const nowWall = performance.now();
      const dtWall = Math.min(100, nowWall - lastWall);
      lastWall = nowWall;

      if (
        document.hidden ||
        !playingRef.current ||
        busyRef.current ||
        seekInFlightRef.current ||
        !workerRef.current ||
        durationRef.current <= 0
      ) {
        return;
      }

      const nextMs = Math.min(
        durationRef.current,
        Math.round(playTimeRef.current + dtWall * speedRef.current),
      );
      if (nextMs >= durationRef.current) {
        setPlaying(false);
      }
      if (nextMs <= playTimeRef.current) return;

      const epoch = seekEpochRef.current;
      busyRef.current = true;
      try {
        const res = await workerRef.current.advance(nextMs);
        if (epoch === seekEpochRef.current) {
          applyWorkerStep(res.frame, res.meshes, false);
        }
      } catch (e) {
        console.error("Advance error:", e);
      } finally {
        busyRef.current = false;
      }
    }, 33);

    return () => window.clearInterval(timer);
  }, [applyWorkerStep]);

  const handleSelectTracked = useCallback((id: number) => {
    const selfId = frameRef.current?.selfEntityId ?? -1;
    followSelfRef.current = id === selfId;
    trackedEntityIdRef.current = id;
    setTrackedEntityId(id);
  }, []);

  const handleTogglePlay = useCallback(() => setPlaying((p) => !p), []);
  const handleOpenFile = useCallback(() => fileInputRef.current?.click(), []);
  const handleSeekCb = useCallback((ms: number) => {
    void seekTo(ms);
  }, [seekTo]);
  const handleStepTickCb = useCallback((d: number) => {
    void stepTick(d);
  }, [stepTick]);

  useEffect(() => {
    sceneRef.current?.setCameraMode(cameraMode);
    if (cameraMode !== "freecam") {
      sceneRef.current?.setVirtualMove(0, 0, 0);
    }
  }, [cameraMode]);

  useEffect(() => {
    sceneRef.current?.setTrackedEntity(trackedEntityId);
  }, [trackedEntityId]);

  useEffect(() => {
    sceneRef.current?.setOverlayConfig(overlays);
  }, [overlays]);

  const toggleOverlay = useCallback((key: keyof PvpOverlayConfig) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleTouchFreecamMove = useCallback((forward: number, right: number, up: number) => {
    sceneRef.current?.setVirtualMove(forward, right, up);
  }, []);

  const teleportToTracked = useCallback(() => {
    const f = frameRef.current;
    if (!f) return;
    const target =
      f.entities.find((e) => e.id === trackedEntityId) ??
      f.entities.find((e) => e.isSelf);
    if (target) {
      sceneRef.current?.teleportFreecamTo(target.x, target.y, target.z);
    } else {
      sceneRef.current?.teleportFreecamTo(f.selfPos[0], f.selfPos[1], f.selfPos[2]);
    }
    setCameraMode("freecam");
  }, [trackedEntityId]);

  const jumpToNextHighlight = useCallback(() => {
    if (!summary || summary.highlights.length === 0) return;
    const now = playTimeRef.current;
    const next =
      summary.highlights.find((h) => h.tsMs > now + 3500) ?? summary.highlights[0];
    void seekTo(Math.max(0, next.tsMs - 3000));
  }, [summary, seekTo]);

  // Global PvP review hotkeys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      ) {
        return;
      }

      if ((e.code === "Space" && cameraModeRef.current !== "freecam") || e.code === "KeyK") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.code === "Comma") {
        e.preventDefault();
        void stepTick(-1);
      } else if (e.code === "Period") {
        e.preventDefault();
        void stepTick(1);
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        void seekTo(playTimeRef.current - 5000);
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        void seekTo(playTimeRef.current + 5000);
      } else if (e.code === "Digit1") {
        setCameraMode("freecam");
      } else if (e.code === "Digit2") {
        setCameraMode("follow");
      } else if (e.code === "Digit3") {
        setCameraMode("first_person");
      } else if (e.code === "KeyB") {
        toggleOverlay("hitboxes");
      } else if (e.code === "KeyV") {
        toggleOverlay("lookRays");
      } else if (e.code === "KeyR") {
        toggleOverlay("reachLine");
      } else if (e.code === "KeyN") {
        jumpToNextHighlight();
      } else if (e.code === "KeyT") {
        teleportToTracked();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [jumpToNextHighlight, seekTo, stepTick, teleportToTracked, toggleOverlay]);

  const handleFile = useCallback(
    async (file: File) => {
      const buf = await file.arrayBuffer();
      let hint = playerInput.trim();
      if (!hint) {
        const m = file.name.match(/_([A-Za-z0-9_]{3,16})_p\d+_/);
        if (m) hint = m[1];
      }
      await loadFromBytes(buf, hint);
    },
    [loadFromBytes, playerInput],
  );

  const visiblePlayers = useMemo(
    () => (frame?.entities ?? []).filter((e) => e.kind === "player"),
    [frame],
  );

  return (
    <div
      className="relative h-[100dvh] w-full overflow-hidden bg-slate-950 text-slate-100"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFile(true);
      }}
      onDragLeave={() => setIsDraggingFile(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleFile(file);
      }}
    >
      {/* Hidden local file picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".mcpr,.zip"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleFile(file);
          e.target.value = "";
        }}
      />

      {/* Fullscreen Three.js WebGL2 canvas */}
      <div ref={viewportRef} className="mcpr-canvas-host absolute inset-0 h-full w-full" />

      {/* Drag-and-drop highlight overlay */}
      {isDraggingFile && (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm">
          <div className="rounded-2xl border-2 border-dashed border-amber-400 bg-amber-500/10 px-10 py-8 text-center">
            <FileUp className="mx-auto mb-3 h-10 w-10 text-amber-400" />
            <div className="text-lg font-semibold text-white">Drop .mcpr replay to open</div>
          </div>
        </div>
      )}

      {/* Loading overlay */}
      {loading && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/80 px-4 backdrop-blur-md">
          <div className="w-full max-w-xs rounded-2xl border border-white/15 bg-slate-900/95 p-6 text-center shadow-2xl">
            <Loader2 className="mx-auto mb-3 h-8 w-8 animate-spin text-amber-400" />
            <div className="mb-1 text-sm font-semibold text-white">{progressStage || "Loading..."}</div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-amber-400 transition-all duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="mt-1.5 font-mono text-xs text-slate-400">{progressPct}%</div>
          </div>
        </div>
      )}

      {/* Landing dropzone when no replay is loaded */}
      {!summary && !loading && (
        <div className="absolute inset-0 z-30 flex items-center justify-center overflow-y-auto bg-[radial-gradient(circle_at_top,_rgba(245,158,11,0.12),_rgba(2,6,23,0.98)_55%)] p-4 sm:p-6">
          <div className="my-auto w-full max-w-xl rounded-2xl border border-white/10 bg-slate-900/90 p-5 shadow-2xl backdrop-blur-xl sm:p-7">
            <div className="mb-4 flex items-center gap-3 sm:mb-5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40 sm:h-11 sm:w-11">
                <Sparkles className="h-5 w-5 sm:h-6 sm:w-6" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-white sm:text-xl">MCPR Studio</h1>
                <p className="text-xs text-slate-400">
                  Rust WASM + Three.js 1.8.9 PvP Replay Viewer · Auto jsDelivr / jsdmirror CDN
                </p>
              </div>
            </div>

            {error && (
              <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mb-4 flex w-full flex-col items-center justify-center rounded-xl border-2 border-dashed border-white/15 bg-slate-950/60 px-4 py-6 text-center transition hover:border-amber-400/70 hover:bg-amber-500/5 cursor-pointer sm:mb-5 sm:px-6 sm:py-8"
            >
              <FileUp className="mb-2 h-7 w-7 text-amber-400 sm:mb-2.5 sm:h-8 sm:w-8" />
              <span className="text-sm font-semibold text-white">
                Tap to pick or drop a .mcpr file
              </span>
              <span className="mt-1 text-xs text-slate-400">
                Decoded locally in WebAssembly — zero upload, instant scrubbing
              </span>
            </button>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadFromUrl(urlInput, playerInput);
              }}
              className="space-y-2.5"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type="url"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="Or paste remote .mcpr URL..."
                    className="w-full rounded-lg border border-white/10 bg-slate-950 py-2.5 pl-9 pr-3 text-xs text-white outline-none focus:border-amber-400 sm:py-2"
                  />
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={playerInput}
                    onChange={(e) => setPlayerInput(e.target.value)}
                    placeholder="Player (optional)"
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-slate-950 px-3 py-2.5 text-xs text-white outline-none focus:border-amber-400 sm:w-36 sm:flex-none sm:py-2"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer sm:py-2"
                  >
                    Load
                  </button>
                </div>
              </div>
            </form>

            <div className="mt-4 grid grid-cols-1 gap-1.5 border-t border-white/10 pt-3.5 font-mono text-[11px] text-slate-400 sm:mt-5 sm:grid-cols-2 sm:gap-2 sm:pt-4">
              {isTouch ? (
                <>
                  <div><span className="text-amber-300">1 Finger</span> Orbit / Look</div>
                  <div><span className="text-amber-300">2 Fingers</span> Pinch Zoom / Dolly</div>
                  <div><span className="text-amber-300">Freecam</span> On-screen Stick + Up/Down</div>
                  <div><span className="text-amber-300">Top-Right</span> Toggle Hitbox / Chat / HUD</div>
                </>
              ) : (
                <>
                  <div><span className="text-amber-300">1 / 2 / 3</span> Freecam · Follow · 1st POV</div>
                  <div><span className="text-amber-300">B / V / R</span> Hitbox · Look Ray · Reach</div>
                  <div><span className="text-amber-300">, / .</span> Step ±1 tick (50ms)</div>
                  <div><span className="text-amber-300">N / T</span> Next Kill · TP to Player</div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Active HUD Layer */}
      {summary && frame && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between">
          <TopBar
            summary={summary}
            loadedChunks={frame.loadedChunkCount}
            cameraMode={cameraMode}
            onCameraModeChange={setCameraMode}
            onTeleportToTracked={teleportToTracked}
            players={visiblePlayers}
            trackedEntityId={trackedEntityId}
            onSelectTracked={handleSelectTracked}
            overlays={overlays}
            onToggleOverlay={toggleOverlay}
            onOpenFile={handleOpenFile}
            atlasStatus={atlasStatus}
          />

          {/* Middle floating overlays */}
          <div className="relative flex flex-1 items-start justify-between p-2.5 sm:p-3">
            {/* Left column: Telemetry + desktop freecam hint */}
            <div className="flex flex-col gap-2">
              <TelemetryPanel telemetry={telemetry} />
              {cameraMode === "freecam" && !isTouch && (
                <div className="pointer-events-none hidden rounded-lg bg-slate-950/65 px-2.5 py-1 font-mono text-[11px] text-slate-300 backdrop-blur-sm md:block">
                  WASD move · Space/Shift up/down · Drag or Dbl-Click look · Scroll speed · K pause
                </div>
              )}
            </div>

            {/* Right column: Hypixel Scoreboard */}
            {overlays.scoreboard && <ScoreboardOverlay scoreboard={frame.scoreboard} />}

            {/* Bottom-left: Live Chat */}
            {overlays.chat && (
              <div className="absolute bottom-2.5 left-2.5 sm:bottom-3 sm:left-3">
                <ChatOverlay
                  recentChat={frame.chat}
                  allChat={allChat}
                  onSeek={handleSeekCb}
                />
              </div>
            )}

            {/* Bottom-center: Armor & Hotbar HUD */}
            {overlays.hotbar && (
              <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 sm:bottom-3">
                <HotbarArmorHud
                  hotbar={frame.selfHotbar}
                  armor={frame.selfArmor}
                  heldSlot={frame.selfHeldSlot}
                />
              </div>
            )}

            {/* Mobile/Tablet Touch Freecam Joystick + Altitude Pad */}
            {isTouch && cameraMode === "freecam" && (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 flex items-end justify-between">
                <TouchFreecamPad onMove={handleTouchFreecamMove} />
              </div>
            )}
          </div>

          <TimelineBar
            currentMs={frame.currentMs}
            durationMs={summary.durationMs}
            playing={playing}
            speed={speed}
            rooms={summary.rooms}
            highlights={summary.highlights}
            onTogglePlay={handleTogglePlay}
            onSeek={handleSeekCb}
            onStepTick={handleStepTickCb}
            onSpeedChange={setSpeed}
            onNextHighlight={jumpToNextHighlight}
          />
        </div>
      )}
    </div>
  );
};
