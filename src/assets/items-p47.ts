import type { ItemSlot } from "../types";

export type ArmorMaterial = "leather" | "chainmail" | "iron" | "gold" | "diamond";

export interface ArmorSpec {
  slot: "helmet" | "chestplate" | "leggings" | "boots";
  material: ArmorMaterial;
  colorHex: number;
}

export const ARMOR_MATERIAL_COLORS: Record<ArmorMaterial, number> = {
  leather: 0x9b643b,
  chainmail: 0x9aa3ad,
  iron: 0xd8dde3,
  gold: 0xf4cf48,
  diamond: 0x4ee6dc,
};

const ARMOR_BY_ITEM_ID: Record<number, { slot: ArmorSpec["slot"]; material: ArmorMaterial }> = {
  298: { slot: "helmet", material: "leather" },
  299: { slot: "chestplate", material: "leather" },
  300: { slot: "leggings", material: "leather" },
  301: { slot: "boots", material: "leather" },
  302: { slot: "helmet", material: "chainmail" },
  303: { slot: "chestplate", material: "chainmail" },
  304: { slot: "leggings", material: "chainmail" },
  305: { slot: "boots", material: "chainmail" },
  306: { slot: "helmet", material: "iron" },
  307: { slot: "chestplate", material: "iron" },
  308: { slot: "leggings", material: "iron" },
  309: { slot: "boots", material: "iron" },
  310: { slot: "helmet", material: "diamond" },
  311: { slot: "chestplate", material: "diamond" },
  312: { slot: "leggings", material: "diamond" },
  313: { slot: "boots", material: "diamond" },
  314: { slot: "helmet", material: "gold" },
  315: { slot: "chestplate", material: "gold" },
  316: { slot: "leggings", material: "gold" },
  317: { slot: "boots", material: "gold" },
};

export function classifyArmor(slot: ItemSlot | null | undefined): ArmorSpec | null {
  if (!slot || slot.item_id <= 0) return null;
  const hit = ARMOR_BY_ITEM_ID[slot.item_id];
  if (!hit) return null;
  return {
    ...hit,
    colorHex: ARMOR_MATERIAL_COLORS[hit.material],
  };
}

export interface ItemVisualInfo {
  label: string;
  /** Subpath under 1.8.8/ in PrismarineJS/minecraft-assets, e.g. `items/diamond_sword.png` */
  iconPath: string;
  accentHex: string;
}

const WOOL_SUFFIX = [
  "white", "orange", "magenta", "light_blue", "yellow", "lime", "pink", "gray",
  "silver", "cyan", "purple", "blue", "brown", "green", "red", "black",
];

