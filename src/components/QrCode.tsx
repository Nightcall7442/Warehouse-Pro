import { useEffect, useState } from "react";

/**
 * QR-код строки. Библиотека грузится здесь, при первом показе, отдельным
 * куском сборки: нужна она двум экранам — входу с кодом и странице приложения.
 */
export function QrCode({ text, alt, testId }: { text: string; alt: string; testId?: string }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void import("qrcode")
      .then(m => (m.default ?? m).toString(text, { type: "svg", margin: 2, errorCorrectionLevel: "M" }))
      .then(s => { if (alive) setSvg(s); })
      .catch(() => { if (alive) setSvg(null); });
    return () => { alive = false; };
  }, [text]);

  // Светлое поле вокруг кода (margin) рисует сама библиотека, и оно светлое
  // в любой теме: тёмные модули на светлом — то, что читают камеры.
  return (
    <div className="set-qr">
      {svg
        ? <img data-testid={testId} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={alt} width={192} height={192} />
        : <span className="set-hint">…</span>}
    </div>
  );
}
