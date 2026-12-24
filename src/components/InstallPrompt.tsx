import { useState, useEffect } from "react";
import { useLocation } from "react-router";
import { useTranslate } from "@/i18n";
import { Download, X, Share } from "lucide-react";
import { useAppBrand } from "@/hooks/useAppBrand";
import { KpiIcon } from "@/components/KpiIcon";
import { ROLE_ROUTES } from "@/const";

const DISMISS_KEY = "pwa_prompt_dismissed_until";
const iOSDismissKey = "pwa_ios_prompt_dismissed";

// Chromium-only, so lib.dom doesn't carry it.
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

declare global {
  interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
  }
}

function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/*
  Предложение стоит только на главной. Раньше оно всплывало на первом же экране
  и лежало поверх дела: на входе закрывало «Забыли пароль?», в новом заказе —
  кнопку «Продолжить».
*/
const HOMES = new Set([...Object.values(ROLE_ROUTES), "/dashboard", "/landing"]);

export function InstallPrompt() {
  const { pathname }            = useLocation();
  const tr                      = useTranslate();
  const { name: appName }       = useAppBrand();
  const [prompt, setPrompt]     = useState<BeforeInstallPromptEvent | null>(null);
  const [visible, setVisible]   = useState(false);
  const [isIos, setIsIos]       = useState(false);

  useEffect(() => {
    // Don't show if already standalone
    if (isStandalone()) return;

    // Don't show if dismissed within last 7 days
    const until = localStorage.getItem(DISMISS_KEY);
    if (until && new Date(until) > new Date()) return;

    // iOS: show manual instructions. "Add to Home Screen" is a system feature
    // Safari always offers — nothing here can add or remove it from the share
    // sheet. This banner is the only place a user learns that path exists, so
    // dismissing it isn't "I don't want this app," it's "not right now" —
    // same as the Android dismiss below. It used to be permanent (a bare
    // "true" with no expiry), so anyone who tapped "Понятно" once, including
    // during testing, would never see it again on that device and would
    // reasonably conclude the app has no way to install.
    if (isIOS()) {
      const iosDismissedUntil = localStorage.getItem(iOSDismissKey);
      if (iosDismissedUntil && new Date(iosDismissedUntil) > new Date()) return;
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setIsIos(true);
      setVisible(true);
      return;
    }

    // Android/Chrome: use beforeinstallprompt
    const handler = (e: BeforeInstallPromptEvent) => {
      e.preventDefault();
      setPrompt(e);
      setVisible(true);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  if (!visible || !HOMES.has(pathname)) return null;

  const install = async () => {
    if (!prompt) return;
    prompt.prompt();
    const { outcome } = await prompt.userChoice;
    setVisible(false);
    if (outcome === "dismissed") {
      const week = new Date(Date.now() + 7 * 86_400_000).toISOString();
      localStorage.setItem(DISMISS_KEY, week);
    }
  };

  const dismiss = () => {
    setVisible(false);
    const week = new Date(Date.now() + 7 * 86_400_000).toISOString();
    localStorage.setItem(isIos ? iOSDismissKey : DISMISS_KEY, week);
  };

  return (
    <aside className="float-card" aria-label={tr("Установка приложения", "Ilovani o'rnatish")}>
      <div>
        <KpiIcon icon={isIos ? Share : Download} color="teal" size={44} iconSize={21} />
        <div>
          <b>{isIos ? tr("Добавить на экран", "Ekranga qo'shish") : tr(`Установить ${appName}`, `${appName}ni o'rnatish`)}</b>
          {isIos ? (
            <ol>
              <li>{tr("Нажмите", "Bosing")} <strong>{tr("Поделиться", "Ulashish")}</strong> {tr("внизу", "pastda")}</li>
              <li>{tr("Выберите", "Tanlang")} <strong>{tr("На экран Домой", "Bosh ekranga")}</strong></li>
              <li>{tr("Нажмите", "Bosing")} <strong>{tr("Добавить", "Qo'shish")}</strong></li>
            </ol>
          ) : (
            <p>{tr("Работает офлайн, быстрый доступ с экрана", "Oflayn ishlaydi, ekrandan tez kirish")}</p>
          )}
        </div>
        <button type="button" onClick={dismiss} aria-label={tr("Закрыть", "Yopish")}><X size={18} /></button>
      </div>
      {isIos
        ? <button type="button" className="neo-btn" onClick={dismiss}>{tr("Понятно", "Tushunarli")}</button>
        : (
          <p>
            <button type="button" className="neo-btn" onClick={dismiss}>{tr("Не сейчас", "Hozir emas")}</button>
            <button type="button" className="neo-btn-primary" onClick={install}>{tr("Установить", "O'rnatish")}</button>
          </p>
        )}
    </aside>
  );
}
