import { useState } from "react";
import { Link, useParams } from "react-router";
import { Mail, UserRound } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate, useLang } from "@/i18n";
import { AuthShell, AuthDone, AuthError, AuthWait } from "@/components/auth/AuthShell";
import { AuthInput, AuthPassword, AuthSubmit, PasswordStrength } from "@/components/auth/AuthFields";
import { labelled, ROLE_LABEL } from "@/lib/entity-labels";
import { errorText } from "@/lib/error-text";

/** Отказы самой ссылки. Обрыв связи — не повод говорить «приглашение истекло». */
const DEAD_LINK = new Set(["NOT_FOUND", "CONFLICT"]);

export default function AcceptInvite() {
  const tr = useTranslate();
  const { lang } = useLang();
  const { token } = useParams<{ token: string }>();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");

  const { data: invite, isLoading, error, refetch, isFetching } = trpc.invite.verify.useQuery({ token: token! }, { enabled: !!token });
  const accept = trpc.invite.accept.useMutation({ onError: e => setProblem(errorText(e)) });

  if (isLoading) {
    return <AuthShell title={tr("Открываем приглашение…", "Taklif ochilmoqda…")}><AuthWait /></AuthShell>;
  }

  if (error && !DEAD_LINK.has(error.data?.code ?? "")) {
    return (
      <AuthShell title={tr("Приглашение не открылось", "Taklif ochilmadi")} subtitle={errorText(error)}>
        <AuthSubmit type="button" pending={isFetching} onClick={() => refetch()}>{tr("Повторить", "Qayta urinish")}</AuthSubmit>
      </AuthShell>
    );
  }

  if (!invite) {
    return (
      <AuthShell title={tr("Ссылка недействительна", "Havola yaroqsiz")} subtitle={tr(
        "Приглашение истекло или уже было принято. Попросите администратора отправить новое.",
        "Taklif muddati tugagan yoki allaqachon qabul qilingan. Administratordan yangisini so'rang.",
      )}>
        <Link to="/login" className="neo-btn-primary auth-submit">{tr("Войти в аккаунт", "Hisobga kirish")}</Link>
      </AuthShell>
    );
  }

  /*
    Здесь стояло «WAREHOUSE PRO». Человека зовут работать в конкретную
    организацию, и её имя приходит вместе с приглашением — показывать вместо
    него имя поставщика системы незачем.
  */
  const shell = {
    sign: (_size: number, color: string) => <span className="auth-sign" style={{ color }}>{invite.orgName}</span>,
    hero: {
      title: tr("Вас зовут в команду", "Sizni jamoaga taklif qilishmoqda"),
      subtitle: tr("Задайте имя и пароль — и можно работать.", "Ism va parol kiriting — ishni boshlashingiz mumkin."),
    },
  };

  if (accept.isSuccess) {
    return (
      <AuthShell {...shell} title={tr("Добро пожаловать!", "Xush kelibsiz!")} subtitle={tr("Аккаунт создан. Войдите в систему.", "Hisob yaratildi. Tizimga kiring.")}>
        <AuthDone to="/login" label={tr("Войти", "Kirish")} testId="invite-done" />
      </AuthShell>
    );
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setProblem("");
    if (!name.trim()) { setProblem(tr("Введите имя", "Ismni kiriting")); return; }
    if (password.length < 8) { setProblem(tr("Пароль должен быть не менее 8 символов", "Parol kamida 8 belgidan iborat bo'lishi kerak")); return; }
    accept.mutate({ token: token!, name: name.trim(), password });
  };

  return (
    <AuthShell {...shell} title={tr("Принять приглашение", "Taklifni qabul qilish")} subtitle={`${invite.orgName} · ${labelled(ROLE_LABEL, invite.role, lang)}`}>
      <form onSubmit={submit} className="auth-form">
        <AuthInput label="Email" icon={Mail} type="email" value={invite.email} disabled readOnly hint={tr("По нему вы будете входить", "Tizimga shu orqali kirasiz")} />
        <AuthInput label={tr("Ваше имя", "Ismingiz")} icon={UserRound} data-testid="invite-name" autoFocus autoComplete="name"
          placeholder={tr("Имя и фамилия", "Ism va familiya")} value={name} onChange={e => setName(e.target.value)} />
        <div>
          <AuthPassword label={tr("Придумайте пароль", "Parol o'ylab toping")} data-testid="invite-password" autoComplete="new-password"
            placeholder={tr("Не короче 8 символов", "Kamida 8 ta belgi")} value={password} onChange={e => setPassword(e.target.value)} />
          <PasswordStrength password={password} />
        </div>
        {problem && <AuthError>{problem}</AuthError>}
        <AuthSubmit pending={accept.isPending} data-testid="invite-submit">{tr("Создать аккаунт", "Hisob yaratish")}</AuthSubmit>
      </form>
    </AuthShell>
  );
}
