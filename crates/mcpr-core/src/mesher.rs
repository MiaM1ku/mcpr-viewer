//! Fast face-culled Minecraft 1.8.9 chunk mesher with 4-corner Ambient Occlusion,
//! directional face lighting, biome tinting, compact vertex attributes, and O(1)
//! 3x3 chunk neighborhood & visual table lookups.

use crate::blocks_p47::{BlockShape, BlockVisualTable, TextureAtlasIndex};
use crate::world::{ChunkColumn, World};

#[derive(Default)]
pub struct MeshBuffers {
    pub positions: Vec<f32>,
    /// Normalized signed 8-bit normals (`-127..=127` -> `-1.0..=1.0` on GPU).
    pub normals: Vec<i8>,
    pub uvs: Vec<f32>,
    /// Normalized unsigned 8-bit vertex colors (`0..=255` -> `0.0..=1.0` on GPU).
    pub colors: Vec<u8>,
    pub indices: Vec<u32>,
}

pub struct ChunkMeshResult {
    pub opaque: MeshBuffers,
    pub translucent: MeshBuffers,
}

#[inline(always)]
fn ao_factor(side1: bool, side2: bool, corner: bool) -> f32 {
    if side1 && side2 {
        0.58
    } else {
        match (side1 as u8) + (side2 as u8) + (corner as u8) {
            0 => 1.0,
            1 => 0.85,
            2 => 0.71,
            _ => 0.58,
        }
    }
}

#[inline(always)]
fn get_local(cols: &[Option<&ChunkColumn>; 9], lx: i32, y: i32, lz: i32) -> u16 {
    if (y as u32) >= 256 {
        return 0;
    }
    let (ox, rx) = if (lx as u32) < 16 {
        (1usize, lx as usize)
    } else if lx < 0 {
        (0usize, (lx + 16) as usize)
    } else {
        (2usize, (lx - 16) as usize)
    };
    let (oz, rz) = if (lz as u32) < 16 {
        (1usize, lz as usize)
    } else if lz < 0 {
        (0usize, (lz + 16) as usize)
    } else {
        (2usize, (lz - 16) as usize)
    };
    match cols[oz * 3 + ox] {
        Some(col) => col.get(rx, y as usize, rz),
        None => 0,
    }
}

#[inline(always)]
fn scale_rgb_u8(rgb: [u8; 3], mult: f32) -> [u8; 3] {
    [
        (rgb[0] as f32 * mult + 0.5).min(255.0) as u8,
        (rgb[1] as f32 * mult + 0.5).min(255.0) as u8,
        (rgb[2] as f32 * mult + 0.5).min(255.0) as u8,
    ]
}

#[allow(clippy::too_many_arguments)]
#[inline]
fn push_quad(
    buf: &mut MeshBuffers,
    verts: [[f32; 3]; 4],
    normal: [i8; 3],
    uv: [f32; 4], // [u0, v0, u1, v1]
    base_rgb: [u8; 3],
    ao: [f32; 4],
    shade: f32,
) {
    let base_idx = (buf.positions.len() / 3) as u32;
    let quad_uvs = [
        [uv[0], uv[1]],
        [uv[2], uv[1]],
        [uv[2], uv[3]],
        [uv[0], uv[3]],
    ];
    for i in 0..4 {
        buf.positions.extend_from_slice(&verts[i]);
        buf.normals.extend_from_slice(&normal);
        buf.uvs.extend_from_slice(&quad_uvs[i]);
        let col = scale_rgb_u8(base_rgb, shade * ao[i]);
        buf.colors.extend_from_slice(&col);
    }
    // Flip quad diagonal when AO anisotropy prefers it (standard Minecraft smooth AO trick).
    if ao[0] + ao[2] > ao[1] + ao[3] {
        buf.indices.extend_from_slice(&[
            base_idx,
            base_idx + 1,
            base_idx + 2,
            base_idx,
            base_idx + 2,
            base_idx + 3,
        ]);
    } else {
        buf.indices.extend_from_slice(&[
            base_idx + 1,
            base_idx + 2,
            base_idx + 3,
            base_idx + 1,
            base_idx + 3,
            base_idx,
        ]);
    }
}

