import * as THREE from "three";
import type { CombatTelemetry, EntityState, PvpOverlayConfig } from "../types";

export interface InterpolatedPlayer {
  entity: EntityState;
  x: number;
  y: number;
  z: number;
  headYaw: number;
  pitch: number;
}

const HALF_W = 0.3; // 0.6 wide Minecraft 1.8.9 player hitbox
const RAY_LEN = 4.5;
const RAY_PREFILTER_DIST_SQ = 36; // > 6b horizontally cannot be hit by a 4.5b look ray
const INITIAL_VERTEX_CAPACITY = 2048;

export function lookDirFromMcAngles(
  yawDeg: number,
  pitchDeg: number,
  out = new THREE.Vector3(),
): THREE.Vector3 {
  const yaw = (yawDeg * Math.PI) / 180;
  const pitch = (pitchDeg * Math.PI) / 180;
  const cosP = Math.cos(pitch);
  return out.set(-Math.sin(yaw) * cosP, -Math.sin(pitch), Math.cos(yaw) * cosP).normalize();
}

export function playerEyeHeight(sneaking: boolean): number {
  return sneaking ? 1.54 : 1.62;
}

export function playerBoxHeight(sneaking: boolean): number {
  return sneaking ? 1.5 : 1.8;
}

/** Exact slab Ray-AABB intersection; returns hit distance `t >= 0` or `null`. */
function intersectRayAabb(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  maxDist: number,
): number | null {
  let tmin = 0;
  let tmax = maxDist;

  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return null;
  } else {
    let t1 = (minX - ox) / dx;
    let t2 = (maxX - ox) / dx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (Math.abs(dy) < 1e-8) {
    if (oy < minY || oy > maxY) return null;
  } else {
    let t1 = (minY - oy) / dy;
    let t2 = (maxY - oy) / dy;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return null;
  } else {
    let t1 = (minZ - oz) / dz;
    let t2 = (maxZ - oz) / dz;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }

  return tmin;
}

