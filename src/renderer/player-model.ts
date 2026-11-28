import * as THREE from "three";
import { classifyArmor, itemIconUrl, steveSkinAssetUrl } from "../assets/items-p47";
import type { EntityState, ItemSlot } from "../types";

const skinTextureCache = new Map<string, Promise<THREE.Texture | null>>();
let sharedSteveTexturePromise: Promise<THREE.Texture | null> | null = null;
const heldItemTextureCache = new Map<string, THREE.Texture>();
const proceduralSteveCache = new Map<number, THREE.CanvasTexture>();
const sharedTextureLoader = new THREE.TextureLoader();
sharedTextureLoader.setCrossOrigin("anonymous");

// Limit concurrent mc-heads.net requests so crowded 60-player lobbies don't saturate connections.
const MAX_CONCURRENT_SKIN_FETCHES = 6;
let activeSkinFetches = 0;
const skinFetchQueue: (() => void)[] = [];

function runSkinFetchSlot<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      activeSkinFetches++;
      task()
        .then(resolve, reject)
        .finally(() => {
          activeSkinFetches--;
          const next = skinFetchQueue.shift();
          if (next) next();
        });
    };
    if (activeSkinFetches < MAX_CONCURRENT_SKIN_FETCHES) {
      start();
    } else {
      skinFetchQueue.push(start);
    }
  });
}

/** Hypixel Lobby / Shop NPCs use offline UUID version 2 (`xxxxxxxx-xxxx-2xxx-...`). */
export function isNpcUuid(uuid: string | null | undefined): boolean {
  return Boolean(uuid && uuid.length >= 15 && uuid[14] === "2");
}

function isRandomNpcName(name: string): boolean {
  return /^[a-z0-9]{10}$/.test(name) && /[a-z]/.test(name) && /\d/.test(name);
}

/**
 * Applies Minecraft 64x64 (or legacy 64x32) skin UV coordinates onto a BoxGeometry.
 * Three.js BoxGeometry face order: +X, -X, +Y, -Y, +Z, -Z.
 * Because our player model faces +Z, +Z is the front of the body/face,
 * +X is the player's left side, and -X is the player's right side.
 */
function applySkinBoxUVs(
  geom: THREE.BoxGeometry,
  u: number,
  v: number,
  w: number,
  h: number,
  d: number,
  texW: number,
  texH: number,
) {
  const uv = geom.attributes.uv as THREE.BufferAttribute;

  const setFace = (faceIdx: number, x0: number, y0: number, x1: number, y1: number) => {
    const u0 = x0 / texW;
    const u1 = x1 / texW;
    const vTop = 1 - y0 / texH;
    const vBot = 1 - y1 / texH;
    const base = faceIdx * 4;
    uv.setXY(base + 0, u0, vTop);
    uv.setXY(base + 1, u1, vTop);
    uv.setXY(base + 2, u0, vBot);
    uv.setXY(base + 3, u1, vBot);
  };

  setFace(0, u + d + w, v + d, u + d + w + d, v + d + h);
  setFace(1, u, v + d, u + d, v + d + h);
  setFace(2, u + d, v, u + d + w, v + d);
  setFace(3, u + d + w, v + d, u + d + w + w, v);
  setFace(4, u + d, v + d, u + d + w, v + d + h);
  setFace(5, u + d + w + d, v + d, u + d + w + d + w, v + d + h);

  uv.needsUpdate = true;
}

interface SharedRigGeometries {
  head: THREE.BoxGeometry;
  helmet: THREE.BoxGeometry;
  torso: THREE.BoxGeometry;
  chest: THREE.BoxGeometry;
  rArm: THREE.BoxGeometry;
  lArm: THREE.BoxGeometry;
  pauldron: THREE.BoxGeometry;
  held: THREE.PlaneGeometry;
  rLeg: THREE.BoxGeometry;
  lLeg: THREE.BoxGeometry;
  legging: THREE.BoxGeometry;
  boot: THREE.BoxGeometry;
}

let sharedRigGeoms: SharedRigGeometries | null = null;

