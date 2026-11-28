//! Minecraft 1.8.9 (protocol 47) block ID + metadata visual catalog.
//!
//! Maps every common 1.8.9 block state (`(block_id << 4) | meta`) to:
//! - Geometry shape (solid cube, translucent cube, half slab, bed, carpet, cross, torch, fence)
//! - Exact `PrismarineJS/minecraft-assets` 1.8.8 texture names per face (top, bottom, side)
//! - Biome tint color (grass, foliage, water)
//! - Semantic fallback RGB color if the CDN atlas hasn't loaded yet or a texture is missing

use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BlockShape {
    Air,
    Solid,
    Translucent,
    SlabBottom,
    SlabTop,
    Stairs,
    Pane,
    Chest,
    Bed,
    Carpet,
    Cross,
    Torch,
    Fence,
}

#[derive(Debug, Clone, Copy)]
pub struct BlockVisual {
    pub shape: BlockShape,
    pub top_tex: &'static str,
    pub bottom_tex: &'static str,
    pub side_tex: &'static str,
    pub top_tint: [u8; 3],
    pub side_tint: [u8; 3],
    pub fallback_rgb: [u8; 3],
    pub alpha: f32,
}

const WHITE: [u8; 3] = [255, 255, 255];
const GRASS_TINT: [u8; 3] = [132, 198, 96];
const FOLIAGE_TINT: [u8; 3] = [106, 178, 74];
const BIRCH_TINT: [u8; 3] = [128, 167, 85];
const SPRUCE_TINT: [u8; 3] = [97, 153, 97];
const WATER_TINT: [u8; 3] = [63, 128, 232];

const WOOL_NAMES: [&str; 16] = [
    "wool_colored_white",
    "wool_colored_orange",
    "wool_colored_magenta",
    "wool_colored_light_blue",
    "wool_colored_yellow",
    "wool_colored_lime",
    "wool_colored_pink",
    "wool_colored_gray",
    "wool_colored_silver",
    "wool_colored_cyan",
    "wool_colored_purple",
    "wool_colored_blue",
    "wool_colored_brown",
    "wool_colored_green",
    "wool_colored_red",
    "wool_colored_black",
];

const CLAY_NAMES: [&str; 16] = [
    "hardened_clay_stained_white",
    "hardened_clay_stained_orange",
    "hardened_clay_stained_magenta",
    "hardened_clay_stained_light_blue",
    "hardened_clay_stained_yellow",
    "hardened_clay_stained_lime",
    "hardened_clay_stained_pink",
    "hardened_clay_stained_gray",
    "hardened_clay_stained_silver",
    "hardened_clay_stained_cyan",
    "hardened_clay_stained_purple",
    "hardened_clay_stained_blue",
    "hardened_clay_stained_brown",
    "hardened_clay_stained_green",
    "hardened_clay_stained_red",
    "hardened_clay_stained_black",
];

const GLASS_NAMES: [&str; 16] = [
    "glass_white",
    "glass_orange",
    "glass_magenta",
    "glass_light_blue",
    "glass_yellow",
    "glass_lime",
    "glass_pink",
    "glass_gray",
    "glass_silver",
    "glass_cyan",
    "glass_purple",
    "glass_blue",
    "glass_brown",
    "glass_green",
    "glass_red",
    "glass_black",
];

const DYE_COLORS: [[u8; 3]; 16] = [
    [234, 236, 237], // 0 white
    [224, 124, 38],  // 1 orange
    [188, 76, 185],  // 2 magenta
    [102, 153, 216], // 3 light blue
    [229, 207, 56],  // 4 yellow
    [114, 198, 42],  // 5 lime
    [228, 134, 165], // 6 pink
    [72, 77, 81],    // 7 gray
    [154, 159, 161], // 8 light gray
    [42, 136, 156],  // 9 cyan
    [126, 61, 181],  // 10 purple
    [51, 76, 178],   // 11 blue
    [102, 76, 51],   // 12 brown
    [76, 127, 51],   // 13 green
    [179, 49, 44],   // 14 red
    [32, 32, 36],    // 15 black
];

