//! Room ID (`mini200F`/`m200F`) and player kill highlight (`a was killed by b`,
//! `a xxxx b`) extractor executed during `.mcpr` ingest.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomMarker {
    pub id: String,
    pub short_id: Option<String>,
    pub first_ms: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HighlightMarker {
    pub kind: String,
    pub ts_ms: u32,
    pub victim: String,
    pub text: String,
    pub final_kill: bool,
}

pub fn strip_mc_formatting(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '§' {
            let _ = chars.next();
            continue;
        }
        out.push(c);
    }
    out
}

pub fn flatten_json_chat(raw: &str) -> String {
    let Ok(val) = serde_json::from_str::<serde_json::Value>(raw) else {
        return raw.to_string();
    };
    let mut out = String::new();
    flatten_value(&val, &mut out);
    out
}

fn flatten_value(val: &serde_json::Value, out: &mut String) {
    match val {
        serde_json::Value::String(s) => out.push_str(s),
        serde_json::Value::Object(map) => {
            if let Some(serde_json::Value::String(t)) = map.get("text") {
                out.push_str(t);
            }
            if let Some(serde_json::Value::Array(extra)) = map.get("extra") {
                for item in extra {
                    flatten_value(item, out);
                }
            }
            if let Some(serde_json::Value::Array(with)) = map.get("with") {
                for item in with {
                    out.push(' ');
                    flatten_value(item, out);
                }
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                flatten_value(item, out);
            }
        }
        _ => {}
    }
}

pub fn normalize_room(raw: &str) -> Option<(String, String, Option<String>)> {
    let s = raw.trim();
    if s.len() < 2 || s.len() > 24 {
        return None;
    }
    let lower = s.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix("mini") {
        if is_room_suffix(rest) {
            let up = rest.to_ascii_uppercase();
            return Some((format!("mini:{rest}"), format!("mini{up}"), Some(format!("m{up}"))));
        }
    }
    if let Some(rest) = lower.strip_prefix("mega") {
        if is_room_suffix(rest) {
            let up = rest.to_ascii_uppercase();
            return Some((format!("mega:{rest}"), format!("mega{up}"), Some(format!("M{up}"))));
        }
    }
    if let Some(rest) = s.strip_prefix('m') {
        if is_room_suffix(rest) {
            let up = rest.to_ascii_uppercase();
            return Some((
                format!("mini:{}", rest.to_ascii_lowercase()),
                format!("mini{up}"),
                Some(format!("m{up}")),
            ));
        }
    }
    if let Some(rest) = s.strip_prefix('M') {
        if is_room_suffix(rest) {
            let up = rest.to_ascii_uppercase();
            return Some((
                format!("mega:{}", rest.to_ascii_lowercase()),
                format!("mega{up}"),
                Some(format!("M{up}")),
            ));
        }
    }
    Some((format!("raw:{lower}"), s.to_string(), None))
}

fn is_room_suffix(rest: &str) -> bool {
    let bytes = rest.as_bytes();
    if bytes.len() < 2 || bytes.len() > 8 {
        return false;
    }
    let mut digits = 0;
    let mut letters = 0;
    for &b in bytes {
        if b.is_ascii_digit() && letters == 0 {
            digits += 1;
        } else if b.is_ascii_alphabetic() && digits > 0 {
            letters += 1;
        } else {
            return false;
        }
    }
    digits >= 1 && (1..=2).contains(&letters)
}

pub fn collect_rooms_from_plain(
    plain: &str,
    ts_ms: u32,
    rooms: &mut HashMap<String, RoomMarker>,
) {
    if rooms.len() >= 64 {
        return;
    }
    // Check "Sending you to <room>!"
    if let Some(idx) = plain.find("Sending you to ") {
        let rest = &plain[idx + "Sending you to ".len()..];
        let token: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .collect();
        if let Some((k, id, short_id)) = normalize_room(&token) {
            rooms
                .entry(k)
                .and_modify(|r| r.first_ms = r.first_ms.min(ts_ms))
                .or_insert(RoomMarker {
                    id,
                    short_id,
                    first_ms: ts_ms,
                });
        }
    }
    // Check explicit mini/mega tokens anywhere in chat or scoreboard text.
    for word in plain.split(|c: char| !c.is_ascii_alphanumeric()) {
        let lower = word.to_ascii_lowercase();
        if (lower.starts_with("mini") || lower.starts_with("mega")) && word.len() >= 6 && word.len() <= 12 {
            if let Some((k, id, short_id)) = normalize_room(word) {
                rooms
                    .entry(k)
                    .and_modify(|r| r.first_ms = r.first_ms.min(ts_ms))
                    .or_insert(RoomMarker {
                        id,
                        short_id,
                        first_ms: ts_ms,
                    });
            }
        }
    }
}

const NON_KILL_PREFIXES: &[&str] = &[
    "bed destruction",
    "team eliminated",
    "1st killer",
    "2nd killer",
    "3rd killer",
    "sending you to ",
    "you ",
    "your ",
    "now playing",
    "click here",
];

const NON_KILL_SUBSTRINGS: &[&str] = &[
    "joined the lobby",
    "has joined",
    "has quit",
    "left the game",
    "purchased ",
    "activated ",
    "revived ",
    "healed ",
    "friend request",
    "invited ",
    "party",
    "guild ",
    "whispered",
    "traded with",
    "gifted ",
    "tipped ",
    "winner!",
    "slumber hotel",
];

