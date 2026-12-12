# OmniShare

Multi-channel device-to-device file sharing app built with Angular.

## Active Channels
- **Optical Share** — Encrypted, air-gapped file & quick-note transfer between nearby screens and cameras using Zstandard compression, AES-256-GCM encryption, Reed-Solomon ECC, and LT + GF(2) fountain codes.
- **P2P Direct Share (WebRTC + 6-Digit Room)** — Direct browser-to-browser DataChannel streaming with a 6-digit code, trickle-ICE signaling, and automatic E2E-encrypted (`ECDH P-256` + `AES-256-GCM`) memory-only WebSocket relay fallback (`npm run relay`).
  - On static hosts (e.g. GitHub Pages) the app uses the built-in public relay (`PUBLIC_RELAY_WS_URL` in [src/app/shared/live-room-session.ts](src/app/shared/live-room-session.ts)). The relay is a free Render web service deployed from [render.yaml](render.yaml); it sleeps after ~15 min idle, so the first connect may take up to a minute to wake.
- **Local Wi-Fi Drop** — Zero-STUN LAN WebRTC transfer with optical pairing frames and optional local-tab Room PIN pairing.
- **Acoustic / Text Drop** — Dual-Band 4-FSK speaker-to-microphone modem (Audible Chime & Near-Ultrasonic) protected by CRC-32 and Reed-Solomon ECC.

## Development
```bash
npm install
npm start
npm test
npm run build
```

## Deploy to GitHub Pages
```bash
npm run deploy
```