const PLANK_NAMES: [&str; 6] = [
    "planks_oak",
    "planks_spruce",
    "planks_birch",
    "planks_jungle",
    "planks_acacia",
    "planks_big_oak",
];

const PLANK_COLORS: [[u8; 3]; 6] = [
    [164, 132, 82],
    [114, 84, 48],
    [196, 179, 123],
    [160, 115, 80],
    [168, 90, 50],
    [66, 43, 20],
];

#[inline]
const fn solid(tex: &'static str, rgb: [u8; 3]) -> BlockVisual {
    BlockVisual {
        shape: BlockShape::Solid,
        top_tex: tex,
        bottom_tex: tex,
        side_tex: tex,
        top_tint: WHITE,
        side_tint: WHITE,
        fallback_rgb: rgb,
        alpha: 1.0,
    }
}

#[inline]
const fn solid_faces(
    top: &'static str,
    bottom: &'static str,
    side: &'static str,
    rgb: [u8; 3],
) -> BlockVisual {
    BlockVisual {
        shape: BlockShape::Solid,
        top_tex: top,
        bottom_tex: bottom,
        side_tex: side,
        top_tint: WHITE,
        side_tint: WHITE,
        fallback_rgb: rgb,
        alpha: 1.0,
    }
}

pub fn lookup_block_visual(state: u16) -> BlockVisual {
    let id = (state >> 4) as u8;
    let meta = (state & 0x0f) as usize;

    match id {
        0 | 166 => BlockVisual {
            // Air, Barrier
            shape: BlockShape::Air,
            top_tex: "",
            bottom_tex: "",
            side_tex: "",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [0, 0, 0],
            alpha: 0.0,
        },
        1 => match meta {
            1 | 2 => solid("stone_granite", [154, 108, 92]),
            3 | 4 => solid("stone_diorite", [188, 188, 190]),
            5 | 6 => solid("stone_andesite", [134, 136, 138]),
            _ => solid("stone", [126, 126, 126]),
        },
        2 => BlockVisual {
            shape: BlockShape::Solid,
            top_tex: "grass_top",
            bottom_tex: "dirt",
            side_tex: "grass_side",
            top_tint: GRASS_TINT,
            side_tint: WHITE,
            fallback_rgb: [108, 168, 78],
            alpha: 1.0,
        },
        3 => match meta {
            1 => solid("coarse_dirt", [122, 87, 58]),
            2 => solid_faces("dirt_podzol_top", "dirt", "dirt_podzol_side", [108, 78, 46]),
            _ => solid("dirt", [134, 96, 67]),
        },
        4 => solid("cobblestone", [122, 122, 122]),
        5 => {
            let idx = meta.min(5);
            solid(PLANK_NAMES[idx], PLANK_COLORS[idx])
        }
        6 => BlockVisual {
            shape: BlockShape::Cross,
            top_tex: "sapling_oak",
            bottom_tex: "sapling_oak",
            side_tex: "sapling_oak",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [88, 146, 52],
            alpha: 1.0,
        },
        7 => solid("bedrock", [56, 56, 56]),
        8 | 9 => BlockVisual {
            shape: BlockShape::Translucent,
            top_tex: "water_still",
            bottom_tex: "water_still",
            side_tex: "water_still",
            top_tint: WATER_TINT,
            side_tint: WATER_TINT,
            fallback_rgb: [52, 114, 224],
            alpha: 0.65,
        },
        10 | 11 => solid("lava_still", [232, 92, 24]),
        12 => {
            if meta == 1 {
                solid("red_sand", [186, 102, 46])
            } else {
                solid("sand", [219, 211, 160])
            }
        }
        13 => solid("gravel", [136, 130, 126]),
        14 => solid("gold_ore", [148, 142, 114]),
        15 => solid("iron_ore", [140, 132, 126]),
        16 => solid("coal_ore", [106, 106, 106]),
        17 => match meta & 3 {
            1 => solid_faces("log_spruce_top", "log_spruce_top", "log_spruce", [60, 44, 28]),
            2 => solid_faces("log_birch_top", "log_birch_top", "log_birch", [212, 210, 202]),
            3 => solid_faces("log_jungle_top", "log_jungle_top", "log_jungle", [88, 70, 38]),
            _ => solid_faces("log_oak_top", "log_oak_top", "log_oak", [104, 82, 52]),
        },
        18 | 161 => {
            let (tex, tint) = if id == 161 {
                ("leaves_acacia", FOLIAGE_TINT)
            } else {
                match meta & 3 {
                    1 => ("leaves_spruce", SPRUCE_TINT),
                    2 => ("leaves_birch", BIRCH_TINT),
                    3 => ("leaves_jungle", FOLIAGE_TINT),
                    _ => ("leaves_oak", FOLIAGE_TINT),
                }
            };
            BlockVisual {
                shape: BlockShape::Solid,
                top_tex: tex,
                bottom_tex: tex,
                side_tex: tex,
                top_tint: tint,
                side_tint: tint,
                fallback_rgb: tint,
                alpha: 1.0,
            }
        }
        19 => solid("sponge", [198, 194, 72]),
        20 => BlockVisual {
            shape: BlockShape::Translucent,
            top_tex: "glass",
            bottom_tex: "glass",
            side_tex: "glass",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [212, 236, 246],
            alpha: 0.42,
        },
        102 => BlockVisual {
            shape: BlockShape::Pane,
            top_tex: "glass",
            bottom_tex: "glass",
            side_tex: "glass",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [212, 236, 246],
            alpha: 0.42,
        },
        101 => BlockVisual {
            shape: BlockShape::Fence,
            top_tex: "iron_block",
            bottom_tex: "iron_block",
            side_tex: "iron_block",
            top_tint: [148, 154, 162],
            side_tint: [148, 154, 162],
            fallback_rgb: [122, 128, 136],
            alpha: 1.0,
        },
        21 => solid("lapis_ore", [102, 114, 146]),
        22 => solid("lapis_block", [36, 68, 148]),
        23 => solid_faces("furnace_top", "furnace_top", "dispenser_front_horizontal", [122, 122, 122]),
        24 | 179 => {
            let (top, bot, side, rgb) = if id == 179 {
                ("red_sandstone_top", "red_sandstone_bottom", "red_sandstone_normal", [180, 96, 42])
            } else {
                ("sandstone_top", "sandstone_bottom", "sandstone_normal", [216, 206, 156])
            };
            solid_faces(top, bot, side, rgb)
        }
        25 => solid("noteblock", [104, 68, 46]),
        26 => BlockVisual {
            // Bed (crucial in BedWars!)
            shape: BlockShape::Bed,
            top_tex: if (meta & 8) != 0 { "bed_head_top" } else { "bed_feet_top" },
            bottom_tex: "planks_oak",
            side_tex: if (meta & 8) != 0 { "bed_head_side" } else { "bed_feet_side" },
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [192, 44, 44],
            alpha: 1.0,
        },
        30 => BlockVisual {
            shape: BlockShape::Cross,
            top_tex: "web",
            bottom_tex: "web",
            side_tex: "web",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [224, 224, 224],
            alpha: 1.0,
        },
        31 | 32 => BlockVisual {
            shape: BlockShape::Cross,
            top_tex: "tallgrass",
            bottom_tex: "tallgrass",
            side_tex: "tallgrass",
            top_tint: GRASS_TINT,
            side_tint: GRASS_TINT,
            fallback_rgb: [96, 158, 66],
            alpha: 1.0,
        },
        35 => {
            let idx = meta & 15;
            solid(WOOL_NAMES[idx], DYE_COLORS[idx])
        }
        37 => BlockVisual {
            shape: BlockShape::Cross,
            top_tex: "flower_dandelion",
            bottom_tex: "flower_dandelion",
            side_tex: "flower_dandelion",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [238, 212, 44],
            alpha: 1.0,
        },
        38 => BlockVisual {
            shape: BlockShape::Cross,
            top_tex: "flower_rose",
            bottom_tex: "flower_rose",
            side_tex: "flower_rose",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [212, 46, 46],
            alpha: 1.0,
        },
        41 => solid("gold_block", [244, 210, 62]),
        42 => solid("iron_block", [220, 220, 220]),
        43 => solid_faces("stone_slab_top", "stone_slab_top", "stone_slab_side", [162, 162, 162]),
        44 | 126 | 182 => {
            let top_half = (meta & 8) != 0;
            let shape = if top_half { BlockShape::SlabTop } else { BlockShape::SlabBottom };
            let (tex, rgb) = if id == 126 {
                let idx = (meta & 7).min(5);
                (PLANK_NAMES[idx], PLANK_COLORS[idx])
            } else if id == 182 {
                ("red_sandstone_top", [180, 96, 42])
            } else {
                match meta & 7 {
                    1 => ("sandstone_top", [216, 206, 156]),
                    2 => ("planks_oak", PLANK_COLORS[0]),
                    3 => ("cobblestone", [122, 122, 122]),
                    4 => ("brick", [150, 94, 80]),
                    5 => ("stonebrick", [122, 122, 122]),
                    6 => ("nether_brick", [52, 28, 32]),
                    7 => ("quartz_block_top", [236, 232, 224]),
                    _ => ("stone_slab_top", [162, 162, 162]),
                }
            };
            BlockVisual {
                shape,
                top_tex: tex,
                bottom_tex: tex,
                side_tex: tex,
                top_tint: WHITE,
                side_tint: WHITE,
                fallback_rgb: rgb,
                alpha: 1.0,
            }
        }
        45 => solid("brick", [150, 94, 80]),
        46 => solid_faces("tnt_top", "tnt_bottom", "tnt_side", [212, 54, 44]),
        47 => solid_faces("planks_oak", "planks_oak", "bookshelf", [148, 118, 76]),
        48 => solid("cobblestone_mossy", [104, 126, 94]),
        49 => solid("obsidian", [28, 22, 42]),
        50 | 75 | 76 => BlockVisual {
            shape: BlockShape::Torch,
            top_tex: if id == 50 { "torch_on" } else { "redstone_torch_on" },
            bottom_tex: "torch_on",
            side_tex: if id == 50 { "torch_on" } else { "redstone_torch_on" },
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [248, 204, 72],
            alpha: 1.0,
        },
        52 => solid("mob_spawner", [42, 62, 74]),
        53 | 134 | 135 | 136 | 163 | 164 => {
            let idx = match id {
                134 => 1,
                135 => 2,
                136 => 3,
                163 => 4,
                164 => 5,
                _ => 0,
            };
            BlockVisual {
                shape: BlockShape::Stairs,
                top_tex: PLANK_NAMES[idx],
                bottom_tex: PLANK_NAMES[idx],
                side_tex: PLANK_NAMES[idx],
                top_tint: WHITE,
                side_tint: WHITE,
                fallback_rgb: PLANK_COLORS[idx],
                alpha: 1.0,
            }
        }
        54 | 146 => BlockVisual {
            shape: BlockShape::Chest,
            top_tex: "planks_oak",
            bottom_tex: "planks_oak",
            side_tex: "planks_oak",
            top_tint: [224, 186, 120],
            side_tint: [204, 156, 86],
            fallback_rgb: [168, 120, 56],
            alpha: 1.0,
        },
        130 => BlockVisual {
            shape: BlockShape::Chest,
            top_tex: "obsidian",
            bottom_tex: "obsidian",
            side_tex: "obsidian",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [36, 32, 58],
            alpha: 1.0,
        },
        56 => solid("diamond_ore", [112, 168, 172]),
        57 => solid("diamond_block", [92, 220, 212]),
        58 => solid_faces("crafting_table_top", "planks_oak", "crafting_table_side", [146, 108, 66]),
        60 => solid_faces("farmland_wet", "dirt", "dirt", [96, 62, 34]),
        61 | 62 => solid_faces("furnace_top", "furnace_top", "furnace_front_off", [116, 116, 116]),
        65 => BlockVisual {
            shape: BlockShape::Carpet,
            top_tex: "ladder",
            bottom_tex: "ladder",
            side_tex: "ladder",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [154, 118, 68],
            alpha: 1.0,
        },
        67 => BlockVisual {
            shape: BlockShape::Stairs,
            top_tex: "cobblestone",
            bottom_tex: "cobblestone",
            side_tex: "cobblestone",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [122, 122, 122],
            alpha: 1.0,
        },
        73 | 74 => solid("redstone_ore", [142, 112, 112]),
        78 => BlockVisual {
            shape: BlockShape::Carpet,
            top_tex: "snow",
            bottom_tex: "snow",
            side_tex: "snow",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [244, 248, 252],
            alpha: 1.0,
        },
        79 | 174 => BlockVisual {
            shape: if id == 79 { BlockShape::Translucent } else { BlockShape::Solid },
            top_tex: if id == 79 { "ice" } else { "ice_packed" },
            bottom_tex: if id == 79 { "ice" } else { "ice_packed" },
            side_tex: if id == 79 { "ice" } else { "ice_packed" },
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [148, 188, 246],
            alpha: if id == 79 { 0.72 } else { 1.0 },
        },
        80 => solid("snow", [244, 248, 252]),
        81 => solid_faces("cactus_top", "cactus_bottom", "cactus_side", [54, 134, 48]),
        82 => solid("clay", [158, 166, 178]),
        85 | 107 | 113 | 183..=192 => BlockVisual {
            shape: BlockShape::Fence,
            top_tex: if id == 113 { "nether_brick" } else { "planks_oak" },
            bottom_tex: if id == 113 { "nether_brick" } else { "planks_oak" },
            side_tex: if id == 113 { "nether_brick" } else { "planks_oak" },
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: if id == 113 { [52, 28, 32] } else { [152, 122, 74] },
            alpha: 1.0,
        },
        86 | 91 => solid_faces("pumpkin_top", "pumpkin_top", "pumpkin_side", [204, 122, 28]),
        87 => solid("netherrack", [112, 54, 54]),
        88 => solid("soul_sand", [84, 64, 52]),
        89 => solid("glowstone", [244, 212, 126]),
        95 | 160 => {
            let idx = meta & 15;
            BlockVisual {
                shape: if id == 160 { BlockShape::Pane } else { BlockShape::Translucent },
                top_tex: GLASS_NAMES[idx],
                bottom_tex: GLASS_NAMES[idx],
                side_tex: GLASS_NAMES[idx],
                top_tint: WHITE,
                side_tint: WHITE,
                fallback_rgb: DYE_COLORS[idx],
                alpha: 0.52,
            }
        }
        98 => match meta & 3 {
            1 => solid("stonebrick_mossy", [112, 126, 102]),
            2 => solid("stonebrick_cracked", [118, 118, 118]),
            3 => solid("stonebrick_carved", [126, 126, 126]),
            _ => solid("stonebrick", [124, 124, 124]),
        },
        99 => solid("", [148, 112, 80]),
        100 => solid("", [186, 48, 44]),
        109 => BlockVisual {
            shape: BlockShape::Stairs,
            top_tex: "stonebrick",
            bottom_tex: "stonebrick",
            side_tex: "stonebrick",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [124, 124, 124],
            alpha: 1.0,
        },
        103 => solid_faces("melon_top", "melon_top", "melon_side", [132, 164, 48]),
        108 => BlockVisual {
            shape: BlockShape::Stairs,
            top_tex: "brick",
            bottom_tex: "brick",
            side_tex: "brick",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [150, 94, 80],
            alpha: 1.0,
        },
        110 => solid_faces("mycelium_top", "dirt", "mycelium_side", [114, 102, 112]),
        112 => solid("nether_brick", [52, 28, 32]),
        114 => BlockVisual {
            shape: BlockShape::Stairs,
            top_tex: "nether_brick",
            bottom_tex: "nether_brick",
            side_tex: "nether_brick",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [52, 28, 32],
            alpha: 1.0,
        },
        116 => solid_faces("enchanting_table_top", "obsidian", "enchanting_table_side", [74, 48, 86]),
        121 => solid("end_stone", [218, 222, 164]),
        123 | 124 => solid("redstone_lamp_on", [188, 146, 86]),
        125 => {
            let idx = meta.min(5);
            solid(PLANK_NAMES[idx], PLANK_COLORS[idx])
        }
        128 => BlockVisual {
            shape: BlockShape::Stairs,
            top_tex: "sandstone_top",
            bottom_tex: "sandstone_bottom",
            side_tex: "sandstone_normal",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [216, 206, 156],
            alpha: 1.0,
        },
        129 => solid("emerald_ore", [112, 156, 122]),
        133 => solid("emerald_block", [64, 212, 104]),
        138 => solid("beacon", [132, 228, 224]),
        139 => BlockVisual {
            shape: BlockShape::Fence,
            top_tex: "cobblestone",
            bottom_tex: "cobblestone",
            side_tex: "cobblestone",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [122, 122, 122],
            alpha: 1.0,
        },
        152 => solid("redstone_block", [198, 36, 24]),
        153 => solid("quartz_ore", [136, 88, 84]),
        155 => solid("quartz_block_side", [236, 232, 224]),
        156 => BlockVisual {
            shape: BlockShape::Stairs,
            top_tex: "quartz_block_top",
            bottom_tex: "quartz_block_top",
            side_tex: "quartz_block_side",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [236, 232, 224],
            alpha: 1.0,
        },
        159 => {
            let idx = meta & 15;
            solid(CLAY_NAMES[idx], DYE_COLORS[idx])
        }
        162 => match meta & 3 {
            1 => solid_faces("log_big_oak_top", "log_big_oak_top", "log_big_oak", [66, 44, 22]),
            _ => solid_faces("log_acacia_top", "log_acacia_top", "log_acacia", [104, 98, 90]),
        },
        165 => BlockVisual {
            shape: BlockShape::Translucent,
            top_tex: "slime",
            bottom_tex: "slime",
            side_tex: "slime",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [118, 198, 102],
            alpha: 0.78,
        },
        168 => solid("prismarine_bricks", [98, 168, 156]),
        169 => solid("sea_lantern", [176, 216, 212]),
        170 => solid_faces("hay_block_top", "hay_block_top", "hay_block_side", [188, 162, 48]),
        171 => {
            let idx = meta & 15;
            BlockVisual {
                shape: BlockShape::Carpet,
                top_tex: WOOL_NAMES[idx],
                bottom_tex: WOOL_NAMES[idx],
                side_tex: WOOL_NAMES[idx],
                top_tint: WHITE,
                side_tint: WHITE,
                fallback_rgb: DYE_COLORS[idx],
                alpha: 1.0,
            }
        }
        172 => solid("hardened_clay", [150, 92, 66]),
        173 => solid("coal_block", [26, 26, 28]),
        180 => BlockVisual {
            shape: BlockShape::Stairs,
            top_tex: "red_sandstone_top",
            bottom_tex: "red_sandstone_bottom",
            side_tex: "red_sandstone_normal",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [180, 96, 42],
            alpha: 1.0,
        },
        // Small non-occluding decorations (buttons, pressure plates, signs, rails, air-like)
        27 | 28 | 51 | 55 | 59 | 63 | 66 | 68 | 69 | 70 | 72 | 77 | 90 | 93 | 94 | 104 | 105
        | 115 | 131 | 132 | 141 | 142 | 143 | 147 | 148 | 149 | 150 | 157 | 175 => BlockVisual {
            shape: BlockShape::Air,
            top_tex: "",
            bottom_tex: "",
            side_tex: "",
            top_tint: WHITE,
            side_tint: WHITE,
            fallback_rgb: [0, 0, 0],
            alpha: 0.0,
        },
        _ => solid("stone", [132, 132, 138]),
    }
}

