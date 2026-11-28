import * as THREE from "three";
import type {
  CameraMode,
  ChunkMeshPayload,
  CombatTelemetry,
  EntityState,
  FrameSnapshotView,
  PvpOverlayConfig,
  RawMeshBuffers,
} from "../types";
import { PlayerRig, SimpleEntityMarker } from "./player-model";
import {
  type InterpolatedPlayer,
  lookDirFromMcAngles,
  playerEyeHeight,
  PvpOverlayRenderer,
} from "./pvp-overlays";

interface ChunkMeshEntry {
  opaque: THREE.Mesh | null;
  translucent: THREE.Mesh | null;
}

interface EntityInterpState {
  prevX: number;
  prevY: number;
  prevZ: number;
  prevYaw: number;
  prevHeadYaw: number;
  prevPitch: number;
  curr: EntityState;
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  let diff = ((b - a + 540) % 360) - 180;
  if (diff < -180) diff += 360;
  return a + diff * t;
}

function buildGeometry(buf: RawMeshBuffers): THREE.BufferGeometry | null {
  if (buf.indices.length === 0 || buf.positions.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(buf.positions, 3));
  geom.setAttribute(
    "normal",
    new THREE.BufferAttribute(buf.normals, 3, buf.normals instanceof Int8Array),
  );
  geom.setAttribute("uv", new THREE.BufferAttribute(buf.uvs, 2));
  geom.setAttribute(
    "color",
    new THREE.BufferAttribute(buf.colors, 3, buf.colors instanceof Uint8Array),
  );
  geom.setIndex(new THREE.BufferAttribute(buf.indices, 1));
  geom.computeBoundingSphere();
  return geom;
}

export class ReplayScene {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly worldGroup = new THREE.Group();
  private readonly entityGroup = new THREE.Group();
  private readonly pvpOverlays = new PvpOverlayRenderer();

  private readonly opaqueMat: THREE.MeshLambertMaterial;
  private readonly translucentMat: THREE.MeshLambertMaterial;