function getSharedRigGeoms(): SharedRigGeometries {
  if (sharedRigGeoms) return sharedRigGeoms;
  const px = 1 / 16;

  const head = new THREE.BoxGeometry(8 * px, 8 * px, 8 * px);
  applySkinBoxUVs(head, 0, 0, 8, 8, 8, 64, 64);

  const torso = new THREE.BoxGeometry(8 * px, 12 * px, 4 * px);
  applySkinBoxUVs(torso, 16, 16, 8, 12, 4, 64, 64);

  const rArm = new THREE.BoxGeometry(4 * px, 12 * px, 4 * px);
  applySkinBoxUVs(rArm, 40, 16, 4, 12, 4, 64, 64);

  const lArm = new THREE.BoxGeometry(4 * px, 12 * px, 4 * px);
  applySkinBoxUVs(lArm, 32, 48, 4, 12, 4, 64, 64);

  const rLeg = new THREE.BoxGeometry(4 * px, 12 * px, 4 * px);
  applySkinBoxUVs(rLeg, 0, 16, 4, 12, 4, 64, 64);

  const lLeg = new THREE.BoxGeometry(4 * px, 12 * px, 4 * px);
  applySkinBoxUVs(lLeg, 16, 48, 4, 12, 4, 64, 64);

  sharedRigGeoms = {
    head,
    helmet: new THREE.BoxGeometry(9 * px, 9 * px, 9 * px),
    torso,
    chest: new THREE.BoxGeometry(9 * px, 12.6 * px, 5 * px),
    rArm,
    lArm,
    pauldron: new THREE.BoxGeometry(4.8 * px, 6.2 * px, 4.8 * px),
    held: new THREE.PlaneGeometry(0.56, 0.56),
    rLeg,
    lLeg,
    legging: new THREE.BoxGeometry(4.6 * px, 7.6 * px, 4.6 * px),
    boot: new THREE.BoxGeometry(4.9 * px, 4.8 * px, 4.9 * px),
  };
  return sharedRigGeoms;
}

function getProceduralSteveTexture(seedName: string): THREE.CanvasTexture {
  let hash = 2166136261;
  for (let i = 0; i < seedName.length; i++) {
    hash ^= seedName.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bucket = Math.abs(hash) % 16;
  const cached = proceduralSteveCache.get(bucket);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;

  const hue = bucket * 22;
  const shirt = `hsl(${hue}, 58%, 46%)`;
  const pants = `hsl(${(hue + 210) % 360}, 42%, 30%)`;
  const skin = "#d9a982";
  const hair = "#3b2718";

  ctx.fillStyle = skin;
  ctx.fillRect(0, 0, 64, 64);

  ctx.fillStyle = hair;
  ctx.fillRect(0, 0, 32, 11);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(9, 11, 2, 1);
  ctx.fillRect(13, 11, 2, 1);
  ctx.fillStyle = "#2b4d9e";
  ctx.fillRect(10, 11, 1, 1);
  ctx.fillRect(13, 11, 1, 1);
  ctx.fillStyle = "#8c5b3f";
  ctx.fillRect(10, 14, 4, 1);

  ctx.fillStyle = shirt;
  ctx.fillRect(16, 16, 24, 16);
  ctx.fillRect(40, 16, 16, 10);
  ctx.fillRect(32, 48, 16, 10);
  ctx.fillStyle = pants;
  ctx.fillRect(0, 16, 16, 16);
  ctx.fillRect(16, 48, 16, 16);

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  proceduralSteveCache.set(bucket, tex);
  return tex;
}

function normalizeSkinImageToTexture(img: HTMLImageElement): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
  if (img.height === 32) {
    ctx.drawImage(img, 0, 16, 16, 16, 16, 48, 16, 16);
    ctx.drawImage(img, 40, 16, 16, 16, 32, 48, 16, 16);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

function loadDefaultSteveSkin(): Promise<THREE.Texture | null> {
  if (sharedSteveTexturePromise) return sharedSteveTexturePromise;
  const loadFrom = (useAlternate: boolean) =>
    new Promise<THREE.Texture | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      const timer = window.setTimeout(() => {
        img.src = "";
        resolve(null);
      }, 4500);
      img.onload = () => {
        window.clearTimeout(timer);
        resolve(normalizeSkinImageToTexture(img));
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        resolve(null);
      };
      img.src = steveSkinAssetUrl(useAlternate);
    });

  sharedSteveTexturePromise = loadFrom(false).then((tex) => tex ?? loadFrom(true));
  return sharedSteveTexturePromise;
}

