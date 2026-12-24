import { useState } from "react";
import { useSearchParams, Link } from "react-router";
import { ArrowLeft } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { AuthShell, AuthDone, AuthError } from "@/components/auth/AuthShell";
import { AuthPassword, AuthSubmit, PasswordStrength } from "@/components/auth/AuthFields";
import { errorText } from "@/lib/error-text";

/**
 * Новый пароль по ссылке из письма.
 *
 * Тот же разворот, что у входа. Раньше под заголовком «Новый пароль» ещё до
 * всякого пароля стояло «Теперь войдите с новым паролем», а кнопка сохранения
 * называлась как заголовок — «Новый пароль».
 */
export default function ResetPassword() {
  const { t } = useLang();
  const tr = useTranslate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");

  const reset = trpc.auth.confirmPasswordReset.useMutation({ onError: e => setError(errorText(e)) });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < 8) { setError(t("auth.resetPassword.minLength")); return; }
    if (password !== confirm) { setError(t("auth.resetPassword.noMatch")); return; }
    reset.mutate({ token, newPassword: password });
  };

  if (!token) {
    return (
      <AuthShell title={t("auth.resetPassword.invalidLink")} subtitle={t("auth.resetPassword.invalidHint")}>
        <Link to="/forgot-password" className="neo-btn-primary auth-submit">{t("auth.resetPassword.requestNew")}</Link>
      </AuthShell>
    );
  }

  if (reset.isSuccess) {
    return (
      <AuthShell title={t("auth.resetPassword.success")} subtitle={t("auth.resetPassword.successHint")}>
        <AuthDone to="/login" label={t("auth.resetPassword.submit")} />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={t("auth.resetPassword.title")}
      subtitle={tr("Не короче 8 символов. Лучше с заглавной буквой и цифрой.", "Kamida 8 ta belgi. Bosh harf va raqam bilan yaxshiroq.")}
      footer={<Link to="/login" className="auth-link" data-quiet=""><ArrowLeft size={15} />{t("auth.resetPassword.backToLogin")}</Link>}
    >
      <form onSubmit={handleSubmit} className="auth-form">
        <div>
          <AuthPassword label={t("auth.resetPassword.title")} placeholder="••••••••" required autoFocus minLength={8} autoComplete="new-password"
            value={password} onChange={e => setPassword(e.target.value)} />
          <PasswordStrength password={password} />
        </div>
        <AuthPassword label={t("auth.resetPassword.confirmPassword")} placeholder="••••••••" required minLength={8} autoComplete="new-password"
          value={confirm} onChange={e => setConfirm(e.target.value)} />
        {error && <AuthError>{error}</AuthError>}
        <AuthSubmit pending={reset.isPending} disabled={!password || !confirm}>{tr("Сохранить пароль", "Parolni saqlash")}</AuthSubmit>
      </form>
    </AuthShell>
  );
}