  private readonly chunkMeshes = new Map<string, ChunkMeshEntry>();
  private readonly playerRigs = new Map<number, PlayerRig>();
  private readonly simpleEntities = new Map<number, SimpleEntityMarker>();
  private readonly entityInterp = new Map<number, EntityInterpState>();
  private readonly activeEntityIds = new Set<number>();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpLookDir = new THREE.Vector3();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, "YXZ");

  private lastSnapshotWallMs = performance.now();
  private snapshotIntervalMs = 50;
  private currentReplayMs = 0;
  private cameraMode: CameraMode = "follow";
  private trackedEntityId = -1;
  private overlayConfig: PvpOverlayConfig = {
    hitboxes: true,
    lookRays: true,
    reachLine: true,
    nametags: true,
    scoreboard: true,
    chat: true,
    hotbar: true,
  };

  // Freecam & Follow orbit camera state
  private freePos = new THREE.Vector3(0, 72, 12);
  private freeYaw = 0; // radians, 0 = -Z
  private freePitch = -0.25;
  private flySpeed = 18;
  private followYaw = Math.PI; // orbit yaw around tracked player
  private followPitch = 0.35;
  private followDist = 6.5;

  private readonly keysDown = new Set<string>();
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // Multi-touch gesture & virtual thumbstick state (mobile / tablet)
  private readonly activeTouches = new Map<number, { x: number; y: number }>();
  private lastPinchDist = 0;
  private virtualForward = 0;
  private virtualRight = 0;
  private virtualUp = 0;

  private rafId = 0;
  private lastFrameWallMs = performance.now();
  private lastTelemetryEmitMs = 0;
  private onTelemetry?: (t: CombatTelemetry | null) => void;
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, onTelemetry?: (t: CombatTelemetry | null) => void) {
    this.container = container;
    this.onTelemetry = onTelemetry;

    const isCoarsePointer =
      typeof window !== "undefined" &&
      (window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth < 768);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !isCoarsePointer,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, isCoarsePointer ? 1.5 : 2),
    );
    this.renderer.setSize(container.clientWidth || 1, container.clientHeight || 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setClearColor(0x88b4f8, 1);
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x9fc4fa, isCoarsePointer ? 90 : 110, isCoarsePointer ? 210 : 260);

    // Bright daylight hemisphere + directional sun
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x64748b, 1.05);
    const sun = new THREE.DirectionalLight(0xfffbeb, 0.72);
    sun.position.set(80, 140, 60);
    this.scene.add(hemi, sun);

    this.camera = new THREE.PerspectiveCamera(
      75,
      Math.max(1, container.clientWidth) / Math.max(1, container.clientHeight),
      0.1,
      450,
    );

    this.opaqueMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      alphaTest: 0.5,
      side: THREE.FrontSide,
    });
    this.translucentMat = new THREE.MeshLambertMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.scene.add(this.worldGroup, this.entityGroup, this.pvpOverlays.group);

    this.bindInputListeners();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.loop();
  }

  public setBlockAtlasTexture(texture: THREE.Texture) {
    this.opaqueMat.map = texture;
    this.opaqueMat.needsUpdate = true;
    this.translucentMat.map = texture;
    this.translucentMat.needsUpdate = true;
  }

  public setCameraMode(mode: CameraMode) {
    if (mode === "freecam" && this.cameraMode !== "freecam") {
      // Seamlessly hand off current camera position & orientation into freecam
      this.freePos.copy(this.camera.position);
      this.tmpEuler.setFromQuaternion(this.camera.quaternion, "YXZ");
      this.freeYaw = this.tmpEuler.y;
      this.freePitch = Math.max(-1.5, Math.min(1.5, this.tmpEuler.x));
    }
    this.cameraMode = mode;
  }

  public setTrackedEntity(entityId: number) {
    this.trackedEntityId = entityId;
  }

  public setOverlayConfig(cfg: PvpOverlayConfig) {
    this.overlayConfig = cfg;
  }

  public teleportFreecamTo(x: number, y: number, z: number) {
    this.freePos.set(x, y + 3.2, z + 5.5);
    this.freeYaw = 0;
    this.freePitch = -0.35;
  }

  /** Sets normalized virtual joystick/altitude input (-1..1) for touch Freecam flight. */
  public setVirtualMove(forward: number, right: number, up: number) {
    this.virtualForward = Math.max(-1, Math.min(1, forward));
    this.virtualRight = Math.max(-1, Math.min(1, right));
    this.virtualUp = Math.max(-1, Math.min(1, up));
  }

  public clearWorld() {
    for (const [, entry] of this.chunkMeshes) {
      this.disposeChunkEntry(entry);
    }
    this.chunkMeshes.clear();
    for (const [, rig] of this.playerRigs) {
      this.entityGroup.remove(rig.root);
      rig.dispose();
    }
    this.playerRigs.clear();
    for (const [, marker] of this.simpleEntities) {
      this.entityGroup.remove(marker.mesh);
      marker.dispose();
    }
    this.simpleEntities.clear();
    this.entityInterp.clear();
  }

  public applyChunkUpdates(meshes: ChunkMeshPayload[], removed: [number, number][]) {
    for (const [cx, cz] of removed) {
      const key = `${cx},${cz}`;
      const existing = this.chunkMeshes.get(key);
      if (existing) {
        this.disposeChunkEntry(existing);
        this.chunkMeshes.delete(key);
      }
    }

    for (const payload of meshes) {
      const key = `${payload.cx},${payload.cz}`;
      const existing = this.chunkMeshes.get(key);
      if (existing) {
        this.disposeChunkEntry(existing);
      }

      const opaqueGeom = buildGeometry(payload.opaque);
      const transGeom = buildGeometry(payload.translucent);

      const entry: ChunkMeshEntry = {
        opaque: opaqueGeom ? new THREE.Mesh(opaqueGeom, this.opaqueMat) : null,
        translucent: transGeom ? new THREE.Mesh(transGeom, this.translucentMat) : null,
      };
      if (entry.opaque) {
        this.worldGroup.add(entry.opaque);
      }
      if (entry.translucent) {
        entry.translucent.renderOrder = 5;
        this.worldGroup.add(entry.translucent);
      }
      if (entry.opaque || entry.translucent) {
        this.chunkMeshes.set(key, entry);
      } else {
        this.chunkMeshes.delete(key);
      }
    }
  }

  public applySnapshot(frame: FrameSnapshotView, isSeek: boolean) {
    const nowWall = performance.now();
    const dt = nowWall - this.lastSnapshotWallMs;
    this.snapshotIntervalMs = isSeek ? 1 : Math.max(16, Math.min(120, dt));
    this.lastSnapshotWallMs = nowWall;
    this.currentReplayMs = frame.currentMs;

    if (this.trackedEntityId < 0 && frame.selfEntityId > 0) {
      this.trackedEntityId = frame.selfEntityId;
    }

    const activeIds = this.activeEntityIds;
    activeIds.clear();

    for (const ent of frame.entities) {
      // Skip invisible non-player entities (e.g. hundreds of Hypixel hologram ArmorStands).
      if (ent.kind !== "player" && ent.invisible) {
        continue;
      }
      activeIds.add(ent.id);
      const prev = this.entityInterp.get(ent.id);
      const teleported =
        !prev ||
        isSeek ||
        Math.hypot(ent.x - prev.curr.x, ent.y - prev.curr.y, ent.z - prev.curr.z) > 10;

      if (!prev) {
        this.entityInterp.set(ent.id, {
          prevX: ent.x,
          prevY: ent.y,
          prevZ: ent.z,
          prevYaw: ent.yaw,
          prevHeadYaw: ent.headYaw,
          prevPitch: ent.pitch,
          curr: ent,
        });
      } else if (teleported) {
        prev.prevX = ent.x;
        prev.prevY = ent.y;
        prev.prevZ = ent.z;
        prev.prevYaw = ent.yaw;
        prev.prevHeadYaw = ent.headYaw;
        prev.prevPitch = ent.pitch;
        prev.curr = ent;
      } else {
        prev.prevX = prev.curr.x;
        prev.prevY = prev.curr.y;
        prev.prevZ = prev.curr.z;
        prev.prevYaw = prev.curr.yaw;
        prev.prevHeadYaw = prev.curr.headYaw;
        prev.prevPitch = prev.curr.pitch;
        prev.curr = ent;
      }

      if (ent.kind === "player") {
        if (!this.playerRigs.has(ent.id)) {
          const rig = new PlayerRig(ent);
          this.playerRigs.set(ent.id, rig);
          this.entityGroup.add(rig.root);
        }
      } else if (!this.simpleEntities.has(ent.id)) {
        const marker = new SimpleEntityMarker(ent);
        this.simpleEntities.set(ent.id, marker);
        this.entityGroup.add(marker.mesh);
      }
    }

    // Prune despawned entities
    for (const [id, rig] of this.playerRigs) {
      if (!activeIds.has(id)) {
        this.entityGroup.remove(rig.root);
        rig.dispose();
        this.playerRigs.delete(id);
        this.entityInterp.delete(id);
      }
    }
    for (const [id, marker] of this.simpleEntities) {
      if (!activeIds.has(id)) {
        this.entityGroup.remove(marker.mesh);
        marker.dispose();
        this.simpleEntities.delete(id);
        this.entityInterp.delete(id);
      }
    }
  }

  private disposeChunkEntry(entry: ChunkMeshEntry) {
    if (entry.opaque) {
      this.worldGroup.remove(entry.opaque);
      entry.opaque.geometry.dispose();
    }
    if (entry.translucent) {
      this.worldGroup.remove(entry.translucent);
      entry.translucent.geometry.dispose();
    }
  }

  private handleResize() {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
      return;
    }
    this.keysDown.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keysDown.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0 && e.button !== 2) return;
    this.isDragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private onMouseUp = () => {
    this.isDragging = false;
  };

  private onMouseMove = (e: MouseEvent) => {
    const locked = document.pointerLockElement === this.renderer.domElement;
    if (!this.isDragging && !locked) return;

    const dx = locked ? e.movementX : e.clientX - this.lastPointerX;
    const dy = locked ? e.movementY : e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    const sens = 0.0032;
    if (this.cameraMode === "freecam") {
      this.freeYaw -= dx * sens;
      this.freePitch = Math.max(-1.54, Math.min(1.54, this.freePitch - dy * sens));
    } else if (this.cameraMode === "follow") {
      this.followYaw -= dx * sens;
      this.followPitch = Math.max(-1.3, Math.min(1.42, this.followPitch + dy * sens));
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (this.cameraMode === "follow") {
      this.followDist = Math.max(2.2, Math.min(24, this.followDist + e.deltaY * 0.006));
    } else if (this.cameraMode === "freecam") {
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      this.flySpeed = Math.max(3, Math.min(90, this.flySpeed * factor));
    }
  };

  private onDblClick = () => {
    if (this.cameraMode === "freecam" && document.pointerLockElement !== this.renderer.domElement) {
      this.renderer.domElement.requestPointerLock?.();
    }
  };

  private getPinchDistance(): number {
    if (this.activeTouches.size < 2) return 0;
    const pts = Array.from(this.activeTouches.values());
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  private onTouchStart = (e: TouchEvent) => {
    if (e.touches.length === 0) return;
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      this.activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
    }
    if (this.activeTouches.size === 2) {
      this.lastPinchDist = this.getPinchDistance();
    }
  };

  private onTouchMove = (e: TouchEvent) => {
    if (e.touches.length === 0) return;
    e.preventDefault();

    if (this.activeTouches.size === 1 && e.changedTouches.length >= 1) {
      const t = e.changedTouches[0];
      const prev = this.activeTouches.get(t.identifier);
      if (prev) {
        const dx = t.clientX - prev.x;
        const dy = t.clientY - prev.y;
        const sens = 0.0052;
        if (this.cameraMode === "freecam") {
          this.freeYaw -= dx * sens;
          this.freePitch = Math.max(-1.54, Math.min(1.54, this.freePitch - dy * sens));
        } else if (this.cameraMode === "follow") {
          this.followYaw -= dx * sens;
          this.followPitch = Math.max(-1.3, Math.min(1.42, this.followPitch + dy * sens));
        }
      }
      this.activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
      return;
    }

    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      this.activeTouches.set(t.identifier, { x: t.clientX, y: t.clientY });
    }

    if (this.activeTouches.size >= 2) {
      const dist = this.getPinchDistance();
      if (this.lastPinchDist > 0 && dist > 0) {
        const delta = dist - this.lastPinchDist;
        if (this.cameraMode === "follow") {
          this.followDist = Math.max(2.2, Math.min(24, this.followDist - delta * 0.03));
        } else if (this.cameraMode === "freecam") {
          this.tmpForward
            .set(
              -Math.sin(this.freeYaw) * Math.cos(this.freePitch),
              Math.sin(this.freePitch),
              -Math.cos(this.freeYaw) * Math.cos(this.freePitch),
            )
            .normalize();
          this.freePos.addScaledVector(this.tmpForward, delta * 0.06);
        }
      }
      this.lastPinchDist = dist;
    }
  };

  private onTouchEnd = (e: TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      this.activeTouches.delete(e.changedTouches[i].identifier);
    }
    this.lastPinchDist = this.activeTouches.size >= 2 ? this.getPinchDistance() : 0;
  };

  private bindInputListeners() {
    const dom = this.renderer.domElement;
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("mouseup", this.onMouseUp);
    window.addEventListener("mousemove", this.onMouseMove);
    dom.addEventListener("mousedown", this.onMouseDown);
    dom.addEventListener("wheel", this.onWheel, { passive: false });
    dom.addEventListener("dblclick", this.onDblClick);
    dom.addEventListener("touchstart", this.onTouchStart, { passive: false });
    dom.addEventListener("touchmove", this.onTouchMove, { passive: false });
    dom.addEventListener("touchend", this.onTouchEnd);
    dom.addEventListener("touchcancel", this.onTouchEnd);
    dom.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  private updateFreecam(dtSec: number) {
    const speed = this.flySpeed * (this.keysDown.has("ControlLeft") || this.keysDown.has("ControlRight") ? 2.2 : 1);
    const forward = this.tmpForward
      .set(
        -Math.sin(this.freeYaw) * Math.cos(this.freePitch),
        Math.sin(this.freePitch),
        -Math.cos(this.freeYaw) * Math.cos(this.freePitch),
      )
      .normalize();
    const right = this.tmpRight.set(Math.cos(this.freeYaw), 0, -Math.sin(this.freeYaw));

    let fInput = this.virtualForward;
    let rInput = this.virtualRight;
    let uInput = this.virtualUp;

    if (this.keysDown.has("KeyW")) fInput += 1;
    if (this.keysDown.has("KeyS")) fInput -= 1;
    if (this.keysDown.has("KeyD")) rInput += 1;
    if (this.keysDown.has("KeyA")) rInput -= 1;
    if (this.keysDown.has("Space") || this.keysDown.has("KeyE")) uInput += 1;
    if (this.keysDown.has("ShiftLeft") || this.keysDown.has("ShiftRight") || this.keysDown.has("KeyQ")) {
      uInput -= 1;
    }

    if (fInput !== 0) this.freePos.addScaledVector(forward, fInput * speed * dtSec);
    if (rInput !== 0) this.freePos.addScaledVector(right, rInput * speed * dtSec);
    if (uInput !== 0) this.freePos.y += uInput * speed * dtSec;

    this.camera.position.copy(this.freePos);
    this.camera.rotation.order = "YXZ";
    this.camera.rotation.y = this.freeYaw;
    this.camera.rotation.x = this.freePitch;
    this.camera.rotation.z = 0;
  }

  private loop = () => {
    this.rafId = requestAnimationFrame(this.loop);

    const nowWall = performance.now();
    const dtSec = Math.min(0.1, (nowWall - this.lastFrameWallMs) / 1000);
    this.lastFrameWallMs = nowWall;

    const alpha = Math.max(0, Math.min(1, (nowWall - this.lastSnapshotWallMs) / this.snapshotIntervalMs));

    const interpolatedPlayers: InterpolatedPlayer[] = [];
    let trackedInterp: InterpolatedPlayer | null = null;

    const camXPos = this.camera.position.x;
    const camYPos = this.camera.position.y;
    const camZPos = this.camera.position.z;

    for (const [id, st] of this.entityInterp) {
      const x = st.prevX + (st.curr.x - st.prevX) * alpha;
      const y = st.prevY + (st.curr.y - st.prevY) * alpha;
      const z = st.prevZ + (st.curr.z - st.prevZ) * alpha;
      const yaw = lerpAngleDeg(st.prevYaw, st.curr.yaw, alpha);
      const headYaw = lerpAngleDeg(st.prevHeadYaw, st.curr.headYaw, alpha);
      const pitch = st.prevPitch + (st.curr.pitch - st.prevPitch) * alpha;

      if (st.curr.kind === "player") {
        const rig = this.playerRigs.get(id);
        const isTracked = id === this.trackedEntityId;
        const hideForFirstPerson = this.cameraMode === "first_person" && isTracked;
        if (rig) {
          const ddx = x - camXPos;
          const ddy = y - camYPos;
          const ddz = z - camZPos;
          const showTag =
            this.overlayConfig.nametags &&
            (isTracked || ddx * ddx + ddy * ddy + ddz * ddz < 42 * 42);
          rig.update(
            st.curr,
            x,
            y,
            z,
            yaw,
            headYaw,
            pitch,
            this.currentReplayMs,
            showTag,
            hideForFirstPerson,
          );
        }
        const entry: InterpolatedPlayer = {
          entity: st.curr,
          x,
          y,
          z,
          headYaw,
          pitch,
        };
        interpolatedPlayers.push(entry);
        if (isTracked) trackedInterp = entry;
      } else {
        const marker = this.simpleEntities.get(id);
        marker?.update(x, y, z, st.curr.kind, this.currentReplayMs);
      }
    }

    if (!trackedInterp && interpolatedPlayers.length > 0) {
      trackedInterp =
        interpolatedPlayers.find((p) => p.entity.isSelf) ?? interpolatedPlayers[0];
    }

    // Update camera based on active mode
    if (this.cameraMode === "freecam") {
      this.updateFreecam(dtSec);
    } else if (this.cameraMode === "first_person" && trackedInterp) {
      const eyeY = trackedInterp.y + playerEyeHeight(trackedInterp.entity.sneaking);
      const dir = lookDirFromMcAngles(trackedInterp.headYaw, trackedInterp.pitch, this.tmpLookDir);
      this.camera.position.set(trackedInterp.x, eyeY, trackedInterp.z);
      this.camera.lookAt(
        trackedInterp.x + dir.x * 10,
        eyeY + dir.y * 10,
        trackedInterp.z + dir.z * 10,
      );
    } else if (trackedInterp) {
      // Smooth 3rd-person orbit around tracked player
      const targetY = trackedInterp.y + 1.35;
      const cosP = Math.cos(this.followPitch);
      const camX = trackedInterp.x + Math.sin(this.followYaw) * cosP * this.followDist;
      const camY = targetY + Math.sin(this.followPitch) * this.followDist;
      const camZ = trackedInterp.z + Math.cos(this.followYaw) * cosP * this.followDist;
      this.camera.position.set(camX, camY, camZ);
      this.camera.lookAt(trackedInterp.x, targetY, trackedInterp.z);
    }

    // Update PvP forensic overlays & emit combat telemetry at ~20 Hz
    const telemetry = this.pvpOverlays.update(
      interpolatedPlayers,
      this.trackedEntityId,
      this.currentReplayMs,
      this.overlayConfig,
      this.cameraMode === "first_person",
    );
    if (this.onTelemetry && nowWall - this.lastTelemetryEmitMs > 50) {
      this.lastTelemetryEmitMs = nowWall;
      this.onTelemetry(telemetry);
    }

    this.renderer.render(this.scene, this.camera);
  };

  public dispose() {
    cancelAnimationFrame(this.rafId);
    this.resizeObserver.disconnect();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("mouseup", this.onMouseUp);
    window.removeEventListener("mousemove", this.onMouseMove);
    this.clearWorld();
    this.pvpOverlays.dispose();
    this.opaqueMat.dispose();
    this.translucentMat.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
