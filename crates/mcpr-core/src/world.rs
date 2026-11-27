//! Minecraft 1.8.9 (p47) chunk column store & block mutation applier.

use std::collections::{HashMap, HashSet};

use crate::varint::Reader;

#[derive(Clone)]
pub struct ChunkColumn {
    pub sections: [Option<Box<[u16; 4096]>>; 16],
}

impl ChunkColumn {
    pub fn empty() -> Self {
        Self {
            sections: Default::default(),
        }
    }

    #[inline]
    pub fn get(&self, lx: usize, y: usize, lz: usize) -> u16 {
        let sec = y >> 4;
        if sec >= 16 {
            return 0;
        }
        match &self.sections[sec] {
            Some(arr) => arr[((y & 15) << 8) | (lz << 4) | lx],
            None => 0,
        }
    }

    #[inline]
    pub fn set(&mut self, lx: usize, y: usize, lz: usize, state: u16) {
        let sec = y >> 4;
        if sec >= 16 {
            return;
        }
        if state == 0 && self.sections[sec].is_none() {
            return;
        }
        let arr = self.sections[sec].get_or_insert_with(|| Box::new([0u16; 4096]));
        arr[((y & 15) << 8) | (lz << 4) | lx] = state;
    }
}

pub struct World {
    pub chunks: HashMap<(i32, i32), ChunkColumn>,
    pub dirty_chunks: HashSet<(i32, i32)>,
    pub removed_chunks: HashSet<(i32, i32)>,
}

impl World {
    pub fn new() -> Self {
        Self {
            chunks: HashMap::new(),
            dirty_chunks: HashSet::new(),
            removed_chunks: HashSet::new(),
        }
    }

    pub fn clear(&mut self) {
        for &key in self.chunks.keys() {
            self.removed_chunks.insert(key);
        }
        self.chunks.clear();
        self.dirty_chunks.clear();
    }

    #[inline]
    pub fn get_block(&self, wx: i32, wy: i32, wz: i32) -> u16 {
        if !(0..256).contains(&wy) {
            return 0;
        }
        let cx = wx.div_euclid(16);
        let cz = wz.div_euclid(16);
        let lx = wx.rem_euclid(16) as usize;
        let lz = wz.rem_euclid(16) as usize;
        self.chunks
            .get(&(cx, cz))
            .map(|c| c.get(lx, wy as usize, lz))
            .unwrap_or(0)
    }

    #[inline]
    pub fn set_block(&mut self, wx: i32, wy: i32, wz: i32, state: u16) {
        if !(0..256).contains(&wy) {
            return;
        }
        let cx = wx.div_euclid(16);
        let cz = wz.div_euclid(16);
        let lx = wx.rem_euclid(16) as usize;
        let lz = wz.rem_euclid(16) as usize;
        let col = self.chunks.entry((cx, cz)).or_insert_with(ChunkColumn::empty);
        col.set(lx, wy as usize, lz, state);
        self.mark_dirty_with_edge_neighbors(cx, cz, lx, lz);
    }