const ITEM_MAP: Record<number, ItemVisualInfo> = {
  1: { label: "Stone", iconPath: "blocks/stone.png", accentHex: "#9ca3af" },
  4: { label: "Cobblestone", iconPath: "blocks/cobblestone.png", accentHex: "#9ca3af" },
  5: { label: "Oak Planks", iconPath: "blocks/planks_oak.png", accentHex: "#c29b61" },
  20: { label: "Glass", iconPath: "blocks/glass.png", accentHex: "#bae6fd" },
  24: { label: "Sandstone", iconPath: "blocks/sandstone_normal.png", accentHex: "#e7d8a3" },
  30: { label: "Cobweb", iconPath: "blocks/web.png", accentHex: "#e5e7eb" },
  46: { label: "TNT", iconPath: "blocks/tnt_side.png", accentHex: "#ef4444" },
  49: { label: "Obsidian", iconPath: "blocks/obsidian.png", accentHex: "#6d28d9" },
  54: { label: "Chest", iconPath: "blocks/planks_oak.png", accentHex: "#d97706" },
  65: { label: "Ladder", iconPath: "blocks/ladder.png", accentHex: "#b4834b" },
  121: { label: "End Stone", iconPath: "blocks/end_stone.png", accentHex: "#e5e4a8" },
  159: { label: "Clay", iconPath: "blocks/hardened_clay.png", accentHex: "#b0745b" },

  // Tools & PvP weapons
  256: { label: "Iron Shovel", iconPath: "items/iron_shovel.png", accentHex: "#d1d5db" },
  257: { label: "Iron Pickaxe", iconPath: "items/iron_pickaxe.png", accentHex: "#d1d5db" },
  258: { label: "Iron Axe", iconPath: "items/iron_axe.png", accentHex: "#d1d5db" },
  259: { label: "Flint & Steel", iconPath: "items/flint_and_steel.png", accentHex: "#f97316" },
  260: { label: "Apple", iconPath: "items/apple.png", accentHex: "#ef4444" },
  261: { label: "Bow", iconPath: "items/bow_standby.png", accentHex: "#b4834b" },
  262: { label: "Arrow", iconPath: "items/arrow.png", accentHex: "#d1d5db" },
  264: { label: "Diamond", iconPath: "items/diamond.png", accentHex: "#38bdf8" },
  265: { label: "Iron Ingot", iconPath: "items/iron_ingot.png", accentHex: "#e5e7eb" },
  266: { label: "Gold Ingot", iconPath: "items/gold_ingot.png", accentHex: "#facc15" },
  267: { label: "Iron Sword", iconPath: "items/iron_sword.png", accentHex: "#e5e7eb" },
  268: { label: "Wood Sword", iconPath: "items/wood_sword.png", accentHex: "#b4834b" },
  270: { label: "Wood Pickaxe", iconPath: "items/wood_pickaxe.png", accentHex: "#b4834b" },
  271: { label: "Wood Axe", iconPath: "items/wood_axe.png", accentHex: "#b4834b" },
  272: { label: "Stone Sword", iconPath: "items/stone_sword.png", accentHex: "#9ca3af" },
  274: { label: "Stone Pickaxe", iconPath: "items/stone_pickaxe.png", accentHex: "#9ca3af" },
  275: { label: "Stone Axe", iconPath: "items/stone_axe.png", accentHex: "#9ca3af" },
  276: { label: "Diamond Sword", iconPath: "items/diamond_sword.png", accentHex: "#22d3ee" },
  278: { label: "Diamond Pickaxe", iconPath: "items/diamond_pickaxe.png", accentHex: "#22d3ee" },
  279: { label: "Diamond Axe", iconPath: "items/diamond_axe.png", accentHex: "#22d3ee" },
  280: { label: "Stick", iconPath: "items/stick.png", accentHex: "#b4834b" },
  283: { label: "Gold Sword", iconPath: "items/gold_sword.png", accentHex: "#facc15" },
  285: { label: "Gold Pickaxe", iconPath: "items/gold_pickaxe.png", accentHex: "#facc15" },
  286: { label: "Gold Axe", iconPath: "items/gold_axe.png", accentHex: "#facc15" },

  // Armor
  298: { label: "Leather Helmet", iconPath: "items/leather_helmet.png", accentHex: "#9b643b" },
  299: { label: "Leather Chestplate", iconPath: "items/leather_chestplate.png", accentHex: "#9b643b" },
  300: { label: "Leather Leggings", iconPath: "items/leather_leggings.png", accentHex: "#9b643b" },
  301: { label: "Leather Boots", iconPath: "items/leather_boots.png", accentHex: "#9b643b" },
  302: { label: "Chain Helmet", iconPath: "items/chainmail_helmet.png", accentHex: "#9aa3ad" },
  303: { label: "Chain Chestplate", iconPath: "items/chainmail_chestplate.png", accentHex: "#9aa3ad" },
  304: { label: "Chain Leggings", iconPath: "items/chainmail_leggings.png", accentHex: "#9aa3ad" },
  305: { label: "Chain Boots", iconPath: "items/chainmail_boots.png", accentHex: "#9aa3ad" },
  306: { label: "Iron Helmet", iconPath: "items/iron_helmet.png", accentHex: "#d8dde3" },
  307: { label: "Iron Chestplate", iconPath: "items/iron_chestplate.png", accentHex: "#d8dde3" },
  308: { label: "Iron Leggings", iconPath: "items/iron_leggings.png", accentHex: "#d8dde3" },
  309: { label: "Iron Boots", iconPath: "items/iron_boots.png", accentHex: "#d8dde3" },
  310: { label: "Diamond Helmet", iconPath: "items/diamond_helmet.png", accentHex: "#4ee6dc" },
  311: { label: "Diamond Chestplate", iconPath: "items/diamond_chestplate.png", accentHex: "#4ee6dc" },
  312: { label: "Diamond Leggings", iconPath: "items/diamond_leggings.png", accentHex: "#4ee6dc" },
  313: { label: "Diamond Boots", iconPath: "items/diamond_boots.png", accentHex: "#4ee6dc" },
  314: { label: "Gold Helmet", iconPath: "items/gold_helmet.png", accentHex: "#f4cf48" },
  315: { label: "Gold Chestplate", iconPath: "items/gold_chestplate.png", accentHex: "#f4cf48" },
  316: { label: "Gold Leggings", iconPath: "items/gold_leggings.png", accentHex: "#f4cf48" },
  317: { label: "Gold Boots", iconPath: "items/gold_boots.png", accentHex: "#f4cf48" },

  // Consumables & BedWars / SkyWars essentials
  322: { label: "Golden Apple", iconPath: "items/apple_golden.png", accentHex: "#facc15" },
  326: { label: "Water Bucket", iconPath: "items/bucket_water.png", accentHex: "#3b82f6" },
  327: { label: "Lava Bucket", iconPath: "items/bucket_lava.png", accentHex: "#f97316" },
  332: { label: "Snowball", iconPath: "items/snowball.png", accentHex: "#e0f2fe" },
  344: { label: "Egg", iconPath: "items/egg.png", accentHex: "#fde68a" },
  345: { label: "Compass", iconPath: "items/compass.png", accentHex: "#f87171" },
  346: { label: "Fishing Rod", iconPath: "items/fishing_rod_uncast.png", accentHex: "#b4834b" },
  359: { label: "Shears", iconPath: "items/shears.png", accentHex: "#cbd5e1" },
  364: { label: "Steak", iconPath: "items/beef_cooked.png", accentHex: "#b45309" },
  368: { label: "Ender Pearl", iconPath: "items/ender_pearl.png", accentHex: "#14b8a6" },
  373: { label: "Potion", iconPath: "items/potion_bottle_drinkable.png", accentHex: "#a855f7" },
  385: { label: "Fireball", iconPath: "items/fireball.png", accentHex: "#fb923c" },
  388: { label: "Emerald", iconPath: "items/emerald.png", accentHex: "#22c55e" },
  399: { label: "Nether Star", iconPath: "items/nether_star.png", accentHex: "#fef08a" },
};

