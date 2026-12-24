import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { Check, Eye, EyeOff, Loader2, Lock, type LucideIcon } from "lucide-react";
import { useLang, useTranslate } from "@/i18n";

/**
 * Поля экранов входа — одни на все пять страниц.
 *
 * У входа, регистрации, сброса пароля и приглашения были свои подписи (10, 11 и
 * 12 точек, то заглавными, то строчными), свои поля и свои кнопки. «Глаз» у
 * пароля был пятнадцать точек без полей вокруг — пальцем в него не попасть.
 */

/*
  Клавиатура iPhone не правит логин и пароль. Без этого «показать пароль»
  делает поле обычным текстом, и iOS ставит первую букву заглавной, «исправляет»
  слова и меняет кавычки — уходит не тот пароль, который человек набирал.
  Агент с iPhone не мог войти, а с теми же данными в APK входил (15.10.2026).
  Проверка — src/__tests__/login-on-iphone.test.tsx.
*/
const NO_KEYBOARD_REWRITES = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false } as const;

interface FieldProps {
  label: string;
  /** Рядом с подписью: «необязательно». */
  note?: string;
  /** Под полем. */
  hint?: ReactNode;
}

export function AuthField({ label, note, hint, htmlFor, children }: FieldProps & { htmlFor: string; children: ReactNode }) {
  return (
    <div className="auth-field">
      <label htmlFor={htmlFor}>{label}{note && <small> {note}</small>}</label>
      <div>{children}</div>
      {hint && <p>{hint}</p>}
    </div>
  );
}

type InputProps = Omit<ComponentProps<"input">, "className"> & FieldProps;

export function AuthInput({ label, note, hint, icon: Icon, lead, id, ...input }: InputProps & {
  icon?: LucideIcon;
  /** Неподвижное начало поля: «+998». */
  lead?: string;
}) {
  const own = useId();
  const field = id ?? own;
  return (
    <AuthField label={label} note={note} hint={hint} htmlFor={field}>
      {Icon && <span className="auth-icon"><Icon size={17} /></span>}
      {lead && <span className="auth-icon auth-lead">{lead}</span>}
      <input
        {...(input.type === "email" ? NO_KEYBOARD_REWRITES : undefined)}
        {...input}
        id={field}
        className="auth-input"
        data-start={Icon ? "icon" : lead ? "lead" : undefined}
      />
    </AuthField>
  );
}

export function AuthPassword({ label, note, hint, id, ...input }: Omit<InputProps, "type">) {
  const t = useTranslate();
  const own = useId();
  const field = id ?? own;
  const [shown, setShown] = useState(false);
  return (
    <AuthField label={label} note={note} hint={hint} htmlFor={field}>
      <span className="auth-icon"><Lock size={17} /></span>
      <input
        {...NO_KEYBOARD_REWRITES}
        {...input}
        id={field}
        type={shown ? "text" : "password"}
        className="auth-input"
        data-start="icon"
        data-eye=""
      />
      <button
        type="button"
        className="auth-eye"
        aria-pressed={shown}
        aria-label={shown ? t("Скрыть пароль", "Parolni yashirish") : t("Показать пароль", "Parolni ko'rsatish")}
        onClick={() => setShown(was => !was)}
      >
        {shown ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </AuthField>
  );
}

/** Насколько пароль надёжен: три деления и чего в нём не хватает. */
export function PasswordStrength({ password }: { password: string }) {
  const { t } = useLang();
  if (!password) return null;

  const checks = [
    { label: t("auth.register.char8"), pass: password.length >= 8 },
    // Заглавная — любая, а не только латинская: «Пароль2026» тоже с заглавной.
    { label: t("auth.register.uppercase"), pass: /\p{Lu}/u.test(password) },
    { label: t("auth.register.digit"), pass: /\d/.test(password) },
  ];
  const score = checks.filter(c => c.pass).length;
  const tone = score < 2 ? "danger" : score < 3 ? "warning" : "success";

  return (
    <div className="auth-strength" data-tone={tone}>
      <p>
        <span aria-hidden>{checks.map((c, i) => <i key={c.label} data-on={i < score || undefined} />)}</span>
        <b>{score < 2 ? t("auth.register.passwordWeak") : score < 3 ? t("auth.register.passwordMedium") : t("auth.register.passwordStrong")}</b>
      </p>
      <ul>{checks.map(c => <li key={c.label} data-ok={c.pass || undefined}><Check size={13} aria-hidden />{c.label}</li>)}</ul>
    </div>
  );
}

/** Главное действие экрана входа. */
export function AuthSubmit({ pending, disabled, children, ...button }: ComponentProps<"button"> & { pending?: boolean }) {
  return (
    <button type="submit" {...button} className="neo-btn-primary auth-submit" disabled={pending || disabled}>
      {pending && <Loader2 size={17} className="animate-spin" />}
      {children}
    </button>
  );
}