#[allow(clippy::too_many_arguments)]
fn emit_box_masked(
    buf: &mut MeshBuffers,
    x0: f32,
    y0: f32,
    z0: f32,
    x1: f32,
    y1: f32,
    z1: f32,
    top_uv: [f32; 4],
    bot_uv: [f32; 4],
    side_uv: [f32; 4],
    top_rgb: [u8; 3],
    side_rgb: [u8; 3],
    face_mask: u8, // bit 0:+Y, 1:-Y, 2:+Z, 3:-Z, 4:+X, 5:-X
) {
    let ones = [1.0, 1.0, 1.0, 1.0];
    if (face_mask & 1) != 0 {
        push_quad(
            buf,
            [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]],
            [0, 127, 0],
            top_uv,
            top_rgb,
            ones,
            1.0,
        );
    }
    if (face_mask & 2) != 0 {
        push_quad(
            buf,
            [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
            [0, -127, 0],
            bot_uv,
            side_rgb,
            ones,
            0.56,
        );
    }
    if (face_mask & 4) != 0 {
        push_quad(
            buf,
            [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
            [0, 0, 127],
            side_uv,
            side_rgb,
            ones,
            0.84,
        );
    }
    if (face_mask & 8) != 0 {
        push_quad(
            buf,
            [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]],
            [0, 0, -127],
            side_uv,
            side_rgb,
            ones,
            0.84,
        );
    }
    if (face_mask & 16) != 0 {
        push_quad(
            buf,
            [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]],
            [127, 0, 0],
            side_uv,
            side_rgb,
            ones,
            0.72,
        );
    }
    if (face_mask & 32) != 0 {
        push_quad(
            buf,
            [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
            [-127, 0, 0],
            side_uv,
            side_rgb,
            ones,
            0.72,
        );
    }
}

#[allow(clippy::too_many_arguments)]
#[inline]
fn emit_box(
    buf: &mut MeshBuffers,
    x0: f32,
    y0: f32,
    z0: f32,
    x1: f32,
    y1: f32,
    z1: f32,
    top_uv: [f32; 4],
    bot_uv: [f32; 4],
    side_uv: [f32; 4],
    top_rgb: [u8; 3],
    side_rgb: [u8; 3],
) {
    emit_box_masked(
        buf, x0, y0, z0, x1, y1, z1, top_uv, bot_uv, side_uv, top_rgb, side_rgb, 0x3f,
    );
}

/// Convenience wrapper that compiles a temporary `BlockVisualTable` (used by unit tests).
pub fn mesh_chunk(world: &World, cx: i32, cz: i32, atlas: &TextureAtlasIndex) -> ChunkMeshResult {
    let table = BlockVisualTable::from_atlas(atlas);
    mesh_chunk_fast(world, cx, cz, &table)
}