    #[inline]
    fn mark_dirty_with_neighbors(&mut self, cx: i32, cz: i32) {
        self.removed_chunks.remove(&(cx, cz));
        self.dirty_chunks.insert((cx, cz));
        for (dx, dz) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
            if self.chunks.contains_key(&(cx + dx, cz + dz)) {
                self.dirty_chunks.insert((cx + dx, cz + dz));
            }
        }
    }

    #[inline]
    fn mark_dirty_with_edge_neighbors(&mut self, cx: i32, cz: i32, lx: usize, lz: usize) {
        self.removed_chunks.remove(&(cx, cz));
        self.dirty_chunks.insert((cx, cz));
        if lx == 0 && self.chunks.contains_key(&(cx - 1, cz)) {
            self.dirty_chunks.insert((cx - 1, cz));
        }
        if lx == 15 && self.chunks.contains_key(&(cx + 1, cz)) {
            self.dirty_chunks.insert((cx + 1, cz));
        }
        if lz == 0 && self.chunks.contains_key(&(cx, cz - 1)) {
            self.dirty_chunks.insert((cx, cz - 1));
        }
        if lz == 15 && self.chunks.contains_key(&(cx, cz + 1)) {
            self.dirty_chunks.insert((cx, cz + 1));
        }
    }

    /// Applies 1.8.9 `ChunkData (0x21)`.
    pub fn apply_chunk_data(&mut self, body: &[u8]) {
        let mut r = Reader::new(body);
        let (Some(cx), Some(cz), Some(ground_up), Some(mask), Some(data_len)) = (
            r.read_i32(),
            r.read_i32(),
            r.read_bool(),
            r.read_u16(),
            r.read_varint(),
        ) else {
            return;
        };
        if data_len < 0 {
            return;
        }
        let Some(chunk_data) = r.read_bytes(data_len as usize) else {
            return;
        };

        // Ground-up continuous with mask == 0 unloads the chunk column in 1.8.9.
        if ground_up && mask == 0 {
            if self.chunks.remove(&(cx, cz)).is_some() {
                self.dirty_chunks.remove(&(cx, cz));
                self.removed_chunks.insert((cx, cz));
            }
            return;
        }

        let col = if ground_up {
            self.chunks.insert((cx, cz), ChunkColumn::empty());
            self.chunks.get_mut(&(cx, cz)).unwrap()
        } else {
            self.chunks.entry((cx, cz)).or_insert_with(ChunkColumn::empty)
        };

        let mut off = 0usize;
        for sec in 0..16 {
            if (mask & (1 << sec)) == 0 {
                continue;
            }
            if off + 8192 > chunk_data.len() {
                break;
            }
            let arr = col.sections[sec].get_or_insert_with(|| Box::new([0u16; 4096]));
            for i in 0..4096 {
                let lo = chunk_data[off + i * 2] as u16;
                let hi = chunk_data[off + i * 2 + 1] as u16;
                arr[i] = lo | (hi << 8);
            }
            off += 8192;
        }
        self.mark_dirty_with_neighbors(cx, cz);
    }

    /// Applies 1.8.9 `MapChunkBulk (0x26)`.
    pub fn apply_map_chunk_bulk(&mut self, body: &[u8]) {
        let mut r = Reader::new(body);
        let (Some(sky_light), Some(col_count)) = (r.read_bool(), r.read_varint()) else {
            return;
        };
        if col_count <= 0 || col_count > 1024 {
            return;
        }
        let mut metas = Vec::with_capacity(col_count as usize);
        for _ in 0..col_count {
            let (Some(cx), Some(cz), Some(mask)) = (r.read_i32(), r.read_i32(), r.read_u16()) else {
                return;
            };
            metas.push((cx, cz, mask));
        }
        let payload = r.remaining_slice();
        let mut off = 0usize;
        for (cx, cz, mask) in metas {
            let sec_count = mask.count_ones() as usize;
            let blocks_bytes = sec_count * 8192;
            let light_bytes = sec_count * (if sky_light { 4096 } else { 2048 });
            let biome_bytes = 256;
            let total_col_bytes = blocks_bytes + light_bytes + biome_bytes;
            if off + blocks_bytes > payload.len() {
                break;
            }
            let mut col = ChunkColumn::empty();
            let mut b_off = off;
            for sec in 0..16 {
                if (mask & (1 << sec)) == 0 {
                    continue;
                }
                let mut arr = Box::new([0u16; 4096]);
                for i in 0..4096 {
                    let lo = payload[b_off + i * 2] as u16;
                    let hi = payload[b_off + i * 2 + 1] as u16;
                    arr[i] = lo | (hi << 8);
                }
                col.sections[sec] = Some(arr);
                b_off += 8192;
            }
            self.chunks.insert((cx, cz), col);
            self.mark_dirty_with_neighbors(cx, cz);
            off = off.saturating_add(total_col_bytes);
            if off > payload.len() {
                break;
            }
        }
    }

    /// Applies 1.8.9 `BlockChange (0x23)`.
    pub fn apply_block_change(&mut self, body: &[u8]) {
        let mut r = Reader::new(body);
        let (Some((x, y, z)), Some(state)) = (r.read_position_18(), r.read_varint()) else {
            return;
        };
        self.set_block(x, y, z, (state & 0xffff) as u16);
    }

    /// Applies 1.8.9 `MultiBlockChange (0x22)`.
    pub fn apply_multi_block_change(&mut self, body: &[u8]) {
        let mut r = Reader::new(body);
        let (Some(cx), Some(cz), Some(count)) = (r.read_i32(), r.read_i32(), r.read_varint()) else {
            return;
        };
        if count <= 0 || count > 65_536 {
            return;
        }
        let base_x = cx * 16;
        let base_z = cz * 16;
        for _ in 0..count {
            let (Some(horiz), Some(y), Some(state)) = (r.read_u8(), r.read_u8(), r.read_varint()) else {
                break;
            };
            let lx = ((horiz >> 4) & 0x0f) as i32;
            let lz = (horiz & 0x0f) as i32;
            self.set_block(base_x + lx, y as i32, base_z + lz, (state & 0xffff) as u16);
        }
    }

    /// Applies 1.8.9 `Explosion (0x27)` affected block air-clears.
    pub fn apply_explosion(&mut self, body: &[u8]) {
        let mut r = Reader::new(body);
        let (Some(x), Some(y), Some(z), Some(_radius), Some(count)) = (
            r.read_f32(),
            r.read_f32(),
            r.read_f32(),
            r.read_f32(),
            r.read_i32(),
        ) else {
            return;
        };
        if count <= 0 || count > 16_384 {
            return;
        }
        let bx = x.floor() as i32;
        let by = y.floor() as i32;
        let bz = z.floor() as i32;
        for _ in 0..count {
            let (Some(dx), Some(dy), Some(dz)) = (r.read_i8(), r.read_i8(), r.read_i8()) else {
                break;
            };
            self.set_block(bx + dx as i32, by + dy as i32, bz + dz as i32, 0);
        }
    }

    pub fn take_dirty_and_removed(&mut self) -> (Vec<(i32, i32)>, Vec<(i32, i32)>) {
        let dirty: Vec<_> = self.dirty_chunks.drain().collect();
        let removed: Vec<_> = self.removed_chunks.drain().collect();
        (dirty, removed)
    }
}
