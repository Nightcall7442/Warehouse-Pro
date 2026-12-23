import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { compressImage, LOGO_LIMITS } from "@/lib/compress-image";
import { PremiumSelect } from "@/components/PremiumSelect";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { FieldGroup, Field, FieldRow, ImagePick, SaveBar, SetWait, SwitchRow } from "./ui";
import { errorText } from "@/lib/error-text";

/**
 * Реквизиты организации.
 *
 * ── Что здесь чинится ───────────────────────────────────────────────────────
 *
 * 1. Банковские реквизиты. settings.update принимает companyBank,
 *    companyBankAccount и companyMfo, счёт на оплату их печатает
 *    (components/orders/InvoicePrintModal.tsx, pages/OrderDetail.tsx) — а
 *    ввести их было негде НИ НА ОДНОМ экране. То есть счета уходили клиентам
 *    без банковских реквизитов, и заполнить их можно было только напрямую в
 *    базе. Поля добавлены.
 *
 * 2. Подпись под загрузкой логотипа обещала «макс. 1 МБ», проверка в коде
 *    отвергала файл на 10 МБ. Всё, что между, загружалось вопреки подписи —
 *    а человек с файлом на 2 МБ даже не пробовал.
 *
 * 3. Форма считала точку перелома от ширины ОКНА (sm:grid-cols-2), хотя стоит
 *    внутри узкой колонки: на окне 768 поле выходило 96 пикселей — в него не
 *    помещался ни заголовок «Название компании», ни ИНН. Сетка переведена на
 *    auto-fit по фактической ширине.
 */

type CompanyForm = {
  companyName: string;
  companyAddress: string;
  companyInn: string;
  companyDirector: string;
  companyPhone: string;
  companyBank: string;
  companyBankAccount: string;
  companyMfo: string;
  currency: string;
  logoUrl: string;
  /** Порог скидки полевых ролей, %. Пусто — порога нет. */
  maxFieldDiscountPct: string;
  /** Точка заказа для новых товаров, если в карточке не указали. */
  defaultReorderPoint: string;
  /** Просроченный долг ставит заказ полевых на решение офиса. */
  overdueHoldEnabled: boolean;
  /** Отсрочка оплаты по умолчанию, дней. */
  overdueGraceDays: string;
};

const EMPTY: CompanyForm = {
  companyName: "", companyAddress: "", companyInn: "", companyDirector: "", companyPhone: "",
  companyBank: "", companyBankAccount: "", companyMfo: "", currency: "UZS", logoUrl: "",
  maxFieldDiscountPct: "",
  defaultReorderPoint: "",
  overdueHoldEnabled: false,
  overdueGraceDays: "14",
};

/** Загрузка отвергает файл больше этого; подпись под кнопкой берёт число отсюда же. */
const MAX_LOGO_MB = 10;

