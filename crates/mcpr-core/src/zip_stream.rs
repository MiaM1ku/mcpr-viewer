//! Streaming `.mcpr` ZIP reader and compact indexed 1.8.9 packet store.
//!
//! Reads `metaData.json` and streams `recording.tmcpr` directly through
//! `flate2::read::DeflateDecoder`, keeping only packets needed for 3D visual
//! playback, PvP telemetry, chat, and scoreboard state. Chunk packets (`0x21`
//! and `0x26`) are stripped of unused light/biome data and RLE-compressed on
//! ingest so multi-hundred-MiB Hypixel recordings fit in ~30–60 MiB of WASM RAM.

use flate2::read::DeflateDecoder;
use serde::{Deserialize, Serialize};
use std::io::Read;

use crate::varint::Reader;

const MAX_SINGLE_PACKET_BYTES: usize = 8 * 1024 * 1024;

/// Internal compact packet ID for a single RLE-encoded 1.8.9 chunk column.
///
/// Wire format in `PacketStore.data`:
/// - `cx: i32` (LE)
/// - `cz: i32` (LE)
/// - `ground_up: u8` (`0` or `1`)
/// - `mask: u16` (LE; bit `sec` is set iff a non-air section follows; `ground_up=1 && mask=0` means unload)
/// - For each set bit in `mask` (lowest bit first):
///   - `run_count: u16` (LE)
///   - `run_count` pairs of `(count: u16 LE, state: u16 LE)` summing to 4096 blocks.
pub const PID_COMPACT_CHUNK: u8 = 0xfe;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McprMetadata {
    #[serde(default)]
    pub singleplayer: bool,
    #[serde(default)]
    pub server_name: String,
    #[serde(default)]
    pub duration: u32,
    #[serde(default)]
    pub date: u64,
    #[serde(default)]
    pub mcversion: String,
    #[serde(default)]
    pub protocol: i32,
    #[serde(default = "default_self_id")]
    pub self_id: i32,
    #[serde(default)]
    pub generator: String,
}

fn default_self_id() -> i32 {
    -1
}

#[derive(Debug, Clone, Copy)]
pub struct PacketEntry {
    pub ts_ms: u32,
    pub offset: u32,
    pub len: u32,
    pub pid: u8,
}

pub struct PacketStore {
    pub metadata: McprMetadata,
    pub total_raw_packets: u32,
    pub duration_ms: u32,
    pub data: Vec<u8>,
    pub entries: Vec<PacketEntry>,
}

impl PacketStore {
    #[inline]
    pub fn slice(&self, idx: usize) -> (&[u8], PacketEntry) {
        let e = self.entries[idx];
        let start = e.offset as usize;
        let end = start + e.len as usize;
        (&self.data[start..end], e)
    }
}

struct ZipEntrySlice<'a> {
    method: u16,
    data: &'a [u8],
}

fn read_le_u16(buf: &[u8], off: usize) -> Option<u16> {
    let s = buf.get(off..off + 2)?;
    Some(u16::from_le_bytes([s[0], s[1]]))
}