function loadMojangSkin(uuid: string | null, name: string): Promise<THREE.Texture | null> {
  // Skip doomed mc-heads.net requests for Hypixel v2 NPCs and placeholders.
  if (isNpcUuid(uuid) || !name || name.startsWith("Player#") || name.includes("§")) {
    return loadDefaultSteveSkin();
  }
  const key = (uuid && uuid.replace(/-/g, "")) || name;
  if (!key) return loadDefaultSteveSkin();
  const cached = skinTextureCache.get(key);
  if (cached) return cached;

  const url = `https://mc-heads.net/skin/${encodeURIComponent(key)}`;
  const promise = runSkinFetchSlot(
    () =>
      new Promise<THREE.Texture | null>((resolve) => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        const timer = window.setTimeout(() => {
          img.src = "";
          void loadDefaultSteveSkin().then(resolve);
        }, 5000);
        img.onload = () => {
          window.clearTimeout(timer);
          resolve(normalizeSkinImageToTexture(img));
        };
        img.onerror = () => {
          window.clearTimeout(timer);
          void loadDefaultSteveSkin().then(resolve);
        };
        img.src = url;
      }),
  );

  skinTextureCache.set(key, promise);
  return promise;
}

function createNametagSprite(name: string, isSelf: boolean): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 48;
  const ctx = canvas.getContext("2d")!;
  const cleanName = name.replace(/§./g, "");
  const label = isSelf ? `★ ${cleanName}` : cleanName;

  ctx.font = "700 22px ui-monospace, SFMono-Regular, Menlo, monospace";
  const textW = Math.min(236, ctx.measureText(label).width + 20);
  const x = (256 - textW) / 2;

  ctx.fillStyle = isSelf ? "rgba(180, 83, 9, 0.82)" : "rgba(15, 23, 42, 0.72)";
  ctx.beginPath();
  ctx.roundRect(x, 8, textW, 32, 6);
  ctx.fill();

  ctx.strokeStyle = isSelf ? "rgba(251, 191, 36, 0.9)" : "rgba(148, 163, 184, 0.35)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = isSelf ? "#fef3c7" : "#f8fafc";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, 128, 25);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.9, 0.36, 1);
  sprite.position.set(0, 2.18, 0);
  sprite.renderOrder = 20;
  return sprite;
}

export class PlayerRig {
  public readonly root = new THREE.Group();
  private readonly bodyGroup = new THREE.Group();
  private readonly headPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();

  private readonly skinMat: THREE.MeshLambertMaterial;
  private readonly helmetMesh: THREE.Mesh;
  private readonly chestMesh: THREE.Mesh;
  private readonly rightPauldron: THREE.Mesh;
  private readonly leftPauldron: THREE.Mesh;
  private readonly rightLegging: THREE.Mesh;
  private readonly leftLegging: THREE.Mesh;
  private readonly rightBoot: THREE.Mesh;
  private readonly leftBoot: THREE.Mesh;
  private readonly heldMesh: THREE.Mesh;
  private readonly heldMat: THREE.MeshBasicMaterial;
  private readonly armorMats: THREE.MeshLambertMaterial[];
  public readonly nametag: THREE.Sprite;

  private readonly suppressNametag: boolean;
  private lastName: string;
  private lastHeldKey = "";
  private walkPhase = 0;
  private lastPos = new THREE.Vector3();
  private hasPos = false;
  private skinRequested = false;
  private disposed = false;

