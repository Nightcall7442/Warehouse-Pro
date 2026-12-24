import { useState } from "react";
import { LogoMark } from "@/components/brand/Logo";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { Building2, ChevronDown, Mail, UserRound } from "lucide-react";
import { useLang, useTranslate } from "@/i18n";
import { AuthShell, AuthError } from "@/components/auth/AuthShell";
import { AuthField, AuthInput, AuthPassword, AuthSubmit, PasswordStrength } from "@/components/auth/AuthFields";
import {
  UZ_PHONE_PREFIX, PHONE_ERROR, SIGNUP_ANSWERS, SIGNUP_ANSWER_LABEL, maskUzPhoneNational, normalizeUzPhone,
  cleanSignupTag, type SignupAnswer,
} from "@contracts/signup";
import { errorText } from "@/lib/error-text";

/**
 * Метки из адреса страницы: /register?utm_source=ig_sept&ref=bekzod.
 *
 * Читаются один раз при открытии — человек может успеть перейти по вкладкам,
 * а источник всё равно тот, по которому он пришёл. Чистятся здесь же тем же
 * правилом, что у сервера (cleanSignupTag): у сервера потолок длины, и сырая
 * длинная метка из рекламной ссылки иначе дошла бы до него как есть.
 */
function tagsFromAddress(): { utmSource?: string; ref?: string } {
  try {
    const q = new URLSearchParams(window.location.search);
    return { utmSource: cleanSignupTag(q.get("utm_source")) ?? undefined, ref: cleanSignupTag(q.get("ref")) ?? undefined };
  } catch {
    return {};
  }
}

