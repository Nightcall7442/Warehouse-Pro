import { useState, useEffect } from "react";
import { useNavigate, Link } from "react-router";
import { safeNextPath } from "@/lib/safe-next";
import { useAuth } from "@/hooks/useAuth";
import { Mail, Building2, KeyRound } from "lucide-react";
import { useLang, useTranslate } from "@/i18n";
import { trpc } from "@/providers/trpc";
import { ROLE_ROUTES } from "@/const";
import { AuthShell, AuthError } from "@/components/auth/AuthShell";
import { AuthInput, AuthPassword, AuthSubmit } from "@/components/auth/AuthFields";
import { errorText, humanError } from "@/lib/error-text";
import { uiLang } from "@/lib/ui-text";

type Organization = { tenantId: number; name: string };

/**
 * ?next= — куда шли до входа: в руководство (/manual/ живёт вне SPA) или на
 * страницу «Приложение» по ссылке от директора. Только свой путь: адрес вида
 * //evil.com увёл бы человека наружу сразу после ввода пароля.
 */
const nextPath = () => safeNextPath(new URLSearchParams(window.location.search).get("next") ?? "", window.location.origin);

/**
 * Вход.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Первый экран системы был собран мимо её собственного оформления: тридцать
 * шесть цветов, вписанных числом, из палитры, которой в приложении нет (бирюза
 * #0d9488 у кнопки и синяя тень от неё же — остаток ещё более раннего вида),
 * шрифт Inter, который даже не подключён и подставлялся системным, тёмной темы
 * нет вовсе. Приветствие «Добро пожаловать» стояло дважды: слева крупно и ещё
 * раз в карточке.
 *
 * Отдельно жаловались на жёлтые полосы вокруг поля при вводе логина — это
 * Chrome красит автозаполненное поле своим фоном. Лечится не здесь, а один раз
 * на всё приложение: см. блок «АВТОЗАПОЛНЕНИЕ» в src/index.css.
 *
 * Действия остались прежние: войти, показать пароль, выбрать организацию,
 * восстановить пароль, зарегистрироваться.
 */
export default function Login() {
  const { t } = useLang();
  const tr = useTranslate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [isPending, setIsPending] = useState(false);
  // Один адрес может быть заведён в нескольких организациях. Если пароль
  // подошёл сразу к нескольким, сервер отвечает 409 и называет их — выбрать
  // за человека нельзя, данные в этих организациях разные.
  const [orgChoice, setOrgChoice] = useState<{ message: string; organizations: Organization[] } | null>(null);
  // Второй фактор: сервер попросил код — показываем поле и шлём тот же вход с кодом.
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState("");
  // Адрес ещё не подтверждён по ссылке из письма — предлагаем выслать письмо ещё раз.
  const [unverified, setUnverified] = useState(false);
  const resend = trpc.auth.resendVerification.useMutation();

  const { user, isLoading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!isLoading && user) {
      const safe = nextPath();
      if (safe?.startsWith("/manual/")) window.location.replace(safe); // вне SPA
      else navigate(safe ?? ROLE_ROUTES[user.role] ?? "/", { replace: true });
    }
  }, [user, isLoading, navigate]);

  const submit = async (tenantId?: number) => {
    setError("");
    setUnverified(false);
    if (!email || !password) { setError(t("auth.login.fillAll")); return; }

    setIsPending(true);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        // x-lang — отказ входа приходит на языке интерфейса (api/http/auth.ts).
        headers: { "Content-Type": "application/json", "x-lang": uiLang() },
        credentials: "include",
        // Логин — как в APK (app/(auth)/login.tsx): без пробелов по краям и
        // строчными. Пароль — как набран.
        body: JSON.stringify({
          email: email.trim().toLowerCase(), password,
          ...(tenantId === undefined ? {} : { tenantId }),
          ...(code ? { code } : {}),
        }),
      });
      const data = await res.json();
      if (res.status === 409 && data.code === "TENANT_REQUIRED") {
        setOrgChoice({ message: data.error, organizations: data.organizations ?? [] });
        return;
      }
      if (res.status === 401 && data.code === "TOTP_REQUIRED") {
        setNeedCode(true);
        return;
      }
      if (res.status === 403 && data.code === "EMAIL_UNVERIFIED") {
        setUnverified(true);
        resend.reset();
      }
      if (!res.ok) throw humanError(data.error || t("auth.login.error"));
      // Сразу туда, куда шли: страница открывается заново, и ?next= её не переживёт.
      window.location.replace(nextPath() ?? "/");
    } catch (err) {
      setError(errorText(err, t("auth.login.error")));
    } finally {
      setIsPending(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submit();
  };

  if (isLoading) return null;
  if (user) return null;

  return (
    <AuthShell
      title={t("auth.login.title")}
      subtitle={t("auth.login.subtitle")}
      footer={<>{t("auth.login.noAccount")}{" "}<Link to="/register" className="auth-link">{t("auth.login.createAccount")}</Link></>}
    >
      <form onSubmit={handleSubmit} className="auth-form">
        <AuthInput
          label={t("auth.login.email")} icon={Mail} type="email" data-testid="login-email"
          placeholder="you@company.com" autoComplete="username" disabled={isPending}
          value={email} onChange={e => { setEmail(e.target.value); setOrgChoice(null); }}
        />
        <div>
          <AuthPassword
            label={t("auth.login.password")} data-testid="login-password"
            placeholder="••••••••" autoComplete="current-password" disabled={isPending}
            value={password} onChange={e => { setPassword(e.target.value); setOrgChoice(null); }}
          />
          <p className="auth-forgot"><Link to="/forgot-password" className="auth-link">{t("auth.login.forgotPassword")}</Link></p>
        </div>

        {needCode && (
          <AuthInput
            label={t("auth.login.totpCode")} icon={KeyRound} type="text" data-testid="login-totp"
            inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" autoFocus disabled={isPending}
            value={code} onChange={e => setCode(e.target.value)}
          />
        )}

        {/* Пароль подошёл к нескольким организациям — выбрать за человека нельзя. */}
        {orgChoice && (
          <div className="auth-orgs">
            <p>{orgChoice.message}</p>
            {orgChoice.organizations.map(org => (
              <button key={org.tenantId} type="button" className="neo-btn" disabled={isPending} onClick={() => void submit(org.tenantId)}>
                <Building2 size={16} className="flex-shrink-0" />{org.name}
              </button>
            ))}
          </div>
        )}

        {error && <AuthError>{error}</AuthError>}

        {unverified && (
          <button type="button" className="neo-btn w-full" data-testid="login-resend-verification"
            disabled={resend.isPending || resend.isSuccess} onClick={() => resend.mutate({ email })}>
            {resend.isSuccess
              ? tr("Письмо отправлено ещё раз", "Xat qayta yuborildi")
              : tr("Отправить письмо ещё раз", "Xatni qayta yuborish")}
          </button>
        )}

        <AuthSubmit pending={isPending} data-testid="login-submit">
          {isPending ? t("auth.login.submitting") : t("auth.login.submit")}
        </AuthSubmit>
      </form>
    </AuthShell>
  );
}