  constructor(entity: EntityState) {
    const geoms = getSharedRigGeoms();
    const px = 1 / 16;

    this.lastName = entity.name;
    this.suppressNametag = !entity.isSelf && isNpcUuid(entity.uuid) && isRandomNpcName(entity.name);
    this.skinMat = new THREE.MeshLambertMaterial({
      map: getProceduralSteveTexture(entity.name),
      transparent: false,
    });

    const helmetMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const chestMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const legMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const bootMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.armorMats = [helmetMat, chestMat, legMat, bootMat];

    // Head
    const headMesh = new THREE.Mesh(geoms.head, this.skinMat);
    headMesh.position.y = 4 * px;
    this.headPivot.position.set(0, 24 * px, 0);
    this.headPivot.add(headMesh);

    this.helmetMesh = new THREE.Mesh(geoms.helmet, helmetMat);
    this.helmetMesh.position.y = 4 * px;
    this.helmetMesh.visible = false;
    this.headPivot.add(this.helmetMesh);

    // Torso
    const torsoMesh = new THREE.Mesh(geoms.torso, this.skinMat);
    torsoMesh.position.set(0, 18 * px, 0);

    this.chestMesh = new THREE.Mesh(geoms.chest, chestMat);
    this.chestMesh.position.set(0, 18 * px, 0);
    this.chestMesh.visible = false;

    // Right arm
    const rArmMesh = new THREE.Mesh(geoms.rArm, this.skinMat);
    rArmMesh.position.y = -4 * px;
    this.rightArmPivot.position.set(-6 * px, 22 * px, 0);
    this.rightArmPivot.add(rArmMesh);

    this.rightPauldron = new THREE.Mesh(geoms.pauldron, chestMat);
    this.rightPauldron.position.y = -1.2 * px;
    this.rightPauldron.visible = false;
    this.rightArmPivot.add(this.rightPauldron);

    this.heldMat = new THREE.MeshBasicMaterial({
      transparent: true,
      alphaTest: 0.25,
      side: THREE.DoubleSide,
    });
    this.heldMesh = new THREE.Mesh(geoms.held, this.heldMat);
    this.heldMesh.position.set(-0.04, -0.58, 0.28);
    this.heldMesh.rotation.set(0.15, Math.PI / 2, -0.45);
    this.heldMesh.visible = false;
    this.rightArmPivot.add(this.heldMesh);

    // Left arm
    const lArmMesh = new THREE.Mesh(geoms.lArm, this.skinMat);
    lArmMesh.position.y = -4 * px;
    this.leftArmPivot.position.set(6 * px, 22 * px, 0);
    this.leftArmPivot.add(lArmMesh);

    this.leftPauldron = new THREE.Mesh(geoms.pauldron, chestMat);
    this.leftPauldron.position.y = -1.2 * px;
    this.leftPauldron.visible = false;
    this.leftArmPivot.add(this.leftPauldron);

    // Right leg
    const rLegMesh = new THREE.Mesh(geoms.rLeg, this.skinMat);
    rLegMesh.position.y = -6 * px;
    this.rightLegPivot.position.set(-2 * px, 12 * px, 0);
    this.rightLegPivot.add(rLegMesh);

    this.rightLegging = new THREE.Mesh(geoms.legging, legMat);
    this.rightLegging.position.y = -3.8 * px;
    this.rightLegging.visible = false;
    this.rightLegPivot.add(this.rightLegging);

    this.rightBoot = new THREE.Mesh(geoms.boot, bootMat);
    this.rightBoot.position.y = -9.6 * px;
    this.rightBoot.visible = false;
    this.rightLegPivot.add(this.rightBoot);

    // Left leg
    const lLegMesh = new THREE.Mesh(geoms.lLeg, this.skinMat);
    lLegMesh.position.y = -6 * px;
    this.leftLegPivot.position.set(2 * px, 12 * px, 0);
    this.leftLegPivot.add(lLegMesh);

    this.leftLegging = new THREE.Mesh(geoms.legging, legMat);
    this.leftLegging.position.y = -3.8 * px;
    this.leftLegging.visible = false;
    this.leftLegPivot.add(this.leftLegging);

    this.leftBoot = new THREE.Mesh(geoms.boot, bootMat);
    this.leftBoot.position.y = -9.6 * px;
    this.leftBoot.visible = false;
    this.leftLegPivot.add(this.leftBoot);

    this.bodyGroup.scale.setScalar(0.9375);
    this.bodyGroup.add(
      this.headPivot,
      torsoMesh,
      this.chestMesh,
      this.rightArmPivot,
      this.leftArmPivot,
      this.rightLegPivot,
      this.leftLegPivot,
    );

    this.nametag = createNametagSprite(entity.name, entity.isSelf);
    this.root.add(this.bodyGroup, this.nametag);

    this.requestSkin(entity);
  }