export default function Register() {
  const { t } = useLang();
  const tr = useTranslate();
  const [form, setForm] = useState({ name: "", companyName: "", email: "", password: "" });
  /*
    Телефон — только девять своих цифр: «+998» стоит в поле неподвижно.
    Обязателен: по нему владелец платформы звонит в первый час, пока письмо
    подтверждения может лежать в спаме.
  */
  const [phone, setPhone] = useState("");
  const [answer, setAnswer] = useState<SignupAnswer | "">("");
  const [tags] = useState(tagsFromAddress);
  const [error,  setError]  = useState("");
  // Адрес, на который ушло письмо. Вход закрыт до ссылки из него, поэтому
  // вместо перехода на «/» — экран «проверьте почту».
  const [sentTo, setSentTo] = useState("");

  const phoneError = tr(PHONE_ERROR.ru, PHONE_ERROR.uz);
  const registerMutation = trpc.tenant.register.useMutation({
    onSuccess: () => setSentTo(form.email),
    // Отказ по телефону сервер присылает уже на языке интерфейса (x-lang).
    onError:   (e) => setError(errorText(e, t("auth.register.error"))),
  });
  const resend = trpc.auth.resendVerification.useMutation();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!form.name || !form.email || !form.password || !form.companyName) {
      setError(t("auth.register.fillAll")); return;
    }
    // То же правило, что у сервера: не пропустить здесь то, что он отвергнет.
    const normalized = normalizeUzPhone(UZ_PHONE_PREFIX + phone);
    if (!normalized) { setError(phoneError); return; }
    if (form.password.length < 8) { setError(t("auth.register.tooShort")); return; }
    const source = { answer: answer || undefined, ...tags };
    registerMutation.mutate({
      orgName: form.companyName,
      name: form.name,
      email: form.email,
      password: form.password,
      phone: normalized,
      source: source.answer || source.utmSource || source.ref ? source : undefined,
    });
  };

  const steps = [
    [tr("Создайте аккаунт", "Hisob yarating"), tr("Заполните данные о компании", "Kompaniya ma'lumotlarini to'ldiring")],
    [tr("Настройте систему", "Tizimni sozlang"), tr("Добавьте товары и склады", "Mahsulotlar va omborlarni qo'shing")],
    [tr("Начните работу", "Ishni boshlang"), tr("Создавайте заказы и следите за ними", "Buyurtmalar yarating va kuzatib boring")],
  ];
  // Регистрация — витрина поставщика: вывеска арендатора, запомненная на этом
  // устройстве, здесь ни при чём (см. components/brand/AppBrand.tsx).
  const shell = {
    sign: (size: number, color: string, onDark: boolean) => (
      <span className="auth-sign" style={{ color }}><LogoMark size={size} onDark={onDark} decorative />Warehouse Pro</span>
    ),
    hero: {
      title: tr("Начните бесплатно", "Bepul boshlang"),
      subtitle: tr("Пробный период — 14 дней. Аккаунт создаётся за две минуты.", "Sinov muddati — 14 kun. Hisob ikki daqiqada yaratiladi."),
      children: (
        <ol className="auth-hero-steps">
          {steps.map(([title, note], i) => <li key={title}><i>{i + 1}</i><span><b>{title}</b><small>{note}</small></span></li>)}
        </ol>
      ),
    },
  };

  if (sentTo) {
    return (
      <AuthShell {...shell} title={tr("Проверьте почту", "Pochtangizni tekshiring")} subtitle={
        <>{tr("Письмо со ссылкой отправлено на", "Havolali xat yuborildi:")} <b className="text-primary">{sentTo}</b>.{" "}
          {tr("Откройте ссылку — и можно входить. Ссылка действует 3 дня.", "Havolani oching — keyin kirishingiz mumkin. Havola 3 kun amal qiladi.")}</>
      }>
        <div className="auth-form" data-testid="register-check-mail">
          <Link to="/login" className="neo-btn-primary auth-submit">{tr("К входу", "Kirishga")}</Link>
          <button type="button" className="neo-btn w-full" disabled={resend.isPending || resend.isSuccess} onClick={() => resend.mutate({ email: sentTo })}>
            {resend.isSuccess
              ? tr("Письмо отправлено ещё раз", "Xat qayta yuborildi")
              : tr("Отправить письмо ещё раз", "Xatni qayta yuborish")}
          </button>
        </div>
      </AuthShell>
    );
  }

  const busy = registerMutation.isPending;
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value });

  return (
    <AuthShell {...shell}
      title={tr("Создайте аккаунт", "Hisob yarating")}
      footer={<>{tr("Уже есть аккаунт?", "Hisobingiz bormi?")}{" "}<Link to="/login" className="auth-link">{tr("Войти", "Kirish")}</Link></>}
    >
      <form onSubmit={handleSubmit} className="auth-form">
        <AuthInput label={tr("Ваше имя", "Ismingiz")} icon={UserRound} data-testid="register-name" autoComplete="name"
          placeholder={tr("Имя и фамилия", "Ism va familiya")} disabled={busy} value={form.name} onChange={set("name")} />
        <AuthInput label={tr("Название компании", "Kompaniya nomi")} icon={Building2} data-testid="register-companyName" autoComplete="organization"
          placeholder={tr("Как в накладных", "Yuk xatidagidek")} disabled={busy} value={form.companyName} onChange={set("companyName")} />
        {/* Код страны неподвижен: набирают только свои девять цифр,
            вставленный целиком номер маска разберёт сама. */}
        <AuthInput label={tr("Телефон", "Telefon")} lead={UZ_PHONE_PREFIX} id="register-phone" data-testid="register-phone"
          type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="90 123 45 67" disabled={busy}
          value={phone} onChange={e => setPhone(maskUzPhoneNational(e.target.value))}
          hint={tr("Позвоним, чтобы помочь с подключением", "Ulanishda yordam berish uchun qo'ng'iroq qilamiz")} />
        <AuthInput label="Email" icon={Mail} type="email" data-testid="register-email" autoComplete="email"
          placeholder="you@company.com" disabled={busy} value={form.email} onChange={set("email")} />
        <div>
          <AuthPassword label={t("auth.login.password")} data-testid="register-password" autoComplete="new-password"
            placeholder={tr("Не короче 8 символов", "Kamida 8 ta belgi")} disabled={busy} value={form.password} onChange={set("password")} />
          <PasswordStrength password={form.password} />
        </div>

        <AuthField label={tr("Откуда вы о нас узнали?", "Biz haqimizda qayerdan bildingiz?")} note={tr("— необязательно", "— ixtiyoriy")} htmlFor="register-source">
          <select id="register-source" data-testid="register-source" className="auth-input" disabled={busy}
            value={answer} onChange={e => setAnswer(e.target.value as SignupAnswer | "")}>
            <option value="">{tr("Не выбрано", "Tanlanmagan")}</option>
            {SIGNUP_ANSWERS.map(a => <option key={a} value={a}>{tr(SIGNUP_ANSWER_LABEL[a].ru, SIGNUP_ANSWER_LABEL[a].uz)}</option>)}
          </select>
          <span className="auth-icon" data-end=""><ChevronDown size={18} /></span>
        </AuthField>

        {error && <AuthError testId="register-error">{error}</AuthError>}

        <AuthSubmit pending={busy} data-testid="register-submit">{t("auth.register.submit")}</AuthSubmit>

        <p className="auth-terms">
          {/* Здесь стояло «…с условиями» без ссылки: страницы условий нет, есть только /privacy. */}
          {tr("Нажимая «Зарегистрироваться», вы соглашаетесь с ", "«Ro'yxatdan o'tish» tugmasini bosish orqali siz ")}
          <Link to="/privacy">{tr("политикой конфиденциальности", "maxfiylik siyosatiga")}</Link>
          {tr("", " rozilik bildirasiz")}
        </p>
      </form>
    </AuthShell>
  );
}
