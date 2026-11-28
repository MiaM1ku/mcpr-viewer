import type {
  ChatMessage,
  ChunkMeshPayload,
  FrameSnapshotView,
  LoadSummary,
} from "../types";
import wasmAssetUrl from "../wasm/mcpr_core_bg.wasm?url";
import ReplayWorker from "./replay.worker?worker&inline";

export interface LoadResult {
  summary: LoadSummary;
  frame: FrameSnapshotView;
  meshes: ChunkMeshPayload[];
  chatLog: ChatMessage[];
}

export interface StepResult {
  frame: FrameSnapshotView;
  meshes: ChunkMeshPayload[];
}

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

function resolveWasmUrl(): string {
  if (typeof window !== "undefined" && window.__MCPR_WASM_URL__) {
    return window.__MCPR_WASM_URL__;
  }
  try {
    return new URL(wasmAssetUrl, import.meta.url).href;
  } catch {
    return wasmAssetUrl;
  }
}

export class ReplayWorkerClient {
  private worker: Worker;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  public onProgress?: (stage: string, percent: number) => void;
  public onChunkBatch?: (meshes: ChunkMeshPayload[]) => void;

  constructor() {
    this.worker = new ReplayWorker();
    this.worker.onmessage = (ev: MessageEvent) => {
      const msg = ev.data;
      if (msg?.type === "progress") {
        this.onProgress?.(msg.stage, msg.percent);
        return;
      }
      if (msg?.type === "chunkBatch") {
        this.onChunkBatch?.(msg.meshes as ChunkMeshPayload[]);
        return;
      }
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        p.resolve(msg.result);
      } else {
        p.reject(new Error(msg.error || "Worker error"));
      }
    };
    this.worker.onerror = (err) => {
      for (const [, p] of this.pending) {
        p.reject(new Error(err.message || "Worker crashed"));
      }
      this.pending.clear();
    };
  }

  private call<T>(payload: Record<string, unknown>, transfer?: Transferable[]): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
      });
      if (transfer && transfer.length > 0) {
        this.worker.postMessage({ ...payload, id }, transfer);
      } else {
        this.worker.postMessage({ ...payload, id });
      }
    });
  }

  init(): Promise<void> {
    return this.call({ type: "init", wasmUrl: resolveWasmUrl() });
  }

  setAtlas(tileMap: Record<string, number>, cols: number, rows: number): Promise<void> {
    return this.call({
      type: "setAtlas",
      tileMapJson: JSON.stringify(tileMap),
      cols,
      rows,
    });
  }

  loadBytes(buffer: ArrayBuffer, playerHint = "", startMs = 0): Promise<LoadResult> {
    return this.call({ type: "loadBytes", bytes: buffer, playerHint, startMs }, [buffer]);
  }

  loadUrl(url: string, playerHint = "", startMs = 0): Promise<LoadResult> {
    return this.call({ type: "loadUrl", url, playerHint, startMs });
  }

  advance(targetMs: number): Promise<StepResult> {
    return this.call({ type: "advance", targetMs });
  }

  seek(targetMs: number): Promise<StepResult> {
    return this.call({ type: "seek", targetMs });
  }

  stepTick(deltaTicks: number): Promise<StepResult> {
    return this.call({ type: "stepTick", deltaTicks });
  }

  dispose() {
    this.worker.terminate();
    this.pending.clear();
  }
}
