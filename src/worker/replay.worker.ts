import initWasm, { McprEngine } from "../wasm/mcpr_core";
import type {
  ChatMessage,
  ChunkMeshPayload,
  FrameSnapshotView,
  LoadSummary,
  RawMeshBuffers,
} from "../types";

type WorkerRequest =
  | { id: number; type: "init"; wasmUrl?: string }
  | { id: number; type: "setAtlas"; tileMapJson: string; cols: number; rows: number }
  | { id: number; type: "loadBytes"; bytes: ArrayBuffer; playerHint: string; startMs?: number }
  | { id: number; type: "loadUrl"; url: string; playerHint: string; startMs?: number }
  | { id: number; type: "advance"; targetMs: number }
  | { id: number; type: "seek"; targetMs: number }
  | { id: number; type: "stepTick"; deltaTicks: number }
  | { id: number; type: "getChatLog" };

const INITIAL_CHUNK_BATCH = 64;
const BG_CHUNK_BATCH = 48;

let wasmReady: Promise<void> | null = null;
let engine: McprEngine | null = null;

// Background progressive chunk meshing queue (nearest-first chunks mesh immediately;
// distant lobby chunks stream in idle batches and cancel instantly on new seeks).
let bgQueue: [number, number][] = [];
let bgGen = 0;
let bgTimer: ReturnType<typeof setTimeout> | null = null;

function clearBgQueue() {
  bgGen++;
  bgQueue = [];
  if (bgTimer !== null) {
    clearTimeout(bgTimer);
    bgTimer = null;
  }
}

function scheduleBgPump(eng: McprEngine, gen: number) {
  if (bgTimer !== null || bgQueue.length === 0) return;
  bgTimer = setTimeout(() => {
    bgTimer = null;
    if (gen !== bgGen || bgQueue.length === 0) return;
    const batch = bgQueue.splice(0, BG_CHUNK_BATCH);
    const meshes = meshChunkList(eng, batch);
    const transfers = collectTransferables(meshes);
    (self as unknown as Worker).postMessage(
      { type: "chunkBatch", gen, meshes },
      transfers,
    );
    if (bgQueue.length > 0 && gen === bgGen) {
      scheduleBgPump(eng, gen);
    }
  }, 0);
}

async function ensureEngine(wasmUrl?: string): Promise<McprEngine> {
  if (!wasmReady) {
    wasmReady = (wasmUrl ? initWasm({ module_or_path: wasmUrl }) : initWasm()).then(() => undefined);
  }
  await wasmReady;
  if (!engine) {
    engine = new McprEngine();
  }
  return engine;
}

function collectTransferables(meshes: ChunkMeshPayload[]): Transferable[] {
  const out: Transferable[] = [];
  for (const m of meshes) {
    for (const part of [m.opaque, m.translucent]) {
      out.push(
        part.positions.buffer,
        part.normals.buffer,
        part.uvs.buffer,
        part.colors.buffer,
        part.indices.buffer,
      );
    }
  }
  return out;
}

function meshChunkList(eng: McprEngine, coords: [number, number][]): ChunkMeshPayload[] {
  const out: ChunkMeshPayload[] = [];
  for (const [cx, cz] of coords) {
    const raw = eng.mesh_chunk(cx, cz) as {
      opaque: RawMeshBuffers;
      translucent: RawMeshBuffers;
    };
    out.push({
      cx,
      cz,
      opaque: raw.opaque,
      translucent: raw.translucent,
    });
  }
  return out;
}

function meshDirtyChunksProgressive(
  eng: McprEngine,
  dirty: [number, number][],
  resetExistingQueue: boolean,
): ChunkMeshPayload[] {
  if (resetExistingQueue) {
    clearBgQueue();
  }
  if (dirty.length <= INITIAL_CHUNK_BATCH) {
    if (!resetExistingQueue && bgQueue.length > 0 && dirty.length > 0) {
      const done = new Set(dirty.map(([cx, cz]) => `${cx},${cz}`));
      bgQueue = bgQueue.filter(([cx, cz]) => !done.has(`${cx},${cz}`));
    }
    return meshChunkList(eng, dirty);
  }

  const immediate = dirty.slice(0, INITIAL_CHUNK_BATCH);
  const rest = dirty.slice(INITIAL_CHUNK_BATCH);
  if (resetExistingQueue) {
    bgQueue = rest;
  } else {
    const seen = new Set(immediate.map(([cx, cz]) => `${cx},${cz}`));
    const merged: [number, number][] = [];
    for (const c of rest) {
      const k = `${c[0]},${c[1]}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(c);
      }
    }
    for (const c of bgQueue) {
      const k = `${c[0]},${c[1]}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(c);
      }
    }
    bgQueue = merged;
  }
  const gen = bgGen;
  scheduleBgPump(eng, gen);
  return meshChunkList(eng, immediate);
}

