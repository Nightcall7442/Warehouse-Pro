import { useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { CheckCircle2, ChevronRight, Loader2, Monitor, Package, Sparkles, UserPlus, UserRound, Warehouse, type LucideIcon } from "lucide-react";
import { AppBrand } from "@/components/brand/AppBrand";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SumInput } from "@/components/ui/SumInput";
import { Steps } from "@/components/orders/Steps";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { useTranslate } from "@/i18n";
import { errorText } from "@/lib/error-text";
import { parseSum } from "@/lib/decimal-input";
import { UNITS } from "@/lib/units";

type Unit = (typeof UNITS)[number]["value"];

/** Один шаг: о чём он, поля и две кнопки — сделать и пропустить. */
function StepForm({ icon, color, title, note, action, pending, ready, onSubmit, onSkip, children }: {
  icon: LucideIcon;
  color: KpiColor;
  title: string;
  note: string;
  action: string;
  pending: boolean;
  ready: boolean;
  onSubmit: () => void;
  onSkip: () => void;
  children: ReactNode;
}) {
  const t = useTranslate();
  const submit = (e: FormEvent) => { e.preventDefault(); if (ready && !pending) onSubmit(); };
  return (
    <form onSubmit={submit} className="section-card first-step animate-fade-up">
      <header>
        <KpiIcon icon={icon} color={color} size={46} iconSize={22} />
        <div><h1>{title}</h1><p>{note}</p></div>
      </header>
      <div className="first-step-fields">{children}</div>
      <footer>
        <button type="button" className="neo-btn" onClick={onSkip}>{t("Пропустить", "O'tkazib yuborish")}</button>
        <button type="submit" className="neo-btn-primary" disabled={!ready || pending}>
          {pending && <Loader2 size={17} className="animate-spin" />}{action}<ChevronRight size={17} />
        </button>
      </footer>
    </form>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return <label className="field" data-wide={wide || undefined}><span>{label}</span>{children}</label>;
}

// Шаг 1: склад
function StepWarehouse({ onNext }: { onNext: () => void }) {
  const t = useTranslate();
  const [form, setForm] = useState({ name: "", address: "", city: "" });
  const utils = trpc.useUtils();
  const create = trpc.warehouse.create.useMutation({
    onSuccess: () => { utils.warehouse.list.invalidate(); onNext(); },
    onError:   (e) => notify.error(errorText(e)),
  });

  return (
    <StepForm icon={Warehouse} color="blue" title={t("Настройте склад", "Omborni sozlang")}
      note={t("Откуда уходит товар. Склады можно добавить и потом", "Tovar qayerdan chiqadi. Omborlarni keyin ham qo'shsa bo'ladi")}
      action={t("Создать склад", "Ombor yaratish")} pending={create.isPending} ready={!!form.name.trim()}
      onSubmit={() => create.mutate(form)} onSkip={onNext}>
      <Field label={`${t("Название склада", "Ombor nomi")} *`} wide>
        <input className="neo-input" placeholder={t("Главный склад", "Asosiy ombor")} autoFocus
          value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
      </Field>
      <Field label={t("Адрес", "Manzil")}>
        <input className="neo-input" placeholder={t("ул. Амира Темура, 15", "Amir Temur ko'chasi, 15")}
          value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} />
      </Field>
      <Field label={t("Город", "Shahar")}>
        <input className="neo-input" placeholder={t("Ташкент", "Toshkent")}
          value={form.city} onChange={e => setForm({ ...form, city: e.target.value })} />
      </Field>
    </StepForm>
  );
}

// Шаг 2: первый товар
function StepProduct({ onNext }: { onNext: () => void }) {
  const t = useTranslate();
  /*
    Единица спрашивается: поле называлось «Цена за кг», а сервер без неё заводил
    товар в штуках — мука по двенадцать тысяч «за штуку».
  */
  const [form, setForm] = useState({ code: "", name: "", unitPrice: "", category: "", unit: "pcs" as Unit });
  const utils = trpc.useUtils();
  const create = trpc.product.create.useMutation({
    onSuccess: () => { utils.product.list.invalidate(); onNext(); },
    onError:   (e) => notify.error(errorText(e)),
  });
  const price = parseSum(form.unitPrice);
  const priced = price !== null && Number.isFinite(price) && price > 0;

  return (
    <StepForm icon={Package} color="amber" title={t("Добавьте первый товар", "Birinchi mahsulotni qo'shing")}
      note={t("Остальные потом загрузите из Excel", "Qolganlarini keyin Excel'dan yuklaysiz")}
      action={t("Добавить товар", "Mahsulot qo'shish")} pending={create.isPending}
      ready={!!form.code.trim() && !!form.name.trim() && priced}
      onSubmit={() => create.mutate({ ...form, unitPrice: String(price), reorderPoint: "10.00" })} onSkip={onNext}>
      <Field label={`${t("Название", "Nomi")} *`} wide>
        <input className="neo-input" placeholder={t("Мука пшеничная в/с", "Oliy nav bug'doy uni")} autoFocus
          value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
      </Field>
      <Field label={`${t("Код", "Kod")} *`}>
        <input className="neo-input font-data" placeholder="MUK-001"
          value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} />
      </Field>
      <Field label={t("Категория", "Toifa")}>
        <input className="neo-input" placeholder={t("Мука", "Un")}
          value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} />
      </Field>
      <Field label={t("Ед. измерения", "O'lchov birligi")}>
        <PremiumSelect value={form.unit} onChange={v => setForm({ ...form, unit: v as Unit })}
          options={UNITS.map(u => ({ value: u.value, label: t(u.ru, u.uz) }))} width="100%" />
      </Field>
      <Field label={`${t("Цена за единицу", "Bir birlik narxi")} *`}>
        <SumInput className="neo-input font-data" placeholder="12 500"
          value={form.unitPrice} onValueChange={v => setForm({ ...form, unitPrice: v })} />
      </Field>
    </StepForm>
  );
}