  private requestSkin(entity: EntityState) {
    if (this.skinRequested) return;
    this.skinRequested = true;
    loadMojangSkin(entity.uuid, entity.name).then((tex) => {
      if (!tex || this.disposed) return;
      this.skinMat.map = tex;
      this.skinMat.needsUpdate = true;
    });
  }

  private applyArmorGroup(meshes: THREE.Mesh[], slot: ItemSlot | null | undefined) {
    const spec = classifyArmor(slot);
    if (!spec) {
      for (const m of meshes) m.visible = false;
      return;
    }
    const mat = meshes[0].material as THREE.MeshLambertMaterial;
    mat.color.setHex(spec.colorHex);
    mat.emissive.setHex(slot?.enchanted ? 0x3b1f6e : 0x000000);
    mat.emissiveIntensity = slot?.enchanted ? 0.45 : 0;
    for (const m of meshes) m.visible = true;
  }

  private updateHeldItem(slot: ItemSlot | null | undefined) {
    const url = itemIconUrl(slot);
    if (!url || !slot) {
      this.heldMesh.visible = false;
      this.lastHeldKey = "";
      return;
    }
    const key = `${slot.item_id}:${slot.damage}`;
    if (key !== this.lastHeldKey) {
      this.lastHeldKey = key;
      let tex = heldItemTextureCache.get(url);
      if (!tex) {
        tex = sharedTextureLoader.load(url);
        tex.magFilter = THREE.NearestFilter;
        tex.minFilter = THREE.NearestFilter;
        tex.colorSpace = THREE.SRGBColorSpace;
        heldItemTextureCache.set(url, tex);
      }
      this.heldMat.map = tex;
      this.heldMat.needsUpdate = true;
    }
    this.heldMesh.visible = true;
  }

  public update(
    entity: EntityState,
    posX: number,
    posY: number,
    posZ: number,
    bodyYawDeg: number,
    headYawDeg: number,
    pitchDeg: number,
    nowMs: number,
    showNametag: boolean,
    hideModelForFirstPerson: boolean,
  ) {
    if (entity.name !== this.lastName) {
      this.lastName = entity.name;
      const replacement = createNametagSprite(entity.name, entity.isSelf);
      this.nametag.material.map?.dispose();
      this.nametag.material.map = replacement.material.map;
      this.nametag.material.needsUpdate = true;
      replacement.material.dispose();
    }

    this.root.position.set(posX, posY, posZ);
    this.bodyGroup.visible = !hideModelForFirstPerson && !entity.invisible;
    this.nametag.visible =
      showNametag && !this.suppressNametag && !hideModelForFirstPerson && !entity.invisible;

    const bodyYawRad = (bodyYawDeg * Math.PI) / 180;
    const headYawRad = (headYawDeg * Math.PI) / 180;
    const pitchRad = (pitchDeg * Math.PI) / 180;

    this.bodyGroup.rotation.y = -bodyYawRad;

    let relHead = headYawRad - bodyYawRad;
    while (relHead > Math.PI) relHead -= Math.PI * 2;
    while (relHead < -Math.PI) relHead += Math.PI * 2;
    this.headPivot.rotation.y = -Math.max(-1.25, Math.min(1.25, relHead));
    this.headPivot.rotation.x = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitchRad));

    this.bodyGroup.position.y = entity.sneaking ? -0.14 : 0;

    if (this.hasPos) {
      const dx = posX - this.lastPos.x;
      const dz = posZ - this.lastPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.002 && dist < 4) {
        this.walkPhase += dist * 3.8;
      }
      const swingAmp = Math.min(0.85, dist * 7.5);
      const legAngle = Math.sin(this.walkPhase) * swingAmp;
      this.rightLegPivot.rotation.x = legAngle;
      this.leftLegPivot.rotation.x = -legAngle;
      this.leftArmPivot.rotation.x = legAngle * 0.85;
      this.rightArmPivot.rotation.x = -legAngle * 0.85;
    }
    this.lastPos.set(posX, posY, posZ);
    this.hasPos = true;

    const sinceSwing = nowMs >= entity.lastSwingMs ? nowMs - entity.lastSwingMs : 9999;
    if (entity.lastSwingMs > 0 && sinceSwing < 240) {
      const t = sinceSwing / 240;
      const swing = Math.sin(t * Math.PI);
      this.rightArmPivot.rotation.x = -1.35 * swing - 0.35;
      this.rightArmPivot.rotation.z = -0.35 * swing;
    } else {
      this.rightArmPivot.rotation.z = 0;
    }

    const sinceHurt = nowMs >= entity.lastHurtMs ? nowMs - entity.lastHurtMs : 9999;
    const hurtFlash = entity.lastHurtMs > 0 && sinceHurt < 400;
    this.skinMat.color.setHex(hurtFlash ? 0xff5a5a : 0xffffff);

    this.updateHeldItem(entity.equipment[0]);
    this.applyArmorGroup([this.rightBoot, this.leftBoot], entity.equipment[1]);
    this.applyArmorGroup([this.rightLegging, this.leftLegging], entity.equipment[2]);
    this.applyArmorGroup(
      [this.chestMesh, this.rightPauldron, this.leftPauldron],
      entity.equipment[3],
    );
    this.applyArmorGroup([this.helmetMesh], entity.equipment[4]);
  }

  public dispose() {
    this.disposed = true;
    this.nametag.material.map?.dispose();
    this.nametag.material.dispose();
    this.skinMat.dispose();
    this.heldMat.dispose();
    for (const mat of this.armorMats) {
      mat.dispose();
    }
    // Note: geometries and cached skin textures are shared across rigs and must not be disposed here.
  }
}

