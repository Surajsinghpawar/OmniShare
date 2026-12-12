# Changelog

All notable changes to OmniShare are documented in this file.

## [1.4.2] - 2026-12-13

### Improved
- **Unified UI System**: Extracted the animated mode switcher, page shell/hero, drop zone, file list, pairing panels, TURN panel, code inputs, and error diagnostics into a single shared stylesheet (`src/styles.scss`) — all four share channels (Optical, P2P, Local Wi-Fi, Acoustic) now render identical controls and switchers instead of four divergent copies.
- **Consistent Interactions**: Every share channel now gets the same hover states, sliding-tab animation, drop-zone feedback, and focus rings; added visible keyboard focus rings for all interactive controls.
- **Density Card Polish**: Upgraded the shared density cards to the richer icon+description layout (hover states, active icon fill) previously only in Optical Share.
- **CSS Deduplication**: Removed ~700 lines of duplicated component CSS (legacy unused switchers, byte-identical HUD/density/panel blocks, dead `.fullscreen-fps`/`.fallback-link` rules), shrinking `optical-share.scss` below the 8 kB component-style budget.

## [1.4.1] - 2026-12-13

### Added
- **Built-in Public Relay for 6-Digit Code Pairing**: Static deployments (e.g. GitHub Pages) now default to the E2E-encrypted signaling relay hosted on Render (`wss://omnishare-relay.onrender.com/ws`), deployed from the bundled `render.yaml` — no local WebSocket server needed. The relay only ever forwards ECDH-derived AES-256-GCM ciphertext and rooms are memory-only.

### Improved
- **Free-Tier Cold Starts**: The app pre-warms the relay `/health` endpoint before the WebSocket handshake (waking sleeping Render services), shows a "waking from sleep" hint after a few seconds, and retries the handshake up to 2 times before surfacing a diagnostic.
- **Relay Diagnostics**: Distinct, actionable error messages for unreachable hosts, sleeping Render services, non-relay servers, and dev-proxy misconfigurations; a lost signaling connection now fails the session explicitly instead of hanging.
- **P2P Failure Guidance**: Direct-P2P failure diagnostics (Serverless Code & Local Wi-Fi Drop) now suggest 6-Digit Room mode as a workaround, since it falls back to the encrypted public relay when direct UDP is blocked by firewalls or AP isolation.

### Fixed
- **Signaling WebSocket Race**: A race on the signaling WebSocket could drop messages that arrived while handlers were being attached, occasionally stalling room creation or joining.

## [1.4.0] - 2026-12-12

### Added
- **Adaptive Sender Mode**: Added an "Auto-adapt density & FPS" toggle that automatically adjusts grid density and frame rate during transmission based on live link quality (SNR estimate, packet loss, scan FPS, and lock rate reported by the receiver).
- **Receiver Link-Quality Feedback**: Receiver now streams per-transmission quality metrics back to the sender over a BroadcastChannel feedback channel (`startFeedback`/`stopFeedback` in `ReceiverManager`), with `enableAdaptiveMode`/`adaptToLinkQuality` in `TransmissionManager`.
- **Audio Alignment Feedback Tones**: Receiver plays short Web Audio tones indicating alignment quality, so the phone can be aimed by ear without watching the screen.
- **Camera Focus Controls**: Added tap-to-refocus, focus lock (`Lock AF`), and single-shot autofocus coordination (`lockSingleShotFocus` in `camera-focus.ts`) with live focus hints during camera scanning.
- **Fullscreen Sender Display Controls**: During sending, added cycling controls for fullscreen background (gray/black/light), pattern size (small/medium/large), and sender frame rate (12–30 fps).
- **Sliding Tab Indicator**: Added a shared `measureActiveTabSlot` sliding-tab indicator, now used in both Optical Share and P2P Direct Share mode switchers.

## [1.3.1] - 2026-12-10

### Added
- **In-App Release Changelog**: Clicking the version badge (`v1.3.1`) in the header opens a modal showing the release history for each version.

### Fixed
- **Optical Share (Large Transfers)**: Fixed transfers with more than 256 missing packets (such as 7,641-packet files in Ultra/Color modes) stalling near completion (e.g., stuck at `7640 / 7641`) by adding symbolic peeling + inactivation decoding (`solveLargeWithInactivation`) in `FountainDecoder`.
- **Receiver Progress Display**: Capped `ReceiverManager.recoveryPercent` at `99%` while actively receiving so near-complete transfers do not display `100%` before decryption begins.

### Tests
- Added large-transfer recovery regression test (`7,641` packets with 15% packet drop) in `optical-protocol.spec.ts`.
- Added `ReceiverManager` progress cap test in `transmission-manager.spec.ts`.

## [1.3.0] - 2026-12-06

### Added
- **Color RGB Optical Modes**: Added `Hyper RGB` (2.43 KB/frame), `Mega RGB` (3.65 KB/frame), and `Max RGB` (4.61 KB/frame) optical profiles with 3D color LUT classification, spatial illumination calibration, and automatic B/W ↔ Color handoff.
- **Color Camera Processor**: Added `CameraColorProcessor` and its dedicated web worker with dynamic ROI crop tracking and digital zoom support.
- **Receiver Telemetry**: Added live `scanFps` window calculation and `effectivePackets` progress tracking including buffered fountain equations.
- **UI Animations & Styling**: Added entrance, pulse, reticle, and scan-beam animations along with responsive layout improvements.

## [1.2.0] - 2026-12-06

### Added
- **Ultra B/W Optical Mode**: Added `Ultra` (160×120, 2.05 KB/frame) B/W optical density with auto-detection and lens barrel-distortion compensation.
- **Screen Wake Lock**: Added wake lock management during active sending, camera scanning, and receiving.

### Improved
- Improved Reed-Solomon error correction performance and expanded the GF(2) fountain tail solver limit to 256 variables.

## [1.1.0] - 2026-12-05

### Added
- **P2P Direct Share (WebRTC)**: Added browser-to-browser DataChannel file and note transfer with 6-digit room pairing, trickle-ICE signaling, and E2E-encrypted (`ECDH P-256` + `AES-256-GCM`) WebSocket relay fallback.
- **Local Wi-Fi Drop**: Added zero-STUN LAN WebRTC transfer with optical pairing and Room PIN support.
- **Acoustic / Text Drop**: Added dual-band 4-FSK speaker-to-microphone modem (Audible Chime & Near-Ultrasonic) with CRC-32 and Reed-Solomon ECC.
- **Cross-Channel Handoff & Theme**: Added quick-note / file handoff across channels, dark theme toggle, and GitHub Pages relay guard.

## [1.0.0] - 2026-12-04

### Added
- Initial release of **OmniShare** with **Optical Share** (B/W `Standard` 832 B/frame and `Turbo` 1.28 KB/frame), Zstandard compression, AES-256-GCM encryption, Reed-Solomon ECC, LT + GF(2) fountain codes, and the **Share Channels** hub.