export class PvpOverlayRenderer {
  public readonly group = new THREE.Group();
  private readonly linesMesh: THREE.LineSegments;
  private readonly lineGeom = new THREE.BufferGeometry();
  private readonly lineMat = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
  });

  // Reusable pre-allocated buffers eliminate per-frame Float32Array + WebGL buffer churn at 60 FPS.
  private capacityVerts = INITIAL_VERTEX_CAPACITY;
  private posBuf = new Float32Array(INITIAL_VERTEX_CAPACITY * 3);
  private colBuf = new Float32Array(INITIAL_VERTEX_CAPACITY * 3);
  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  private vertCursor = 0;

  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpToCenter = new THREE.Vector3();

  constructor() {
    this.posAttr = new THREE.BufferAttribute(this.posBuf, 3);
    this.colAttr = new THREE.BufferAttribute(this.colBuf, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.lineGeom.setAttribute("position", this.posAttr);
    this.lineGeom.setAttribute("color", this.colAttr);
    this.lineGeom.setDrawRange(0, 0);

    this.linesMesh = new THREE.LineSegments(this.lineGeom, this.lineMat);
    this.linesMesh.frustumCulled = false;
    this.linesMesh.renderOrder = 15;
    this.group.add(this.linesMesh);
  }

  private ensureCapacity(extraVerts: number) {
    const needed = this.vertCursor + extraVerts;
    if (needed <= this.capacityVerts) return;
    let nextCap = this.capacityVerts;
    while (nextCap < needed) nextCap *= 2;
    const nextPos = new Float32Array(nextCap * 3);
    const nextCol = new Float32Array(nextCap * 3);
    nextPos.set(this.posBuf.subarray(0, this.vertCursor * 3));
    nextCol.set(this.colBuf.subarray(0, this.vertCursor * 3));
    this.capacityVerts = nextCap;
    this.posBuf = nextPos;
    this.colBuf = nextCol;
    this.posAttr = new THREE.BufferAttribute(this.posBuf, 3);
    this.colAttr = new THREE.BufferAttribute(this.colBuf, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.lineGeom.setAttribute("position", this.posAttr);
    this.lineGeom.setAttribute("color", this.colAttr);
  }

  private pushSeg(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    r: number,
    g: number,
    b: number,
  ) {
    this.ensureCapacity(2);
    const i = this.vertCursor * 3;
    const p = this.posBuf;
    const c = this.colBuf;
    p[i] = x1;
    p[i + 1] = y1;
    p[i + 2] = z1;
    p[i + 3] = x2;
    p[i + 4] = y2;
    p[i + 5] = z2;
    c[i] = r;
    c[i + 1] = g;
    c[i + 2] = b;
    c[i + 3] = r;
    c[i + 4] = g;
    c[i + 5] = b;
    this.vertCursor += 2;
  }

  private pushBoxSegments(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    r: number,
    g: number,
    b: number,
  ) {
    this.ensureCapacity(24);
    // Bottom rectangle
    this.pushSeg(minX, minY, minZ, maxX, minY, minZ, r, g, b);
    this.pushSeg(maxX, minY, minZ, maxX, minY, maxZ, r, g, b);
    this.pushSeg(maxX, minY, maxZ, minX, minY, maxZ, r, g, b);
    this.pushSeg(minX, minY, maxZ, minX, minY, minZ, r, g, b);
    // Top rectangle
    this.pushSeg(minX, maxY, minZ, maxX, maxY, minZ, r, g, b);
    this.pushSeg(maxX, maxY, minZ, maxX, maxY, maxZ, r, g, b);
    this.pushSeg(maxX, maxY, maxZ, minX, maxY, maxZ, r, g, b);
    this.pushSeg(minX, maxY, maxZ, minX, maxY, minZ, r, g, b);
    // Vertical pillars
    this.pushSeg(minX, minY, minZ, minX, maxY, minZ, r, g, b);
    this.pushSeg(maxX, minY, minZ, maxX, maxY, minZ, r, g, b);
    this.pushSeg(maxX, minY, maxZ, maxX, maxY, maxZ, r, g, b);
    this.pushSeg(minX, minY, maxZ, minX, maxY, maxZ, r, g, b);
  }

  public update(
    players: InterpolatedPlayer[],
    trackedEntityId: number,
    nowMs: number,
    config: PvpOverlayConfig,
    hideTrackedInFirstPerson: boolean,
  ): CombatTelemetry | null {
    this.vertCursor = 0;

    const tracked =
      players.find((p) => p.entity.id === trackedEntityId) ??
      players.find((p) => p.entity.isSelf) ??
      players[0] ??
      null;

    // 1. Hitboxes (F3+B style) + eye-height red collar
    if (config.hitboxes) {
      for (let i = 0; i < players.length; i++) {
        const p = players[i];
        if (hideTrackedInFirstPerson && tracked && p.entity.id === tracked.entity.id) {
          continue;
        }
        const h = playerBoxHeight(p.entity.sneaking);
        const eyeY = p.y + playerEyeHeight(p.entity.sneaking);
        const isHurt = p.entity.lastHurtMs > 0 && nowMs - p.entity.lastHurtMs < 400;
        const isTracked = tracked !== null && p.entity.id === tracked.entity.id;

        const r = isHurt ? 1.0 : isTracked ? 0.98 : 0.22;
        const g = isHurt ? 0.25 : isTracked ? 0.75 : 0.86;
        const b = isHurt ? 0.25 : isTracked ? 0.14 : 0.96;

        const minX = p.x - HALF_W;
        const maxX = p.x + HALF_W;
        const minZ = p.z - HALF_W;
        const maxZ = p.z + HALF_W;

        this.pushBoxSegments(minX, p.y, minZ, maxX, p.y + h, maxZ, r, g, b);

        // Eye-level ring in red (authentic Minecraft F3+B)
        this.pushSeg(minX, eyeY, minZ, maxX, eyeY, minZ, 0.95, 0.22, 0.28);
        this.pushSeg(maxX, eyeY, minZ, maxX, eyeY, maxZ, 0.95, 0.22, 0.28);
        this.pushSeg(maxX, eyeY, maxZ, minX, eyeY, maxZ, 0.95, 0.22, 0.28);
        this.pushSeg(minX, eyeY, maxZ, minX, eyeY, minZ, 0.95, 0.22, 0.28);
      }
    }

    // 2. Eye-level Look Rays + Ray-AABB target lock check (with fast horizontal distance prefilter)
    const dir = this.tmpDir;
    if (config.lookRays) {
      for (let i = 0; i < players.length; i++) {
        const p = players[i];
        if (hideTrackedInFirstPerson && tracked && p.entity.id === tracked.entity.id) {
          continue;
        }
        const ox = p.x;
        const oy = p.y + playerEyeHeight(p.entity.sneaking);
        const oz = p.z;
        lookDirFromMcAngles(p.headYaw, p.pitch, dir);

        let hitDist: number | null = null;
        for (let j = 0; j < players.length; j++) {
          if (i === j) continue;
          const other = players[j];
          const dx = other.x - ox;
          const dz = other.z - oz;
          if (dx * dx + dz * dz > RAY_PREFILTER_DIST_SQ) continue;
          const oh = playerBoxHeight(other.entity.sneaking);
          const t = intersectRayAabb(
            ox,
            oy,
            oz,
            dir.x,
            dir.y,
            dir.z,
            other.x - HALF_W,
            other.y,
            other.z - HALF_W,
            other.x + HALF_W,
            other.y + oh,
            other.z + HALF_W,
            RAY_LEN,
          );
          if (t !== null && (hitDist === null || t < hitDist)) {
            hitDist = t;
          }
        }

        const len = hitDist ?? RAY_LEN;
        const isTracked = tracked !== null && p.entity.id === tracked.entity.id;
        const r = hitDist !== null ? 0.16 : isTracked ? 0.98 : 0.35;
        const g = hitDist !== null ? 0.96 : isTracked ? 0.78 : 0.58;
        const b = hitDist !== null ? 0.48 : isTracked ? 0.2 : 1.0;

        this.pushSeg(ox, oy, oz, ox + dir.x * len, oy + dir.y * len, oz + dir.z * len, r, g, b);
      }
    }

    // 3. Reach telemetry & closest-hitbox line for tracked player
    let telemetry: CombatTelemetry | null = null;
    if (tracked) {
      const ox = tracked.x;
      const oy = tracked.y + playerEyeHeight(tracked.entity.sneaking);
      const oz = tracked.z;
      lookDirFromMcAngles(tracked.headYaw, tracked.pitch, dir);

      let bestTarget: InterpolatedPlayer | null = null;
      let bestHitboxDist = Infinity;
      let bestCx = 0;
      let bestCy = 0;
      let bestCz = 0;
      let bestRayHit = false;

      for (let i = 0; i < players.length; i++) {
        const other = players[i];
        if (other.entity.id === tracked.entity.id) continue;
        const ddx = other.x - ox;
        const ddz = other.z - oz;
        if (ddx * ddx + ddz * ddz > 169) continue; // > 13b away horizontally

        const oh = playerBoxHeight(other.entity.sneaking);
        const minX = other.x - HALF_W;
        const maxX = other.x + HALF_W;
        const minY = other.y;
        const maxY = other.y + oh;
        const minZ = other.z - HALF_W;
        const maxZ = other.z + HALF_W;

        const clx = ox < minX ? minX : ox > maxX ? maxX : ox;
        const cly = oy < minY ? minY : oy > maxY ? maxY : oy;
        const clz = oz < minZ ? minZ : oz > maxZ ? maxZ : oz;
        const d = Math.hypot(clx - ox, cly - oy, clz - oz);
        if (d > 12) continue;

        const rayT = intersectRayAabb(
          ox,
          oy,
          oz,
          dir.x,
          dir.y,
          dir.z,
          minX,
          minY,
          minZ,
          maxX,
          maxY,
          maxZ,
          6.0,
        );

        const currentIsRay = rayT !== null;
        if (
          (currentIsRay && !bestRayHit) ||
          (currentIsRay === bestRayHit && d < bestHitboxDist)
        ) {
          bestTarget = other;
          bestHitboxDist = d;
          bestCx = clx;
          bestCy = cly;
          bestCz = clz;
          bestRayHit = currentIsRay;
        }
      }

      if (bestTarget) {
        const oh = playerBoxHeight(bestTarget.entity.sneaking);
        const cx = bestTarget.x;
        const cy = bestTarget.y + oh * 0.5;
        const cz = bestTarget.z;
        const centerDist = Math.hypot(cx - ox, cy - oy, cz - oz);
        const toCenter = this.tmpToCenter.set(cx - ox, cy - oy, cz - oz).normalize();
        const aimErrorDeg =
          (Math.acos(Math.max(-1, Math.min(1, dir.dot(toCenter)))) * 180) / Math.PI;

        if (config.reachLine && bestHitboxDist <= 6.5) {
          const r = bestHitboxDist > 3.2 ? 1.0 : bestHitboxDist > 3.0 ? 0.98 : 0.22;
          const g = bestHitboxDist > 3.2 ? 0.22 : bestHitboxDist > 3.0 ? 0.72 : 0.94;
          const b = bestHitboxDist > 3.2 ? 0.34 : bestHitboxDist > 3.0 ? 0.16 : 0.52;
          this.pushSeg(ox, oy, oz, bestCx, bestCy, bestCz, r, g, b);
        }

        telemetry = {
          trackedName: tracked.entity.name,
          targetName: bestTarget.entity.name,
          eyeToHitboxDist: bestHitboxDist,
          eyeToCenterDist: centerDist,
          aimErrorDeg,
          rayHit: bestRayHit,
          trackedSwinging:
            tracked.entity.lastSwingMs > 0 && nowMs - tracked.entity.lastSwingMs < 240,
          targetHurt:
            bestTarget.entity.lastHurtMs > 0 && nowMs - bestTarget.entity.lastHurtMs < 400,
          trackedHurt:
            tracked.entity.lastHurtMs > 0 && nowMs - tracked.entity.lastHurtMs < 400,
        };
      } else {
        telemetry = {
          trackedName: tracked.entity.name,
          targetName: null,
          eyeToHitboxDist: null,
          eyeToCenterDist: null,
          aimErrorDeg: null,
          rayHit: false,
          trackedSwinging:
            tracked.entity.lastSwingMs > 0 && nowMs - tracked.entity.lastSwingMs < 240,
          targetHurt: false,
          trackedHurt:
            tracked.entity.lastHurtMs > 0 && nowMs - tracked.entity.lastHurtMs < 400,
        };
      }
    }

    this.lineGeom.setDrawRange(0, this.vertCursor);
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;

    return telemetry;
  }

  public dispose() {
    this.lineGeom.dispose();
    this.lineMat.dispose();
  }
}
