import { useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { DEBT_BUCKETS } from "@/lib/debtors-export";

// Старый долг — это не «много», это «плохо»: смысловой цвет, а не фирменный.
const TONE = [undefined, undefined, "warning", "danger"] as const;

/**
 * Возраст долга магазинов: полоса и четыре суммы под ней.
 *
 * Доля старого долга видна раньше, чем прочитаны числа, — это и есть ответ на
 * вопрос «деньги в обороте или их уже нет». Одна на «Отчёты» и «Контрагентов»:
 * два своих рисунка успели разойтись цветами.
 */
export function DebtAge({ buckets, unattributed }: { buckets: Record<string, number>; unattributed: number }) {
  const t = useTranslate();
  const { fmt } = useCurrency();
  return (
    <>
      <div className="report-agebar" aria-hidden>
        {DEBT_BUCKETS.map((b, i) => (buckets[b.key] ?? 0) > 0 && <i key={b.key} data-tone={TONE[i]} style={{ flexGrow: buckets[b.key] }} />)}
      </div>
      <div className="report-cells">
        {DEBT_BUCKETS.map((b, i) => <div key={b.key} data-tone={TONE[i]}><span>{t(b.ru, b.uz)}</span><b>{fmt(buckets[b.key] ?? 0)}</b></div>)}
      </div>
      {/*
        Начисления без заказа состарить нечем. Промолчать о них — показать
        корзины, которые не дают итог, а отчёт, части которого не сходятся,
        хуже отсутствующего.
      */}
      {unattributed !== 0 && (
        <p className="report-hint">
          {t("Не привязано к заказу", "Buyurtmaga bog'lanmagan")}: <b>{fmt(unattributed)}</b>
          {" — "}
          {t("ручные начисления, оплаты без заказа и возвраты: возраст у них не считается.",
             "qo'lda kiritilgan hisoblar, buyurtmasiz to'lovlar va qaytarishlar: ularning yoshi hisoblanmaydi.")}
        </p>
      )}
    </>
  );
}