const PASSIVE_STARTS: &[&str] = &[
    "was ",
    "got ",
    "were ",
    "fell ",
    "walked ",
    "burned ",
    "burnt ",
    "drowned ",
    "died ",
    "blew ",
    "suffocated ",
    "tried ",
    "hit ",
    "disconnected ",
    "slipped ",
    "went ",
    "froze ",
    "withered ",
    "starved ",
];

const PASSIVE_ENDS: &[&str] = &[
    "by",
    "fighting",
    "escaping",
    "fleeing",
    "from",
    "to",
    "of",
    "against",
];

const COMBAT_KEYWORDS: &[&str] = &[
    "kill", "slain", "slay", "void", "cliff", "eliminat", "destroy", "shot", "snipe", "blown",
    "explod", "knock", "push", "throw", "threw", "launch", "yeet", "rekt", "wreck", "smack",
    "bonk", "struck", "stab", "slash", "slice", "burn", "toast", "cook", "roast", "fry", "fried",
    "melt", "vaporiz", "obliterat", "crush", "smash", "drown", "fall", "fell", "death", "die",
    "dead", "doom", "finish", "defeat", "beat", "combo", "crit", "pwn", "clap", "dunk", "bop",
    "whack", "fight", "escap", "flee", "murder", "execut", "zap", "shock", "fireball", "arrow",
    "击杀", "杀死", "打入虚空", "推下", "淘汰",
];

fn is_mc_name(token: &str) -> bool {
    (3..=16).contains(&token.len()) && token.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

fn strip_rank_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_bracket = false;
    for ch in s.chars() {
        if ch == '[' {
            in_bracket = true;
            continue;
        }
        if ch == ']' && in_bracket {
            in_bracket = false;
            continue;
        }
        if !in_bracket {
            out.push(ch);
        }
    }
    out
}

/// Matches `a was killed by b` or `a xxxx b` where `b` equals `player_name`
/// (case-insensitive) and `a` is another player.
pub fn match_player_kill_highlight(
    plain_raw: &str,
    player_name: &str,
    ts_ms: u32,
) -> Option<HighlightMarker> {
    let target = player_name.trim();
    if target.is_empty() {
        return None;
    }
    let clean: String = strip_mc_formatting(plain_raw)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if clean.len() < 8 || clean.len() > 220 {
        return None;
    }
    let lower = clean.to_ascii_lowercase();
    let target_lower = target.to_ascii_lowercase();
    if !lower.contains(&target_lower) {
        return None;
    }
    if NON_KILL_PREFIXES.iter().any(|p| lower.starts_with(p)) {
        return None;
    }
    if NON_KILL_SUBSTRINGS.iter().any(|s| lower.contains(s)) {
        return None;
    }
    // Reject normal player chat `Name: message`.
    if let Some(colon) = clean.find(": ") {
        if colon < 48 {
            return None;
        }
    }

    let stripped = strip_rank_tags(&clean);
    let words: Vec<&str> = stripped
        .split_whitespace()
        .map(|w| w.trim_matches(|c: char| matches!(c, '☠' | '⚔' | '✦' | '★' | '»' | '>' | '•' | '·')))
        .filter(|w| !w.is_empty())
        .collect();
    if words.len() < 3 {
        return None;
    }

    let victim = words[0];
    if !is_mc_name(victim) || victim.eq_ignore_ascii_case(target) {
        return None;
    }

    // Locate killer token (`b`) near the end (allowing trailing `FINAL KILL!`, `using Katana.`, `'s snowball`).
    let mut killer_idx = None;
    for (i, w) in words.iter().enumerate().skip(2) {
        let base = w
            .trim_end_matches(|c: char| matches!(c, '.' | '!' | ',' | '?'))
            .strip_suffix("'s")
            .unwrap_or_else(|| w.trim_end_matches(|c: char| matches!(c, '.' | '!' | ',' | '?')));
        if base.eq_ignore_ascii_case(target) {
            killer_idx = Some(i);
            break;
        }
    }
    let k_idx = killer_idx?;
    if k_idx < 2 {
        return None;
    }
    let trailing = &words[k_idx + 1..];
    if !trailing.is_empty() {
        let first_trail = trailing[0].to_ascii_lowercase();
        let valid_trail = first_trail == "final"
            || first_trail == "double"
            || first_trail == "triple"
            || first_trail == "using"
            || first_trail == "with"
            || words[k_idx].contains("'s");
        if !valid_trail {
            return None;
        }
    }

    let middle = words[1..k_idx].join(" ");
    let middle_lower = format!("{} ", middle.to_ascii_lowercase());
    let last_middle = words[k_idx - 1].to_ascii_lowercase();
    let is_passive = PASSIVE_STARTS.iter().any(|p| middle_lower.starts_with(p))
        && PASSIVE_ENDS.iter().any(|e| last_middle == *e);
    let has_keyword = COMBAT_KEYWORDS.iter().any(|k| middle_lower.contains(k));
    if !is_passive && !has_keyword {
        return None;
    }

    let final_kill = lower.contains("final kill");
    Some(HighlightMarker {
        kind: "kill".into(),
        ts_ms,
        victim: victim.to_string(),
        text: clean.chars().take(180).collect(),
        final_kill,
    })
}
