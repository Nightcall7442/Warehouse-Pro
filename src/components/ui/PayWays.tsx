import { Banknote, CreditCard, HandCoins, Repeat, type LucideIcon } from "lucide-react";
import { useTranslate } from "@/i18n";

export type PayWay = "cash" | "card" | "transfer" | "debt";

const LOOK: Record<PayWay, { icon: LucideIcon; ru: string; uz: string }> = {
  cash: { icon: Banknote, ru: "Наличные", uz: "Naqd" },
  card: { icon: CreditCard, ru: "Карта", uz: "Karta" },
  transfer: { icon: Repeat, ru: "Перечисление", uz: "O'tkazma" },
  debt: { icon: HandCoins, ru: "В долг", uz: "Qarzga" },
};
const MONEY = ["cash", "card", "transfer"] as const;

/**
 * Чем платят — кнопками, а не списком: видно все способы сразу, выбор в одно
 * нажатие. Блок один на все окна с деньгами: раньше у завершения заказа были
 * кнопки со значками, у платежа магазина — мелкий текст в рамке, у поставщика —
 * выпадающий список, и «Перечисление» в каждом звалось и рвалось по-своему.
 */
export function PayWays<W extends PayWay = (typeof MONEY)[number]>({ ways = MONEY as unknown as readonly W[], value, onPick, testId }: {
  ways?: readonly W[]; value: W; onPick: (way: W) => void; testId?: string;
}) {
  const t = useTranslate();
  return (
    <div className="pay-ways" data-four={ways.length > 3 ? "" : undefined} role="group" aria-label={t("Способ оплаты", "To'lov usuli")}>
      {ways.map(w => {
        const { icon: Icon, ru, uz } = LOOK[w];
        return (
          <button key={w} type="button" aria-pressed={value === w} onClick={() => onPick(w)} data-testid={testId && `${testId}-${w}`}>
            <Icon size={19} /><span>{t(ru, uz)}</span>
          </button>
        );
      })}
    </div>
  );
}