// Шаг 3: первый сотрудник
function StepInvite({ onFinish }: { onFinish: () => void }) {
  const t = useTranslate();
  const [email, setEmail] = useState("");
  const [role,  setRole]  = useState<"agent" | "operator">("agent");
  const invite = trpc.invite.send.useMutation({ onError: (e) => notify.error(errorText(e)) });

  if (invite.isSuccess) {
    return (
      <Ending icon={CheckCircle2} color="green" title={t("Приглашение отправлено", "Taklif yuborildi")}
        note={t(`На ${email} ушла ссылка для регистрации.`, `${email} manziliga ro'yxatdan o'tish havolasi yuborildi.`)}
        action={t("Дальше", "Keyingi")} onGo={onFinish} />
    );
  }

  return (
    <StepForm icon={UserPlus} color="green" title={t("Пригласите первого сотрудника", "Birinchi xodimni taklif qiling")}
      note={t("По ссылке из письма человек задаст пароль и сможет войти в приложение", "Xatdagi havola orqali xodim parol qo'yadi va ilovaga kira oladi")}
      action={t("Отправить", "Yuborish")} pending={invite.isPending} ready={!!email.trim()}
      onSubmit={() => invite.mutate({ email: email.trim(), role })} onSkip={onFinish}>
      <Field label={t("Email сотрудника", "Xodim emaili")} wide>
        <input type="email" className="neo-input" placeholder="agent@company.com" autoFocus
          value={email} onChange={e => setEmail(e.target.value)} />
      </Field>
      <div className="first-step-roles" role="radiogroup" aria-label={t("Роль", "Rol")}>
        {([
          { value: "agent",    icon: UserRound, label: t("Торговый агент", "Savdo agenti"),     note: t("Заказы, визиты, GPS", "Buyurtmalar, tashriflar, GPS") },
          { value: "operator", icon: Monitor,   label: t("Оператор склада", "Ombor operatori"), note: t("Склад, приходы, заказы", "Ombor, kirimlar, buyurtmalar") },
        ] as const).map(r => (
          <button key={r.value} type="button" role="radio" aria-checked={role === r.value} onClick={() => setRole(r.value)}>
            <KpiIcon icon={r.icon} color={r.value === "agent" ? "amber" : "blue"} size={38} iconSize={19} />
            <span><b>{r.label}</b><small>{r.note}</small></span>
          </button>
        ))}
      </div>
    </StepForm>
  );
}

function Ending({ icon, color, title, note, action, onGo }: { icon: LucideIcon; color: KpiColor; title: string; note: string; action: string; onGo: () => void }) {
  return (
    <section className="section-card first-step first-step-end animate-fade-up">
      <KpiIcon icon={icon} color={color} size={64} iconSize={30} />
      <h1>{title}</h1>
      <p>{note}</p>
      <button type="button" className="neo-btn-primary" onClick={onGo}>{action}<ChevronRight size={17} /></button>
    </section>
  );
}

/** Первый запуск: склад, товар, человек — и можно работать. */
export default function Onboarding() {
  const t = useTranslate();
  const [step, setStep] = useState(1);
  const navigate = useNavigate();

  return (
    <div className="first-run">
      <div>
        <AppBrand size={34} />
        {step <= 3 && <Steps current={step} labels={[t("Склад", "Ombor"), t("Первый товар", "Birinchi mahsulot"), t("Сотрудник", "Xodim")]} />}
        {step === 1 && <StepWarehouse onNext={() => setStep(2)} />}
        {step === 2 && <StepProduct   onNext={() => setStep(3)} />}
        {step === 3 && <StepInvite    onFinish={() => setStep(4)} />}
        {step === 4 && (
          <Ending icon={Sparkles} color="amber" title={t("Всё готово!", "Hammasi tayyor!")}
            note={t("Можно принимать заказы, вести склад и смотреть, как идут продажи.", "Buyurtma olish, omborni yuritish va savdoni kuzatish mumkin.")}
            action={t("Перейти к работе", "Ishga o'tish")} onGo={() => navigate("/")} />
        )}
      </div>
    </div>
  );
}
