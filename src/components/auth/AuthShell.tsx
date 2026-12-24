import type { ReactNode } from "react";
import { Link } from "react-router";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { AppBrand } from "@/components/brand/AppBrand";
import { KpiIcon } from "@/components/KpiIcon";
import { recallBrand } from "@/lib/remembered-brand";
import { useLang } from "@/i18n";
import { APP_VERSION } from "@contracts/constants";
import { bizNow } from "@/lib/business-time";

/**
 * Разворот входа: тёмная половина слева, карточка справа.
 *
 * ── Зачем общий ─────────────────────────────────────────────────────────────
 *
 * Пять экранов — вход, регистрация, забытый пароль, сброс, приглашение — были
 * оформлены каждый по-своему: у входа три десятка цветов, вписанных числом, из
 * палитры, которой в приложении нет, и шрифт Inter (не подключён, подставлялся
 * системный); у восстановления пароля свои десять; у приглашения уже neo-*.
 * Переход между ними выглядел как переход между разными продуктами.
 *
 * ── Про тёмную половину ─────────────────────────────────────────────────────
 *
 * На ней стоит класс `dark`, и токены внутри переключаются на тёмную палитру
 * приложения. Поэтому цветов числом здесь нет вовсе: панель сама собой
 * оказывается фирменной и остаётся тёмной при любой теме — светлая карточка на
 * глубоком фоне и есть то, ради чего разворот делается.
 *
 * ── Про вывеску ─────────────────────────────────────────────────────────────
 *
 * Экран входа один на всех: почта может числиться в нескольких организациях, и
 * тенант выбирается уже ПОСЛЕ пароля. До этого сервер не знает, чей бренд
 * показывать, — поэтому вывеска берётся из памяти устройства (lib/remembered-
 * brand.ts), а не с сервера.
 */
export interface AuthHero {
  title: string;
  subtitle: string;
  /** Вместо трёх строк о системе: шаги у регистрации. */
  children?: ReactNode;
}

export function AuthShell({ title, subtitle, children, footer, sign, hero }: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  /** Строка под карточкой: «нет аккаунта?», «вспомнили пароль?» и подобное. */
  footer?: ReactNode;
  /**
   * Чья вывеска. По умолчанию — запомненная на устройстве. Регистрация — витрина
   * поставщика, а приглашение подписано организацией, которая зовёт.
   */
  sign?: (size: number, color: string, onDark: boolean) => ReactNode;
  /** Своя надпись вместо надписи арендатора — вместе со своей вывеской. */
  hero?: AuthHero;
}) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const brand = hero ? null : recallBrand();
  const signAt = (size: number, color: string, onDark = false) =>
    sign ? sign(size, color, onDark) : <AppBrand size={size} onDark={onDark} signedIn={false} color={color} />;

  /*
    Приветствие раньше стояло ДВАЖДЫ: крупно на левой половине и ещё раз в
    карточке. Одна и та же фраза в двух местах одного экрана читается как
    недоделка, а не как оформление.

    Теперь слева — либо своя надпись арендатора, либо то, что система собой
    представляет; приветствие остаётся только в карточке.
  */
  const heroTitle = hero?.title
    ?? (brand?.loginTitle?.trim() || t("Склад, заказы и долги — в одном месте", "Ombor, buyurtmalar va qarzlar — bir joyda"));
  const heroSubtitle = hero?.subtitle
    ?? (brand?.loginSubtitle?.trim()
      || t("Рабочее место директора, оператора, агента и курьера.", "Direktor, operator, agent va kuryer uchun ish o'rni."));

  const lines: Array<[string, string]> = [
    ["Остатки и приходы по складам", "Omborlar bo'yicha qoldiq va kirim"],
    ["Заказы от заявки до доставки", "Buyurtma — arizadan yetkazishgacha"],
    ["Долги магазинов и сборы агентов", "Do'konlar qarzi va agent yig'imlari"],
  ];

  return (
    <div className="auth">
      {/* ── Левая половина ───────────────────────────────────────────────── */}
      <div className="auth-hero dark">
        <div>{signAt(34, "var(--color-text-primary)", true)}</div>
        <div className="auth-hero-text">
          <h1>{heroTitle}</h1>
          <p>{heroSubtitle}</p>
          {hero?.children ?? lines.map(([ru, uz]) => <div key={ru} className="auth-hero-line"><span className="auth-hero-dot" />{t(ru, uz)}</div>)}
        </div>
        <footer>
          <span>{brand?.footerText?.trim() || `© ${bizNow().getFullYear()} Warehouse Pro`}</span>
          <span><span className="auth-hero-live" />v{APP_VERSION}</span>
        </footer>
      </div>

      {/* ── Правая половина ──────────────────────────────────────────────── */}
      <div className="auth-side">
        {/*
          Телефон — как вход мобилки v8 (app/(auth)/login.tsx): плашка hero во
          всю ширину (бирюза в светлой теме, карточка в тёмной) с вывеской и
          крупной надписью, форма наезжает на неё снизу. Владелец, 24.09.2026:
          «PWA точно как мобайл».
        */}
        <div className="auth-phone-hero" data-testid="auth-phone-hero">
          {signAt(32, "var(--color-on-hero)", true)}
          <h1>{heroTitle}</h1>
          <p>{heroSubtitle}</p>
        </div>

        <div className="auth-box animate-fade-up">
          {/* Вывеска над карточкой — только там, где левой половины нет, а на телефоне она в плашке. */}
          <div className="auth-box-sign">{signAt(34, "var(--color-text-primary)")}</div>
          <div className="neo-card neo-card-static auth-card">
            <h2>{title}</h2>
            {subtitle && <p className="auth-note">{subtitle}</p>}
            {children}
          </div>
          {footer && <div className="auth-footer">{footer}</div>}
        </div>
      </div>
    </div>
  );
}

/**
 * Плашка ошибки.
 *
 * Одна на все экраны входа: у каждого была своя, и красный в них был разный —
 * `#dc2626` у входа, свой у сброса пароля. Человек видит эти экраны подряд.
 */
export function AuthError({ children, testId }: { children: ReactNode; testId?: string }) {
  return <div className="auth-error" role="alert" data-testid={testId}><AlertCircle size={16} /><span>{children}</span></div>;
}

/** «Готово»: зелёная плитка с галочкой и одна кнопка дальше — письмо ушло, адрес подтверждён. */
export function AuthDone({ to, label, testId }: { to: string; label: string; testId?: string }) {
  return (
    <div className="auth-done" data-testid={testId}>
      <KpiIcon icon={CheckCircle2} color="green" size={58} iconSize={26} />
      <Link to={to} className="neo-btn-primary auth-submit">{label}</Link>
    </div>
  );
}

/** Открываем ссылку из письма: ответ сервера ещё в пути. */
export function AuthWait() {
  return <div className="auth-wait" role="status"><Loader2 size={24} className="animate-spin" /></div>;
}
