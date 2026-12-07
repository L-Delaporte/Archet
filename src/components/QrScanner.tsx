import React, {useEffect, useRef, useState} from 'react';
import jsQR from 'jsqr';
import {Camera, RefreshCw, X} from 'lucide-react';

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<Array<{rawValue: string}>>;
}
type BarcodeDetectorCtor = new (opts: {formats: string[]}) => BarcodeDetectorLike;

interface QrScannerProps {
  title: string;
  hint?: string;
  /**
   * Appelé à chaque QR lu. La caméra reste ouverte tant que la promesse n'est pas résolue
   * (utile côté tablette : une capture active fait annoncer une vraie IP locale en WebRTC).
   * Si la promesse est rejetée, le message est affiché et la lecture reprend.
   */
  onResult: (text: string) => Promise<void>;
  onCancel: () => void;
}

const SCAN_INTERVAL_MS = 150;
const MAX_SCAN_WIDTH = 640;

/** Lecteur de QR code par la caméra arrière, avec BarcodeDetector quand il existe (Chrome) et jsQR sinon (Safari). */
export const QrScanner: React.FC<QrScannerProps> = ({title, hint, onResult, onCancel}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const [error, setError] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [manualText, setManualText] = useState('');

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let disposed = false;
    let handling = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    const Detector = (window as unknown as {BarcodeDetector?: BarcodeDetectorCtor}).BarcodeDetector;
    let detector: BarcodeDetectorLike | null = null;
    try {
      detector = Detector ? new Detector({formats: ['qr_code']}) : null;
    } catch {
      detector = null;
    }

    const decodeFrame = async (video: HTMLVideoElement): Promise<string | null> => {
      if (detector) {
        try {
          const codes = await detector.detect(video);
          if (codes[0]?.rawValue) return codes[0].rawValue;
          return null;
        } catch {
          detector = null; // repli sur jsQR
        }
      }
      if (!ctx || !video.videoWidth) return null;
      const scale = Math.min(1, MAX_SCAN_WIDTH / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      return jsQR(img.data, img.width, img.height, {inversionAttempts: 'dontInvert'})?.data ?? null;
    };

    const tick = async () => {
      if (disposed) return;
      const video = videoRef.current;
      if (video && !handling && video.readyState >= 2) {
        const text = await decodeFrame(video);
        if (text && !disposed) {
          handling = true;
          setBusy(true);
          setError(null);
          try {
            await onResultRef.current(text);
          } catch (e) {
            setError(e instanceof Error ? e.message : 'QR code illisible.');
          } finally {
            handling = false;
            if (!disposed) setBusy(false);
          }
        }
      }
      if (!disposed) timer = window.setTimeout(() => void tick(), SCAN_INTERVAL_MS);
    };

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(
          window.isSecureContext
            ? 'Caméra indisponible sur ce navigateur.'
            : 'La caméra exige une page en HTTPS.',
        );
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {facingMode: {ideal: 'environment'}},
          audio: false,
        });
        if (disposed) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }
        void tick();
      } catch {
        setCameraError('Accès à la caméra refusé. Autorisez-le dans les réglages du navigateur, ou collez le code ci-dessous.');
      }
    };

    void start();
    return () => {
      disposed = true;
      if (timer !== null) window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const submitManual = async () => {
    if (!manualText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await onResult(manualText.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Code illisible.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
          <Camera className="h-4 w-4" />
          {title}
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Fermer le lecteur"
          className="inline-flex min-h-[36px] items-center rounded-lg border border-[#E4DBCD] px-2 text-[#57534E] hover:bg-[#F2ECE1]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {hint && <p className="text-xs leading-relaxed text-[#57534E]">{hint}</p>}

      {!cameraError && (
        <div className="relative overflow-hidden rounded-xl border border-[#E4DBCD] bg-black">
          <video ref={videoRef} playsInline muted autoPlay className="aspect-square w-full object-cover" />
          <div className="pointer-events-none absolute inset-[15%] rounded-xl border-2 border-white/80" />
          {busy && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/40 text-sm font-semibold text-white">
              <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
              Code lu, liaison…
            </div>
          )}
        </div>
      )}

      {cameraError && (
        <div className="rounded-xl border border-[#B45309]/30 bg-[#B45309]/5 p-3 text-xs text-[#B45309]">
          {cameraError}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#B91C1C]/5 p-3 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      <details className="text-xs text-[#57534E]" open={Boolean(cameraError)}>
        <summary className="cursor-pointer select-none">Pas de caméra ? Coller le code</summary>
        <textarea
          value={manualText}
          onChange={(e) => setManualText(e.target.value)}
          rows={3}
          aria-label="Code de jumelage à coller"
          className="mt-2 w-full rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-2 font-mono text-xs text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
        />
        <button
          type="button"
          disabled={busy || !manualText.trim()}
          onClick={() => void submitManual()}
          className="mt-2 min-h-[40px] w-full rounded-xl bg-[#9A3412] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          Valider le code
        </button>
      </details>
    </div>
  );
};
