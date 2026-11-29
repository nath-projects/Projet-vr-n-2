import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeDisplayProps {
  value: string;
  size?: number;
  label?: string;
}

export function QrCodeDisplay({ value, size = 168, label }: QrCodeDisplayProps) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    if (!value) {
      setDataUrl('');
      return;
    }

    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      color: {
        dark: '#09090b',
        light: '#f8fafc',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (!cancelled) {
          setDataUrl(url);
          setError('');
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'QR generation failed');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (!value) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-xl border border-neutral-800 bg-neutral-900/70 text-xs text-neutral-400 text-center p-3"
      >
        Generate a room code to display QR
      </div>
    );
  }

  if (error) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-xl border border-red-900/60 bg-red-950/30 text-xs text-red-300 text-center p-3"
      >
        {error}
      </div>
    );
  }

  return (
    <div className="inline-flex flex-col items-center gap-2">
      <div className="rounded-xl bg-slate-50 p-2 shadow-sm">
        {dataUrl ? (
          <img
            src={dataUrl}
            alt={label ?? 'Pairing QR Code'}
            width={size}
            height={size}
            className="block rounded-md"
          />
        ) : (
          <div style={{ width: size, height: size }} className="bg-slate-200 rounded-md" />
        )}
      </div>
      {label ? (
        <span className="text-xs text-neutral-400 text-center">{label}</span>
      ) : null}
    </div>
  );
}
