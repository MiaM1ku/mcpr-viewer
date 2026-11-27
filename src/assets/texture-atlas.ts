import * as THREE from "three";
import {
  getAlternateAssetCdnBase,
  getAssetCdnLabel,
  resolveFastestAssetCdn,
} from "./items-p47";

/**
 * Exact 174 1.8.8 block textures referenced by `crates/mcpr-core/src/blocks_p47.rs`.
 * Every name was verified against `PrismarineJS/minecraft-assets@master/data/1.8.8/blocks/`.
 */
export const REQUIRED_BLOCK_TEXTURES: readonly string[] = [
  "beacon", "bed_feet_side", "bed_feet_top", "bed_head_side", "bed_head_top",
  "bedrock", "bookshelf", "brick", "cactus_bottom", "cactus_side", "cactus_top",
  "clay", "coal_block", "coal_ore", "coarse_dirt", "cobblestone", "cobblestone_mossy",
  "crafting_table_side", "crafting_table_top", "diamond_block", "diamond_ore", "dirt",
  "dirt_podzol_side", "dirt_podzol_top", "dispenser_front_horizontal", "emerald_block",
  "emerald_ore", "enchanting_table_side", "enchanting_table_top", "end_stone",
  "farmland_wet", "flower_dandelion", "flower_rose", "furnace_front_off", "furnace_top",
  "glass", "glass_black", "glass_blue", "glass_brown", "glass_cyan", "glass_gray",
  "glass_green", "glass_light_blue", "glass_lime", "glass_magenta", "glass_orange",
  "glass_pink", "glass_purple", "glass_red", "glass_silver", "glass_white", "glass_yellow",
  "glowstone", "gold_block", "gold_ore", "grass_side", "grass_top", "gravel",
  "hardened_clay", "hardened_clay_stained_black", "hardened_clay_stained_blue",
  "hardened_clay_stained_brown", "hardened_clay_stained_cyan", "hardened_clay_stained_gray",
  "hardened_clay_stained_green", "hardened_clay_stained_light_blue",
  "hardened_clay_stained_lime", "hardened_clay_stained_magenta",
  "hardened_clay_stained_orange", "hardened_clay_stained_pink",
  "hardened_clay_stained_purple", "hardened_clay_stained_red",
  "hardened_clay_stained_silver", "hardened_clay_stained_white",
  "hardened_clay_stained_yellow", "hay_block_side", "hay_block_top", "ice", "ice_packed",
  "iron_block", "iron_ore", "ladder", "lapis_block", "lapis_ore", "lava_still",
  "leaves_acacia", "leaves_birch", "leaves_jungle", "leaves_oak", "leaves_spruce",
  "log_acacia", "log_acacia_top", "log_big_oak", "log_big_oak_top", "log_birch",
  "log_birch_top", "log_jungle", "log_jungle_top", "log_oak", "log_oak_top",
  "log_spruce", "log_spruce_top", "melon_side", "melon_top", "mob_spawner",
  "mycelium_side", "mycelium_top", "nether_brick", "netherrack", "noteblock",
  "obsidian", "planks_acacia", "planks_big_oak", "planks_birch", "planks_jungle",
  "planks_oak", "planks_spruce", "prismarine_bricks", "pumpkin_side", "pumpkin_top",
  "quartz_block_side", "quartz_block_top", "quartz_ore", "red_sand",
  "red_sandstone_bottom", "red_sandstone_normal", "red_sandstone_top", "redstone_block",
  "redstone_lamp_on", "redstone_ore", "redstone_torch_on", "sand", "sandstone_bottom",
  "sandstone_normal", "sandstone_top", "sapling_oak", "sea_lantern", "slime", "snow",
  "soul_sand", "sponge", "stone", "stone_andesite", "stone_diorite", "stone_granite",
  "stone_slab_side", "stone_slab_top", "stonebrick", "stonebrick_carved",
  "stonebrick_cracked", "stonebrick_mossy", "tallgrass", "tnt_bottom", "tnt_side",
  "tnt_top", "torch_on", "water_still", "web", "wool_colored_black", "wool_colored_blue",
  "wool_colored_brown", "wool_colored_cyan", "wool_colored_gray", "wool_colored_green",
  "wool_colored_light_blue", "wool_colored_lime", "wool_colored_magenta",
  "wool_colored_orange", "wool_colored_pink", "wool_colored_purple", "wool_colored_red",
  "wool_colored_silver", "wool_colored_white", "wool_colored_yellow",
];

export interface BlockAtlasResult {
  texture: THREE.CanvasTexture;
  tileMap: Record<string, number>;
  cols: number;
  rows: number;
  loadedCount: number;
  totalCount: number;
  fromCache: boolean;
  cdnLabel: string;
}

const TILE_PX = 16;
const ATLAS_COLS = 16; // 16x16 = 256 tiles (tile 0 = solid white fallback, 1..174 = textures)
const ATLAS_ROWS = 16;
const ATLAS_CACHE_KEY = "mcpr_viewer_atlas_188_v2";

