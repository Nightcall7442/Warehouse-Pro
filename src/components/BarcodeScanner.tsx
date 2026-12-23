/**
 * Окно сканера: код с камеры телефона или руками.
 *
 * Коды распознаёт сам браузер (BarcodeDetector). Умеет это Chrome на Android;
 * на Windows и iPhone такой возможности нет — там окно сразу открывает ручной
 * ввод и говорит об этом словами. Сканер-клавиатура печатает в то же поле.
 */
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, CheckCircle2, CameraOff } from "lucide-react";
import { useTranslate } from "@/i18n";
import { useOverlay } from "@/lib/overlay";
import { CAMERA_READS_CODES } from "@/lib/camera-codes";

interface Props {
  onScan:   (code: string) => void;
  onClose:  () => void;
  /** Что делать: «Наведите камеру на штрих-код». */
  label:    string;
  /**
   * Не закрываться после первого кода. Приёмка и сборка заказа — это
   * двадцать товаров подряд; открывать окно на каждый значит вернуть
   * кладовщика к ручному вводу. Тот же код второй раз подряд принимается
   * только через паузу — иначе одна коробка в кадре считалась бы десять раз.
   */
  continuous?: boolean;
  /** Что показать под окном после кода в режиме «много подряд» (название найденного товара). */
  lastResult?: string | null;
}

type Detector = { detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };

const REPEAT_COOLDOWN_MS = 1500;
const FORMATS = ["qr_code", "ean_13", "ean_8", "code_128", "code_39", "upc_a", "upc_e", "itf"];

export function BarcodeScanner({ onScan, onClose, label, continuous = false, lastResult = null }: Props) {
  useOverlay({ open: true, onClose });
  const t = useTranslate();
  const titleId = useId();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [manual, setManual] = useState(!CAMERA_READS_CODES);
  const [refused, setRefused] = useState(false);
  const [input, setInput] = useState("");
  const [seen, setSeen] = useState<string | null>(null);

  /*
    Последний onScan — через ссылку, а не в зависимостях камеры. Экран-хозяин
    перерисовывается после каждого кода и передаёт новую стрелку: камера
    перезапускалась, и дальше первого товара сканер уже не читал.
  */
  const onScanRef = useRef(onScan);
  useEffect(() => { onScanRef.current = onScan; });

  useEffect(() => {
    if (manual) return;
    let alive = true, frame = 0, timer = 0;
    let stream: MediaStream | null = null;
    let last = { code: "", at: 0 };
    const stop = () => {
      alive = false;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
    };

    const caught = (code: string) => {
      const now = Date.now();
      if (continuous && code === last.code && now - last.at < REPEAT_COOLDOWN_MS) return;
      last = { code, at: now };
      setSeen(code);
      clearTimeout(timer);
      if (continuous) {
        onScanRef.current(code);
        timer = window.setTimeout(() => setSeen(null), 700);
        return;
      }
      // Дать увидеть, что прочиталось, — и отдать код.
      timer = window.setTimeout(() => onScanRef.current(code), 600);
    };

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch {
        if (alive) { setRefused(true); setManual(true); }
        return;
      }
      // Окно закрыли, пока браузер спрашивал разрешение: камеру не оставляем включённой.
      if (!alive || !videoRef.current) { stop(); return; }
      const video = videoRef.current;
      video.srcObject = stream;
      void video.play()?.catch(() => { /* вкладку свернули — кадры пойдут, когда вернутся */ });

      const detector = new (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => Detector }).BarcodeDetector({ formats: FORMATS });
      const tick = async () => {
        if (!alive) return;
        if (video.readyState === video.HAVE_ENOUGH_DATA) {
          try {
            const code = (await detector.detect(video))[0]?.rawValue;
            if (alive && code) {
              caught(code);
              if (!continuous) return;
            }
          } catch { /* кадр не прочитался — будет следующий */ }
        }
        if (alive) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    })();

    return stop;
  }, [manual, continuous]);

  const submit = () => {
    const code = input.trim();
    if (!code) return;
    onScan(code);
    if (continuous) setInput("");
  };

  /*
    Сканер открывается ИЗ окон — из формы прихода (слой 9999/10000) и из
    быстрого заказа. Со своим z-50 он рисовался под ними: экран темнел, а
    камеры не было. Подтверждение (ConfirmDialog, 99999) остаётся выше.
  */
  return createPortal(
    <div className="fixed inset-0 z-[20000] app-modal-shell scan-shell">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className="app-modal scan-window" data-testid="scanner">
        <div className="app-modal-head">
          <div>
            <h2 id={titleId}>{t("Сканер", "Skaner")}</h2>
            <p>{manual && !continuous ? t("Введите код вручную", "Kodni qo'lda kiriting") : label}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t("Закрыть", "Yopish")} className="app-modal-close"><X size={20} /></button>
        </div>

        <div className="app-modal-body scan-body">
          {CAMERA_READS_CODES && (
            <div className="seg" data-fill>
              <button type="button" aria-pressed={!manual} onClick={() => { setRefused(false); setManual(false); }}>{t("Камера", "Kamera")}</button>
              <button type="button" aria-pressed={manual} onClick={() => setManual(true)}>{t("Вручную", "Qo'lda")}</button>
            </div>
          )}

          {manual ? (
            <>
              {(refused || !CAMERA_READS_CODES) && (
                <div className="notice" data-tone={refused ? "warning" : undefined} data-testid="scanner-why">
                  <CameraOff size={17} />
                  <p>{refused
                    ? t("Нет доступа к камере. Разрешите его в настройках браузера или введите код.", "Kameraga ruxsat yo'q. Brauzer sozlamalarida ruxsat bering yoki kodni kiriting.")
                    : t("Этот браузер не читает коды камерой. Введите код или подключите сканер — он печатает код сам.", "Bu brauzer kodlarni kamera bilan o'qimaydi. Kodni kiriting yoki skaner ulang — u kodni o'zi yozadi.")}</p>
                </div>
              )}
              <label className="field">
                <span>{t("Штрих-код или код товара", "Shtrix-kod yoki mahsulot kodi")}</span>
                <input className="neo-input scan-code" value={input} autoFocus autoComplete="off" onChange={e => setInput(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); submit(); } }} data-testid="scanner-code" />
              </label>
              <button type="button" onClick={submit} disabled={!input.trim()} className="neo-btn-primary scan-submit">
                {continuous ? t("Добавить", "Qo'shish") : t("Найти", "Topish")}
              </button>
            </>
          ) : (
            <div className="scan-view" data-seen={seen ? "" : undefined}>
              <video ref={videoRef} muted playsInline />
              <div className="scan-aim" aria-hidden><i /><i /><i /><i /></div>
              {seen && <div className="scan-hit"><CheckCircle2 size={46} /><b>{seen}</b></div>}
            </div>
          )}

          {continuous && lastResult && <p className="scan-last" data-testid="scanner-last-result">{lastResult}</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