fn read_le_u32(buf: &[u8], off: usize) -> Option<u32> {
    let s = buf.get(off..off + 4)?;
    Some(u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

fn locate_zip_entry<'a>(zip: &'a [u8], target_name: &str) -> Result<ZipEntrySlice<'a>, String> {
    if zip.len() < 22 {
        return Err("Archive is too small to be a valid .mcpr ZIP".into());
    }
    let min_eocd = zip.len().saturating_sub(65_557);
    let mut eocd_pos = None;
    let mut i = zip.len() - 22;
    loop {
        if read_le_u32(zip, i) == Some(0x0605_4b50) {
            eocd_pos = Some(i);
            break;
        }
        if i <= min_eocd {
            break;
        }
        i -= 1;
    }
    let eocd = eocd_pos.ok_or_else(|| "ZIP End-of-Central-Directory signature not found".to_string())?;
    let total_entries = read_le_u16(zip, eocd + 10).ok_or("Invalid ZIP EOCD")? as usize;
    let cd_offset = read_le_u32(zip, eocd + 16).ok_or("Invalid ZIP CD offset")? as usize;

    let mut cursor = cd_offset;
    for _ in 0..total_entries {
        if read_le_u32(zip, cursor) != Some(0x0201_4b50) {
            return Err("Corrupt ZIP central directory entry".into());
        }
        let method = read_le_u16(zip, cursor + 10).ok_or("Invalid ZIP method")?;
        let comp_size = read_le_u32(zip, cursor + 20).ok_or("Invalid ZIP comp_size")? as usize;
        let name_len = read_le_u16(zip, cursor + 28).ok_or("Invalid ZIP name_len")? as usize;
        let extra_len = read_le_u16(zip, cursor + 30).ok_or("Invalid ZIP extra_len")? as usize;
        let comment_len = read_le_u16(zip, cursor + 32).ok_or("Invalid ZIP comment_len")? as usize;
        let local_offset = read_le_u32(zip, cursor + 42).ok_or("Invalid ZIP local_offset")? as usize;

        let name_bytes = zip.get(cursor + 46..cursor + 46 + name_len).ok_or("Invalid ZIP name")?;
        let name = std::str::from_utf8(name_bytes).unwrap_or("");
        cursor += 46 + name_len + extra_len + comment_len;

        if name == target_name {
            if read_le_u32(zip, local_offset) != Some(0x0403_4b50) {
                return Err("Corrupt ZIP local file header".into());
            }
            let l_name_len = read_le_u16(zip, local_offset + 26).ok_or("Invalid local header")? as usize;
            let l_extra_len = read_le_u16(zip, local_offset + 28).ok_or("Invalid local header")? as usize;
            let data_start = local_offset + 30 + l_name_len + l_extra_len;
            let data = zip
                .get(data_start..data_start + comp_size)
                .ok_or("ZIP entry payload out of bounds")?;
            return Ok(ZipEntrySlice { method, data });
        }
    }
    Err(format!("ZIP entry '{target_name}' not found in .mcpr"))
}

fn decompress_entry(entry: &ZipEntrySlice<'_>) -> Result<Vec<u8>, String> {
    match entry.method {
        0 => Ok(entry.data.to_vec()),
        8 => {
            let mut dec = DeflateDecoder::new(entry.data);
            let mut out = Vec::new();
            dec.read_to_end(&mut out)
                .map_err(|e| format!("Failed to inflate entry: {e}"))?;
            Ok(out)
        }
        other => Err(format!("Unsupported ZIP compression method {other}")),
    }
}

/// Returns true if a Minecraft 1.8.9 (p47) clientbound packet ID contributes to
/// world blocks, entities, inventory/equipment, chat, or scoreboard state.
#[inline]
fn keep_p47_packet(pid: i32) -> bool {
    matches!(
        pid,
        0x01 // JoinGame
            | 0x02 // Chat (also LoginSuccess on ts=0!)
            | 0x04 // EntityEquipment
            | 0x05 // SpawnPosition
            | 0x07 // Respawn
            | 0x08 // PlayerPositionAndLook
            | 0x09 // HeldItemChange
            | 0x0b // Animation
            | 0x0c // SpawnPlayer
            | 0x0e // SpawnObject
            | 0x0f // SpawnMob
            | 0x13 // DestroyEntities
            | 0x15 // EntityRelMove
            | 0x16 // EntityLook
            | 0x17 // EntityLookAndRelMove
            | 0x18 // EntityTeleport
            | 0x19 // EntityHeadLook
            | 0x1a // EntityStatus (hurt/death flash!)
            | 0x1c // EntityMetadata (crouch/sprint/fire/invis)
            | 0x21 // ChunkData
            | 0x22 // MultiBlockChange
            | 0x23 // BlockChange
            | 0x26 // MapChunkBulk
            | 0x27 // Explosion
            | 0x2f // SetSlot
            | 0x30 // WindowItems
            | 0x38 // PlayerInfo
            | 0x3b // ScoreboardObjective
            | 0x3c // UpdateScore
            | 0x3d // DisplayScoreboard
            | 0x3e // Teams
    )
}

