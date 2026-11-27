# MCPR Viewer

Minecraft Web replay viewer built with Rust WebAssembly and Three.js for Minecraft 1.8.9 (`p47`) `.mcpr` recordings.

## Architecture

- **Rust WASM Core (`crates/mcpr-core`)**: Runs inside a dedicated Web Worker (`src/worker/replay.worker.ts`).
  - Streams and decompresses `.mcpr` ZIP archives (`recording.tmcpr` + `metaData.json`).
  - Decodes Minecraft 1.8.9 (`p47`) world, entity, equipment, inventory, scoreboard, and chat packets.
  - Builds periodic 10s keyframes and world-reset indices for instant forward and backward scrubbing.
  - Extracts Hypixel Room IDs (`mini200F` / `m200F`) and player kill highlights (`a was killed by b`, `a xxxx b`).
  - Generates face-culled chunk meshes with 4-corner Ambient Occlusion and transfers typed arrays zero-copy to Three.js.
- **Three.js WebGL2 Renderer (`src/renderer/`)**:
  - Automatically races `cdn.jsdelivr.net` (global primary) and `cdn.jsdmirror.com` (China mirror) for 1.8.8 vanilla block, item, and fallback Steve textures (`?assetCdn=` override supported), caching the packed 256×256 atlas in `localStorage` for instant repeat opens.
  - Renders articulated Minecraft player models with Mojang skins (`mc-heads.net`, falling back to vanilla Steve), armor overlays, held items, attack swings, crouch pose, and hurt flashes.
  - Renders F3+B hitboxes, eye-level look rays with Ray-AABB target lock checks, and live Eye-to-Hitbox reach lines.
  - Supports **Freecam**, **Follow (3rd-person orbit)**, and **1st-Person POV** cameras with both desktop (WASD/mouse) and mobile touch controls (1-finger orbit/look, 2-finger pinch zoom/dolly, and on-screen Freecam thumbstick + altitude pad).
- **PvP Studio UI (`src/ui/`)**:
  - Timeline scrubber with clickable kill highlight dots (`-3s` jump), `Next Kill`, and Room ID jump chips.
  - Slow-mo (`0.1x–4x`) and single-tick stepping (`-1t` / `+1t`, 50ms).
  - Live PvP telemetry (Eye-to-Hitbox Reach, Center Distance, Aim Offset, Lock/Swing/Hit indicators), Hypixel Scoreboard, clickable/searchable Chat, and Armor + Hotbar HUD.

## Development

Prerequisites: Rust (`wasm32-unknown-unknown` target), `wasm-bindgen-cli` (`0.2.100`), and Bun (or Node.js).

```bash
# Run Rust unit & synthetic .mcpr integration tests
cargo test

# Build WASM bundle into src/wasm/
bun run build:wasm

# Start local dev server
bun run dev

# Full production build (WASM + TypeScript check + Vite bundle)
bun run typecheck && bun run build
```

## CI & CDN Distribution

Pushes to `main` and `v*` tags trigger `.github/workflows/build-dist.yml`, which compiles the Rust WASM core and Vite bundle and force-pushes `dist/` to the orphan `dist` branch (and `dist-<tag>` plus a Release tarball on `v*` tags). Static files on the `dist` branch can be served directly over `cdn.jsdmirror.com/gh/MiaM1ku/mcpr-viewer@dist/assets/{app.js,app.css,mcpr_core_bg.wasm}` (or pinned to a specific commit/tag).

## Embedding / URL Parameters

Open a remote `.mcpr` automatically via query parameters:

```text
/?url=https%3A%2F%2Fexample.com%2Freplay.mcpr&player=cdFrostabu&t=143000
```

Supported `window.postMessage` bridge for parent iframes:

- Child -> Parent: `{ type: "mcpr-viewer:ready" }` and `{ type: "mcpr-viewer:loaded", summary }`
- Parent -> Child: `{ type: "mcpr-viewer:load", url, player, startMs }` and `{ type: "mcpr-viewer:seek", ms }`

## Hotkeys

| Key | Action |
| --- | --- |
| `1` / `2` / `3` | Switch camera: Freecam / Follow / 1st-Person POV |
| `Space` / `K` | Play / Pause (`K` always pauses; `Space` flies up in Freecam) |
| `,` / `.` | Step `-1` tick / `+1` tick (`±50ms`) |
| `←` / `→` | Seek `-5s` / `+5s` |
| `B` / `V` / `R` | Toggle Hitboxes / Look Rays / Reach Line |
| `N` | Jump to next kill highlight (`-3s`) |
| `T` | Teleport Freecam to tracked player |
| `WASD` + `Space`/`Shift` | Move in Freecam (Drag or double-click to look, scroll adjusts speed) |
