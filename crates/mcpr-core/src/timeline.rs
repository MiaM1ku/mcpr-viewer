//! Minecraft 1.8.9 (p47) replay timeline engine with periodic keyframes for
//! instant random-access seeking (forward and backward) and PvP telemetry.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use crate::annotations::{
    collect_rooms_from_plain, flatten_json_chat, match_player_kill_highlight, strip_mc_formatting,
    HighlightMarker, RoomMarker,
};
use crate::varint::{format_uuid, parse_uuid_str, ItemSlot, Reader};
use crate::world::World;
use crate::zip_stream::{PacketStore, PID_COMPACT_CHUNK};

const KEYFRAME_INTERVAL_MS: u32 = 10_000;
const MAX_CHAT_HISTORY: usize = 80;

#[inline]
fn is_world_packet(pid: u8) -> bool {
    matches!(pid, PID_COMPACT_CHUNK | 0x21 | 0x22 | 0x23 | 0x26 | 0x27)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerProfile {
    pub uuid: String,
    pub name: String,
    pub skin_url: Option<String>,
    pub gamemode: i32,
    pub ping: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntityKind {
    Player,
    Mob,
    Projectile,
    Item,
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityState {
    pub id: i32,
    pub kind: EntityKind,
    pub subtype: u8,
    pub uuid: Option<String>,
    pub name: String,
    pub skin_url: Option<String>,
    pub is_self: bool,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub yaw: f32,
    pub head_yaw: f32,
    pub pitch: f32,
    pub sneaking: bool,
    pub sprinting: bool,
    pub on_fire: bool,
    pub invisible: bool,
    /// Timestamp (ms) of the last arm swing animation.
    pub last_swing_ms: u32,
    /// Timestamp (ms) of the last hurt/damage flash.
    pub last_hurt_ms: u32,
    /// `[0]=held, [1]=boots, [2]=leggings, [3]=chestplate, [4]=helmet`.
    pub equipment: [Option<ItemSlot>; 5],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub ts_ms: u32,
    pub text: String,
    pub is_kill_highlight: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamInfo {
    pub prefix: String,
    pub suffix: String,
    pub members: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreboardState {
    pub sidebar_objective: Option<String>,
    pub titles: HashMap<String, String>,
    pub scores: HashMap<String, HashMap<String, i32>>,
    pub teams: HashMap<String, TeamInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreboardLineView {
    pub text: String,
    pub score: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreboardView {
    pub title: String,
    pub lines: Vec<ScoreboardLineView>,
}

impl ScoreboardState {
    pub fn render_sidebar(&self) -> Option<ScoreboardView> {
        let obj = self.sidebar_objective.as_ref()?;
        let title = self.titles.get(obj).cloned().unwrap_or_else(|| obj.clone());
        let map = self.scores.get(obj)?;
        let mut entries: Vec<(&String, &i32)> = map.iter().collect();
        entries.sort_by(|a, b| b.1.cmp(a.1).then_with(|| a.0.cmp(b.0)));

        let mut member_team: HashMap<&str, &TeamInfo> = HashMap::new();
        for team in self.teams.values() {
            for m in &team.members {
                member_team.insert(m.as_str(), team);
            }
        }

        let lines = entries
            .into_iter()
            .take(15)
            .map(|(entry, &score)| {
                let text = if let Some(t) = member_team.get(entry.as_str()) {
                    format!("{}{}{}", t.prefix, entry, t.suffix)
                } else {
                    entry.clone()
                };
                ScoreboardLineView { text, score }
            })
            .collect();
        Some(ScoreboardView { title, lines })
    }
}

#[derive(Clone)]
struct StateSnapshot {
    pkt_idx: usize,
    ts_ms: u32,
    world_reset_idx: usize,
    self_entity_id: i32,
    self_uuid: Option<String>,
    self_name: String,
    self_pos: [f64; 3],
    self_rot: [f32; 2],
    self_held_slot: usize,
    self_hotbar: [Option<ItemSlot>; 9],
    self_armor: [Option<ItemSlot>; 4],
    entities: HashMap<i32, EntityState>,
    scoreboard: ScoreboardState,
    chat: Vec<ChatMessage>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadSummary {
    pub duration_ms: u32,
    pub initial_ms: u32,
    pub protocol: i32,
    pub mc_version: String,
    pub player: String,
    pub self_entity_id: i32,
    pub total_packets: u32,
    pub kept_packets: usize,
    pub keyframe_count: usize,
    pub world_reset_count: usize,
    pub rooms: Vec<RoomMarker>,
    pub highlights: Vec<HighlightMarker>,
    pub initial_pos: [f64; 3],
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameSnapshotView {
    pub current_ms: u32,
    pub duration_ms: u32,
    pub self_entity_id: i32,
    pub self_name: String,
    pub self_pos: [f64; 3],
    pub self_rot: [f32; 2],
    pub self_held_slot: usize,
    pub self_hotbar: [Option<ItemSlot>; 9],
    pub self_armor: [Option<ItemSlot>; 4],
    pub entities: Vec<EntityState>,
    pub scoreboard: Option<ScoreboardView>,
    pub chat: Vec<ChatMessage>,
    pub dirty_chunks: Vec<[i32; 2]>,
    pub removed_chunks: Vec<[i32; 2]>,
    pub loaded_chunk_count: usize,
}

pub struct TimelineEngine {
    pub store: Arc<PacketStore>,
    pub world: World,
    pub current_idx: usize,
    pub current_ms: u32,
    pub current_world_reset_idx: usize,
    pub self_entity_id: i32,
    pub self_uuid: Option<String>,
    pub self_name: String,
    pub self_pos: [f64; 3],
    pub self_rot: [f32; 2],
    pub self_held_slot: usize,
    pub self_hotbar: [Option<ItemSlot>; 9],
    pub self_armor: [Option<ItemSlot>; 4],
    pub players: HashMap<String, PlayerProfile>,
    pub entities: HashMap<i32, EntityState>,
    pub scoreboard: ScoreboardState,
    pub chat: Vec<ChatMessage>,
    pub rooms: Vec<RoomMarker>,
    pub highlights: Vec<HighlightMarker>,
    keyframes: Vec<StateSnapshot>,
    world_resets: Vec<usize>,
    world_pkt_indices: Vec<usize>,
    all_chat: Vec<ChatMessage>,
}

impl TimelineEngine {
    pub fn from_store(store: PacketStore, player_hint: &str) -> (Self, LoadSummary) {
        let mut engine = Self {
            self_entity_id: store.metadata.self_id,
            self_uuid: None,
            self_name: if player_hint.trim().is_empty() {
                "Player".to_string()
            } else {
                player_hint.trim().to_string()
            },
            self_pos: [0.0, 64.0, 0.0],
            self_rot: [0.0, 0.0],
            self_held_slot: 0,
            self_hotbar: Default::default(),
            self_armor: Default::default(),
            players: HashMap::new(),
            entities: HashMap::new(),
            scoreboard: ScoreboardState::default(),
            chat: Vec::new(),
            rooms: Vec::new(),
            highlights: Vec::new(),
            keyframes: Vec::new(),
            world_resets: vec![0],
            world_pkt_indices: Vec::new(),
            all_chat: Vec::new(),
            world: World::new(),
            current_idx: 0,
            current_ms: 0,
            current_world_reset_idx: 0,
            store: Arc::new(store),
        };

        engine.prescan_and_index_keyframes();

        // Seek straight to the first JoinGame + initial chunk burst so the world appears immediately.
        let first_pos_ts = engine
            .store
            .entries
            .iter()
            .find(|e| e.pid == 0x08)
            .map(|e| e.ts_ms.saturating_add(100));
        let first_chunk_ts = engine
            .store
            .entries
            .iter()
            .find(|e| matches!(e.pid, PID_COMPACT_CHUNK | 0x21 | 0x26))
            .map(|e| e.ts_ms.saturating_add(250));
        let initial_target = match (first_pos_ts, first_chunk_ts) {
            (Some(p), Some(c)) => p.max(c),
            (Some(p), None) => p,
            (None, Some(c)) => c,
            (None, None) => 0,
        }
        .min(engine.store.duration_ms);
        engine.seek_internal(initial_target);

        let summary = LoadSummary {
            duration_ms: engine.store.duration_ms,
            initial_ms: engine.current_ms,
            protocol: if engine.store.metadata.protocol == 0 {
                47
            } else {
                engine.store.metadata.protocol
            },
            mc_version: if engine.store.metadata.mcversion.is_empty() {
                "1.8.9".into()
            } else {
                engine.store.metadata.mcversion.clone()
            },
            player: engine.self_name.clone(),
            self_entity_id: engine.self_entity_id,
            total_packets: engine.store.total_raw_packets,
            kept_packets: engine.store.entries.len(),
            keyframe_count: engine.keyframes.len(),
            world_reset_count: engine.world_resets.len(),
            rooms: engine.rooms.clone(),
            highlights: engine.highlights.clone(),
            initial_pos: engine.self_pos,
        };
        (engine, summary)
    }

    fn prescan_and_index_keyframes(&mut self) {
        let store = Arc::clone(&self.store);
        let mut rooms_map: HashMap<String, RoomMarker> = HashMap::new();
        let mut highlights: Vec<HighlightMarker> = Vec::new();
        let mut next_kf_ms: u32 = 0;
        let mut saw_join = false;
        let total = store.entries.len();

        for idx in 0..total {
            let (body, entry) = store.slice(idx);

            // Detect LoginSuccess at ts=0 to extract exact player name & UUID.
            if !saw_join && entry.pid == 0x02 && entry.ts_ms == 0 {
                let mut r = Reader::new(body);
                if let Some(uuid_str) = r.read_string() {
                    if let Some(parsed) = parse_uuid_str(uuid_str) {
                        self.self_uuid = Some(format_uuid(&parsed));
                    }
                    if let Some(name) = r.read_string() {
                        if !name.is_empty() {
                            self.self_name = name.to_string();
                        }
                    }
                }
                continue;
            }

            if entry.pid == 0x01 || entry.pid == 0x07 {
                saw_join = true;
                self.current_world_reset_idx = idx;
                if self.world_resets.last().copied() != Some(idx) {
                    self.world_resets.push(idx);
                }
            }

            if is_world_packet(entry.pid) {
                self.world_pkt_indices.push(idx);
            } else {
                self.apply_non_world_packet(
                    entry.pid,
                    entry.ts_ms,
                    body,
                    Some(&mut rooms_map),
                    Some(&mut highlights),
                    true,
                );
            }

            if entry.ts_ms >= next_kf_ms || entry.pid == 0x01 || entry.pid == 0x07 {
                let snap = StateSnapshot {
                    pkt_idx: idx + 1,
                    ts_ms: entry.ts_ms,
                    world_reset_idx: self.current_world_reset_idx,
                    self_entity_id: self.self_entity_id,
                    self_uuid: self.self_uuid.clone(),
                    self_name: self.self_name.clone(),
                    self_pos: self.self_pos,
                    self_rot: self.self_rot,
                    self_held_slot: self.self_held_slot,
                    self_hotbar: self.self_hotbar.clone(),
                    self_armor: self.self_armor.clone(),
                    entities: self.entities.clone(),
                    scoreboard: self.scoreboard.clone(),
                    chat: self.chat.clone(),
                };
                // Coalesce multiple back-to-back resets/snapshots at the exact same timestamp.
                if let Some(last) = self.keyframes.last_mut() {
                    if last.ts_ms == snap.ts_ms {
                        *last = snap;
                    } else {
                        self.keyframes.push(snap);
                    }
                } else {
                    self.keyframes.push(snap);
                }
                next_kf_ms = entry.ts_ms.saturating_add(KEYFRAME_INTERVAL_MS);
            }
        }

        let mut rooms_vec: Vec<RoomMarker> = rooms_map.into_values().collect();
        rooms_vec.sort_by_key(|r| r.first_ms);
        self.rooms = rooms_vec;
        highlights.sort_by_key(|h| h.ts_ms);
        self.highlights = highlights;
        self.world_pkt_indices.shrink_to_fit();
        self.keyframes.shrink_to_fit();

        // Reset live state before initial seek (keep `self.players` global profile cache!).
        self.reset_runtime_state();
    }

    fn reset_runtime_state(&mut self) {
        self.world.clear();
        self.current_idx = 0;
        self.current_ms = 0;
        self.current_world_reset_idx = 0;
        self.entities.clear();
        self.scoreboard = ScoreboardState::default();
        self.chat.clear();
        self.self_held_slot = 0;
        self.self_hotbar = Default::default();
        self.self_armor = Default::default();
    }

    pub fn advance_to(&mut self, target_ms: u32) -> FrameSnapshotView {
        let clamped = target_ms.min(self.store.duration_ms);
        if clamped < self.current_ms {
            self.seek_internal(clamped);
        } else {
            self.step_forward_until(clamped);
        }
        self.build_frame_view()
    }

    pub fn seek_to(&mut self, target_ms: u32) -> FrameSnapshotView {
        let clamped = target_ms.min(self.store.duration_ms);
        self.seek_internal(clamped);
        self.build_frame_view()
    }

    fn apply_world_packet(
        world: &mut World,
        pid: u8,
        body: &[u8],
        filter: Option<&HashSet<(i32, i32)>>,
    ) {
        match pid {
            PID_COMPACT_CHUNK => world.apply_compact_chunk(body, filter),
            0x21 => {
                if let Some(allowed) = filter {
                    let mut r = Reader::new(body);
                    if let (Some(cx), Some(cz)) = (r.read_i32(), r.read_i32()) {
                        if !allowed.contains(&(cx, cz)) {
                            return;
                        }
                    }
                }
                world.apply_chunk_data(body);
            }
            0x22 => world.apply_multi_block_change_filtered(body, filter),
            0x23 => world.apply_block_change_filtered(body, filter),
            0x26 => world.apply_map_chunk_bulk(body),
            0x27 => world.apply_explosion_filtered(body, filter),
            _ => {}
        }
    }

    fn seek_internal(&mut self, target_ms: u32) {
        let store = Arc::clone(&self.store);
        // Binary search latest keyframe with kf.ts_ms <= target_ms.
        let kf_pos = self.keyframes.partition_point(|kf| kf.ts_ms <= target_ms);
        if kf_pos == 0 {
            self.reset_runtime_state();
            self.step_forward_until(target_ms);
            return;
        }
        let kf = self.keyframes[kf_pos - 1].clone();
        let target_idx = store.entries.partition_point(|e| e.ts_ms <= target_ms);

        let same_world =
            kf.world_reset_idx == self.current_world_reset_idx && self.current_idx > 0;

        if same_world && target_ms >= self.current_ms {
            self.step_forward_until(target_ms);
            return;
        }

        if same_world && target_idx <= self.current_idx {
            // Backward seek inside the SAME world/round!
            // Inspect only world packets in [target_idx, self.current_idx) to see which chunks changed.
            let wp_lo = self.world_pkt_indices.partition_point(|&i| i < target_idx);
            let wp_hi = self
                .world_pkt_indices
                .partition_point(|&i| i < self.current_idx);

            if wp_lo == wp_hi {
                // Fast path: ZERO world-modifying packets between target_ms and current_ms!
                // Keep all loaded chunks intact on CPU & GPU (0 dirty chunks).
            } else {
                let mut affected = HashSet::new();
                for &pidx in &self.world_pkt_indices[wp_lo..wp_hi] {
                    let (body, e) = store.slice(pidx);
                    World::collect_affected_chunks(e.pid, body, &mut affected);
                }

                if affected.is_empty() {
                    // Nothing actually touched valid block coordinates.
                } else if affected.len() <= 48 {
                    // Incremental chunk rollback: clear & replay ONLY the affected chunks.
                    for &(cx, cz) in &affected {
                        if self.world.chunks.remove(&(cx, cz)).is_some() {
                            self.world.dirty_chunks.remove(&(cx, cz));
                            self.world.removed_chunks.insert((cx, cz));
                            for (dx, dz) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
                                if self.world.chunks.contains_key(&(cx + dx, cz + dz)) {
                                    self.world.dirty_chunks.insert((cx + dx, cz + dz));
                                }
                            }
                        }
                    }
                    let wp_start = self
                        .world_pkt_indices
                        .partition_point(|&i| i < kf.world_reset_idx);
                    for &pidx in &self.world_pkt_indices[wp_start..wp_lo] {
                        let (body, e) = store.slice(pidx);
                        Self::apply_world_packet(&mut self.world, e.pid, body, Some(&affected));
                    }
                } else {
                    // Many chunks changed -> rebuild world from round start via compact world index.
                    self.world.clear();
                    let wp_start = self
                        .world_pkt_indices
                        .partition_point(|&i| i < kf.world_reset_idx);
                    for &pidx in &self.world_pkt_indices[wp_start..wp_lo] {
                        let (body, e) = store.slice(pidx);
                        Self::apply_world_packet(&mut self.world, e.pid, body, None);
                    }
                }
            }
        } else {
            // Different world/round: rebuild chunk geometry cleanly from the round's reset boundary.
            self.world.clear();
            let wp_start = self
                .world_pkt_indices
                .partition_point(|&i| i < kf.world_reset_idx);
            let wp_end = self.world_pkt_indices.partition_point(|&i| i < target_idx);
            for &pidx in &self.world_pkt_indices[wp_start..wp_end] {
                let (body, e) = store.slice(pidx);
                Self::apply_world_packet(&mut self.world, e.pid, body, None);
            }
        }

        // Restore entity / HUD / player state from the nearest keyframe (<=10s behind target_ms),
        // then replay only the remaining non-world packets in that tiny 0..10s slice!
        self.current_world_reset_idx = kf.world_reset_idx;
        self.self_entity_id = kf.self_entity_id;
        self.self_uuid = kf.self_uuid;
        self.self_name = kf.self_name;
        self.self_pos = kf.self_pos;
        self.self_rot = kf.self_rot;
        self.self_held_slot = kf.self_held_slot;
        self.self_hotbar = kf.self_hotbar;
        self.self_armor = kf.self_armor;
        self.entities = kf.entities;
        self.scoreboard = kf.scoreboard;
        self.chat = kf.chat;

        let mut e_idx = kf.pkt_idx;
        while e_idx < target_idx {
            let (body, e) = store.slice(e_idx);
            if !is_world_packet(e.pid) {
                self.apply_non_world_packet(e.pid, e.ts_ms, body, None, None, false);
            }
            e_idx += 1;
        }
        self.current_idx = target_idx;
        self.current_ms = target_ms;
    }

    fn step_forward_until(&mut self, target_ms: u32) {
        let store = Arc::clone(&self.store);
        let total = store.entries.len();
        while self.current_idx < total {
            let (body, e) = store.slice(self.current_idx);
            if e.ts_ms > target_ms {
                break;
            }
            match e.pid {
                0x01 | 0x07 => {
                    self.world.clear();
                    self.current_world_reset_idx = self.current_idx;
                    self.apply_non_world_packet(e.pid, e.ts_ms, body, None, None, false);
                }
                pid if is_world_packet(pid) => {
                    Self::apply_world_packet(&mut self.world, pid, body, None);
                }
                _ => self.apply_non_world_packet(e.pid, e.ts_ms, body, None, None, false),
            }
            self.current_idx += 1;
        }
        self.current_ms = target_ms;
    }

    fn sync_self_equipment_to_entity(&mut self) {
        if self.self_entity_id < 0 {
            return;
        }
        if let Some(ent) = self.entities.get_mut(&self.self_entity_id) {
            ent.equipment[0] = self.self_hotbar[self.self_held_slot].clone();
            ent.equipment[1] = self.self_armor[0].clone();
            ent.equipment[2] = self.self_armor[1].clone();
            ent.equipment[3] = self.self_armor[2].clone();
            ent.equipment[4] = self.self_armor[3].clone();
        }
    }

    fn apply_non_world_packet(
        &mut self,
        pid: u8,
        ts_ms: u32,
        body: &[u8],
        mut rooms_map: Option<&mut HashMap<String, RoomMarker>>,
        mut highlights: Option<&mut Vec<HighlightMarker>>,
        record_all_chat: bool,
    ) {
        let mut r = Reader::new(body);
        match pid {
            0x01 => {
                // JoinGame
                if let Some(eid) = r.read_i32() {
                    self.self_entity_id = eid;
                }
                self.entities.clear();
                self.scoreboard = ScoreboardState::default();
                self.self_hotbar = Default::default();
                self.self_armor = Default::default();
            }
            0x07 => {
                // Respawn
                self.entities.clear();
                self.self_hotbar = Default::default();
                self.self_armor = Default::default();
            }
            0x08 => {
                // PlayerPositionAndLook
                if let (Some(x), Some(y), Some(z), Some(yaw), Some(pitch), Some(flags)) = (
                    r.read_f64(),
                    r.read_f64(),
                    r.read_f64(),
                    r.read_f32(),
                    r.read_f32(),
                    r.read_u8(),
                ) {
                    if x.is_finite() && y.is_finite() && z.is_finite() {
                        self.self_pos[0] = if (flags & 0x01) != 0 { self.self_pos[0] + x } else { x };
                        self.self_pos[1] = if (flags & 0x02) != 0 { self.self_pos[1] + y } else { y };
                        self.self_pos[2] = if (flags & 0x04) != 0 { self.self_pos[2] + z } else { z };
                        self.self_rot[0] = if (flags & 0x08) != 0 { self.self_rot[0] + yaw } else { yaw };
                        self.self_rot[1] = if (flags & 0x10) != 0 { self.self_rot[1] + pitch } else { pitch };
                    }
                }
            }
            0x09 => {
                // HeldItemChange
                if let Some(slot) = r.read_u8() {
                    if (slot as usize) < 9 {
                        self.self_held_slot = slot as usize;
                        self.sync_self_equipment_to_entity();
                    }
                }
            }
            0x2f => {
                // SetSlot
                if let (Some(win_id), Some(slot_idx), Some(slot)) = (r.read_i8(), r.read_i16(), r.read_slot_18()) {
                    if win_id == 0 {
                        match slot_idx {
                            5 => self.self_armor[3] = slot, // helmet
                            6 => self.self_armor[2] = slot, // chest
                            7 => self.self_armor[1] = slot, // legs
                            8 => self.self_armor[0] = slot, // boots
                            36..=44 => self.self_hotbar[(slot_idx - 36) as usize] = slot,
                            _ => {}
                        }
                        self.sync_self_equipment_to_entity();
                    }
                }
            }
            0x30 => {
                // WindowItems
                if let (Some(win_id), Some(count)) = (r.read_u8(), r.read_i16()) {
                    if win_id == 0 && count > 0 {
                        for idx in 0..count {
                            let Some(slot) = r.read_slot_18() else {
                                break;
                            };
                            match idx {
                                5 => self.self_armor[3] = slot,
                                6 => self.self_armor[2] = slot,
                                7 => self.self_armor[1] = slot,
                                8 => self.self_armor[0] = slot,
                                36..=44 => self.self_hotbar[(idx - 36) as usize] = slot,
                                _ => {}
                            }
                        }
                        self.sync_self_equipment_to_entity();
                    }
                }
            }
            0x04 => {
                // EntityEquipment
                if let (Some(eid), Some(slot_idx), Some(slot)) = (r.read_varint(), r.read_i16(), r.read_slot_18()) {
                    if (0..=4).contains(&slot_idx) {
                        if let Some(ent) = self.entities.get_mut(&eid) {
                            ent.equipment[slot_idx as usize] = slot;
                        }
                    }
                }
            }
            0x38 => {
                // PlayerInfo
                let (Some(action), Some(count)) = (r.read_varint(), r.read_varint()) else {
                    return;
                };
                if count <= 0 || count > 512 {
                    return;
                }
                for _ in 0..count {
                    let Some(uuid_bytes) = r.read_uuid_bytes() else {
                        break;
                    };
                    let uuid = format_uuid(&uuid_bytes);
                    match action {
                        0 => {
                            let Some(name) = r.read_string_lossy() else { break };
                            let Some(prop_count) = r.read_varint() else { break };
                            let mut skin_url = None;
                            for _ in 0..prop_count.clamp(0, 64) {
                                let Some(p_name) = r.read_string_lossy() else { break };
                                let Some(p_val) = r.read_string_lossy() else { break };
                                let Some(signed) = r.read_bool() else { break };
                                if signed {
                                    let _ = r.read_string_lossy();
                                }
                                if p_name == "textures" {
                                    skin_url = extract_skin_url_from_b64(&p_val);
                                }
                            }
                            let gamemode = r.read_varint().unwrap_or(0);
                            let ping = r.read_varint().unwrap_or(0);
                            if r.read_bool().unwrap_or(false) {
                                let _ = r.read_string_lossy();
                            }
                            let profile = PlayerProfile {
                                uuid: uuid.clone(),
                                name: name.clone(),
                                skin_url: skin_url.clone(),
                                gamemode,
                                ping,
                            };
                            self.players.insert(uuid.clone(), profile);
                            // Patch already-spawned entity with name & skin if present.
                            for ent in self.entities.values_mut() {
                                if ent.uuid.as_deref() == Some(uuid.as_str()) {
                                    ent.name = name.clone();
                                    if skin_url.is_some() {
                                        ent.skin_url = skin_url.clone();
                                    }
                                }
                            }
                        }
                        1 => {
                            let gm = r.read_varint().unwrap_or(0);
                            if let Some(p) = self.players.get_mut(&uuid) {
                                p.gamemode = gm;
                            }
                        }
                        2 => {
                            let ping = r.read_varint().unwrap_or(0);
                            if let Some(p) = self.players.get_mut(&uuid) {
                                p.ping = ping;
                            }
                        }
                        3 => {
                            if r.read_bool().unwrap_or(false) {
                                let _ = r.read_string_lossy();
                            }
                        }
                        4 => {
                            // Keep cached skin/name in players map so spawned entities keep skins!
                        }
                        _ => break,
                    }
                }
            }
            0x0c => {
                // SpawnPlayer
                let (Some(eid), Some(uuid_bytes), Some(fx), Some(fy), Some(fz), Some(yaw_b), Some(pitch_b), Some(item_id)) = (
                    r.read_varint(),
                    r.read_uuid_bytes(),
                    r.read_i32(),
                    r.read_i32(),
                    r.read_i32(),
                    r.read_i8(),
                    r.read_i8(),
                    r.read_i16(),
                ) else {
                    return;
                };
                let uuid = format_uuid(&uuid_bytes);
                let is_self = (self.self_entity_id >= 0 && eid == self.self_entity_id)
                    || self.self_uuid.as_deref() == Some(uuid.as_str());
                let (name, skin_url) = if let Some(p) = self.players.get(&uuid) {
                    (p.name.clone(), p.skin_url.clone())
                } else if is_self {
                    (self.self_name.clone(), None)
                } else {
                    (uuid[..8].to_string(), None)
                };
                let yaw = (yaw_b as f32) * 360.0 / 256.0;
                let pitch = (pitch_b as f32) * 360.0 / 256.0;
                let mut equipment: [Option<ItemSlot>; 5] = Default::default();
                if item_id > 0 {
                    equipment[0] = Some(ItemSlot {
                        item_id,
                        count: 1,
                        damage: 0,
                        enchanted: false,
                    });
                }
                let mut ent = EntityState {
                    id: eid,
                    kind: EntityKind::Player,
                    subtype: 0,
                    uuid: Some(uuid),
                    name,
                    skin_url,
                    is_self,
                    x: fx as f64 / 32.0,
                    y: fy as f64 / 32.0,
                    z: fz as f64 / 32.0,
                    yaw,
                    head_yaw: yaw,
                    pitch,
                    sneaking: false,
                    sprinting: false,
                    on_fire: false,
                    invisible: false,
                    last_swing_ms: 0,
                    last_hurt_ms: 0,
                    equipment,
                };
                apply_metadata_18(&mut r, &mut ent);
                if is_self {
                    ent.equipment[0] = self.self_hotbar[self.self_held_slot]
                        .clone()
                        .or_else(|| ent.equipment[0].clone());
                    ent.equipment[1] = self.self_armor[0].clone();
                    ent.equipment[2] = self.self_armor[1].clone();
                    ent.equipment[3] = self.self_armor[2].clone();
                    ent.equipment[4] = self.self_armor[3].clone();
                    self.self_pos = [ent.x, ent.y, ent.z];
                    self.self_rot = [ent.head_yaw, ent.pitch];
                }
                self.entities.insert(eid, ent);
            }
            0x0e => {
                // SpawnObject (arrows, fireballs, pearls, snowballs, TNT, dropped items)
                let (Some(eid), Some(obj_type), Some(fx), Some(fy), Some(fz), Some(pitch_b), Some(yaw_b)) = (
                    r.read_varint(),
                    r.read_u8(),
                    r.read_i32(),
                    r.read_i32(),
                    r.read_i32(),
                    r.read_i8(),
                    r.read_i8(),
                ) else {
                    return;
                };
                let kind = match obj_type {
                    2 => EntityKind::Item,
                    50 | 60 | 61 | 62 | 63 | 64 | 65 | 66 | 73 => EntityKind::Projectile,
                    _ => EntityKind::Other,
                };
                let label = match obj_type {
                    2 => "Item",
                    50 => "TNT",
                    60 => "Arrow",
                    61 => "Snowball",
                    62 => "Egg",
                    63 | 64 => "Fireball",
                    65 => "EnderPearl",
                    73 => "Potion",
                    _ => "Obj",
                };
                self.entities.insert(
                    eid,
                    EntityState {
                        id: eid,
                        kind,
                        subtype: obj_type,
                        uuid: None,
                        name: label.into(),
                        skin_url: None,
                        is_self: false,
                        x: fx as f64 / 32.0,
                        y: fy as f64 / 32.0,
                        z: fz as f64 / 32.0,
                        yaw: (yaw_b as f32) * 360.0 / 256.0,
                        head_yaw: (yaw_b as f32) * 360.0 / 256.0,
                        pitch: (pitch_b as f32) * 360.0 / 256.0,
                        sneaking: false,
                        sprinting: false,
                        on_fire: false,
                        invisible: false,
                        last_swing_ms: 0,
                        last_hurt_ms: 0,
                        equipment: Default::default(),
                    },
                );
            }
            0x0f => {
                // SpawnMob (iron golems, silverfish, villagers, armor stands)
                let (Some(eid), Some(mob_type), Some(fx), Some(fy), Some(fz), Some(yaw_b), Some(pitch_b), Some(head_b)) = (
                    r.read_varint(),
                    r.read_u8(),
                    r.read_i32(),
                    r.read_i32(),
                    r.read_i32(),
                    r.read_i8(),
                    r.read_i8(),
                    r.read_i8(),
                ) else {
                    return;
                };
                self.entities.insert(
                    eid,
                    EntityState {
                        id: eid,
                        kind: EntityKind::Mob,
                        subtype: mob_type,
                        uuid: None,
                        name: mob_name_18(mob_type).into(),
                        skin_url: None,
                        is_self: false,
                        x: fx as f64 / 32.0,
                        y: fy as f64 / 32.0,
                        z: fz as f64 / 32.0,
                        yaw: (yaw_b as f32) * 360.0 / 256.0,
                        head_yaw: (head_b as f32) * 360.0 / 256.0,
                        pitch: (pitch_b as f32) * 360.0 / 256.0,
                        sneaking: false,
                        sprinting: false,
                        on_fire: false,
                        invisible: false,
                        last_swing_ms: 0,
                        last_hurt_ms: 0,
                        equipment: Default::default(),
                    },
                );
            }
            0x13 => {
                // DestroyEntities
                if let Some(count) = r.read_varint() {
                    for _ in 0..count.clamp(0, 1024) {
                        if let Some(eid) = r.read_varint() {
                            self.entities.remove(&eid);
                        }
                    }
                }
            }
            0x15 => {
                // EntityRelMove
                if let (Some(eid), Some(dx), Some(dy), Some(dz)) =
                    (r.read_varint(), r.read_i8(), r.read_i8(), r.read_i8())
                {
                    if let Some(ent) = self.entities.get_mut(&eid) {
                        ent.x += dx as f64 / 32.0;
                        ent.y += dy as f64 / 32.0;
                        ent.z += dz as f64 / 32.0;
                        if ent.is_self {
                            self.self_pos = [ent.x, ent.y, ent.z];
                        }
                    }
                }
            }
            0x16 => {
                // EntityLook
                if let (Some(eid), Some(yaw_b), Some(pitch_b)) = (r.read_varint(), r.read_i8(), r.read_i8()) {
                    if let Some(ent) = self.entities.get_mut(&eid) {
                        ent.yaw = (yaw_b as f32) * 360.0 / 256.0;
                        ent.pitch = (pitch_b as f32) * 360.0 / 256.0;
                        if ent.is_self {
                            self.self_rot = [ent.head_yaw, ent.pitch];
                        }
                    }
                }
            }
            0x17 => {
                // EntityLookAndRelMove
                if let (Some(eid), Some(dx), Some(dy), Some(dz), Some(yaw_b), Some(pitch_b)) = (
                    r.read_varint(),
                    r.read_i8(),
                    r.read_i8(),
                    r.read_i8(),
                    r.read_i8(),
                    r.read_i8(),
                ) {
                    if let Some(ent) = self.entities.get_mut(&eid) {
                        ent.x += dx as f64 / 32.0;
                        ent.y += dy as f64 / 32.0;
                        ent.z += dz as f64 / 32.0;
                        ent.yaw = (yaw_b as f32) * 360.0 / 256.0;
                        ent.pitch = (pitch_b as f32) * 360.0 / 256.0;
                        if ent.is_self {
                            self.self_pos = [ent.x, ent.y, ent.z];
                            self.self_rot = [ent.head_yaw, ent.pitch];
                        }
                    }
                }
            }
            0x18 => {
                // EntityTeleport
                if let (Some(eid), Some(fx), Some(fy), Some(fz), Some(yaw_b), Some(pitch_b)) = (
                    r.read_varint(),
                    r.read_i32(),
                    r.read_i32(),
                    r.read_i32(),
                    r.read_i8(),
                    r.read_i8(),
                ) {
                    if let Some(ent) = self.entities.get_mut(&eid) {
                        ent.x = fx as f64 / 32.0;
                        ent.y = fy as f64 / 32.0;
                        ent.z = fz as f64 / 32.0;
                        ent.yaw = (yaw_b as f32) * 360.0 / 256.0;
                        ent.pitch = (pitch_b as f32) * 360.0 / 256.0;
                        if ent.is_self {
                            self.self_pos = [ent.x, ent.y, ent.z];
                            self.self_rot = [ent.head_yaw, ent.pitch];
                        }
                    }
                }
            }
            0x19 => {
                // EntityHeadLook
                if let (Some(eid), Some(head_b)) = (r.read_varint(), r.read_i8()) {
                    if let Some(ent) = self.entities.get_mut(&eid) {
                        ent.head_yaw = (head_b as f32) * 360.0 / 256.0;
                        if ent.is_self {
                            self.self_rot[0] = ent.head_yaw;
                        }
                    }
                }
            }
            0x0b => {
                // Animation
                if let (Some(eid), Some(anim)) = (r.read_varint(), r.read_u8()) {
                    if let Some(ent) = self.entities.get_mut(&eid) {
                        match anim {
                            0 => ent.last_swing_ms = ts_ms,
                            1 => ent.last_hurt_ms = ts_ms,
                            _ => {}
                        }
                    }
                }
            }
            0x1a => {
                // EntityStatus (2 = hurt)
                if let (Some(eid), Some(status)) = (r.read_i32(), r.read_i8()) {
                    if status == 2 {
                        if let Some(ent) = self.entities.get_mut(&eid) {
                            ent.last_hurt_ms = ts_ms;
                        }
                    }
                }
            }
            0x1c => {
                // EntityMetadata
                if let Some(eid) = r.read_varint() {
                    if let Some(ent) = self.entities.get_mut(&eid) {
                        apply_metadata_18(&mut r, ent);
                    }
                }
            }
            0x02 => {
                // ChatMessage
                if let Some(json_str) = r.read_string_lossy() {
                    let pos = r.read_u8().unwrap_or(0);
                    if pos != 2 {
                        let flat = flatten_json_chat(&json_str);
                        let clean = strip_mc_formatting(&flat).trim().to_string();
                        if !clean.is_empty() {
                            if let Some(rm) = rooms_map.as_deref_mut() {
                                collect_rooms_from_plain(&clean, ts_ms, rm);
                            }
                            let mut is_kill = false;
                            if let Some(hl_list) = highlights.as_deref_mut() {
                                if hl_list.len() < 128 {
                                    if let Some(hl) = match_player_kill_highlight(&clean, &self.self_name, ts_ms) {
                                        let dup = hl_list.last().is_some_and(|prev| {
                                            prev.victim.eq_ignore_ascii_case(&hl.victim)
                                                && ts_ms.saturating_sub(prev.ts_ms) <= 1_500
                                        });
                                        if !dup {
                                            is_kill = true;
                                            hl_list.push(hl);
                                        }
                                    }
                                }
                            } else {
                                is_kill = match_player_kill_highlight(&clean, &self.self_name, ts_ms).is_some();
                            }
                            let msg = ChatMessage {
                                ts_ms,
                                text: flat,
                                is_kill_highlight: is_kill,
                            };
                            self.chat.push(msg.clone());
                            if self.chat.len() > MAX_CHAT_HISTORY {
                                self.chat.remove(0);
                            }
                            if record_all_chat && self.all_chat.len() < 4000 {
                                self.all_chat.push(msg);
                            }
                        }
                    }
                }
            }
            0x3b => {
                // ScoreboardObjective
                if let (Some(name), Some(mode)) = (r.read_string_lossy(), r.read_i8()) {
                    if mode == 1 {
                        self.scoreboard.titles.remove(&name);
                        self.scoreboard.scores.remove(&name);
                    } else if let Some(val) = r.read_string_lossy() {
                        self.scoreboard.titles.insert(name, val);
                    }
                }
            }
            0x3c => {
                // UpdateScore
                if let (Some(score_name), Some(action), Some(obj_name)) =
                    (r.read_string_lossy(), r.read_i8(), r.read_string_lossy())
                {
                    if let Some(rm) = rooms_map.as_deref_mut() {
                        collect_rooms_from_plain(&strip_mc_formatting(&score_name), ts_ms, rm);
                    }
                    if action == 1 {
                        if let Some(map) = self.scoreboard.scores.get_mut(&obj_name) {
                            map.remove(&score_name);
                        }
                    } else if let Some(value) = r.read_varint() {
                        self.scoreboard
                            .scores
                            .entry(obj_name)
                            .or_default()
                            .insert(score_name, value);
                    }
                }
            }
            0x3d => {
                // DisplayScoreboard (position 1 = sidebar)
                if let (Some(pos), Some(name)) = (r.read_i8(), r.read_string_lossy()) {
                    if pos == 1 {
                        self.scoreboard.sidebar_objective = if name.is_empty() { None } else { Some(name) };
                    }
                }
            }
            0x3e => {
                // Teams (used heavily by Hypixel scoreboards for prefix/suffix!)
                let (Some(team_name), Some(mode)) = (r.read_string_lossy(), r.read_i8()) else {
                    return;
                };
                match mode {
                    0 | 2 => {
                        let _display = r.read_string_lossy();
                        let prefix = r.read_string_lossy().unwrap_or_default();
                        let suffix = r.read_string_lossy().unwrap_or_default();
                        let _friendly = r.read_i8();
                        let _tag_vis = r.read_string_lossy();
                        let _color = r.read_i8();
                        if let Some(rm) = rooms_map.as_deref_mut() {
                            collect_rooms_from_plain(&strip_mc_formatting(&format!("{prefix}{suffix}")), ts_ms, rm);
                        }
                        let team = self.scoreboard.teams.entry(team_name).or_default();
                        team.prefix = prefix;
                        team.suffix = suffix;
                        if mode == 0 {
                            team.members.clear();
                            if let Some(cnt) = r.read_varint() {
                                for _ in 0..cnt.clamp(0, 256) {
                                    if let Some(m) = r.read_string_lossy() {
                                        team.members.push(m);
                                    }
                                }
                            }
                        }
                    }
                    1 => {
                        self.scoreboard.teams.remove(&team_name);
                    }
                    3 => {
                        let team = self.scoreboard.teams.entry(team_name).or_default();
                        if let Some(cnt) = r.read_varint() {
                            for _ in 0..cnt.clamp(0, 256) {
                                if let Some(m) = r.read_string_lossy() {
                                    if !team.members.contains(&m) {
                                        team.members.push(m);
                                    }
                                }
                            }
                        }
                    }
                    4 => {
                        if let Some(team) = self.scoreboard.teams.get_mut(&team_name) {
                            if let Some(cnt) = r.read_varint() {
                                for _ in 0..cnt.clamp(0, 256) {
                                    if let Some(m) = r.read_string_lossy() {
                                        team.members.retain(|x| x != &m);
                                    }
                                }
                            }
                        }
                    }
                    _ => {}
                }
            }
            _ => {}
        }
    }

    pub fn build_frame_view(&mut self) -> FrameSnapshotView {
        let (mut dirty, removed) = self.world.take_dirty_and_removed();
        // Sort dirty chunks nearest to the player first so close terrain renders immediately.
        let pcx = (self.self_pos[0] / 16.0).floor() as i32;
        let pcz = (self.self_pos[2] / 16.0).floor() as i32;
        dirty.sort_unstable_by_key(|&(cx, cz)| {
            let dx = cx - pcx;
            let dz = cz - pcz;
            dx * dx + dz * dz
        });
        let mut entities: Vec<EntityState> = self.entities.values().cloned().collect();
        entities.sort_by_key(|e| e.id);
        FrameSnapshotView {
            current_ms: self.current_ms,
            duration_ms: self.store.duration_ms,
            self_entity_id: self.self_entity_id,
            self_name: self.self_name.clone(),
            self_pos: self.self_pos,
            self_rot: self.self_rot,
            self_held_slot: self.self_held_slot,
            self_hotbar: self.self_hotbar.clone(),
            self_armor: self.self_armor.clone(),
            entities,
            scoreboard: self.scoreboard.render_sidebar(),
            chat: self.chat.clone(),
            dirty_chunks: dirty.into_iter().map(|(x, z)| [x, z]).collect(),
            removed_chunks: removed.into_iter().map(|(x, z)| [x, z]).collect(),
            loaded_chunk_count: self.world.chunks.len(),
        }
    }

    pub fn all_chat_log(&self) -> &[ChatMessage] {
        &self.all_chat
    }
}

/// Parses 1.8.9 entity metadata (`0x7f`-terminated) for index 0 bitflags
/// (`0x01` fire, `0x02` sneak, `0x08` sprint, `0x20` invisible).
fn apply_metadata_18(r: &mut Reader<'_>, ent: &mut EntityState) {
    loop {
        let Some(item) = r.read_u8() else {
            return;
        };
        if item == 0x7f {
            return;
        }
        let index = item & 0x1f;
        let ty = item >> 5;
        match ty {
            0 => {
                let Some(val) = r.read_u8() else { return };
                if index == 0 {
                    ent.on_fire = (val & 0x01) != 0;
                    ent.sneaking = (val & 0x02) != 0;
                    ent.sprinting = (val & 0x08) != 0;
                    ent.invisible = (val & 0x20) != 0;
                }
            }
            1 => {
                if r.read_i16().is_none() { return; }
            }
            2 => {
                if r.read_i32().is_none() { return; }
            }
            3 => {
                if r.read_f32().is_none() { return; }
            }
            4 => {
                if r.read_string_lossy().is_none() { return; }
            }
            5 => {
                if r.read_slot_18().is_none() { return; }
            }
            6 => {
                if r.skip(12).is_none() { return; }
            }
            7 => {
                if r.skip(12).is_none() { return; }
            }
            _ => return,
        }
    }
}

fn mob_name_18(mob_type: u8) -> &'static str {
    match mob_type {
        50 => "Creeper",
        51 => "Skeleton",
        52 => "Spider",
        54 => "Zombie",
        55 => "Slime",
        58 => "Enderman",
        60 => "Silverfish",
        61 => "Blaze",
        63 => "EnderDragon",
        64 => "Wither",
        90 => "Pig",
        91 => "Sheep",
        92 => "Cow",
        93 => "Chicken",
        95 => "Wolf",
        99 => "IronGolem",
        100 => "Horse",
        120 => "Villager",
        _ => "Mob",
    }
}

/// Decodes a Base64 Mojang `textures` property JSON to extract the HTTPS skin URL.
fn extract_skin_url_from_b64(b64: &str) -> Option<String> {
    let bytes = decode_base64(b64)?;
    let val: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    let url = val.get("textures")?.get("SKIN")?.get("url")?.as_str()?;
    Some(url.replace("http://", "https://"))
}

fn decode_base64(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\r' | b'\n' | b' ' | b'\t' => continue,
            _ => return None,
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}
