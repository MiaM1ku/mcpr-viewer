//! Fast zero-allocation Minecraft 1.8.9 (p47) wire reader helpers.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemSlot {
    pub item_id: i16,
    pub count: u8,
    pub damage: i16,
    pub enchanted: bool,
}

pub struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    #[inline]
    pub fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    #[inline]
    pub fn remaining(&self) -> usize {
        self.buf.len().saturating_sub(self.pos)
    }

    #[inline]
    pub fn remaining_slice(&self) -> &'a [u8] {
        &self.buf[self.pos..]
    }

    #[inline]
    pub fn pos(&self) -> usize {
        self.pos
    }

    #[inline]
    pub fn skip(&mut self, n: usize) -> Option<()> {
        if self.pos.checked_add(n)? > self.buf.len() {
            return None;
        }
        self.pos += n;
        Some(())
    }

    #[inline]
    pub fn read_u8(&mut self) -> Option<u8> {
        let b = *self.buf.get(self.pos)?;
        self.pos += 1;
        Some(b)
    }

    #[inline]
    pub fn read_i8(&mut self) -> Option<i8> {
        self.read_u8().map(|b| b as i8)
    }

    #[inline]
    pub fn read_bool(&mut self) -> Option<bool> {
        self.read_u8().map(|b| b != 0)
    }

    #[inline]
    pub fn read_i16(&mut self) -> Option<i16> {
        let bytes = self.read_bytes(2)?;
        Some(i16::from_be_bytes([bytes[0], bytes[1]]))
    }

    #[inline]
    pub fn read_u16(&mut self) -> Option<u16> {
        let bytes = self.read_bytes(2)?;
        Some(u16::from_be_bytes([bytes[0], bytes[1]]))
    }

    #[inline]
    pub fn read_i32(&mut self) -> Option<i32> {
        let bytes = self.read_bytes(4)?;
        Some(i32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]))
    }

    #[inline]
    pub fn read_i64(&mut self) -> Option<i64> {
        let bytes = self.read_bytes(8)?;
        Some(i64::from_be_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ]))
    }

    #[inline]
    pub fn read_f32(&mut self) -> Option<f32> {
        self.read_i32().map(|v| f32::from_bits(v as u32))
    }

    #[inline]
    pub fn read_f64(&mut self) -> Option<f64> {
        self.read_i64().map(|v| f64::from_bits(v as u64))
    }

    #[inline]
    pub fn read_bytes(&mut self, n: usize) -> Option<&'a [u8]> {
        let end = self.pos.checked_add(n)?;
        if end > self.buf.len() {
            return None;
        }
        let slice = &self.buf[self.pos..end];
        self.pos = end;
        Some(slice)
    }

    #[inline]
    pub fn read_varint(&mut self) -> Option<i32> {
        let mut value: i32 = 0;
        let mut shift = 0;
        for _ in 0..5 {
            let b = self.read_u8()?;
            value |= ((b & 0x7f) as i32) << shift;
            if (b & 0x80) == 0 {
                return Some(value);
            }
            shift += 7;
        }
        None
    }

    pub fn read_string(&mut self) -> Option<&'a str> {
        let len = self.read_varint()?;
        if len < 0 {
            return None;
        }
        let bytes = self.read_bytes(len as usize)?;
        std::str::from_utf8(bytes).ok()
    }

    pub fn read_string_lossy(&mut self) -> Option<String> {
        let len = self.read_varint()?;
        if len < 0 {
            return None;
        }
        let bytes = self.read_bytes(len as usize)?;
        Some(String::from_utf8_lossy(bytes).into_owned())
    }

    pub fn read_uuid_bytes(&mut self) -> Option<[u8; 16]> {
        let b = self.read_bytes(16)?;
        let mut out = [0u8; 16];
        out.copy_from_slice(b);
        Some(out)
    }

    /// Decodes a Minecraft 1.8.9 packed 64-bit BlockPos:
    /// x: 26-bit signed (bits 38..64), y: 12-bit signed (bits 26..38), z: 26-bit signed (bits 0..26).
    #[inline]
    pub fn read_position_18(&mut self) -> Option<(i32, i32, i32)> {
        let val = self.read_i64()?;
        let x = (val >> 38) as i32;
        let y = ((val >> 26) & 0xfff) as i32;
        let y = if y >= 2048 { y - 4096 } else { y };
        let z = ((val << 38) >> 38) as i32;
        Some((x, y, z))
    }

    /// Reads a Minecraft 1.8.9 `Slot` structure and skips any attached NBT payload.
    pub fn read_slot_18(&mut self) -> Option<Option<ItemSlot>> {
        let item_id = self.read_i16()?;
        if item_id < 0 {
            return Some(None);
        }
        let count = self.read_u8()?;
        let damage = self.read_i16()?;
        let nbt_start = self.pos;
        let nbt_type = self.read_u8()?;
        let mut enchanted = false;
        if nbt_type != 0 {
            let name_len = self.read_u16()? as usize;
            self.skip(name_len)?;
            self.skip_nbt_payload(nbt_type, 0)?;
            let nbt_bytes = &self.buf[nbt_start..self.pos];
            // Fast check for `ench` compound key on enchanted armor / weapons.
            enchanted = nbt_bytes.windows(4).any(|w| w == b"ench");
        }
        Some(Some(ItemSlot {
            item_id,
            count,
            damage,
            enchanted,
        }))
    }

    fn skip_nbt_payload(&mut self, tag_type: u8, depth: usize) -> Option<()> {
        if depth > 48 {
            return None;
        }
        match tag_type {
            0 => Some(()),
            1 => self.skip(1),
            2 => self.skip(2),
            3 | 5 => self.skip(4),
            4 | 6 => self.skip(8),
            7 => {
                let len = self.read_i32()?;
                if len < 0 {
                    return None;
                }
                self.skip(len as usize)
            }
            8 => {
                let len = self.read_u16()? as usize;
                self.skip(len)
            }
            9 => {
                let elem_type = self.read_u8()?;
                let count = self.read_i32()?;
                if count <= 0 {
                    return Some(());
                }
                for _ in 0..count {
                    self.skip_nbt_payload(elem_type, depth + 1)?;
                }
                Some(())
            }
            10 => {
                loop {
                    let child_type = self.read_u8()?;
                    if child_type == 0 {
                        return Some(());
                    }
                    let name_len = self.read_u16()? as usize;
                    self.skip(name_len)?;
                    self.skip_nbt_payload(child_type, depth + 1)?;
                }
            }
            11 => {
                let len = self.read_i32()?;
                if len < 0 {
                    return None;
                }
                self.skip((len as usize).checked_mul(4)?)
            }
            12 => {
                let len = self.read_i32()?;
                if len < 0 {
                    return None;
                }
                self.skip((len as usize).checked_mul(8)?)
            }
            _ => None,
        }
    }
}

pub fn format_uuid(bytes: &[u8; 16]) -> String {
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0], bytes[1], bytes[2], bytes[3],
        bytes[4], bytes[5],
        bytes[6], bytes[7],
        bytes[8], bytes[9],
        bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15],
    )
}

pub fn parse_uuid_str(raw: &str) -> Option<[u8; 16]> {
    let hex: String = raw.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if hex.len() != 32 {
        return None;
    }
    let mut out = [0u8; 16];
    for i in 0..16 {
        out[i] = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).ok()?;
    }
    Some(out)
}
