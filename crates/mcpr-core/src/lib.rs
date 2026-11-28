//! `mcpr-core`: Rust/WASM engine for streaming `.mcpr` decoding, instant
//! keyframe seeking, 1.8.9 PvP state tracking, and face-culled AO chunk meshing.

pub mod annotations;
pub mod blocks_p47;
pub mod mesher;
pub mod timeline;
pub mod varint;
pub mod world;
pub mod zip_stream;

use js_sys::{Float32Array, Int8Array, Object, Reflect, Uint16Array, Uint32Array, Uint8Array};
use wasm_bindgen::prelude::*;

use crate::blocks_p47::{BlockVisualTable, TextureAtlasIndex};
use crate::mesher::{mesh_chunk_fast, MeshBuffers};
use crate::timeline::TimelineEngine;
use crate::zip_stream::parse_mcpr_archive;

#[wasm_bindgen]
pub struct McprEngine {
    timeline: Option<TimelineEngine>,
    visual_table: BlockVisualTable,
}

#[wasm_bindgen]
impl McprEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        let atlas = TextureAtlasIndex::empty();
        Self {
            timeline: None,
            visual_table: BlockVisualTable::from_atlas(&atlas),
        }
    }

    /// Configures the block texture atlas lookup (`{ "stone": 0, ... }`) built on the JS side.
    pub fn set_texture_atlas(&mut self, tile_map_json: &str, cols: u32, rows: u32) {
        let atlas = TextureAtlasIndex::from_json(tile_map_json, cols, rows);
        self.visual_table = BlockVisualTable::from_atlas(&atlas);
        // Mark all currently loaded chunks dirty so they re-mesh with crisp texture UVs.
        if let Some(tl) = self.timeline.as_mut() {
            let keys: Vec<(i32, i32)> = tl.world.chunks.keys().copied().collect();
            for k in keys {
                tl.world.dirty_chunks.insert(k);
            }
        }
    }

    /// Loads and indexes an entire `.mcpr` ZIP buffer. Returns JSON `LoadSummary`.
    pub fn load_mcpr(&mut self, zip_bytes: &[u8], player_hint: &str) -> Result<String, JsValue> {
        let store = parse_mcpr_archive(zip_bytes).map_err(|e| JsValue::from_str(&e))?;
        let (tl, summary) = TimelineEngine::from_store(store, player_hint);
        self.timeline = Some(tl);
        serde_json::to_string(&summary).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Returns JSON `FrameSnapshotView` for the current engine state without re-seeking.
    pub fn current_frame(&mut self) -> Result<String, JsValue> {
        let tl = self
            .timeline
            .as_mut()
            .ok_or_else(|| JsValue::from_str("No replay loaded"))?;
        let view = tl.build_frame_view();
        serde_json::to_string(&view).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Advances playback smoothly to `target_ms`. Returns JSON `FrameSnapshotView`.
    pub fn advance(&mut self, target_ms: u32) -> Result<String, JsValue> {
        let tl = self
            .timeline
            .as_mut()
            .ok_or_else(|| JsValue::from_str("No replay loaded"))?;
        let view = tl.advance_to(target_ms);
        serde_json::to_string(&view).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Seeks immediately (forward or backward via keyframes) to `target_ms`.
    pub fn seek(&mut self, target_ms: u32) -> Result<String, JsValue> {
        let tl = self
            .timeline
            .as_mut()
            .ok_or_else(|| JsValue::from_str("No replay loaded"))?;
        let view = tl.seek_to(target_ms);
        serde_json::to_string(&view).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Steps by `delta_ticks` (1 Minecraft tick = 50ms) for frame-by-frame PvP review.
    pub fn step_tick(&mut self, delta_ticks: i32) -> Result<String, JsValue> {
        let tl = self
            .timeline
            .as_mut()
            .ok_or_else(|| JsValue::from_str("No replay loaded"))?;
        let next = (tl.current_ms as i64 + (delta_ticks as i64) * 50)
            .clamp(0, tl.store.duration_ms as i64) as u32;
        let view = tl.seek_to(next);
        serde_json::to_string(&view).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Returns the full indexed chat log JSON for the replay.
    pub fn get_chat_log(&self) -> Result<String, JsValue> {
        let tl = self
            .timeline
            .as_ref()
            .ok_or_else(|| JsValue::from_str("No replay loaded"))?;
        serde_json::to_string(tl.all_chat_log()).map_err(|e| JsValue::from_str(&e.to_string()))
    }

    /// Meshes one chunk `(cx, cz)` and returns JS typed arrays `{ opaque, translucent }`
    /// ready for zero-copy `postMessage` transfer to Three.js.
    pub fn mesh_chunk(&self, cx: i32, cz: i32) -> Result<JsValue, JsValue> {
        let tl = self
            .timeline
            .as_ref()
            .ok_or_else(|| JsValue::from_str("No replay loaded"))?;
        let res = mesh_chunk_fast(&tl.world, cx, cz, &self.visual_table);
        let root = Object::new();
        Reflect::set(&root, &JsValue::from_str("opaque"), &mesh_buffers_to_js(&res.opaque))?;
        Reflect::set(
            &root,
            &JsValue::from_str("translucent"),
            &mesh_buffers_to_js(&res.translucent),
        )?;
        Ok(root.into())
    }
}

impl Default for McprEngine {
    fn default() -> Self {
        Self::new()
    }
}

fn mesh_buffers_to_js(buf: &MeshBuffers) -> Object {
    let obj = Object::new();
    let _ = Reflect::set(
        &obj,
        &JsValue::from_str("positions"),
        &Float32Array::from(buf.positions.as_slice()),
    );
    let _ = Reflect::set(
        &obj,
        &JsValue::from_str("normals"),
        &Int8Array::from(buf.normals.as_slice()),
    );
    let _ = Reflect::set(
        &obj,
        &JsValue::from_str("uvs"),
        &Float32Array::from(buf.uvs.as_slice()),
    );
    let _ = Reflect::set(
        &obj,
        &JsValue::from_str("colors"),
        &Uint8Array::from(buf.colors.as_slice()),
    );
    let vert_count = buf.positions.len() / 3;
    if vert_count <= 65_535 {
        let idx16: Vec<u16> = buf.indices.iter().map(|&i| i as u16).collect();
        let _ = Reflect::set(
            &obj,
            &JsValue::from_str("indices"),
            &Uint16Array::from(idx16.as_slice()),
        );
    } else {
        let _ = Reflect::set(
            &obj,
            &JsValue::from_str("indices"),
            &Uint32Array::from(buf.indices.as_slice()),
        );
    }
    obj
}

#[cfg(test)]
mod tests {
    use super::annotations::{match_player_kill_highlight, normalize_room};
    use super::blocks_p47::TextureAtlasIndex;
    use super::mesher::mesh_chunk;
    use super::world::World;

    #[test]
    fn normalizes_hypixel_rooms() {
        assert_eq!(
            normalize_room("mini200F"),
            Some(("mini:200f".into(), "mini200F".into(), Some("m200F".into())))
        );
        assert_eq!(
            normalize_room("m247a"),
            Some(("mini:247a".into(), "mini247A".into(), Some("m247A".into())))
        );
    }

    #[test]
    fn matches_kill_highlights_without_false_positives() {
        let hit = match_player_kill_highlight("lefoufurieux_x was knocked into the void by cdFrostabu. FINAL KILL!", "cdFrostabu", 146_000)
            .expect("should match");
        assert_eq!(hit.victim, "lefoufurieux_x");
        assert!(hit.final_kill);

        assert!(match_player_kill_highlight("cdFrostabu was killed by xPitrisben_.", "cdFrostabu", 180_000).is_none());
        assert!(match_player_kill_highlight("BED DESTRUCTION > White Bed was destroyed by cdFrostabu!", "cdFrostabu", 163_000).is_none());
    }

    #[test]
    fn meshes_adjacent_solid_blocks_with_face_culling() {
        let mut world = World::new();
        // Place two adjacent stone blocks (id=1, meta=0 -> state=16).
        world.set_block(0, 64, 0, 16);
        world.set_block(1, 64, 0, 16);
        let atlas = TextureAtlasIndex::empty();
        let mesh = mesh_chunk(&world, 0, 0, &atlas);
        // 2 cubes share 2 internal faces -> 10 visible faces -> 40 vertices, 60 indices.
        assert_eq!(mesh.opaque.positions.len(), 40 * 3);
        assert_eq!(mesh.opaque.indices.len(), 60);
    }

    #[test]
    fn end_to_end_mcpr_parse_seek_and_pvp_state() {
        use crate::timeline::TimelineEngine;
        use crate::zip_stream::parse_mcpr_archive;
        use flate2::write::DeflateEncoder;
        use flate2::Compression;
        use std::io::Write;

        fn push_varint(buf: &mut Vec<u8>, mut val: i32) {
            let mut u = val as u32;
            loop {
                let mut byte = (u & 0x7f) as u8;
                u >>= 7;
                if u != 0 {
                    byte |= 0x80;
                }
                buf.push(byte);
                if u == 0 {
                    break;
                }
            }
            let _ = &mut val;
        }

        fn push_mc_string(buf: &mut Vec<u8>, s: &str) {
            push_varint(buf, s.len() as i32);
            buf.extend_from_slice(s.as_bytes());
        }

        fn push_record(tmcpr: &mut Vec<u8>, ts_ms: u32, pkt_id: i32, payload: &[u8]) {
            let mut pkt = Vec::new();
            push_varint(&mut pkt, pkt_id);
            pkt.extend_from_slice(payload);
            tmcpr.extend_from_slice(&ts_ms.to_be_bytes());
            tmcpr.extend_from_slice(&(pkt.len() as u32).to_be_bytes());
            tmcpr.extend_from_slice(&pkt);
        }

        // Build synthetic 1.8.9 recording.tmcpr covering:
        // JoinGame, PlayerPosLook, SetSlot (self diamond chestplate), SpawnPlayer (opponent),
        // Chat (room ID + kill highlight), and a 2nd keyframe after 12s.
        let mut tmcpr = Vec::new();

        // 0ms: JoinGame (0x01) self_entity_id=7
        let mut p_join = Vec::new();
        p_join.extend_from_slice(&7i32.to_be_bytes());
        p_join.push(0); // gamemode
        p_join.push(0); // dimension
        p_join.push(1); // difficulty
        p_join.push(20); // max players
        push_mc_string(&mut p_join, "default");
        p_join.push(0); // reduced debug
        push_record(&mut tmcpr, 0, 0x01, &p_join);

        // 50ms: PlayerPositionAndLook (0x08) self at (10.5, 65.0, -4.5)
        let mut p_pos = Vec::new();
        p_pos.extend_from_slice(&10.5f64.to_be_bytes());
        p_pos.extend_from_slice(&65.0f64.to_be_bytes());
        p_pos.extend_from_slice(&(-4.5f64).to_be_bytes());
        p_pos.extend_from_slice(&90.0f32.to_be_bytes());
        p_pos.extend_from_slice(&12.0f32.to_be_bytes());
        p_pos.push(0); // absolute flags
        push_record(&mut tmcpr, 50, 0x08, &p_pos);

        // 100ms: SetSlot (0x2f) window=0, slot=6 (chestplate), item=311 (diamond chestplate), count=1, dmg=0, nbt=0
        let mut p_slot = Vec::new();
        p_slot.push(0u8); // window 0
        p_slot.extend_from_slice(&6i16.to_be_bytes());
        p_slot.extend_from_slice(&311i16.to_be_bytes());
        p_slot.push(1u8);
        p_slot.extend_from_slice(&0i16.to_be_bytes());
        p_slot.push(0u8); // TAG_End
        push_record(&mut tmcpr, 100, 0x2f, &p_slot);

        // 200ms: BlockChange (0x23) at (10, 64, -5) stone (16)
        let mut p_blk = Vec::new();
        let pos_packed: u64 = (((10i64 & 0x3ffffff) as u64) << 38)
            | (((64i64 & 0xfff) as u64) << 26)
            | ((-5i64 & 0x3ffffff) as u64);
        p_blk.extend_from_slice(&pos_packed.to_be_bytes());
        push_varint(&mut p_blk, 16);
        push_record(&mut tmcpr, 200, 0x23, &p_blk);

        // 300ms: Chat (0x02) room ID
        let mut p_room = Vec::new();
        push_mc_string(&mut p_room, r#"{"text":"Sending you to mini200F!"}"#);
        p_room.push(0);
        push_record(&mut tmcpr, 300, 0x02, &p_room);

        // 12500ms: Chat (0x02) kill highlight after keyframe boundary (>10s)
        let mut p_kill = Vec::new();
        push_mc_string(
            &mut p_kill,
            r#"{"text":"EnemyPlayer was killed by cdFrostabu. FINAL KILL!"}"#,
        );
        p_kill.push(0);
        push_record(&mut tmcpr, 12_500, 0x02, &p_kill);

        // 14000ms: Move self to (20.0, 65.0, 0.0)
        let mut p_pos2 = Vec::new();
        p_pos2.extend_from_slice(&20.0f64.to_be_bytes());
        p_pos2.extend_from_slice(&65.0f64.to_be_bytes());
        p_pos2.extend_from_slice(&0.0f64.to_be_bytes());
        p_pos2.extend_from_slice(&0.0f32.to_be_bytes());
        p_pos2.extend_from_slice(&0.0f32.to_be_bytes());
        p_pos2.push(0);
        push_record(&mut tmcpr, 14_000, 0x08, &p_pos2);

        // Wrap metaData.json + compressed recording.tmcpr into a valid ZIP archive.
        fn build_zip(files: &[(&str, &[u8], bool)]) -> Vec<u8> {
            let mut zip = Vec::new();
            let mut cd = Vec::new();
            for (name, data, compress) in files {
                let offset = zip.len() as u32;
                let (method, body) = if *compress {
                    let mut enc = DeflateEncoder::new(Vec::new(), Compression::fast());
                    enc.write_all(data).unwrap();
                    (8u16, enc.finish().unwrap())
                } else {
                    (0u16, data.to_vec())
                };
                // Local file header
                zip.extend_from_slice(&0x04034b50u32.to_le_bytes());
                zip.extend_from_slice(&20u16.to_le_bytes());
                zip.extend_from_slice(&0u16.to_le_bytes());
                zip.extend_from_slice(&method.to_le_bytes());
                zip.extend_from_slice(&0u32.to_le_bytes());
                zip.extend_from_slice(&0u32.to_le_bytes());
                zip.extend_from_slice(&(body.len() as u32).to_le_bytes());
                zip.extend_from_slice(&(data.len() as u32).to_le_bytes());
                zip.extend_from_slice(&(name.len() as u16).to_le_bytes());
                zip.extend_from_slice(&0u16.to_le_bytes());
                zip.extend_from_slice(name.as_bytes());
                zip.extend_from_slice(&body);

                // Central directory header
                cd.extend_from_slice(&0x02014b50u32.to_le_bytes());
                cd.extend_from_slice(&20u16.to_le_bytes());
                cd.extend_from_slice(&20u16.to_le_bytes());
                cd.extend_from_slice(&0u16.to_le_bytes());
                cd.extend_from_slice(&method.to_le_bytes());
                cd.extend_from_slice(&0u32.to_le_bytes());
                cd.extend_from_slice(&0u32.to_le_bytes());
                cd.extend_from_slice(&(body.len() as u32).to_le_bytes());
                cd.extend_from_slice(&(data.len() as u32).to_le_bytes());
                cd.extend_from_slice(&(name.len() as u16).to_le_bytes());
                cd.extend_from_slice(&0u16.to_le_bytes());
                cd.extend_from_slice(&0u16.to_le_bytes());
                cd.extend_from_slice(&0u16.to_le_bytes());
                cd.extend_from_slice(&0u16.to_le_bytes());
                cd.extend_from_slice(&0u32.to_le_bytes());
                cd.extend_from_slice(&offset.to_le_bytes());
                cd.extend_from_slice(name.as_bytes());
            }
            let cd_offset = zip.len() as u32;
            zip.extend_from_slice(&cd);
            // EOCD
            zip.extend_from_slice(&0x06054b50u32.to_le_bytes());
            zip.extend_from_slice(&0u16.to_le_bytes());
            zip.extend_from_slice(&0u16.to_le_bytes());
            zip.extend_from_slice(&(files.len() as u16).to_le_bytes());
            zip.extend_from_slice(&(files.len() as u16).to_le_bytes());
            zip.extend_from_slice(&(cd.len() as u32).to_le_bytes());
            zip.extend_from_slice(&cd_offset.to_le_bytes());
            zip.extend_from_slice(&0u16.to_le_bytes());
            zip
        }

        let meta = br#"{"duration":14000,"protocol":47,"mcversion":"1.8.9","selfId":7}"#;
        let zip_bytes = build_zip(&[
            ("metaData.json", meta, false),
            ("recording.tmcpr", &tmcpr, true),
        ]);

        let store = parse_mcpr_archive(&zip_bytes).expect("parse synthetic mcpr");
        let (mut engine, summary) = TimelineEngine::from_store(store, "cdFrostabu");

        assert_eq!(summary.duration_ms, 14_000);
        assert_eq!(summary.protocol, 47);
        assert_eq!(summary.rooms.len(), 1);
        assert_eq!(summary.rooms[0].id, "mini200F");
        assert_eq!(summary.highlights.len(), 1);
        assert_eq!(summary.highlights[0].victim, "EnemyPlayer");
        assert!(summary.highlights[0].final_kill);
        assert!(summary.keyframe_count >= 2);

        // Seek forward to 14s (self_armor: [0]=boots, [1]=legs, [2]=chest, [3]=helmet)
        let f_end = engine.seek_to(14_000);
        assert!((f_end.self_pos[0] - 20.0).abs() < 0.01);
        assert_eq!(f_end.self_armor[2].as_ref().map(|s| s.item_id), Some(311));

        // Seek backward across keyframe boundary to 500ms
        let f_early = engine.seek_to(500);
        assert!((f_early.self_pos[0] - 10.5).abs() < 0.01);
        assert_eq!(f_early.chat.len(), 1);

        // Same-world backward seek with NO block changes between 500ms and 400ms -> 0 dirty chunks!
        let f_back_clean = engine.seek_to(400);
        assert_eq!(f_back_clean.dirty_chunks.len(), 0);
        assert_eq!(engine.world.get_block(10, 64, -5), 16);

        // Same-world backward seek ACROSS the 200ms BlockChange -> rolls back only the affected chunk!
        let f_back_before_blk = engine.seek_to(150);
        assert_eq!(engine.world.get_block(10, 64, -5), 0);
        assert!(!f_back_before_blk.removed_chunks.is_empty() || !f_back_before_blk.dirty_chunks.is_empty());
    }
}
