import type {
  CodecPreference,
  PeerRole,
  SpatialSettings,
  StreamConnectionState,
} from '../types/xr';
import { normalizeRoomCode } from '../utils/signalingProtocol';
import type { XREventBus } from './EventBus';

export interface StreamStatsSnapshot {
  fps: number;
  width: number;
  height: number;
  rttMs: number;
  bitrateMbps: number;
  packetLossPercent: number;
  codec: string;
}

export class PCStreamingBlock {
  private ws: WebSocket | null = null;
  private pc: RTCPeerConnection | null = null;
  private role: PeerRole = 'viewer';
  private roomCode = '';
  private peerPresent = false;
  private state: StreamConnectionState = 'disconnected';
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private statsTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private lastBytesSample = 0;
  private lastBytesTimestamp = 0;
  private disposed = false;
  private inFlightCreateRole: PeerRole | null = null;
  private latestStats: StreamStatsSnapshot = {
    fps: 0,
    width: 0,
    height: 0,
    rttMs: 0,
    bitrateMbps: 0,
    packetLossPercent: 0,
    codec: '—',
  };
  private currentSettings: SpatialSettings;

  constructor(private bus: XREventBus, initialSettings: SpatialSettings) {
    this.currentSettings = initialSettings;
  }

  updateSettings(settings: SpatialSettings): void {
    this.currentSettings = settings;
    if (this.role === 'sender' && this.pc) {
      void this.applySenderEncodingParams();
    }
  }

  getState(): StreamConnectionState {
    return this.state;
  }

  getRoomCode(): string {
    return this.roomCode;
  }

  getLatestStats(): StreamStatsSnapshot {
    return { ...this.latestStats };
  }

  getRemoteStream(): MediaStream | null {
    return this.remoteStream;
  }

