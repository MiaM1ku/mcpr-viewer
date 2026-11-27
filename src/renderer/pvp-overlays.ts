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

export function lookDirFromMcAngles(yawDeg: number, pitchDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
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

  const axes: [number, number, number, number][] = [
    [ox, dx, minX, maxX],
    [oy, dy, minY, maxY],
    [oz, dz, minZ, maxZ],
  ];

  for (const [o, d, lo, hi] of axes) {
    if (Math.abs(d) < 1e-8) {
      if (o < lo || o > hi) return null;
    } else {
      let t1 = (lo - o) / d;
      let t2 = (hi - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}

/** Closest point on a player's AABB to a given 3D eye coordinate (exact 1.8.9 reach metric). */
function closestPointOnAabb(
  px: number,
  py: number,
  pz: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): [number, number, number] {
  return [
    Math.max(minX, Math.min(maxX, px)),
    Math.max(minY, Math.min(maxY, py)),
    Math.max(minZ, Math.min(maxZ, pz)),
  ];
}

function pushBoxSegments(
  pos: number[],
  col: number[],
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
  const edges: [number, number, number, number, number, number][] = [
    // Bottom rectangle
    [minX, minY, minZ, maxX, minY, minZ],
    [maxX, minY, minZ, maxX, minY, maxZ],
    [maxX, minY, maxZ, minX, minY, maxZ],
    [minX, minY, maxZ, minX, minY, minZ],
    // Top rectangle
    [minX, maxY, minZ, maxX, maxY, minZ],
    [maxX, maxY, minZ, maxX, maxY, maxZ],
    [maxX, maxY, maxZ, minX, maxY, maxZ],
    [minX, maxY, maxZ, minX, maxY, minZ],
    // Vertical pillars
    [minX, minY, minZ, minX, maxY, minZ],
    [maxX, minY, minZ, maxX, maxY, minZ],
    [maxX, minY, maxZ, maxX, maxY, maxZ],
    [minX, minY, maxZ, minX, maxY, maxZ],
  ];
  for (const [x1, y1, z1, x2, y2, z2] of edges) {
    pos.push(x1, y1, z1, x2, y2, z2);
    col.push(r, g, b, r, g, b);
  }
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

  constructor() {
    this.linesMesh = new THREE.LineSegments(this.lineGeom, this.lineMat);
    this.linesMesh.frustumCulled = false;
    this.linesMesh.renderOrder = 15;
    this.group.add(this.linesMesh);
  }

  public update(
    players: InterpolatedPlayer[],
    trackedEntityId: number,
    nowMs: number,
    config: PvpOverlayConfig,
    hideTrackedInFirstPerson: boolean,
  ): CombatTelemetry | null {
    const pos: number[] = [];
    const col: number[] = [];

    const tracked =
      players.find((p) => p.entity.id === trackedEntityId) ??
      players.find((p) => p.entity.isSelf) ??
      players[0] ??
      null;

    // 1. Hitboxes (F3+B style) + eye-height red collar
    if (config.hitboxes) {
      for (const p of players) {
        if (hideTrackedInFirstPerson && tracked && p.entity.id === tracked.entity.id) {
          continue;
        }
        const h = playerBoxHeight(p.entity.sneaking);
        const eyeY = p.y + playerEyeHeight(p.entity.sneaking);
        const isHurt = p.entity.lastHurtMs > 0 && nowMs - p.entity.lastHurtMs < 400;
        const isTracked = tracked !== null && p.entity.id === tracked.entity.id;

        const [r, g, b] = isHurt
          ? [1.0, 0.25, 0.25]
          : isTracked
            ? [0.98, 0.75, 0.14]
            : [0.22, 0.86, 0.96];

        pushBoxSegments(
          pos,
          col,
          p.x - HALF_W,
          p.y,
          p.z - HALF_W,
          p.x + HALF_W,
          p.y + h,
          p.z + HALF_W,
          r,
          g,
          b,
        );

        // Eye-level ring in red (authentic Minecraft F3+B)
        const minX = p.x - HALF_W;
        const maxX = p.x + HALF_W;
        const minZ = p.z - HALF_W;
        const maxZ = p.z + HALF_W;
        const eyeEdges: [number, number, number, number][] = [
          [minX, minZ, maxX, minZ],
          [maxX, minZ, maxX, maxZ],
          [maxX, maxZ, minX, maxZ],
          [minX, maxZ, minX, minZ],
        ];
        for (const [x1, z1, x2, z2] of eyeEdges) {
          pos.push(x1, eyeY, z1, x2, eyeY, z2);
          col.push(0.95, 0.22, 0.28, 0.95, 0.22, 0.28);
        }
      }
    }

    // 2. Eye-level Look Rays + Ray-AABB target lock check
    const dir = new THREE.Vector3();
    if (config.lookRays) {
      for (const p of players) {
        if (hideTrackedInFirstPerson && tracked && p.entity.id === tracked.entity.id) {
          continue;
        }
        const ox = p.x;
        const oy = p.y + playerEyeHeight(p.entity.sneaking);
        const oz = p.z;
        lookDirFromMcAngles(p.headYaw, p.pitch, dir);

        let hitDist: number | null = null;
        for (const other of players) {
          if (other.entity.id === p.entity.id) continue;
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
        const [r, g, b] =
          hitDist !== null
            ? [0.16, 0.96, 0.48] // green lock-on!
            : isTracked
              ? [0.98, 0.78, 0.2]
              : [0.35, 0.58, 1.0];

        pos.push(ox, oy, oz, ox + dir.x * len, oy + dir.y * len, oz + dir.z * len);
        col.push(r, g, b, r, g, b);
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
      let bestClosestPt: [number, number, number] = [0, 0, 0];
      let bestRayHit = false;

      for (const other of players) {
        if (other.entity.id === tracked.entity.id) continue;
        const oh = playerBoxHeight(other.entity.sneaking);
        const closest = closestPointOnAabb(
          ox,
          oy,
          oz,
          other.x - HALF_W,
          other.y,
          other.z - HALF_W,
          other.x + HALF_W,
          other.y + oh,
          other.z + HALF_W,
        );
        const d = Math.hypot(closest[0] - ox, closest[1] - oy, closest[2] - oz);
        const rayT = intersectRayAabb(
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
          6.0,
        );

        // Prefer opponent currently aimed at within 6b, otherwise nearest within 8b
        const currentIsRay = rayT !== null;
        if (
          (currentIsRay && !bestRayHit) ||
          (currentIsRay === bestRayHit && d < bestHitboxDist)
        ) {
          if (d <= 12) {
            bestTarget = other;
            bestHitboxDist = d;
            bestClosestPt = closest;
            bestRayHit = currentIsRay;
          }
        }
      }

      if (bestTarget) {
        const oh = playerBoxHeight(bestTarget.entity.sneaking);
        const cx = bestTarget.x;
        const cy = bestTarget.y + oh * 0.5;
        const cz = bestTarget.z;
        const centerDist = Math.hypot(cx - ox, cy - oy, cz - oz);
        const toCenter = new THREE.Vector3(cx - ox, cy - oy, cz - oz).normalize();
        const aimErrorDeg =
          (Math.acos(Math.max(-1, Math.min(1, dir.dot(toCenter)))) * 180) / Math.PI;

        if (config.reachLine && bestHitboxDist <= 6.5) {
          const [r, g, b] =
            bestHitboxDist > 3.2
              ? [1.0, 0.22, 0.34] // > 3.20b highlight
              : bestHitboxDist > 3.0
                ? [0.98, 0.72, 0.16] // 3.00–3.20b borderline
                : [0.22, 0.94, 0.52]; // legit <= 3.00b
          pos.push(ox, oy, oz, bestClosestPt[0], bestClosestPt[1], bestClosestPt[2]);
          col.push(r, g, b, r, g, b);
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

    this.lineGeom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    this.lineGeom.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    this.lineGeom.computeBoundingSphere();

    return telemetry;
  }

  public dispose() {
    this.lineGeom.dispose();
    this.lineMat.dispose();
  }
}