function postProgress(stage: string, percent: number) {
  (self as unknown as Worker).postMessage({ type: "progress", stage, percent });
}

function finalizeLoad(
  eng: McprEngine,
  summary: LoadSummary,
  startMs: number | undefined,
  reqId: number,
) {
  postProgress("Meshing initial chunks...", 85);
  const firstFrameJson =
    startMs && startMs > 0 ? eng.seek(Math.round(startMs)) : eng.current_frame();
  const firstFrame = JSON.parse(firstFrameJson) as FrameSnapshotView;
  const meshes = meshDirtyChunksProgressive(eng, firstFrame.dirtyChunks, true);
  const chatLog = JSON.parse(eng.get_chat_log()) as ChatMessage[];
  postProgress("Ready", 100);
  const transfers = collectTransferables(meshes);
  (self as unknown as Worker).postMessage(
    {
      id: reqId,
      ok: true,
      result: { summary, frame: firstFrame, meshes, chatLog },
    },
    transfers,
  );
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    const eng = await ensureEngine(req.type === "init" ? req.wasmUrl : undefined);

    if (req.type === "init") {
      self.postMessage({ id: req.id, ok: true, result: null });
      return;
    }

    if (req.type === "setAtlas") {
      clearBgQueue();
      eng.set_texture_atlas(req.tileMapJson, req.cols, req.rows);
      self.postMessage({ id: req.id, ok: true, result: null });
      return;
    }

    if (req.type === "loadBytes") {
      clearBgQueue();
      postProgress("Parsing & indexing .mcpr in Rust WASM...", 55);
      const summary = JSON.parse(
        eng.load_mcpr(new Uint8Array(req.bytes), req.playerHint),
      ) as LoadSummary;
      finalizeLoad(eng, summary, req.startMs, req.id);
      return;
    }

    if (req.type === "loadUrl") {
      clearBgQueue();
      postProgress("Downloading .mcpr replay...", 10);
      const resp = await fetch(req.url, { credentials: "omit", mode: "cors" });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} while downloading replay`);
      }
      const totalBytes = Number(resp.headers.get("content-length") || 0);
      let bytes: Uint8Array;
      if (resp.body && totalBytes > 0) {
        const reader = resp.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            const pct = Math.min(50, Math.round((received / totalBytes) * 50));
            postProgress(
              `Downloading .mcpr (${(received / 1048576).toFixed(1)} / ${(totalBytes / 1048576).toFixed(1)} MB)...`,
              pct,
            );
          }
        }
        bytes = new Uint8Array(received);
        let offset = 0;
        for (const c of chunks) {
          bytes.set(c, offset);
          offset += c.byteLength;
        }
      } else {
        bytes = new Uint8Array(await resp.arrayBuffer());
      }

      postProgress("Parsing & indexing .mcpr in Rust WASM...", 60);
      const summary = JSON.parse(eng.load_mcpr(bytes, req.playerHint)) as LoadSummary;
      finalizeLoad(eng, summary, req.startMs, req.id);
      return;
    }

    if (req.type === "advance" || req.type === "seek" || req.type === "stepTick") {
      const json =
        req.type === "advance"
          ? eng.advance(req.targetMs)
          : req.type === "seek"
            ? eng.seek(req.targetMs)
            : eng.step_tick(req.deltaTicks);
      const frame = JSON.parse(json) as FrameSnapshotView;
      const resetQueue =
        req.type !== "advance" || frame.removedChunks.length > 16;
      const meshes = meshDirtyChunksProgressive(eng, frame.dirtyChunks, resetQueue);
      const transfers = collectTransferables(meshes);
      (self as unknown as Worker).postMessage(
        { id: req.id, ok: true, result: { frame, meshes } },
        transfers,
      );
      return;
    }

    if (req.type === "getChatLog") {
      const chatLog = JSON.parse(eng.get_chat_log()) as ChatMessage[];
      self.postMessage({ id: req.id, ok: true, result: chatLog });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ id: req.id, ok: false, error: message });
  }
};