export function lookupItemVisual(slot: ItemSlot | null | undefined): ItemVisualInfo | null {
  if (!slot || slot.item_id <= 0) return null;
  if (slot.item_id === 35) {
    const color = WOOL_SUFFIX[slot.damage & 15] ?? "white";
    return {
      label: `Wool (${color})`,
      iconPath: `blocks/wool_colored_${color}.png`,
      accentHex: "#f8fafc",
    };
  }
  if (slot.item_id === 159) {
    const color = WOOL_SUFFIX[slot.damage & 15] ?? "white";
    return {
      label: `Clay (${color})`,
      iconPath: `blocks/hardened_clay_stained_${color}.png`,
      accentHex: "#d6d3d1",
    };
  }
  if (slot.item_id === 95) {
    const color = WOOL_SUFFIX[slot.damage & 15] ?? "white";
    return {
      label: `Glass (${color})`,
      iconPath: `blocks/glass_${color}.png`,
      accentHex: "#bae6fd",
    };
  }
  const found = ITEM_MAP[slot.item_id];
  if (found) return found;
  return {
    label: `Item #${slot.item_id}`,
    iconPath: "blocks/stone.png",
    accentHex: "#94a3b8",
  };
}

export const ASSET_CDN_JSDELIVR =
  "https://cdn.jsdelivr.net/gh/PrismarineJS/minecraft-assets@master/data/1.8.8";
export const ASSET_CDN_JSDMIRROR =
  "https://cdn.jsdmirror.com/gh/PrismarineJS/minecraft-assets@master/data/1.8.8";

const CDN_CHOICE_STORAGE_KEY = "mcpr_viewer_asset_cdn_v1";
const CDN_CHOICE_TTL_MS = 6 * 60 * 60 * 1000;

let activeAssetCdnBase: string | null = null;
let cdnProbePromise: Promise<string> | null = null;