pub struct TextureAtlasIndex {
    pub cols: u32,
    pub rows: u32,
    pub name_to_tile: HashMap<String, u32>,
}

impl TextureAtlasIndex {
    pub fn empty() -> Self {
        Self {
            cols: 1,
            rows: 1,
            name_to_tile: HashMap::new(),
        }
    }

    pub fn from_json(json: &str, cols: u32, rows: u32) -> Self {
        let name_to_tile: HashMap<String, u32> = serde_json::from_str(json).unwrap_or_default();
        Self {
            cols: cols.max(1),
            rows: rows.max(1),
            name_to_tile,
        }
    }

    /// Returns `(u0, v0, u1, v1)` in WebGL UV space (v=0 bottom, v=1 top), or `None` if missing.
    #[inline]
    pub fn uv_for(&self, name: &str) -> Option<[f32; 4]> {
        if name.is_empty() {
            return None;
        }
        let tile = *self.name_to_tile.get(name)?;
        let col = tile % self.cols;
        let row = tile / self.cols;
        // Tiny half-pixel inset prevents atlas bleeding between adjacent 16x16 tiles.
        let eps_u = 0.0004;
        let eps_v = 0.0004;
        let step_u = 1.0 / (self.cols as f32);
        let step_v = 1.0 / (self.rows as f32);
        let u0 = col as f32 * step_u + eps_u;
        let u1 = (col + 1) as f32 * step_u - eps_u;
        // Canvas row 0 is top of texture -> Three.js CanvasTexture flipY=true puts row 0 at v=[1-step_v, 1].
        let v1 = 1.0 - (row as f32 * step_v + eps_v);
        let v0 = 1.0 - ((row + 1) as f32 * step_v - eps_v);
        Some([u0, v0, u1, v1])
    }
}