fn read_exact_or_eof<R: Read>(reader: &mut R, dst: &mut [u8]) -> Result<bool, String> {
    let mut read = 0;
    while read < dst.len() {
        match reader.read(&mut dst[read..]) {
            Ok(0) => {
                if read == 0 {
                    return Ok(false);
                }
                return Ok(false);
            }
            Ok(n) => read += n,
            Err(e) => return Err(format!("Decompression error: {e}")),
        }
    }
    Ok(true)
}

/// Encodes one chunk column's raw 1.8.9 block sections (8192 bytes each, skipping
/// light and biome bytes and dropping all-air sections) into `PID_COMPACT_CHUNK` format.
fn append_compact_chunk(
    data: &mut Vec<u8>,
    entries: &mut Vec<PacketEntry>,
    ts_ms: u32,
    cx: i32,
    cz: i32,
    ground_up: bool,
    raw_mask: u16,
    blocks_slice: &[u8],
) {
    let start_offset = match u32::try_from(data.len()) {
        Ok(v) => v,
        Err(_) => return,
    };

    // Unload packet: ground_up && raw_mask == 0
    if ground_up && raw_mask == 0 {
        data.extend_from_slice(&cx.to_le_bytes());
        data.extend_from_slice(&cz.to_le_bytes());
        data.push(1);
        data.extend_from_slice(&0u16.to_le_bytes());
        entries.push(PacketEntry {
            ts_ms,
            offset: start_offset,
            len: (data.len() - start_offset as usize) as u32,
            pid: PID_COMPACT_CHUNK,
        });
        return;
    }

    // Reserve 11-byte header; we'll patch the filtered non-air mask at the end.
    data.extend_from_slice(&cx.to_le_bytes());
    data.extend_from_slice(&cz.to_le_bytes());
    data.push(if ground_up { 1 } else { 0 });
    let mask_pos = data.len();
    data.extend_from_slice(&0u16.to_le_bytes());

    let mut non_air_mask: u16 = 0;
    let mut off = 0usize;

    for sec in 0..16 {
        if (raw_mask & (1 << sec)) == 0 {
            continue;
        }
        if off + 8192 > blocks_slice.len() {
            break;
        }
        let sec_bytes = &blocks_slice[off..off + 8192];
        off += 8192;

        // Fast check for all-air section (very common in Hypixel sky/void maps: ~40% of sections).
        // Checking by u64 chunks is auto-vectorized and super fast.
        if sec_bytes.iter().all(|&b| b == 0) {
            // For non-ground_up partial updates, an explicit all-air section would clear a
            // previously populated section; keep a single 4096-air run only when !ground_up.
            if !ground_up {
                non_air_mask |= 1 << sec;
                data.extend_from_slice(&1u16.to_le_bytes());
                data.extend_from_slice(&4096u16.to_le_bytes());
                data.extend_from_slice(&0u16.to_le_bytes());
            }
            continue;
        }

        non_air_mask |= 1 << sec;
        let run_count_pos = data.len();
        data.extend_from_slice(&0u16.to_le_bytes());

        let mut runs: u16 = 0;
        let mut prev = u16::from_le_bytes([sec_bytes[0], sec_bytes[1]]);
        let mut run_len: u16 = 1;
        for chunk in sec_bytes[2..].chunks_exact(2) {
            let st = u16::from_le_bytes([chunk[0], chunk[1]]);
            if st == prev {
                run_len += 1;
            } else {
                data.extend_from_slice(&run_len.to_le_bytes());
                data.extend_from_slice(&prev.to_le_bytes());
                runs += 1;
                prev = st;
                run_len = 1;
            }
        }
        data.extend_from_slice(&run_len.to_le_bytes());
        data.extend_from_slice(&prev.to_le_bytes());
        runs += 1;

        let rc_bytes = runs.to_le_bytes();
        data[run_count_pos] = rc_bytes[0];
        data[run_count_pos + 1] = rc_bytes[1];
    }

    // If ground_up with raw_mask != 0 but every section was all-air, still record an empty column
    // (ground_up=1, mask=0) so it clears any prior column at (cx, cz).
    let mask_bytes = non_air_mask.to_le_bytes();
    data[mask_pos] = mask_bytes[0];
    data[mask_pos + 1] = mask_bytes[1];

    entries.push(PacketEntry {
        ts_ms,
        offset: start_offset,
        len: (data.len() - start_offset as usize) as u32,
        pid: PID_COMPACT_CHUNK,
    });
}

