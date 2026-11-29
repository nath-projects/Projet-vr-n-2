import type { PerformanceTelemetry, SpatialSettings } from '../types/xr';
import { computeConnectionQuality } from '../utils/spatialMath';
import type { XREventBus } from './EventBus';
import type { HandTrackingBlock } from './HandTrackingBlock';
import type { PCStreamingBlock } from './PCStreamingBlock';

export class PerformanceMonitorBlock {
  private frameTimestamps: number[] = [];
  private timerId: number | null = null;
  private displayHzEstimate = 60;
  private trackedHandsCount = 0;
  private settings: SpatialSettings;

  constructor(
    private bus: XREventBus,
    private streaming: PCStreamingBlock,
    private handTracking: HandTrackingBlock,
    initialSettings: SpatialSettings,
    displayHzEstimate = 60
  ) {
    this.settings = initialSettings;
    this.displayHzEstimate = displayHzEstimate;

    this.bus.on('settings:changed', (s) => {
      this.settings = s;
    });
    this.bus.on('hands:landmarks', ({ hands }) => {
      this.trackedHandsCount = hands.length;
    });
  }

  setDisplayHzEstimate(hz: number): void {
    this.displayHzEstimate = hz;
  }

  recordRenderFrame(now = performance.now()): void {
    this.frameTimestamps.push(now);
    const cutoff = now - 1000;
    while (this.frameTimestamps.length > 0 && this.frameTimestamps[0] < cutoff) {
      this.frameTimestamps.shift();
    }
  }

  start(): void {
    if (this.timerId !== null) return;
    this.timerId = window.setInterval(() => {
      this.emitTelemetry();
    }, 450);
  }

  stop(): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  emitTelemetry(): void {
    const stats = this.streaming.getLatestStats();
    const streamConnected = this.streaming.getState() === 'connected';
    const renderFps = this.frameTimestamps.length;
    const handTrackingFps = this.handTracking.getMeasuredFps();

    const quality = computeConnectionQuality({
      connected: streamConnected,
      latencyMs: stats.rttMs,
      packetLossPercent: stats.packetLossPercent,
      actualFps: stats.fps,
      targetFps: this.settings.targetFps,
    });

    const telemetry: PerformanceTelemetry = {
      renderFps,
      displayHzEstimate: this.displayHzEstimate,
      incomingVideoFps: stats.fps,
      videoWidth: stats.width,
      videoHeight: stats.height,
      estimatedLatencyMs: stats.rttMs,
      bitrateMbps: stats.bitrateMbps,
      packetLossPercent: stats.packetLossPercent,
      handTrackingFps,
      trackedHandsCount: this.trackedHandsCount,
      activeCodec: stats.codec,
      connectionQuality: quality,
    };

    this.bus.emit('telemetry:update', telemetry);
  }

  dispose(): void {
    this.stop();
  }
}
