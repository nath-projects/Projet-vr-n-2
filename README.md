# SpatialDeck WebXR — Augmented Reality PC Environment

SpatialDeck WebXR turns a smartphone into an augmented reality monitor for your desktop computer. It renders a curved or flat floating 3D PC screen over your smartphone's live physical camera feed, with real-time peer-to-peer WebRTC desktop streaming, WebXR spatial anchoring (and honest 3DoF orientation fallback on iOS/non-WebXR browsers), and dual-hand 21-landmark articulated 3D hand rigs.

## Modular XR Blocks Architecture (`src/blocks/`)

- **`CameraPassthroughBlock`**: Live `getUserMedia` rear camera feed (`object-fit: cover` behind transparent WebGL canvas) + WebXR native passthrough coordination.
- **`WebXRSessionBlock`**: XR Blocks (`xb.Core`, `xb.Script`) session lifecycle, `immersive-ar` negotiation, and `RoomEnvironment` PBR lighting.
- **`SpatialTrackingBlock`**: WebXR `hit-test` reticle + `XRAnchor` world anchoring (`xb.core.world.anchors`), plus explicit `DeviceOrientationEvent` 3DoF gyroscope fallback.
- **`PCStreamingBlock`**: WebSocket `/ws` signaling client + WebRTC P2P sender/receiver with codec preference, `maxFramerate` up to 120 FPS, adaptive bitrate, and real `RTCPeerConnection.getStats()`.
- **`VirtualMonitorBlock`**: Parametric curved/flat 3D monitor mesh (`THREE.VideoTexture` with `SRGBColorSpace` and anisotropic filtering), metallic bezel, and smooth damping.
- **`HandTrackingBlock`**: Real-time 21-landmark tracking for left & right hands via WebXR `XRHand` or MediaPipe Tasks Vision `HandLandmarker` (local WASM + cached model proxy).
- **`HandRigBlock`**: Articulated 3D hand skeletons (21 joints, 23 anatomical bones/palm bridge, wrist cuff, pinch halo) in Realistic, Holographic, and Wireframe styles.
- **`InteractionBlock`**: Touch drag repositioning, 2-finger pinch resize, and 3D hand pinch-to-move interaction.
- **`PerformanceMonitorBlock`**: Live measured Render FPS, Display Hz, Incoming Video FPS, Resolution, Latency, Bitrate, and Hand Tracking FPS.
- **`SettingsBlock`**: Persistent settings and device/browser capability probing.

## Installation & Running Locally

```bash
npm install
npm run dev
```

The Node.js Express + WebSocket signaling + Vite server starts on port `3000` (`http://0.0.0.0:3000`).

### Important HTTPS Requirement for Smartphones

Mobile browsers (Android Chrome & iOS Safari) require a **secure context (HTTPS)** to grant access to:
- `navigator.mediaDevices.getUserMedia` (rear camera passthrough)
- `navigator.xr` (WebXR `immersive-ar` sessions)
- `DeviceOrientationEvent.requestPermission` (iOS gyroscope)

When testing across your local Wi-Fi network (PC on `https://<LAN-IP>:3000` and smartphone scanning the QR code), terminate TLS in front of port `3000` using Caddy, Nginx, `mkcert`, or a reverse tunnel.

## Production Build & Deployment

```bash
npm run build
NODE_ENV=production PORT=3000 npm start
```

Optional environment variables for strict NAT traversal:
- `PORT` (default `3000`)
- `TURN_URL` (e.g. `turn:turn.example.com:3478`)
- `TURN_USERNAME`
- `TURN_CREDENTIAL`

## Running Tests

```bash
npm test
npm run lint
```