fn transcode_chunk_data(
    body: &[u8],
    ts_ms: u32,
    data: &mut Vec<u8>,
    entries: &mut Vec<PacketEntry>,
) {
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
    append_compact_chunk(data, entries, ts_ms, cx, cz, ground_up, mask, chunk_data);
}

fn transcode_map_chunk_bulk(
    body: &[u8],
    ts_ms: u32,
    data: &mut Vec<u8>,
    entries: &mut Vec<PacketEntry>,
) {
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
        append_compact_chunk(
            data,
            entries,
            ts_ms,
            cx,
            cz,
            true,
            mask,
            &payload[off..off + blocks_bytes],
        );
        off = off.saturating_add(total_col_bytes);
        if off > payload.len() {
            break;
        }
    }
}

/// Streams a `.mcpr` ZIP archive into a compact, indexed `PacketStore`.
pub fn parse_mcpr_archive(zip_bytes: &[u8]) -> Result<PacketStore, String> {
    let meta_entry = locate_zip_entry(zip_bytes, "metaData.json")?;
    let meta_bytes = decompress_entry(&meta_entry)?;
    let metadata: McprMetadata =
        serde_json::from_slice(&meta_bytes).map_err(|e| format!("Invalid metaData.json: {e}"))?;

    if metadata.protocol != 47 && metadata.protocol != 0 {
        return Err(format!(
            "mcpr-viewer v1 targets Minecraft 1.8.9 (protocol 47); got protocol {} ({})",
            metadata.protocol, metadata.mcversion
        ));
    }

    let tmcpr = locate_zip_entry(zip_bytes, "recording.tmcpr")?;
    let mut reader: Box<dyn Read> = match tmcpr.method {
        0 => Box::new(tmcpr.data),
        8 => Box::new(DeflateDecoder::new(tmcpr.data)),
        other => return Err(format!("Unsupported recording.tmcpr compression method {other}")),
    };

    let mut data = Vec::with_capacity(tmcpr.data.len().saturating_mul(2).min(48 * 1024 * 1024));
    let mut entries = Vec::with_capacity(65_536);
    let mut header = [0u8; 8];
    let mut scratch = Vec::with_capacity(65_536);
    let mut total_raw_packets: u32 = 0;
    let mut max_ts_ms: u32 = metadata.duration;

    while read_exact_or_eof(&mut reader, &mut header)? {
        let ts_raw = i32::from_be_bytes([header[0], header[1], header[2], header[3]]);
        let pkt_len = i32::from_be_bytes([header[4], header[5], header[6], header[7]]);
        if pkt_len <= 0 || (pkt_len as usize) > MAX_SINGLE_PACKET_BYTES {
            break;
        }
        let pkt_len = pkt_len as usize;
        scratch.resize(pkt_len, 0);
        if !read_exact_or_eof(&mut reader, &mut scratch)? {
            break;
        }
        total_raw_packets = total_raw_packets.saturating_add(1);
        let ts_ms = ts_raw.max(0) as u32;
        if ts_ms > max_ts_ms {
            max_ts_ms = ts_ms;
        }

        let mut pr = Reader::new(&scratch);
        let Some(pid) = pr.read_varint() else {
            continue;
        };
        if !keep_p47_packet(pid) {
            continue;
        }
        let body = pr.remaining_slice();
        if pid == 0x21 {
            transcode_chunk_data(body, ts_ms, &mut data, &mut entries);
            continue;
        }
        if pid == 0x26 {
            transcode_map_chunk_bulk(body, ts_ms, &mut data, &mut entries);
            continue;
        }
        let offset = match u32::try_from(data.len()) {
            Ok(v) => v,
            Err(_) => break,
        };
        let len = body.len() as u32;
        data.extend_from_slice(body);
        entries.push(PacketEntry {
            ts_ms,
            offset,
            len,
            pid: pid as u8,
        });
    }

    data.shrink_to_fit();
    entries.shrink_to_fit();

    Ok(PacketStore {
        metadata,
        total_raw_packets,
        duration_ms: max_ts_ms,
        data,
        entries,
    })
}
