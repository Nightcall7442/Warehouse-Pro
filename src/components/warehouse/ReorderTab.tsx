import type { inferRouterOutputs } from "@trpc/server";
import { ShoppingCart } from "lucide-react";
import type { AppRouter } from "../../../api/router";
import { useLang, useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { formatQty } from "@/lib/format";
import { plural } from "@/lib/plural";
import { unitShort } from "@/lib/units";
import { RowCard } from "@/components/RowCard";
import { SectionCard } from "@/components/SectionCard";
import { ListBody, type ListQuery } from "./ListBody";

type Item = inferRouterOutputs<AppRouter>["warehouse"]["reorderSuggestions"][number];

/** «Дозаказ»: что уже ниже порога и сколько привезти, чтобы стало два порога. */
export function ReorderTab({ q, items, excel }: { q: ListQuery; items: Item[]; excel: React.ReactNode }) {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const total = items.reduce((sum, r) => sum + Number(r.suggestedCost ?? 0), 0);

  /** На сколько хватит при продажах последнего месяца. Сервер отвечает 999, когда продаж не было. */
  const lasts = (r: Item) => {
    const days = Number(r.daysUntilStockout ?? 999);
    const [text, tone] = Number(r.available ?? 0) <= 0 ? [t("свободного нет", "bo'sh qoldiq yo'q"), "danger"]
      : days >= 999 ? [t("не продаётся", "sotilmayapti"), undefined]
      : days < 1 ? [t("меньше дня", "bir kundan kam"), "danger"]
      : [t(`${days} ${plural(days, "день", "дня", "дней")}`, `${days} kun`), days <= 3 ? "danger" : days <= 7 ? "warning" : undefined];
    return <span className="state-pill" data-plain="" data-tone={tone}>{text}</span>;
  };
  const qty = (v: string | number | null, unit: string | null, digits = 2) => `${formatQty(v, digits)} ${unitShort(unit, lang)}`;
  const speed = (r: Item) => Number(r.avgDailySales) > 0 ? qty(r.avgDailySales, r.unit, 1) : "—";

  return (
    <SectionCard icon={ShoppingCart} color="amber" testId="reorder-list"
      title={t("Пора заказать", "Buyurtma vaqti")}
      note={items.length > 0
        ? t(`${items.length} ${plural(items.length, "товар", "товара", "товаров")} · закупка на ${fmt(total)}`, `${items.length} mahsulot · xarid ${fmt(total)}`)
        : t("Товары, которых осталось не больше порога", "Chegaradan oshmagan mahsulotlar")}
      actions={phone && items.length > 0 && <div className="card-acts">{excel}</div>}>
      <ListBody q={q} empty={items.length === 0}
        fail={t("Не удалось посчитать дозаказ", "Qayta buyurtmani hisoblab bo'lmadi")}
        none={t("Всё выше порога: заказывать нечего", "Hammasi chegaradan yuqori: buyurtma kerak emas")}>
        {phone ? (
          <div className="list-flat">
            {items.map(r => (
              <RowCard key={r.productId} title={r.productName} value={`+${qty(r.suggestedQty, r.unit)}`} tone="primary"
                note={t(`Свободно ${qty(r.available, r.unit)} при пороге ${formatQty(r.reorderPoint, 0)}`, `Mavjud ${qty(r.available, r.unit)}, chegara ${formatQty(r.reorderPoint, 0)}`)}>
                {lasts(r)}
                <span>{fmt(Number(r.suggestedCost ?? 0))}</span>
              </RowCard>
            ))}
          </div>
        ) : (
          <table className="report-table">
            <thead>
              <tr>
                <th>{t("Товар", "Mahsulot")}</th>
                <th className="num">{t("Свободно", "Mavjud")}</th>
                <th className="num">{t("Порог", "Chegara")}</th>
                <th className="num">{t("Продажи в день", "Kunlik sotuv")}</th>
                <th className="num">{t("Хватит на", "Yetadi")}</th>
                <th className="num">{t("Заказать", "Buyurtma")}</th>
                <th className="num">{t("Стоимость", "Narxi")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map(r => (
                <tr key={r.productId}>
                  <td><b>{r.productName}</b><small>{r.productCode}</small></td>
                  <td className="num">{qty(r.available, r.unit)}</td>
                  <td className="num" data-quiet="">{qty(r.reorderPoint, r.unit, 0)}</td>
                  <td className="num" data-quiet="">{speed(r)}</td>
                  <td className="num">{lasts(r)}</td>
                  <td className="num"><b>{`+${qty(r.suggestedQty, r.unit)}`}</b></td>
                  <td className="num">{fmt(Number(r.suggestedCost ?? 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </ListBody>
    </SectionCard>
  );
}