function readExplicitAssetCdnOverride(): string | null {
  if (typeof window === "undefined") return null;
  const cfgOverride = window.__MCPR_INITIAL_CONFIG__?.assetCdn;
  const queryOverride = new URLSearchParams(window.location.search).get("assetCdn");
  const override = cfgOverride || queryOverride;
  if (override && /^https?:\/\//i.test(override.trim())) {
    return override.trim().replace(/\/+$/, "");
  }
  return null;
}

function readCachedAssetCdn(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(CDN_CHOICE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { base?: string; ts?: number };
    if (
      (parsed.base === ASSET_CDN_JSDELIVR || parsed.base === ASSET_CDN_JSDMIRROR) &&
      typeof parsed.ts === "number" &&
      Date.now() - parsed.ts < CDN_CHOICE_TTL_MS
    ) {
      return parsed.base;
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

function saveCachedAssetCdn(base: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      CDN_CHOICE_STORAGE_KEY,
      JSON.stringify({ base, ts: Date.now() }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

function probeCdnBase(base: string, timeoutMs = 3500): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = window.setTimeout(() => {
      img.src = "";
      reject(new Error(`Probe timeout: ${base}`));
    }, timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(base);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error(`Probe failed: ${base}`));
    };
    img.src = `${base}/blocks/stone.png`;
  });
}

/**
 * Returns the currently selected 1.8.8 asset CDN base URL.
 * Defaults to `cdn.jsdelivr.net` (global/international primary) until the
 * automatic jsDelivr vs jsdmirror latency race completes.
 */
export function getAssetCdnBase(): string {
  if (activeAssetCdnBase) return activeAssetCdnBase;
  const override = readExplicitAssetCdnOverride();
  if (override) {
    activeAssetCdnBase = override;
    return override;
  }
  const cached = readCachedAssetCdn();
  if (cached) {
    activeAssetCdnBase = cached;
    return cached;
  }
  return ASSET_CDN_JSDELIVR;
}

/** Returns the alternate CDN mirror for per-asset fallback on network errors. */
export function getAlternateAssetCdnBase(current = getAssetCdnBase()): string {
  return current === ASSET_CDN_JSDELIVR ? ASSET_CDN_JSDMIRROR : ASSET_CDN_JSDELIVR;
}

/** Returns a short human label (`jsDelivr` / `jsdmirror` / `custom`) for status pills. */
export function getAssetCdnLabel(base = getAssetCdnBase()): string {
  if (base === ASSET_CDN_JSDELIVR) return "jsDelivr";
  if (base === ASSET_CDN_JSDMIRROR) return "jsdmirror";
  return "custom CDN";
}

/**
 * Automatically selects the fastest reachable CDN between `cdn.jsdelivr.net`
 * (preferred for international users) and `cdn.jsdmirror.com` (China mirror).
 */
export async function resolveFastestAssetCdn(): Promise<string> {
  const override = readExplicitAssetCdnOverride();
  if (override) {
    activeAssetCdnBase = override;
    return override;
  }
  if (activeAssetCdnBase) return activeAssetCdnBase;
  const cached = readCachedAssetCdn();
  if (cached) {
    activeAssetCdnBase = cached;
    return cached;
  }
  if (!cdnProbePromise) {
    cdnProbePromise = Promise.any([
      probeCdnBase(ASSET_CDN_JSDELIVR),
      probeCdnBase(ASSET_CDN_JSDMIRROR),
    ])
      .catch(() => ASSET_CDN_JSDELIVR)
      .then((winner) => {
        activeAssetCdnBase = winner;
        saveCachedAssetCdn(winner);
        return winner;
      });
  }
  return cdnProbePromise;
}

export function steveSkinAssetUrl(useAlternate = false): string {
  const base = useAlternate ? getAlternateAssetCdnBase() : getAssetCdnBase();
  return `${base}/entity/steve.png`;
}

export function itemIconUrl(slot: ItemSlot | null | undefined, useAlternate = false): string | null {
  const info = lookupItemVisual(slot);
  if (!info) return null;
  const base = useAlternate ? getAlternateAssetCdnBase() : getAssetCdnBase();
  return `${base}/${info.iconPath}`;
}
