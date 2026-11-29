import { X } from 'lucide-react';

interface GuideModalProps {
  open: boolean;
  onClose: () => void;
}

export function GuideModal({ open, onClose }: GuideModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="guide-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-900 p-6 text-neutral-100 shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-neutral-800 pb-4">
          <h2 id="guide-modal-title" className="text-lg font-semibold text-white">
            Setup, HTTPS &amp; Deployment Guide
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup guide"
            className="inline-flex items-center justify-center rounded-lg border border-neutral-700 bg-neutral-800 p-2 text-neutral-300 hover:bg-neutral-700 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-5 text-sm leading-relaxed text-neutral-300">
          <section className="space-y-2">
            <h3 className="text-base font-semibold text-white">
              1. Quick Pairing Workflow (PC to Smartphone)
            </h3>
            <ol className="list-decimal pl-5 space-y-1.5">
              <li>
                Open this app on your PC and switch to{' '}
                <strong className="text-white">Desktop Sender</strong>.
              </li>
              <li>
                Click <strong className="text-white">Share PC Screen</strong> and choose
                your full monitor or an application window.
              </li>
              <li>
                Scan the generated QR code with your smartphone camera, or open this URL on
                your phone and enter the 6-character Room Code.
              </li>
              <li>
                Tap <strong className="text-white">Start AR Experience</strong> on your
                phone and grant rear camera access.
              </li>
            </ol>
          </section>

          <section className="space-y-2">
            <h3 className="text-base font-semibold text-white">
              2. Browser Compatibility &amp; 120 Hz Requirements
            </h3>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong className="text-white">Android Chrome / Edge:</strong> Supports
                WebXR <code className="font-mono text-cyan-300">immersive-ar</code>,
                6DoF tracking, hit-testing, and spatial anchors where ARCore is available.
              </li>
              <li>
                <strong className="text-white">iOS Safari:</strong> WebXR is not exposed by
                Apple WebKit; SpatialDeck automatically switches to live{' '}
                <code className="font-mono text-cyan-300">getUserMedia</code> rear camera
                passthrough + 3DoF gyroscope orientation fallback + MediaPipe hand
                tracking.
              </li>
              <li>
                <strong className="text-white">120 FPS Streaming:</strong> Achieved only
                when your PC display, desktop browser capture API, Wi-Fi 6/6E link, and
                smartphone screen refresh rate all operate at 120 Hz. Otherwise WebRTC
                automatically negotiates 90 FPS, 60 FPS, or lower.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h3 className="text-base font-semibold text-white">
              3. Self-Hosting &amp; Local Wi-Fi HTTPS
            </h3>
            <p>
              Mobile browsers block <code className="font-mono text-cyan-300">getUserMedia</code>,{' '}
              <code className="font-mono text-cyan-300">DeviceOrientationEvent</code>, and{' '}
              <code className="font-mono text-cyan-300">WebXR</code> on plain HTTP LAN IP
              addresses. Use a reverse proxy (Caddy / Nginx / mkcert) with HTTPS when
              hosting on a local network:
            </p>
            <pre className="overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-950 p-3 font-mono text-xs text-neutral-200">
{`npm install
npm run build
NODE_ENV=production PORT=3000 npm start`}
            </pre>
            <p className="text-xs text-neutral-400">
              Optional TURN relay env vars for strict corporate/cellular NATs:{' '}
              <code className="font-mono">TURN_URL</code>,{' '}
              <code className="font-mono">TURN_USERNAME</code>,{' '}
              <code className="font-mono">TURN_CREDENTIAL</code>.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