  async loadIceConfig(): Promise<void> {
    const servers: RTCIceServer[] = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ];
    try {
      const resp = await fetch('/api/ice-config');
      if (resp.ok) {
        const data = (await resp.json()) as { iceServers?: RTCIceServer[] };
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          servers.splice(0, servers.length, ...data.iceServers);
        }
      }
    } catch {
      // Fall back to default public STUN
    }

    if (this.currentSettings.turnServerUrl.trim()) {
      servers.push({
        urls: this.currentSettings.turnServerUrl.trim(),
        username: this.currentSettings.turnUsername.trim() || undefined,
        credential: this.currentSettings.turnCredential.trim() || undefined,
      });
    }

    this.iceServers = servers;
  }

  async connectAndCreateRoom(role: PeerRole, deviceLabel?: string): Promise<void> {
    if (
      this.inFlightCreateRole === role &&
      this.ws &&
      (this.ws.readyState === WebSocket.CONNECTING ||
        this.ws.readyState === WebSocket.OPEN)
    ) {
      return;
    }
    this.inFlightCreateRole = role;
    this.role = role;
    this.roomCode = '';
    await this.loadIceConfig();
    if (this.disposed || this.inFlightCreateRole !== role) return;
    this.openSignalingSocket(() => {
      this.inFlightCreateRole = null;
      this.sendSignaling({
        type: 'room:create',
        role,
        deviceLabel,
      });
    });
  }

  async connectAndJoinRoom(
    role: PeerRole,
    rawCode: string,
    deviceLabel?: string
  ): Promise<void> {
    const code = normalizeRoomCode(rawCode);
    if (code.length !== 6) {
      this.setState('error', 'Enter a valid 6-character pairing code.');
      return;
    }
    this.inFlightCreateRole = null;
    this.role = role;
    this.roomCode = code;
    await this.loadIceConfig();
    if (this.disposed) return;
    this.openSignalingSocket(() => {
      this.sendSignaling({
        type: 'room:join',
        role,
        roomCode: code,
        deviceLabel,
      });
    });
  }

  async attachLocalStream(stream: MediaStream | null): Promise<void> {
    this.localStream = stream;
    if (!this.pc) return;

    const existingSenders = this.pc.getSenders();
    for (const sender of existingSenders) {
      if (sender.track) {
        this.pc.removeTrack(sender);
      }
    }

    if (stream) {
      for (const track of stream.getVideoTracks()) {
        if ('contentHint' in track) {
          track.contentHint = 'detail';
        }
        this.pc.addTrack(track, stream);
      }
      this.applyCodecPreferences(this.currentSettings.codecPreference);
      await this.applySenderEncodingParams();
      if (this.peerPresent) {
        await this.createAndSendOffer();
      }
    }
  }

  disconnect(): void {
    this.inFlightCreateRole = null;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.stopStatsLoop();
    this.closePeerConnection();
    if (this.ws) {
      this.safeCloseSocket(this.ws);
      this.ws = null;
    }
    this.peerPresent = false;
    this.remoteStream = null;
    this.bus.emit('stream:track', { stream: null, width: 0, height: 0 });
    this.setState('disconnected');
  }

  dispose(): void {
    this.disposed = true;
    this.disconnect();
  }

  private safeCloseSocket(socket: WebSocket): void {
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    if (socket.readyState === WebSocket.CONNECTING) {
      socket.onopen = () => {
        try {
          socket.close();
        } catch {
          // Ignore close errors
        }
      };
    } else if (socket.readyState === WebSocket.OPEN) {
      socket.onopen = null;
      socket.close();
    } else {
      socket.onopen = null;
    }
  }

  private openSignalingSocket(onOpen: () => void): void {
    if (this.ws) {
      this.safeCloseSocket(this.ws);
      this.ws = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.setState('connecting-signaling');
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      if (this.disposed || this.ws !== ws) return;
      onOpen();
    };

    ws.onmessage = (event) => {
      if (this.disposed) return;
      void this.handleSignalingMessage(String(event.data));
    };

    ws.onerror = () => {
      if (this.disposed) return;
      this.setState('error', 'WebSocket signaling connection error.');
    };

    ws.onclose = () => {
      if (this.disposed || this.state === 'disconnected') return;
      this.setState('reconnecting');
      this.reconnectTimer = window.setTimeout(() => {
        if (this.disposed || !this.roomCode) return;
        this.openSignalingSocket(() => {
          this.sendSignaling({
            type: 'room:join',
            role: this.role,
            roomCode: this.roomCode,
          });
        });
      }, 2000);
    };
  }

  private async handleSignalingMessage(raw: string): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(msg.type || '');

    if (type === 'room:created') {
      this.roomCode = String(msg.roomCode || '');
      this.peerPresent = false;
      this.setState('waiting-peer');
      return;
    }

    if (type === 'room:joined') {
      this.roomCode = String(msg.roomCode || this.roomCode);
      this.peerPresent = Boolean(msg.peerPresent);
      if (this.peerPresent) {
        this.setState('negotiating');
        this.ensurePeerConnection();
        if (this.role === 'sender' && this.localStream) {
          await this.createAndSendOffer();
        }
      } else {
        this.setState('waiting-peer');
      }
      return;
    }

    if (type === 'peer:joined') {
      this.peerPresent = true;
      this.setState('negotiating');
      this.ensurePeerConnection();
      if (this.role === 'sender' && this.localStream) {
        await this.createAndSendOffer();
      }
      return;
    }

    if (type === 'peer:left') {
      this.peerPresent = false;
      this.closePeerConnection();
      this.remoteStream = null;
      this.bus.emit('stream:track', { stream: null, width: 0, height: 0 });
      this.setState('waiting-peer');
      return;
    }

    if (type === 'webrtc:offer') {
      const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
      if (!sdp) return;
      const pc = this.ensurePeerConnection();
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
      await this.flushPendingIce();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.sendSignaling({
        type: 'webrtc:answer',
        sdp: pc.localDescription?.toJSON() ?? answer,
      });
      return;
    }

    if (type === 'webrtc:answer') {
      const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
      if (!sdp || !this.pc) return;
      await this.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      await this.flushPendingIce();
      return;
    }

    if (type === 'webrtc:ice') {
      const candidate = msg.candidate as RTCIceCandidateInit | undefined;
      if (!candidate) return;
      if (this.pc && this.pc.remoteDescription) {
        await this.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
      } else {
        this.pendingIceCandidates.push(candidate);
      }
      return;
    }

    if (type === 'stream:metadata') {
      this.bus.emit('stream:metadata', {
        width: Number(msg.width || 0),
        height: Number(msg.height || 0),
        fps: Number(msg.fps || 0),
        codec: typeof msg.codec === 'string' ? msg.codec : undefined,
      });
      return;
    }

    if (type === 'error') {
      this.setState('error', String(msg.message || 'Signaling error'));
    }
  }

  private ensurePeerConnection(): RTCPeerConnection {
    if (this.pc) return this.pc;

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });
    this.pc = pc;
    this.pendingIceCandidates = [];

    if (this.role === 'viewer') {
      pc.addTransceiver('video', { direction: 'recvonly' });
    } else if (this.localStream) {
      for (const track of this.localStream.getVideoTracks()) {
        if ('contentHint' in track) track.contentHint = 'detail';
        pc.addTrack(track, this.localStream);
      }
      this.applyCodecPreferences(this.currentSettings.codecPreference);
      void this.applySenderEncodingParams();
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.sendSignaling({
          type: 'webrtc:ice',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (!this.pc) return;
      switch (pc.connectionState) {
        case 'connected':
          this.setState('connected');
          this.startStatsLoop();
          break;
        case 'connecting':
          this.setState('negotiating');
          break;
        case 'disconnected':
        case 'failed':
          this.stopStatsLoop();
          this.setState(this.peerPresent ? 'reconnecting' : 'waiting-peer');
          break;
        case 'closed':
          this.stopStatsLoop();
          break;
      }
    };

    pc.ontrack = (event) => {
      const [stream] = event.streams;
      const resolved = stream ?? new MediaStream([event.track]);
      this.remoteStream = resolved;

      // Minimize WebRTC receiver jitter buffer playout delay for AR low latency
      const receiver = event.receiver as RTCRtpReceiver & {
        playoutDelayHint?: number;
        jitterBufferTarget?: number;
      };
      if (receiver) {
        if ('playoutDelayHint' in receiver) receiver.playoutDelayHint = 0;
        if ('jitterBufferTarget' in receiver) receiver.jitterBufferTarget = 0;
      }

      const trackSettings = event.track.getSettings();
      this.bus.emit('stream:track', {
        stream: resolved,
        width: trackSettings.width ?? 0,
        height: trackSettings.height ?? 0,
      });
      this.startStatsLoop();
    };

    return pc;
  }

  private async createAndSendOffer(): Promise<void> {
    if (!this.pc) return;
    const offer = await this.pc.createOffer({
      offerToReceiveVideo: false,
      offerToReceiveAudio: false,
    });
    await this.pc.setLocalDescription(offer);
    this.sendSignaling({
      type: 'webrtc:offer',
      sdp: this.pc.localDescription?.toJSON() ?? offer,
    });
  }

  private applyCodecPreferences(pref: CodecPreference): void {
    if (!this.pc || pref === 'auto') return;
    const capabilities = RTCRtpReceiver.getCapabilities?.('video');
    if (!capabilities) return;

    const mimeTarget = `video/${pref.toLowerCase()}`;
    const preferred = capabilities.codecs.filter(
      (c) => c.mimeType.toLowerCase() === mimeTarget
    );
    const others = capabilities.codecs.filter(
      (c) => c.mimeType.toLowerCase() !== mimeTarget
    );
    if (!preferred.length) return;

    for (const transceiver of this.pc.getTransceivers()) {
      if (typeof transceiver.setCodecPreferences === 'function') {
        try {
          transceiver.setCodecPreferences([...preferred, ...others]);
        } catch {
          // Browser may reject specific profile combos
        }
      }
    }
  }

  private async applySenderEncodingParams(): Promise<void> {
    if (!this.pc) return;
    for (const sender of this.pc.getSenders()) {
      if (sender.track?.kind !== 'video') continue;
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxFramerate = this.currentSettings.targetFps;
      params.encodings[0].maxBitrate =
        Math.max(2, this.currentSettings.maxBitrateMbps) * 1_000_000;
      params.degradationPreference = 'maintain-framerate';
      try {
        await sender.setParameters(params);
      } catch {
        // Some browsers limit specific parameters before negotiation
      }
    }
  }

  private async flushPendingIce(): Promise<void> {
    if (!this.pc || !this.pc.remoteDescription) return;
    const queued = this.pendingIceCandidates.splice(0);
    for (const candidate of queued) {
      await this.pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    }
  }

  private startStatsLoop(): void {
    if (this.statsTimer !== null) return;
    this.lastBytesSample = 0;
    this.lastBytesTimestamp = performance.now();

    this.statsTimer = window.setInterval(() => {
      void this.sampleRtcStats();
    }, 500);
  }

  private stopStatsLoop(): void {
    if (this.statsTimer !== null) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  private async sampleRtcStats(): Promise<void> {
    if (!this.pc) return;
    try {
      const report = await this.pc.getStats();
      let fps = 0;
      let width = 0;
      let height = 0;
      let rttMs = 0;
      let bytes = 0;
      let packetsLost = 0;
      let packetsTotal = 0;
      let codecId = '';
      const codecs = new Map<string, string>();

      report.forEach((stat) => {
        if (stat.type === 'codec' && typeof stat.mimeType === 'string') {
          codecs.set(stat.id, stat.mimeType.replace('video/', '').toUpperCase());
        } else if (
          stat.type === 'candidate-pair' &&
          stat.state === 'succeeded' &&
          typeof stat.currentRoundTripTime === 'number'
        ) {
          rttMs = Math.round(stat.currentRoundTripTime * 1000);
        } else if (
          this.role === 'viewer' &&
          stat.type === 'inbound-rtp' &&
          stat.kind === 'video'
        ) {
          fps = Math.round(Number(stat.framesPerSecond ?? 0));
          width = Number(stat.frameWidth ?? 0);
          height = Number(stat.frameHeight ?? 0);
          bytes = Number(stat.bytesReceived ?? 0);
          packetsLost = Number(stat.packetsLost ?? 0);
          packetsTotal = packetsLost + Number(stat.packetsReceived ?? 0);
          codecId = String(stat.codecId ?? '');
        } else if (
          this.role === 'sender' &&
          stat.type === 'outbound-rtp' &&
          stat.kind === 'video'
        ) {
          fps = Math.round(Number(stat.framesPerSecond ?? 0));
          width = Number(stat.frameWidth ?? 0);
          height = Number(stat.frameHeight ?? 0);
          bytes = Number(stat.bytesSent ?? 0);
          codecId = String(stat.codecId ?? '');
        } else if (
          this.role === 'sender' &&
          stat.type === 'remote-inbound-rtp' &&
          stat.kind === 'video'
        ) {
          if (typeof stat.roundTripTime === 'number') {
            rttMs = Math.round(stat.roundTripTime * 1000);
          }
          packetsLost = Number(stat.packetsLost ?? 0);
        }
      });

      const now = performance.now();
      const elapsedSec = Math.max(0.1, (now - this.lastBytesTimestamp) / 1000);
      const deltaBytes =
        this.lastBytesSample > 0 && bytes >= this.lastBytesSample
          ? bytes - this.lastBytesSample
          : 0;
      this.lastBytesSample = bytes;
      this.lastBytesTimestamp = now;

      const bitrateMbps = Number(((deltaBytes * 8) / elapsedSec / 1_000_000).toFixed(2));
      const packetLossPercent =
        packetsTotal > 0 ? Number(((packetsLost / packetsTotal) * 100).toFixed(2)) : 0;
      const codec = codecs.get(codecId) || 'WebRTC';

      this.latestStats = {
        fps,
        width,
        height,
        rttMs,
        bitrateMbps,
        packetLossPercent,
        codec,
      };

      // Adaptive bitrate throttling if sender experiences severe packet loss
      if (
        this.role === 'sender' &&
        this.currentSettings.adaptiveBitrate &&
        packetLossPercent > 4 &&
        this.currentSettings.maxBitrateMbps > 10
      ) {
        for (const sender of this.pc.getSenders()) {
          if (sender.track?.kind !== 'video') continue;
          const p = sender.getParameters();
          if (p.encodings?.[0]) {
            p.encodings[0].maxBitrate = Math.max(
              6_000_000,
              Math.floor((p.encodings[0].maxBitrate ?? 20_000_000) * 0.8)
            );
            void sender.setParameters(p).catch(() => {});
          }
        }
      }
    } catch {
      // Ignore transient stats errors while tearing down
    }
  }

  private closePeerConnection(): void {
    if (!this.pc) return;
    this.pc.onicecandidate = null;
    this.pc.onconnectionstatechange = null;
    this.pc.ontrack = null;
    this.pc.close();
    this.pc = null;
    this.pendingIceCandidates = [];
  }

  private sendSignaling(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private setState(next: StreamConnectionState, errorMessage?: string): void {
    this.state = next;
    this.bus.emit('stream:state', {
      state: this.state,
      roomCode: this.roomCode,
      peerPresent: this.peerPresent,
      errorMessage,
    });
  }
}
