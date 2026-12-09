// Lazy-loaded in-app QR scanner for pairing two native devices (never loaded in the initial bundle).
import "../core/i18n-more";
import { useEffect, useRef, useState } from "preact/hooks";
import { parseCode } from "../sync/pairing";
import { t } from "../core/i18n";

type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => {
  detect(source: ImageBitmapSource): Promise<{ rawValue?: string }[]>;
};

export function QrScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    let alive = true;
    let stream: MediaStream | null = null;
    let raf = 0;

    const stop = () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      stream?.getTracks().forEach(tr => tr.stop());
      stream = null;
    };

    const start = async () => {
      const BD = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
      if (!BD || !navigator.mediaDevices?.getUserMedia) {
        setSupported(false);
        return;
      }
      try {
        const detector = new BD({ formats: ["qr_code"] });
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (!alive) { stop(); return; }
        const v = videoRef.current;
        if (!v) { stop(); return; }
        v.srcObject = stream;
        await v.play();

        let lastTick = 0;
        const scan = async (ts: number) => {
          if (!alive) return;
          if (ts - lastTick >= 220 && v.readyState >= 2) {
            lastTick = ts;
            try {
              const found = await detector.detect(v);
              for (const item of found) {
                const raw = item.rawValue?.trim();
                if (raw && parseCode(raw)) {
                  stop();
                  onCode(raw);
                  return;
                }
              }
            } catch { /* keep scanning */ }
          }
          raf = requestAnimationFrame(scan);
        };
        raf = requestAnimationFrame(scan);
      } catch (e) {
        if (!alive) return;
        const msg = (e as Error)?.name === "NotAllowedError" ? t("sync.camDenied") : t("sync.camError");
        setErr(msg);
      }
    };

    void start();
    const onVis = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); stop(); };
  }, [onCode]);

  return (
    <div class="qrscan" role="dialog" aria-label={t("sync.scanTitle")}>
      <div class="row" style="justify-content:space-between">
        <b>{t("sync.scanTitle")}</b>
        <button type="button" class="btn ghost small" onClick={onClose}>{t("sync.close")}</button>
      </div>
      {!supported ? (
        <p class="muted small">{t("sync.camUnsupported")}</p>
      ) : err ? (
        <p class="muted small">{err}</p>
      ) : (
        <>
          <video ref={videoRef} class="qrvideo" playsInline muted />
          <p class="muted small">{t("sync.scanHint")}</p>
        </>
      )}
    </div>
  );
}