export function CompanySettings() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const { data: settings, isLoading, isLoadingError, refetch } = trpc.settings.get.useQuery();
  const utils = trpc.useUtils();
  const [form, setForm] = useState<CompanyForm | null>(null);

  if (!isLoading && settings && !form) {
    const s = settings as Partial<Record<keyof CompanyForm, unknown>>;
    const next = { ...EMPTY };
    for (const key of Object.keys(EMPTY) as (keyof CompanyForm)[]) {
      const v = s[key];
      if (v === null || v === undefined) continue;
      if (key === "overdueHoldEnabled") next.overdueHoldEnabled = Boolean(v);
      else next[key] = String(v);
    }
    setForm(next);
  }

  const saveMutation = trpc.settings.update.useMutation({
    onSuccess: () => { utils.settings.get.invalidate(); notify.success(t("Настройки сохранены", "Sozlamalar saqlandi")); },
    onError:   (e) => notify.error(errorText(e)),
  });

  const handleLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_LOGO_MB * 1024 * 1024) {
      notify.error(t(`Макс. ${MAX_LOGO_MB} МБ`, `Maks. ${MAX_LOGO_MB} MB`));
      return;
    }
    try {
      // Предел обязателен: столбец settings.logo_url типа TEXT — 65 535 байт,
      // и без него сюда уходила строка впятеро длиннее. MySQL отклонял весь
      // запрос, и вместе с логотипом не сохранялись реквизиты организации.
      const compressed = await compressImage(file, LOGO_LIMITS);
      setForm(f => f ? { ...f, logoUrl: compressed } : f);
    } catch { notify.error(t("Не удалось обработать изображение", "Rasmni qayta ishlab bo'lmadi")); }
  };

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;
  if (isLoading || !form) return <SetWait rows={6} />;

  const set = (key: keyof CompanyForm) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm({ ...form, [key]: e.target.value });

  /*
    Отсрочка уходит числом; пусто — не трогать. Не число — отказ здесь, словами,
    а не «expected number» от сервера.
  */
  const save = () => {
    const days = form.overdueGraceDays.trim();
    if (days !== "" && !/^\d{1,3}$/.test(days)) {
      notify.error(t("Отсрочка — целое число дней от 0 до 365", "To'lov muddati — 0 dan 365 gacha butun kun"));
      return;
    }
    saveMutation.mutate({ ...form, overdueGraceDays: days === "" ? undefined : Number(days) });
  };

  return (
    <div>
      <FieldGroup first>
        <ImagePick src={form.logoUrl} onChange={handleLogo}
          label={t("Загрузить логотип", "Logotipni yuklash")}
          button={form.logoUrl ? t("Заменить логотип", "Logotipni almashtirish") : t("Загрузить логотип", "Logotipni yuklash")}
          hint={t(`PNG или JPG, до ${MAX_LOGO_MB} МБ. Печатается в шапке счёта на оплату.`,
                  `PNG yoki JPG, ${MAX_LOGO_MB} MB gacha. Hisob-faktura sarlavhasida chop etiladi.`)} />
      </FieldGroup>

      <FieldGroup title={t("Реквизиты", "Rekvizitlar")}>
        <FieldRow>
          <Field label={t("Название компании", "Kompaniya nomi")}>
            <input className="neo-input" value={form.companyName} onChange={set("companyName")} />
          </Field>
          <Field label={t("Адрес", "Manzil")}>
            <input className="neo-input" value={form.companyAddress} onChange={set("companyAddress")} />
          </Field>
          <Field label={t("ИНН", "STIR")}>
            <input className="neo-input font-data" inputMode="numeric" value={form.companyInn} onChange={set("companyInn")} />
          </Field>
          <Field label={t("Директор", "Direktor")}>
            <input className="neo-input" value={form.companyDirector} onChange={set("companyDirector")} />
          </Field>
          <Field label={t("Телефон", "Telefon")}>
            <input className="neo-input font-data" type="tel" value={form.companyPhone} onChange={set("companyPhone")} />
          </Field>
          <div className="field">
            {/* Здесь не <input>, а собственный компонент, поэтому подпись не
                оборачивается вокруг него: имя контролу даётся через aria-label.
                Раньше на подписи висел id="currency-label", на который никто не
                ссылался, — то есть селект оставался безымянным. */}
            <span>{t("Валюта", "Valyuta")}</span>
            <PremiumSelect value={form.currency}
              aria-label={t("Валюта", "Valyuta")}
              onChange={v => setForm({ ...form, currency: v })}
              options={[
                { value: "UZS", label: t("UZS — Узбекский сум", "UZS — O'zbek so'mi") },
                { value: "USD", label: t("USD — Доллар США", "USD — AQSh dollari") },
                { value: "RUB", label: t("RUB — Российский рубль", "RUB — Rossiya rubli") },
              ]}
              width="100%" />
          </div>
        </FieldRow>
      </FieldGroup>

      <FieldGroup title={t("Банковские реквизиты", "Bank rekvizitlari")}
        note={t("Печатаются в счёте на оплату. Пока не заполнены — счёт уходит клиенту без них.",
                "To'lov hisobida chop etiladi. To'ldirilmaguncha hisob ularsiz ketadi.")}>
        <FieldRow>
          <Field label={t("Банк", "Bank")}>
            <input className="neo-input" value={form.companyBank} onChange={set("companyBank")} />
          </Field>
          <Field label={t("Расчётный счёт", "Hisob raqam")}>
            <input className="neo-input font-data" inputMode="numeric" value={form.companyBankAccount} onChange={set("companyBankAccount")} />
          </Field>
          <Field label={t("МФО", "MFO")}>
            <input className="neo-input font-data" inputMode="numeric" value={form.companyMfo} onChange={set("companyMfo")} />
          </Field>
        </FieldRow>
      </FieldGroup>

      <FieldGroup title={t("Скидки и остатки", "Chegirma va qoldiq")}>
        <FieldRow>
          {/* Пусто — порога нет: агент, мерчандайзер и супервайзер могут дать любую
              скидку, как и раньше. Число — скидка выше него отказывается у прилавка,
              оформить такой заказ может только офис, и это остаётся в журнале. */}
          <Field label={t("Порог скидки для полевых сотрудников, %", "Dala xodimlari uchun chegirma chegarasi, %")} hint={t("Пусто — без порога", "Bo'sh — chegarasiz")}>
            <input className="neo-input font-data" inputMode="decimal" placeholder="10" value={form.maxFieldDiscountPct} onChange={set("maxFieldDiscountPct")} />
          </Field>
          {/* Одно правило на склад, бота и уведомления: товар «заканчивается», когда
              остаток на основном складе не выше его точки заказа. Здесь — какой
              порог получает новый товар, если в карточке его не указали. */}
          <Field label={t("Точка заказа для новых товаров", "Yangi tovarlar uchun buyurtma nuqtasi")} hint={t("Пусто — 10", "Bo'sh — 10")}>
            <input className="neo-input font-data" inputMode="decimal" placeholder="10" value={form.defaultReorderPoint} onChange={set("defaultReorderPoint")} data-testid="default-reorder-point" />
          </Field>
        </FieldRow>
      </FieldGroup>

      {/* Просроченный долг: выключено — как было у всех. Включено — заказ агента
          магазину с просрочкой не отказывается, а ждёт офиса, как скидка выше
          порога. Отсрочка — сколько дней после доставки долг ещё не просрочен,
          если срок оплаты не назначили явно; у магазина можно задать свою. */}
      <FieldGroup title={t("Просроченный долг", "Muddati o'tgan qarz")}>
        <SwitchRow data-testid="overdue-hold-enabled" checked={form.overdueHoldEnabled} onChange={on => setForm({ ...form, overdueHoldEnabled: on })}
          label={t("Заказ магазину с просроченным долгом ждёт решения офиса",
                   "Muddati o'tgan qarzi bor do'kon buyurtmasi ofis qarorini kutadi")} />
        <FieldRow>
          <Field label={t("Отсрочка оплаты по умолчанию, дней", "Standart to'lov muddati, kun")}>
            <input className="neo-input font-data" inputMode="numeric" placeholder="14" data-testid="overdue-grace-days"
              value={form.overdueGraceDays} onChange={set("overdueGraceDays")} />
          </Field>
        </FieldRow>
        <p className="set-hint">
          {t("Считается от доставки, если срок оплаты не назначен явно. У магазина можно задать свою отсрочку в его карточке.",
             "Muddat aniq belgilanmagan bo'lsa, yetkazilgan kundan hisoblanadi. Do'kon kartasida o'z muddatini belgilash mumkin.")}
        </p>
      </FieldGroup>

      <SaveBar
        onSave={save}
        isPending={saveMutation.isPending}
        disabled={form.companyName.trim().length === 0}
        label={t("Сохранить", "Saqlash")}
        hint={t("Эти данные попадают в накладные, счета и печатные формы",
                "Bu ma'lumotlar hujjatlar va chop etiladigan shakllarga tushadi")}
      />
    </div>
  );
}