/// Zero-HashMap-per-block chunk mesher using pre-fetched 3x3 neighbor columns and
/// a pre-compiled 4096-entry `BlockVisualTable`.
pub fn mesh_chunk_fast(
    world: &World,
    cx: i32,
    cz: i32,
    table: &BlockVisualTable,
) -> ChunkMeshResult {
    let mut result = ChunkMeshResult {
        opaque: MeshBuffers::default(),
        translucent: MeshBuffers::default(),
    };
    let Some(center_col) = world.chunks.get(&(cx, cz)) else {
        return result;
    };

    // Pre-fetch the 3x3 chunk neighborhood ONCE so the inner loop does zero HashMap lookups.
    let cols: [Option<&ChunkColumn>; 9] = [
        world.chunks.get(&(cx - 1, cz - 1)),
        world.chunks.get(&(cx, cz - 1)),
        world.chunks.get(&(cx + 1, cz - 1)),
        world.chunks.get(&(cx - 1, cz)),
        Some(center_col),
        world.chunks.get(&(cx + 1, cz)),
        world.chunks.get(&(cx - 1, cz + 1)),
        world.chunks.get(&(cx, cz + 1)),
        world.chunks.get(&(cx + 1, cz + 1)),
    ];

    let base_wx = cx * 16;
    let base_wz = cz * 16;

    for sec in 0..16 {
        let Some(arr) = &center_col.sections[sec] else {
            continue;
        };
        let sec_y = (sec as i32) * 16;
        for ly in 0..16 {
            let wy = sec_y + ly as i32;
            let row_y = ly << 8;
            for lz in 0..16 {
                let ilz = lz as i32;
                let wz = base_wz + ilz;
                let row_yz = row_y | (lz << 4);
                for lx in 0..16 {
                    let state = arr[row_yz | lx];
                    if state == 0 {
                        continue;
                    }
                    let vis = table.get(state);
                    let shape = vis.shape;
                    if shape == BlockShape::Air {
                        continue;
                    }

                    let ilx = lx as i32;

                    if shape == BlockShape::Solid {
                        // Fast path: check all 6 neighbor occluders BEFORE computing coordinates/AO.
                        let draw_top = !table.is_opaque_occluder(get_local(&cols, ilx, wy + 1, ilz));
                        let draw_bot = wy > 0 && !table.is_opaque_occluder(get_local(&cols, ilx, wy - 1, ilz));
                        let draw_s = !table.is_opaque_occluder(get_local(&cols, ilx, wy, ilz + 1));
                        let draw_n = !table.is_opaque_occluder(get_local(&cols, ilx, wy, ilz - 1));
                        let draw_e = !table.is_opaque_occluder(get_local(&cols, ilx + 1, wy, ilz));
                        let draw_w = !table.is_opaque_occluder(get_local(&cols, ilx - 1, wy, ilz));

                        if !(draw_top || draw_bot || draw_s || draw_n || draw_e || draw_w) {
                            continue;
                        }

                        let fx = (base_wx + ilx) as f32;
                        let fy = wy as f32;
                        let fz = wz as f32;
                        let target = &mut result.opaque;

                        if draw_top {
                            let occ = |dx: i32, dz: i32| {
                                table.is_opaque_occluder(get_local(&cols, ilx + dx, wy + 1, ilz + dz))
                            };
                            let ao = [
                                ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                                ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                                ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                            ];
                            push_quad(
                                target,
                                [
                                    [fx, fy + 1.0, fz + 1.0],
                                    [fx + 1.0, fy + 1.0, fz + 1.0],
                                    [fx + 1.0, fy + 1.0, fz],
                                    [fx, fy + 1.0, fz],
                                ],
                                [0, 127, 0],
                                vis.top_uv,
                                vis.top_rgb,
                                ao,
                                1.0,
                            );
                        }
                        if draw_bot {
                            push_quad(
                                target,
                                [
                                    [fx, fy, fz],
                                    [fx + 1.0, fy, fz],
                                    [fx + 1.0, fy, fz + 1.0],
                                    [fx, fy, fz + 1.0],
                                ],
                                [0, -127, 0],
                                vis.bot_uv,
                                vis.side_rgb,
                                [1.0; 4],
                                0.56,
                            );
                        }
                        if draw_s {
                            let occ = |dx: i32, dy: i32| {
                                table.is_opaque_occluder(get_local(&cols, ilx + dx, wy + dy, ilz + 1))
                            };
                            let ao = [
                                ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                                ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                                ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                            ];
                            push_quad(
                                target,
                                [
                                    [fx, fy, fz + 1.0],
                                    [fx + 1.0, fy, fz + 1.0],
                                    [fx + 1.0, fy + 1.0, fz + 1.0],
                                    [fx, fy + 1.0, fz + 1.0],
                                ],
                                [0, 0, 127],
                                vis.side_uv,
                                vis.side_rgb,
                                ao,
                                0.84,
                            );
                        }
                        if draw_n {
                            let occ = |dx: i32, dy: i32| {
                                table.is_opaque_occluder(get_local(&cols, ilx + dx, wy + dy, ilz - 1))
                            };
                            let ao = [
                                ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                                ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                                ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                            ];
                            push_quad(
                                target,
                                [
                                    [fx + 1.0, fy, fz],
                                    [fx, fy, fz],
                                    [fx, fy + 1.0, fz],
                                    [fx + 1.0, fy + 1.0, fz],
                                ],
                                [0, 0, -127],
                                vis.side_uv,
                                vis.side_rgb,
                                ao,
                                0.84,
                            );
                        }
                        if draw_e {
                            let occ = |dz: i32, dy: i32| {
                                table.is_opaque_occluder(get_local(&cols, ilx + 1, wy + dy, ilz + dz))
                            };
                            let ao = [
                                ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                                ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                                ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                            ];
                            push_quad(
                                target,
                                [
                                    [fx + 1.0, fy, fz + 1.0],
                                    [fx + 1.0, fy, fz],
                                    [fx + 1.0, fy + 1.0, fz],
                                    [fx + 1.0, fy + 1.0, fz + 1.0],
                                ],
                                [127, 0, 0],
                                vis.side_uv,
                                vis.side_rgb,
                                ao,
                                0.72,
                            );
                        }
                        if draw_w {
                            let occ = |dz: i32, dy: i32| {
                                table.is_opaque_occluder(get_local(&cols, ilx - 1, wy + dy, ilz + dz))
                            };
                            let ao = [
                                ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                                ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                                ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                            ];
                            push_quad(
                                target,
                                [
                                    [fx, fy, fz],
                                    [fx, fy, fz + 1.0],
                                    [fx, fy + 1.0, fz + 1.0],
                                    [fx, fy + 1.0, fz],
                                ],
                                [-127, 0, 0],
                                vis.side_uv,
                                vis.side_rgb,
                                ao,
                                0.72,
                            );
                        }
                        continue;
                    }

                    let fx = (base_wx + ilx) as f32;
                    let fy = wy as f32;
                    let fz = wz as f32;

                    match shape {
                        BlockShape::Translucent => {
                            let block_id = state >> 4;
                            let should_draw = |nx: i32, ny: i32, nz: i32| -> bool {
                                let nstate = get_local(&cols, nx, ny, nz);
                                if nstate == 0 {
                                    return true;
                                }
                                if (nstate >> 4) == block_id {
                                    return false;
                                }
                                !table.is_opaque_occluder(nstate)
                            };
                            let target = &mut result.translucent;
                            let ones = [1.0; 4];

                            if should_draw(ilx, wy + 1, ilz) {
                                push_quad(
                                    target,
                                    [
                                        [fx, fy + 1.0, fz + 1.0],
                                        [fx + 1.0, fy + 1.0, fz + 1.0],
                                        [fx + 1.0, fy + 1.0, fz],
                                        [fx, fy + 1.0, fz],
                                    ],
                                    [0, 127, 0],
                                    vis.top_uv,
                                    vis.top_rgb,
                                    ones,
                                    1.0,
                                );
                            }
                            if wy > 0 && should_draw(ilx, wy - 1, ilz) {
                                push_quad(
                                    target,
                                    [
                                        [fx, fy, fz],
                                        [fx + 1.0, fy, fz],
                                        [fx + 1.0, fy, fz + 1.0],
                                        [fx, fy, fz + 1.0],
                                    ],
                                    [0, -127, 0],
                                    vis.bot_uv,
                                    vis.side_rgb,
                                    ones,
                                    0.56,
                                );
                            }
                            if should_draw(ilx, wy, ilz + 1) {
                                push_quad(
                                    target,
                                    [
                                        [fx, fy, fz + 1.0],
                                        [fx + 1.0, fy, fz + 1.0],
                                        [fx + 1.0, fy + 1.0, fz + 1.0],
                                        [fx, fy + 1.0, fz + 1.0],
                                    ],
                                    [0, 0, 127],
                                    vis.side_uv,
                                    vis.side_rgb,
                                    ones,
                                    0.84,
                                );
                            }
                            if should_draw(ilx, wy, ilz - 1) {
                                push_quad(
                                    target,
                                    [
                                        [fx + 1.0, fy, fz],
                                        [fx, fy, fz],
                                        [fx, fy + 1.0, fz],
                                        [fx + 1.0, fy + 1.0, fz],
                                    ],
                                    [0, 0, -127],
                                    vis.side_uv,
                                    vis.side_rgb,
                                    ones,
                                    0.84,
                                );
                            }
                            if should_draw(ilx + 1, wy, ilz) {
                                push_quad(
                                    target,
                                    [
                                        [fx + 1.0, fy, fz + 1.0],
                                        [fx + 1.0, fy, fz],
                                        [fx + 1.0, fy + 1.0, fz],
                                        [fx + 1.0, fy + 1.0, fz + 1.0],
                                    ],
                                    [127, 0, 0],
                                    vis.side_uv,
                                    vis.side_rgb,
                                    ones,
                                    0.72,
                                );
                            }
                            if should_draw(ilx - 1, wy, ilz) {
                                push_quad(
                                    target,
                                    [
                                        [fx, fy, fz],
                                        [fx, fy, fz + 1.0],
                                        [fx, fy + 1.0, fz + 1.0],
                                        [fx, fy + 1.0, fz],
                                    ],
                                    [-127, 0, 0],
                                    vis.side_uv,
                                    vis.side_rgb,
                                    ones,
                                    0.72,
                                );
                            }
                        }
                        BlockShape::SlabBottom => {
                            let mut mask = 0x01u8; // top always visible
                            if wy > 0 && !table.is_opaque_occluder(get_local(&cols, ilx, wy - 1, ilz)) {
                                mask |= 2;
                            }
                            if !table.is_opaque_occluder(get_local(&cols, ilx, wy, ilz + 1)) {
                                mask |= 4;
                            }
                            if !table.is_opaque_occluder(get_local(&cols, ilx, wy, ilz - 1)) {
                                mask |= 8;
                            }
                            if !table.is_opaque_occluder(get_local(&cols, ilx + 1, wy, ilz)) {
                                mask |= 16;
                            }
                            if !table.is_opaque_occluder(get_local(&cols, ilx - 1, wy, ilz)) {
                                mask |= 32;
                            }
                            emit_box_masked(
                                &mut result.opaque,
                                fx, fy, fz, fx + 1.0, fy + 0.5, fz + 1.0,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                mask,
                            );
                        }
                        BlockShape::SlabTop => {
                            let mut mask = 0x02u8; // bottom always visible
                            if !table.is_opaque_occluder(get_local(&cols, ilx, wy + 1, ilz)) {
                                mask |= 1;
                            }
                            if !table.is_opaque_occluder(get_local(&cols, ilx, wy, ilz + 1)) {
                                mask |= 4;
                            }
                            if !table.is_opaque_occluder(get_local(&cols, ilx, wy, ilz - 1)) {
                                mask |= 8;
                            }
                            if !table.is_opaque_occluder(get_local(&cols, ilx + 1, wy, ilz)) {
                                mask |= 16;
                            }
                            if !table.is_opaque_occluder(get_local(&cols, ilx - 1, wy, ilz)) {
                                mask |= 32;
                            }
                            emit_box_masked(
                                &mut result.opaque,
                                fx, fy + 0.5, fz, fx + 1.0, fy + 1.0, fz + 1.0,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                mask,
                            );
                        }
                        BlockShape::Stairs => {
                            let meta = (state & 0x0f) as u8;
                            let facing = meta & 3; // 0=+X, 1=-X, 2=+Z, 3=-Z
                            let upside_down = (meta & 4) != 0;
                            let (base_y0, base_y1, step_y0, step_y1) = if upside_down {
                                (fy + 0.5, fy + 1.0, fy, fy + 0.5)
                            } else {
                                (fy, fy + 0.5, fy + 0.5, fy + 1.0)
                            };
                            let mut ext_mask = 0x3fu8;
                            if wy == 0 || table.is_opaque_occluder(get_local(&cols, ilx, wy - 1, ilz)) {
                                ext_mask &= !2;
                            }
                            if table.is_opaque_occluder(get_local(&cols, ilx, wy + 1, ilz)) {
                                ext_mask &= !1;
                            }
                            if table.is_opaque_occluder(get_local(&cols, ilx, wy, ilz + 1)) {
                                ext_mask &= !4;
                            }
                            if table.is_opaque_occluder(get_local(&cols, ilx, wy, ilz - 1)) {
                                ext_mask &= !8;
                            }
                            if table.is_opaque_occluder(get_local(&cols, ilx + 1, wy, ilz)) {
                                ext_mask &= !16;
                            }
                            if table.is_opaque_occluder(get_local(&cols, ilx - 1, wy, ilz)) {
                                ext_mask &= !32;
                            }
                            let base_mask = if upside_down { ext_mask | 2 } else { ext_mask | 1 };
                            emit_box_masked(
                                &mut result.opaque,
                                fx, base_y0, fz, fx + 1.0, base_y1, fz + 1.0,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                base_mask,
                            );
                            let (sx0, sx1, sz0, sz1, step_face_drop) = match facing {
                                0 => (fx + 0.5, fx + 1.0, fz, fz + 1.0, 0u8), // +X high step
                                1 => (fx, fx + 0.5, fz, fz + 1.0, 0u8),       // -X high step
                                2 => (fx, fx + 1.0, fz + 0.5, fz + 1.0, 0u8), // +Z high step
                                _ => (fx, fx + 1.0, fz, fz + 0.5, 0u8),       // -Z high step
                            };
                            // Omit internal seam face shared with the base slab.
                            let step_mask = (ext_mask & !step_face_drop) & if upside_down { !1 } else { !2 };
                            emit_box_masked(
                                &mut result.opaque,
                                sx0, step_y0, sz0, sx1, step_y1, sz1,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                step_mask,
                            );
                        }
                        BlockShape::Pane => {
                            let connects = |dx: i32, dz: i32| -> bool {
                                let ns = get_local(&cols, ilx + dx, wy, ilz + dz);
                                if ns == 0 {
                                    return false;
                                }
                                let nshape = table.get(ns).shape;
                                matches!(nshape, BlockShape::Solid | BlockShape::Pane | BlockShape::Translucent)
                            };
                            let conn_n = connects(0, -1);
                            let conn_s = connects(0, 1);
                            let conn_w = connects(-1, 0);
                            let conn_e = connects(1, 0);
                            // Cull top/bottom caps when stacked with another pane or solid block.
                            let mut cap_mask = 0x3cu8; // sides only
                            let above = get_local(&cols, ilx, wy + 1, ilz);
                            if above == 0 || !matches!(table.get(above).shape, BlockShape::Solid | BlockShape::Pane) {
                                cap_mask |= 1;
                            }
                            let below = get_local(&cols, ilx, wy - 1, ilz);
                            if wy > 0 && (below == 0 || !matches!(table.get(below).shape, BlockShape::Solid | BlockShape::Pane)) {
                                cap_mask |= 2;
                            }
                            // Center / X-axis strip (non-overlapping with Z arms to prevent Z-fighting & cut verts).
                            let x0 = if conn_w { fx } else { fx + 0.4375 };
                            let x1 = if conn_e { fx + 1.0 } else { fx + 0.5625 };
                            let mut x_mask = cap_mask;
                            if conn_e { x_mask &= !16; }
                            if conn_w { x_mask &= !32; }
                            emit_box_masked(
                                &mut result.translucent,
                                x0, fy, fz + 0.4375, x1, fy + 1.0, fz + 0.5625,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                x_mask,
                            );
                            if conn_n {
                                emit_box_masked(
                                    &mut result.translucent,
                                    fx + 0.4375, fy, fz, fx + 0.5625, fy + 1.0, fz + 0.4375,
                                    vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                    cap_mask & !(4 | 8),
                                );
                            }
                            if conn_s {
                                emit_box_masked(
                                    &mut result.translucent,
                                    fx + 0.4375, fy, fz + 0.5625, fx + 0.5625, fy + 1.0, fz + 1.0,
                                    vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                    cap_mask & !(4 | 8),
                                );
                            }
                        }
                        BlockShape::Chest => {
                            emit_box(
                                &mut result.opaque,
                                fx + 0.0625, fy, fz + 0.0625, fx + 0.9375, fy + 0.875, fz + 0.9375,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                            );
                        }
                        BlockShape::Bed => {
                            emit_box(
                                &mut result.opaque,
                                fx, fy, fz, fx + 1.0, fy + 0.5625, fz + 1.0,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                            );
                        }
                        BlockShape::Carpet => {
                            let mask = if wy > 0 && table.is_opaque_occluder(get_local(&cols, ilx, wy - 1, ilz)) {
                                0x3d
                            } else {
                                0x3f
                            };
                            emit_box_masked(
                                &mut result.opaque,
                                fx, fy, fz, fx + 1.0, fy + 0.0625, fz + 1.0,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                mask,
                            );
                        }
                        BlockShape::Fence => {
                            // Center post
                            emit_box_masked(
                                &mut result.opaque,
                                fx + 0.375, fy, fz + 0.375, fx + 0.625, fy + 1.0, fz + 0.625,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                0x3d, // bottom face rarely seen on fence posts
                            );
                            let connects = |dx: i32, dz: i32| -> bool {
                                let ns = get_local(&cols, ilx + dx, wy, ilz + dz);
                                if ns == 0 {
                                    return false;
                                }
                                let nshape = table.get(ns).shape;
                                matches!(nshape, BlockShape::Solid | BlockShape::Fence)
                            };
                            let ce = connects(1, 0);
                            let cw = connects(-1, 0);
                            let cs = connects(0, 1);
                            let cn = connects(0, -1);
                            // Single merged X-axis rail bar and Z-axis rail bar (keeps fence silhouettes crisp at 1/3 the verts).
                            if ce || cw {
                                let rx0 = if cw { fx } else { fx + 0.5 };
                                let rx1 = if ce { fx + 1.0 } else { fx + 0.5 };
                                emit_box_masked(
                                    &mut result.opaque,
                                    rx0, fy + 0.62, fz + 0.4375, rx1, fy + 0.84, fz + 0.5625,
                                    vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                    0x0f, // skip end caps buried in posts/walls
                                );
                            }
                            if cs || cn {
                                let rz0 = if cn { fz } else { fz + 0.5 };
                                let rz1 = if cs { fz + 1.0 } else { fz + 0.5 };
                                emit_box_masked(
                                    &mut result.opaque,
                                    fx + 0.4375, fy + 0.62, rz0, fx + 0.5625, fy + 0.84, rz1,
                                    vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                                    0x33, // skip end caps buried in posts/walls
                                );
                            }
                        }
                        BlockShape::Torch => {
                            emit_box(
                                &mut result.opaque,
                                fx + 0.4375, fy, fz + 0.4375, fx + 0.5625, fy + 0.625, fz + 0.5625,
                                vis.top_uv, vis.bot_uv, vis.side_uv, vis.top_rgb, vis.side_rgb,
                            );
                        }
                        BlockShape::Cross => {
                            let ones = [1.0; 4];
                            push_quad(
                                &mut result.opaque,
                                [
                                    [fx + 0.15, fy, fz + 0.15],
                                    [fx + 0.85, fy, fz + 0.85],
                                    [fx + 0.85, fy + 0.9, fz + 0.85],
                                    [fx + 0.15, fy + 0.9, fz + 0.15],
                                ],
                                [90, 0, -90],
                                vis.side_uv,
                                vis.side_rgb,
                                ones,
                                0.92,
                            );
                            push_quad(
                                &mut result.opaque,
                                [
                                    [fx + 0.85, fy, fz + 0.85],
                                    [fx + 0.15, fy, fz + 0.15],
                                    [fx + 0.15, fy + 0.9, fz + 0.15],
                                    [fx + 0.85, fy + 0.9, fz + 0.85],
                                ],
                                [-90, 0, 90],
                                vis.side_uv,
                                vis.side_rgb,
                                ones,
                                0.92,
                            );
                            push_quad(
                                &mut result.opaque,
                                [
                                    [fx + 0.15, fy, fz + 0.85],
                                    [fx + 0.85, fy, fz + 0.15],
                                    [fx + 0.85, fy + 0.9, fz + 0.15],
                                    [fx + 0.15, fy + 0.9, fz + 0.85],
                                ],
                                [90, 0, 90],
                                vis.side_uv,
                                vis.side_rgb,
                                ones,
                                0.86,
                            );
                            push_quad(
                                &mut result.opaque,
                                [
                                    [fx + 0.85, fy, fz + 0.15],
                                    [fx + 0.15, fy, fz + 0.85],
                                    [fx + 0.15, fy + 0.9, fz + 0.85],
                                    [fx + 0.85, fy + 0.9, fz + 0.15],
                                ],
                                [-90, 0, -90],
                                vis.side_uv,
                                vis.side_rgb,
                                ones,
                                0.86,
                            );
                        }
                        BlockShape::Solid | BlockShape::Air => {}
                    }
                }
            }
        }
    }

    result
}
