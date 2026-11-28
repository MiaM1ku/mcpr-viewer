export interface ItemSlot {
  item_id: number;
  count: number;
  damage: number;
  enchanted: boolean;
}

export type EntityKind = "player" | "mob" | "projectile" | "item" | "other";

export interface EntityState {
  id: number;
  kind: EntityKind;
  subtype: number;
  uuid: string | null;
  name: string;
  skinUrl: string | null;
  isSelf: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  headYaw: number;
  pitch: number;
  sneaking: boolean;
  sprinting: boolean;
  onFire: boolean;
  invisible: boolean;
  lastSwingMs: number;
  lastHurtMs: number;
  /** [0]=held, [1]=boots, [2]=leggings, [3]=chestplate, [4]=helmet */
  equipment: (ItemSlot | null)[];
}

export interface ChatMessage {
  tsMs: number;
  text: string;
  isKillHighlight: boolean;
}

export interface ScoreboardLineView {
  text: string;
  score: number;
}

export interface ScoreboardView {
  title: string;
  lines: ScoreboardLineView[];
}

export interface RoomMarker {
  id: string;
  shortId: string | null;
  firstMs: number;
}

export interface HighlightMarker {
  kind: string;
  tsMs: number;
  victim: string;
  text: string;
  finalKill: boolean;
}

export interface LoadSummary {
  durationMs: number;
  initialMs: number;
  protocol: number;
  mcVersion: string;
  player: string;
  selfEntityId: number;
  totalPackets: number;
  keptPackets: number;
  keyframeCount: number;
  worldResetCount: number;
  rooms: RoomMarker[];
  highlights: HighlightMarker[];
  initialPos: [number, number, number];
}

export interface FrameSnapshotView {
  currentMs: number;
  durationMs: number;
  selfEntityId: number;
  selfName: string;
  selfPos: [number, number, number];
  selfRot: [number, number];
  selfHeldSlot: number;
  selfHotbar: (ItemSlot | null)[];
  selfArmor: (ItemSlot | null)[];
  entities: EntityState[];
  scoreboard: ScoreboardView | null;
  chat: ChatMessage[];
  dirtyChunks: [number, number][];
  removedChunks: [number, number][];
  loadedChunkCount: number;
}

export interface RawMeshBuffers {
  positions: Float32Array;
  normals: Int8Array | Float32Array;
  uvs: Float32Array;
  colors: Uint8Array | Float32Array;
  indices: Uint16Array | Uint32Array;
}

export interface ChunkMeshPayload {
  cx: number;
  cz: number;
  opaque: RawMeshBuffers;
  translucent: RawMeshBuffers;
}

export type CameraMode = "freecam" | "follow" | "first_person";

export interface PvpOverlayConfig {
  hitboxes: boolean;
  lookRays: boolean;
  reachLine: boolean;
  nametags: boolean;
  scoreboard: boolean;
  chat: boolean;
  hotbar: boolean;
}

export interface CombatTelemetry {
  trackedName: string;
  targetName: string | null;
  eyeToHitboxDist: number | null;
  eyeToCenterDist: number | null;
  aimErrorDeg: number | null;
  rayHit: boolean;
  trackedSwinging: boolean;
  targetHurt: boolean;
  trackedHurt: boolean;
}