/// Pre-compiled per-state visual record (UVs + final RGB tints) for O(1) meshing
/// with zero string hashing or match dispatch inside the 3D block loop.
#[derive(Debug, Clone, Copy)]
pub struct CompiledBlockVisual {
    pub shape: BlockShape,
    pub top_uv: [f32; 4],
    pub bot_uv: [f32; 4],
    pub side_uv: [f32; 4],
    pub top_rgb: [u8; 3],
    pub side_rgb: [u8; 3],
}

pub struct BlockVisualTable {
    pub entries: Box<[CompiledBlockVisual; 4096]>,
    pub is_opaque: Box<[bool; 256]>,
}

impl BlockVisualTable {
    pub fn from_atlas(atlas: &TextureAtlasIndex) -> Self {
        let white_uv = atlas.uv_for("__white__").unwrap_or([0.0, 0.0, 0.001, 0.001]);
        let dummy = CompiledBlockVisual {
            shape: BlockShape::Air,
            top_uv: white_uv,
            bot_uv: white_uv,
            side_uv: white_uv,
            top_rgb: [0, 0, 0],
            side_rgb: [0, 0, 0],
        };
        let mut entries = Box::new([dummy; 4096]);
        let mut is_opaque = Box::new([false; 256]);

        for state in 0u16..4096 {
            let vis = lookup_block_visual(state);
            let (top_uv, top_rgb) = match atlas.uv_for(vis.top_tex) {
                Some(uv) => (uv, vis.top_tint),
                None => (white_uv, vis.fallback_rgb),
            };
            let bot_uv = atlas.uv_for(vis.bottom_tex).unwrap_or(white_uv);
            let (side_uv, side_rgb) = match atlas.uv_for(vis.side_tex) {
                Some(uv) => (uv, vis.side_tint),
                None => (white_uv, vis.fallback_rgb),
            };
            entries[state as usize] = CompiledBlockVisual {
                shape: vis.shape,
                top_uv,
                bot_uv,
                side_uv,
                top_rgb,
                side_rgb,
            };
            if (state & 0x0f) == 0 && vis.shape == BlockShape::Solid {
                is_opaque[(state >> 4) as usize] = true;
            }
        }

        Self { entries, is_opaque }
    }

    #[inline(always)]
    pub fn get(&self, state: u16) -> &CompiledBlockVisual {
        &self.entries[(state & 0x0fff) as usize]
    }

    #[inline(always)]
    pub fn is_opaque_occluder(&self, state: u16) -> bool {
        if state == 0 {
            return false;
        }
        self.is_opaque[((state >> 4) & 0xff) as usize]
    }
}