interface CachedAtlasPayload {
  tileMap: Record<string, number>;
  loadedCount: number;
  dataUrl: string;
}

function loadImage(url: string, timeoutMs = 8000): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    const timer = window.setTimeout(() => {
      img.src = "";
      reject(new Error(`Timeout loading ${url}`));
    }, timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error(`Failed to load ${url}`));
    };
    img.src = url;
  });
}

async function fetchBlockImageWithFallback(
  primaryCdn: string,
  alternateCdn: string,
  name: string,
): Promise<HTMLImageElement | null> {
  try {
    return await loadImage(`${primaryCdn}/blocks/${name}.png`, 6500);
  } catch {
    try {
      return await loadImage(`${alternateCdn}/blocks/${name}.png`, 6500);
    } catch {
      return null;
    }
  }
}

function makeCanvasTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

async function tryLoadCachedAtlas(total: number): Promise<BlockAtlasResult | null> {
  try {
    const raw = window.localStorage.getItem(ATLAS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedAtlasPayload;
    if (
      !parsed.dataUrl ||
      !parsed.tileMap ||
      parsed.loadedCount < Math.floor(total * 0.9)
    ) {
      return null;
    }
    const img = await loadImage(parsed.dataUrl, 3000);
    const canvas = document.createElement("canvas");
    canvas.width = ATLAS_COLS * TILE_PX;
    canvas.height = ATLAS_ROWS * TILE_PX;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 0, 0);
    return {
      texture: makeCanvasTexture(canvas),
      tileMap: parsed.tileMap,
      cols: ATLAS_COLS,
      rows: ATLAS_ROWS,
      loadedCount: parsed.loadedCount,
      totalCount: total,
      fromCache: true,
      cdnLabel: "cached",
    };
  } catch {
    return null;
  }
}

/**
 * Creates a crisp 1.8.8 Minecraft block texture atlas (256x256, NearestFilter).
 * Automatically races `cdn.jsdelivr.net` (global primary) and `cdn.jsdmirror.com`
 * (China mirror) so both international and mainland users get fast loading, and
 * caches the packed PNG in `localStorage` for instant repeat visits.
 */
export async function buildBlockTextureAtlas(
  onProgress?: (loaded: number, total: number) => void,
): Promise<BlockAtlasResult> {
  const total = REQUIRED_BLOCK_TEXTURES.length;

  // Still warm up the CDN race in the background for item icons even on atlas cache hit
  const cdnPromise = resolveFastestAssetCdn();

  const cached = await tryLoadCachedAtlas(total);
  if (cached) {
    onProgress?.(cached.loadedCount, total);
    void cdnPromise;
    return cached;
  }

  const primaryCdn = await cdnPromise;
  const alternateCdn = getAlternateAssetCdnBase(primaryCdn);
  const cdnLabel = getAssetCdnLabel(primaryCdn);

  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_COLS * TILE_PX;
  canvas.height = ATLAS_ROWS * TILE_PX;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingEnabled = false;

  // Tile 0: solid white fallback
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, TILE_PX, TILE_PX);

  const tileMap: Record<string, number> = { __white__: 0 };
  let loadedCount = 0;

  const isCoarse =
    typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  const CONCURRENCY = isCoarse ? 12 : 24;
  let cursor = 0;

  const worker = async () => {
    while (cursor < total) {
      const idx = cursor++;
      const name = REQUIRED_BLOCK_TEXTURES[idx];
      const img = await fetchBlockImageWithFallback(primaryCdn, alternateCdn, name);
      if (img) {
        const tileIndex = idx + 1;
        const col = tileIndex % ATLAS_COLS;
        const row = Math.floor(tileIndex / ATLAS_COLS);
        // Animated strips like water_still.png / lava_still.png are 16x512 -> crop top 16x16 frame.
        const srcSize = Math.min(img.width, img.height, 64);
        ctx.drawImage(
          img,
          0,
          0,
          srcSize,
          srcSize,
          col * TILE_PX,
          row * TILE_PX,
          TILE_PX,
          TILE_PX,
        );
        tileMap[name] = tileIndex;
        loadedCount++;
      }
      onProgress?.(loadedCount, total);
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  if (loadedCount >= Math.floor(total * 0.9)) {
    try {
      const payload: CachedAtlasPayload = {
        tileMap,
        loadedCount,
        dataUrl: canvas.toDataURL("image/png"),
      };
      window.localStorage.setItem(ATLAS_CACHE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors in private browsing modes
    }
  }

  return {
    texture: makeCanvasTexture(canvas),
    tileMap,
    cols: ATLAS_COLS,
    rows: ATLAS_ROWS,
    loadedCount,
    totalCount: total,
    fromCache: false,
    cdnLabel,
  };
}
