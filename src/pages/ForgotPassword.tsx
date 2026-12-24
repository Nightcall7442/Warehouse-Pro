import { useState } from "react";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { Mail, ArrowLeft } from "lucide-react";
import { AuthShell, AuthError, AuthDone } from "@/components/auth/AuthShell";
import { AuthInput, AuthSubmit } from "@/components/auth/AuthFields";
import { errorText } from "@/lib/error-text";

/**
 * Забытый пароль.
 *
 * Тот же разворот, что у входа: человек попадает сюда прямо со входа, и смена
 * оформления посреди одного дела читается как переход в другой продукт.
 * Раньше здесь была своя карточка с обводкой `#dde2ec` — цветом, которого в
 * палитре приложения нет.
 */
export default function ForgotPassword() {
  const { t } = useLang();
  const tr = useTranslate();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);

  const requestReset = trpc.auth.requestPasswordReset.useMutation({
    onSuccess: () => setSent(true),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;
    requestReset.mutate({ email });
  };

  // ── Письмо ушло ───────────────────────────────────────────────────────────
  if (sent) {
    return (
      <AuthShell title={t("auth.forgotPassword.emailSent")} subtitle={
        <><b className="text-primary">{email}</b>. {tr(
          "Если такой адрес есть в системе, ссылка для нового пароля уже в письме. Не видно — загляните в «Спам».",
          "Bunday manzil tizimda bo'lsa, yangi parol havolasi xatda. Ko'rinmasa — «Spam» jildiga qarang.",
        )}</>
      }>
        <AuthDone to="/login" label={t("auth.forgotPassword.returnToLogin")} />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={t("auth.forgotPassword.title")}
      subtitle={t("auth.forgotPassword.subtitle")}
      footer={<Link to="/login" className="auth-link" data-quiet=""><ArrowLeft size={15} />{t("auth.forgotPassword.backToLogin")}</Link>}
    >
      <form onSubmit={handleSubmit} className="auth-form">
        <AuthInput
          label={t("auth.login.email")} icon={Mail} type="email" required autoFocus autoComplete="email"
          placeholder="name@company.com" value={email} onChange={e => setEmail(e.target.value)}
        />
        {requestReset.isError && <AuthError>{errorText(requestReset.error)}</AuthError>}
        <AuthSubmit pending={requestReset.isPending} disabled={!email}>{t("auth.forgotPassword.submit")}</AuthSubmit>
      </form>
    </AuthShell>
  );
}
