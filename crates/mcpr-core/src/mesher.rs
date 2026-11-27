//! Fast face-culled Minecraft 1.8.9 chunk mesher with 4-corner Ambient Occlusion,
//! directional face lighting, biome tinting, and texture atlas UVs.

use crate::blocks_p47::{lookup_block_visual, BlockShape, TextureAtlasIndex};
use crate::world::World;

#[derive(Default)]
pub struct MeshBuffers {
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub uvs: Vec<f32>,
    pub colors: Vec<f32>,
    pub indices: Vec<u32>,
}

pub struct ChunkMeshResult {
    pub opaque: MeshBuffers,
    pub translucent: MeshBuffers,
}

#[inline]
fn is_opaque_occluder(state: u16) -> bool {
    if state == 0 {
        return false;
    }
    lookup_block_visual(state).shape == BlockShape::Solid
}

#[inline]
fn ao_factor(side1: bool, side2: bool, corner: bool) -> f32 {
    if side1 && side2 {
        0.58
    } else {
        let occ = (side1 as u8) + (side2 as u8) + (corner as u8);
        match occ {
            0 => 1.0,
            1 => 0.85,
            2 => 0.71,
            _ => 0.58,
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn push_quad(
    buf: &mut MeshBuffers,
    verts: [[f32; 3]; 4],
    normal: [f32; 3],
    uv: [f32; 4], // [u0, v0, u1, v1]
    base_rgb: [f32; 3],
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
        let mult = shade * ao[i];
        buf.colors
            .extend_from_slice(&[base_rgb[0] * mult, base_rgb[1] * mult, base_rgb[2] * mult]);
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
    top_rgb: [f32; 3],
    side_rgb: [f32; 3],
) {
    let ones = [1.0, 1.0, 1.0, 1.0];
    // +Y top
    push_quad(
        buf,
        [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]],
        [0.0, 1.0, 0.0],
        top_uv,
        top_rgb,
        ones,
        1.0,
    );
    // -Y bottom
    push_quad(
        buf,
        [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
        [0.0, -1.0, 0.0],
        bot_uv,
        side_rgb,
        ones,
        0.56,
    );
    // +Z south
    push_quad(
        buf,
        [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
        [0.0, 0.0, 1.0],
        side_uv,
        side_rgb,
        ones,
        0.84,
    );
    // -Z north
    push_quad(
        buf,
        [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]],
        [0.0, 0.0, -1.0],
        side_uv,
        side_rgb,
        ones,
        0.84,
    );
    // +X east
    push_quad(
        buf,
        [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]],
        [1.0, 0.0, 0.0],
        side_uv,
        side_rgb,
        ones,
        0.72,
    );
    // -X west
    push_quad(
        buf,
        [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
        [-1.0, 0.0, 0.0],
        side_uv,
        side_rgb,
        ones,
        0.72,
    );
}

pub fn mesh_chunk(world: &World, cx: i32, cz: i32, atlas: &TextureAtlasIndex) -> ChunkMeshResult {
    let mut result = ChunkMeshResult {
        opaque: MeshBuffers::default(),
        translucent: MeshBuffers::default(),
    };
    let Some(col) = world.chunks.get(&(cx, cz)) else {
        return result;
    };
    let base_wx = cx * 16;
    let base_wz = cz * 16;
    let white_uv = atlas.uv_for("__white__").unwrap_or([0.0, 0.0, 0.001, 0.001]);

    for sec in 0..16 {
        let Some(arr) = &col.sections[sec] else {
            continue;
        };
        let sec_y = (sec as i32) * 16;
        for ly in 0..16 {
            let wy = sec_y + ly as i32;
            let row_y = ly << 8;
            for lz in 0..16 {
                let wz = base_wz + lz as i32;
                let row_yz = row_y | (lz << 4);
                for lx in 0..16 {
                    let state = arr[row_yz | lx];
                    if state == 0 {
                        continue;
                    }
                    let vis = lookup_block_visual(state);
                    if vis.shape == BlockShape::Air {
                        continue;
                    }
                    let wx = base_wx + lx as i32;
                    let fx = wx as f32;
                    let fy = wy as f32;
                    let fz = wz as f32;

                    let (top_uv, top_rgb) = match atlas.uv_for(vis.top_tex) {
                        Some(uv) => (
                            uv,
                            [
                                vis.top_tint[0] as f32 / 255.0,
                                vis.top_tint[1] as f32 / 255.0,
                                vis.top_tint[2] as f32 / 255.0,
                            ],
                        ),
                        None => (
                            white_uv,
                            [
                                vis.fallback_rgb[0] as f32 / 255.0,
                                vis.fallback_rgb[1] as f32 / 255.0,
                                vis.fallback_rgb[2] as f32 / 255.0,
                            ],
                        ),
                    };
                    let (bot_uv, _) = match atlas.uv_for(vis.bottom_tex) {
                        Some(uv) => (uv, ()),
                        None => (white_uv, ()),
                    };
                    let (side_uv, side_rgb) = match atlas.uv_for(vis.side_tex) {
                        Some(uv) => (
                            uv,
                            [
                                vis.side_tint[0] as f32 / 255.0,
                                vis.side_tint[1] as f32 / 255.0,
                                vis.side_tint[2] as f32 / 255.0,
                            ],
                        ),
                        None => (
                            white_uv,
                            [
                                vis.fallback_rgb[0] as f32 / 255.0,
                                vis.fallback_rgb[1] as f32 / 255.0,
                                vis.fallback_rgb[2] as f32 / 255.0,
                            ],
                        ),
                    };

                    match vis.shape {
                        BlockShape::Solid | BlockShape::Translucent => {
                            let is_trans = vis.shape == BlockShape::Translucent;
                            let target = if is_trans {
                                &mut result.translucent
                            } else {
                                &mut result.opaque
                            };
                            let block_id = state >> 4;
                            let should_draw = |nx: i32, ny: i32, nz: i32| -> bool {
                                let nstate = world.get_block(nx, ny, nz);
                                if nstate == 0 {
                                    return true;
                                }
                                if is_trans {
                                    // Hide internal faces between identical translucent blocks (water/glass).
                                    if (nstate >> 4) == block_id {
                                        return false;
                                    }
                                    !is_opaque_occluder(nstate)
                                } else {
                                    !is_opaque_occluder(nstate)
                                }
                            };

                            // +Y Top face (with 4-corner AO)
                            if should_draw(wx, wy + 1, wz) {
                                let occ = |dx: i32, dz: i32| is_opaque_occluder(world.get_block(wx + dx, wy + 1, wz + dz));
                                let ao = if is_trans {
                                    [1.0; 4]
                                } else {
                                    [
                                        ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                                        ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                                        ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                        ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                                    ]
                                };
                                push_quad(
                                    target,
                                    [
                                        [fx, fy + 1.0, fz + 1.0],
                                        [fx + 1.0, fy + 1.0, fz + 1.0],
                                        [fx + 1.0, fy + 1.0, fz],
                                        [fx, fy + 1.0, fz],
                                    ],
                                    [0.0, 1.0, 0.0],
                                    top_uv,
                                    top_rgb,
                                    ao,
                                    1.0,
                                );
                            }
                            // -Y Bottom face
                            if should_draw(wx, wy - 1, wz) {
                                push_quad(
                                    target,
                                    [
                                        [fx, fy, fz],
                                        [fx + 1.0, fy, fz],
                                        [fx + 1.0, fy, fz + 1.0],
                                        [fx, fy, fz + 1.0],
                                    ],
                                    [0.0, -1.0, 0.0],
                                    bot_uv,
                                    side_rgb,
                                    [1.0; 4],
                                    0.56,
                                );
                            }
                            // +Z South face
                            if should_draw(wx, wy, wz + 1) {
                                let occ = |dx: i32, dy: i32| is_opaque_occluder(world.get_block(wx + dx, wy + dy, wz + 1));
                                let ao = if is_trans {
                                    [1.0; 4]
                                } else {
                                    [
                                        ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                                        ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                        ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                                        ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                                    ]
                                };
                                push_quad(
                                    target,
                                    [
                                        [fx, fy, fz + 1.0],
                                        [fx + 1.0, fy, fz + 1.0],
                                        [fx + 1.0, fy + 1.0, fz + 1.0],
                                        [fx, fy + 1.0, fz + 1.0],
                                    ],
                                    [0.0, 0.0, 1.0],
                                    side_uv,
                                    side_rgb,
                                    ao,
                                    0.84,
                                );
                            }
                            // -Z North face
                            if should_draw(wx, wy, wz - 1) {
                                let occ = |dx: i32, dy: i32| is_opaque_occluder(world.get_block(wx + dx, wy + dy, wz - 1));
                                let ao = if is_trans {
                                    [1.0; 4]
                                } else {
                                    [
                                        ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                        ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                                        ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                                        ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                                    ]
                                };
                                push_quad(
                                    target,
                                    [
                                        [fx + 1.0, fy, fz],
                                        [fx, fy, fz],
                                        [fx, fy + 1.0, fz],
                                        [fx + 1.0, fy + 1.0, fz],
                                    ],
                                    [0.0, 0.0, -1.0],
                                    side_uv,
                                    side_rgb,
                                    ao,
                                    0.84,
                                );
                            }
                            // +X East face
                            if should_draw(wx + 1, wy, wz) {
                                let occ = |dz: i32, dy: i32| is_opaque_occluder(world.get_block(wx + 1, wy + dy, wz + dz));
                                let ao = if is_trans {
                                    [1.0; 4]
                                } else {
                                    [
                                        ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                        ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                                        ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                                        ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                                    ]
                                };
                                push_quad(
                                    target,
                                    [
                                        [fx + 1.0, fy, fz + 1.0],
                                        [fx + 1.0, fy, fz],
                                        [fx + 1.0, fy + 1.0, fz],
                                        [fx + 1.0, fy + 1.0, fz + 1.0],
                                    ],
                                    [1.0, 0.0, 0.0],
                                    side_uv,
                                    side_rgb,
                                    ao,
                                    0.72,
                                );
                            }
                            // -X West face
                            if should_draw(wx - 1, wy, wz) {
                                let occ = |dz: i32, dy: i32| is_opaque_occluder(world.get_block(wx - 1, wy + dy, wz + dz));
                                let ao = if is_trans {
                                    [1.0; 4]
                                } else {
                                    [
                                        ao_factor(occ(-1, 0), occ(0, -1), occ(-1, -1)),
                                        ao_factor(occ(1, 0), occ(0, -1), occ(1, -1)),
                                        ao_factor(occ(1, 0), occ(0, 1), occ(1, 1)),
                                        ao_factor(occ(-1, 0), occ(0, 1), occ(-1, 1)),
                                    ]
                                };
                                push_quad(
                                    target,
                                    [
                                        [fx, fy, fz],
                                        [fx, fy, fz + 1.0],
                                        [fx, fy + 1.0, fz + 1.0],
                                        [fx, fy + 1.0, fz],
                                    ],
                                    [-1.0, 0.0, 0.0],
                                    side_uv,
                                    side_rgb,
                                    ao,
                                    0.72,
                                );
                            }
                        }
                        BlockShape::SlabBottom => {
                            emit_box(
                                &mut result.opaque,
                                fx, fy, fz, fx + 1.0, fy + 0.5, fz + 1.0,
                                top_uv, bot_uv, side_uv, top_rgb, side_rgb,
                            );
                        }
                        BlockShape::SlabTop => {
                            emit_box(
                                &mut result.opaque,
                                fx, fy + 0.5, fz, fx + 1.0, fy + 1.0, fz + 1.0,
                                top_uv, bot_uv, side_uv, top_rgb, side_rgb,
                            );
                        }
                        BlockShape::Bed => {
                            emit_box(
                                &mut result.opaque,
                                fx, fy, fz, fx + 1.0, fy + 0.5625, fz + 1.0,
                                top_uv, bot_uv, side_uv, top_rgb, side_rgb,
                            );
                        }
                        BlockShape::Carpet => {
                            emit_box(
                                &mut result.opaque,
                                fx, fy, fz, fx + 1.0, fy + 0.0625, fz + 1.0,
                                top_uv, bot_uv, side_uv, top_rgb, side_rgb,
                            );
                        }
                        BlockShape::Fence => {
                            emit_box(
                                &mut result.opaque,
                                fx + 0.375, fy, fz + 0.375, fx + 0.625, fy + 1.0, fz + 0.625,
                                top_uv, bot_uv, side_uv, top_rgb, side_rgb,
                            );
                        }
                        BlockShape::Torch => {
                            emit_box(
                                &mut result.opaque,
                                fx + 0.4375, fy, fz + 0.4375, fx + 0.5625, fy + 0.625, fz + 0.5625,
                                top_uv, bot_uv, side_uv, top_rgb, side_rgb,
                            );
                        }
                        BlockShape::Cross => {
                            let ones = [1.0; 4];
                            // Diagonal 1 (both sides)
                            push_quad(
                                &mut result.opaque,
                                [
                                    [fx + 0.15, fy, fz + 0.15],
                                    [fx + 0.85, fy, fz + 0.85],
                                    [fx + 0.85, fy + 0.9, fz + 0.85],
                                    [fx + 0.15, fy + 0.9, fz + 0.15],
                                ],
                                [0.7, 0.0, -0.7],
                                side_uv,
                                side_rgb,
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
                                [-0.7, 0.0, 0.7],
                                side_uv,
                                side_rgb,
                                ones,
                                0.92,
                            );
                            // Diagonal 2 (both sides)
                            push_quad(
                                &mut result.opaque,
                                [
                                    [fx + 0.15, fy, fz + 0.85],
                                    [fx + 0.85, fy, fz + 0.15],
                                    [fx + 0.85, fy + 0.9, fz + 0.15],
                                    [fx + 0.15, fy + 0.9, fz + 0.85],
                                ],
                                [0.7, 0.0, 0.7],
                                side_uv,
                                side_rgb,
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
                                [-0.7, 0.0, -0.7],
                                side_uv,
                                side_rgb,
                                ones,
                                0.86,
                            );
                        }
                        BlockShape::Air => {}
                    }
                }
            }
        }
    }

    result
}