interface SharedSimpleAssets {
  fireballGeom: THREE.SphereGeometry;
  fireballMat: THREE.MeshLambertMaterial;
  projectileMat: THREE.MeshLambertMaterial;
  itemGeom: THREE.BoxGeometry;
  itemMat: THREE.MeshLambertMaterial;
  mobGeom: THREE.BoxGeometry;
  mobMat: THREE.MeshLambertMaterial;
}

let sharedSimpleAssets: SharedSimpleAssets | null = null;

function getSharedSimpleAssets(): SharedSimpleAssets {
  if (sharedSimpleAssets) return sharedSimpleAssets;
  sharedSimpleAssets = {
    fireballGeom: new THREE.SphereGeometry(0.16, 8, 8),
    fireballMat: new THREE.MeshLambertMaterial({
      color: 0xf97316,
      emissive: 0xf97316,
      emissiveIntensity: 0.25,
    }),
    projectileMat: new THREE.MeshLambertMaterial({
      color: 0x38bdf8,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.2,
    }),
    itemGeom: new THREE.BoxGeometry(0.24, 0.24, 0.24),
    itemMat: new THREE.MeshLambertMaterial({
      color: 0xfacc15,
      emissive: 0xfacc15,
      emissiveIntensity: 0.2,
    }),
    mobGeom: new THREE.BoxGeometry(0.55, 0.9, 0.55),
    mobMat: new THREE.MeshLambertMaterial({
      color: 0xa78bfa,
      emissive: 0xa78bfa,
      emissiveIntensity: 0.15,
    }),
  };
  return sharedSimpleAssets;
}

/** Lightweight marker for projectiles (arrows, fireballs, pearls), dropped items, and mobs. */
export class SimpleEntityMarker {
  public readonly mesh: THREE.Mesh;

  constructor(entity: EntityState) {
    const assets = getSharedSimpleAssets();
    if (entity.kind === "projectile") {
      const isFire = entity.subtype === 63 || entity.subtype === 64;
      this.mesh = new THREE.Mesh(
        assets.fireballGeom,
        isFire ? assets.fireballMat : assets.projectileMat,
      );
    } else if (entity.kind === "item") {
      this.mesh = new THREE.Mesh(assets.itemGeom, assets.itemMat);
    } else {
      this.mesh = new THREE.Mesh(assets.mobGeom, assets.mobMat);
    }
  }

  public update(x: number, y: number, z: number, kind: EntityState["kind"], nowMs: number) {
    const yOffset = kind === "mob" ? 0.45 : 0.2;
    this.mesh.position.set(x, y + yOffset, z);
    if (kind === "item") {
      this.mesh.rotation.y = (nowMs * 0.0025) % (Math.PI * 2);
    }
  }

  public dispose() {
    // Geometry & material are shared across markers.
  }
}
