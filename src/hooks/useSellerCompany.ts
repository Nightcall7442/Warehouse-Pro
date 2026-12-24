import { useMemo } from "react";
import { trpc } from "@/providers/trpc";
import type { CompanyInfo } from "@/lib/documents";
import type { InvoiceOptions, InvoiceTemplateId } from "@contracts/invoice-template";

/** Почему печатать нельзя — для человека. Молчащая кнопка выглядит сломанной. */
const WHY_NOT = {
  loading: {
    ru: "Реквизиты вашей компании ещё загружаются. Нажмите ещё раз через пару секунд.",
    uz: "Kompaniyangiz rekvizitlari hali yuklanmoqda. Bir necha soniyadan keyin yana bosing.",
  },
  failed: {
    ru: "Не прочитались реквизиты вашей компании, а без них накладную не напечатать. Проверьте связь и повторите.",
    uz: "Kompaniyangiz rekvizitlari o'qilmadi, ularsiz yuk xatini chop etib bo'lmaydi. Aloqani tekshirib, qayta urining.",
  },
  empty: {
    ru: "Не заполнено название вашей компании. Впишите его в «Настройки» → «Компания», и печать заработает.",
    uz: "Kompaniyangiz nomi kiritilmagan. Uni «Sozlamalar» → «Kompaniya» bo'limida yozing, shunda chop etish ishlaydi.",
  },
};

/**
 * Кто продавец на бумаге.
 *
 * ── Зачем одно место ────────────────────────────────────────────────────────
 *
 * Реквизиты продавца собирались тремя экранами по отдельности — карточкой
 * заказа, боковой панелью и окном пакетной печати, — и все три писали одно и
 * то же с одной и той же подстановкой:
 *
 *     name: settings?.companyName ?? "Warehouse Pro"
 *
 * Пока настройки не приехали (а печать доступна сразу), накладная уходила
 * покупателю арендатора подписанной именем поставщика системы. Теперь имени
 * нет вовсе, пока его не прочитали: `buildDocData` на пустом имени возвращает
 * null, и печать просто не открывается — это лучше, чем документ с чужой
 * шапкой.
 *
 * ── Откуда что берётся ──────────────────────────────────────────────────────
 *
 * Реквизиты — из settings, раздел «Компания»: имя, адрес, ИНН, директор, банк.
 * Там же валюта и логотип для бумаг («Печатается на счёте» — так и написано
 * под кнопкой загрузки).
 *
 * Из «Брендинга» берётся только подпись в подвале: это оформление, а не
 * реквизит. Знак оттуда идёт запасным — арендатор, загрузивший логотип один
 * раз, вправе не грузить его второй.
 */
export function useSellerCompany() {
  // Без реквизитов не печатается ничего, а запросы сами не повторяются
  // (trpc.client.ts): одна потерянная связь выключала печать до перезагрузки.
  const settings = trpc.settings.get.useQuery(undefined, { retry: 2 });
  const branding = trpc.branding.get.useQuery();

  const company: CompanyInfo = useMemo(() => ({
    name:     settings.data?.companyName ?? "",
    address:  settings.data?.companyAddress ?? undefined,
    inn:      settings.data?.companyInn ?? undefined,
    director: settings.data?.companyDirector ?? undefined,
    bank:     settings.data?.companyBank ?? undefined,
    account:  settings.data?.companyBankAccount ?? undefined,
    mfo:      settings.data?.companyMfo ?? undefined,
    phone:    settings.data?.companyPhone ?? undefined,
    logoUrl:  settings.data?.logoUrl ?? branding.data?.logoUrl ?? undefined,
  }), [settings.data, branding.data]);

  return {
    company,
    currency:   settings.data?.currencySymbol ?? "сум",
    footerNote: branding.data?.footerText ?? undefined,
    /**
     * Шаблон накладной и галочки арендатора («Настройки» → «Накладные»).
     * template null — арендатор не выбирал: карточка заказа печатает
     * «Классическую», пачка из «Заказов» — «Подробную», как и до выбора.
     */
    invoice: {
      template: (branding.data?.invoiceTemplate ?? null) as InvoiceTemplateId | null,
      options:  (branding.data?.invoiceOptions ?? null) as Partial<InvoiceOptions> | null,
    },
    /** Реквизиты ещё не прочитаны — печатать нечего. */
    isReady:    company.name.trim().length > 0,
    /** Почему печатать нельзя; null — можно. */
    whyNot:     company.name.trim().length > 0 ? null
      : settings.isError ? WHY_NOT.failed
      : settings.isSuccess ? WHY_NOT.empty
      : WHY_NOT.loading,
    isLoading:  settings.isLoading,
    retry:      () => { void settings.refetch(); },
  };
}
