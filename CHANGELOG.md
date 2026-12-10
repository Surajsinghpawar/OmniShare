# Changelog

All notable changes to OmniShare are documented in this file.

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
