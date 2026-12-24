import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { AuthShell, AuthError, AuthDone, AuthWait } from "@/components/auth/AuthShell";
import { errorText } from "@/lib/error-text";

/**
 * Ссылка из письма после регистрации: подтверждает адрес и ведёт ко входу.
 *
 * Подтверждение шлётся один раз при открытии — повтор безвреден, но
 * лишний запрос ни к чему. Ссылка без токена и просроченная — отдельные
 * ответы: первая чинится письмом заново, вторая — тоже, но человеку нужно
 * это сказать словами, а не «ошибкой».
 *
 * Вызов — голым клиентом, а не useMutation: мутация, запущенная из эффекта
 * при монтировании, в dev под StrictMode теряет ответ (наблюдатель
 * отписывается на пробном размонтировании и к мутации уже не
 * возвращается) — экран так и висел на «одну секунду». Состояние здесь
 * своё, и ему всё равно, кто на что подписан.
 */
type State = { kind: "pending" } | { kind: "done" } | { kind: "error"; message: string };

export default function VerifyEmail() {
  const tr = useTranslate();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const client = trpc.useUtils().client;
  const [state, setState] = useState<State>({ kind: "pending" });
  const fired = useRef(false);

  useEffect(() => {
    if (!token || fired.current) return;
    fired.current = true;
    client.auth.verifyEmail.mutate({ token }).then(
      () => setState({ kind: "done" }),
      (e: unknown) => setState({ kind: "error", message: errorText(e) }),
    );
  }, [token, client]);

  if (!token || state.kind === "error") {
    return (
      <AuthShell title={tr("Ссылка не сработала", "Havola ishlamadi")} subtitle={tr("Подтверждение адреса", "Manzilni tasdiqlash")}>
        <div className="auth-form">
          <AuthError>{state.kind === "error" ? state.message : tr("В ссылке нет кода подтверждения.", "Havolada tasdiqlash kodi yo'q.")}</AuthError>
          <p className="auth-note" style={{ margin: 0 }}>
            {tr("Новое письмо можно запросить на странице входа — введите почту и пароль, там будет кнопка.",
                "Yangi xatni kirish sahifasida so'rash mumkin — pochta va parolni kiriting, u yerda tugma bo'ladi.")}
          </p>
          <Link to="/login" className="neo-btn-primary auth-submit" data-testid="verify-email-login">{tr("Войти", "Kirish")}</Link>
        </div>
      </AuthShell>
    );
  }

  if (state.kind === "done") {
    return (
      <AuthShell title={tr("Адрес подтверждён", "Manzil tasdiqlandi")} subtitle={tr("Теперь можно войти", "Endi kirishingiz mumkin")}>
        <AuthDone to="/login" label={tr("Войти", "Kirish")} testId="verify-email-done" />
      </AuthShell>
    );
  }

  return (
    <AuthShell title={tr("Подтверждаем адрес…", "Manzil tasdiqlanmoqda…")} subtitle={tr("Одну секунду", "Bir soniya")}>
      <AuthWait />
    </AuthShell>
  );
}
