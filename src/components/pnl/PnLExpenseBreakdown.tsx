import type { ReactNode } from "react";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { formatQty } from "@/lib/format";
import { unitShort } from "@/lib/units";
import { MarginPill } from "./MarginPill";
import { SectionHeader } from "./SectionHeader";
import { profitInk } from "./styles";

// SUM()/COALESCE() come back from MySQL as decimal strings, and the product
// name is null-able through the LEFT JOIN — see analytics.cogsByProduct.
interface CogsByProductRow {
  productName: string | null;
  unit?: string | null;
  totalQty: string;
  totalRevenue: string;
  totalCost: string;
}

interface PnLExpenseBreakdownProps {
  cogsByProduct: CogsByProductRow[] | undefined;
  error?: boolean;
  onRetry?: () => void;
  fmt: (value: string | number) => string;
  lang: string;
  /** Календарь раздела (SectionPeriodPicker) — справа в шапке. */
  period?: ReactNode;
}

/**
 * Вклад товара в прибыль — полоской.
 *
 * Числа в колонке отвечают «сколько», но не «во сколько раз»: чтобы понять, что
 * первый товар даёт вдвое больше второго, приходилось делить в уме двадцать
 * раз. Полоска показывает это длиной. Ось у неё посередине только тогда, когда
 * в списке есть убыточные товары: иначе половина ширины ушла бы под пустоту.
 */
function ContributionBar({ value, max, diverging }: { value: number; max: number; diverging: boolean }) {
  const share = max > 0 ? Math.min(1, Math.abs(value) / max) * (diverging ? 50 : 100) : 0;
  return (
    <span className="pnl-bar" data-both={diverging || undefined} aria-hidden>
      <i style={{ width: `${share}%`, [diverging && value < 0 ? "right" : "left"]: diverging ? "50%" : 0, background: value < 0 ? "var(--color-danger)" : "var(--color-success)" }} />
    </span>
  );
}

export function PnLExpenseBreakdown({
  cogsByProduct,
  error,
  onRetry,
  fmt,
  lang,
  period,
}: PnLExpenseBreakdownProps) {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  const rows = (cogsByProduct ?? [])
    .map((p) => {
      const revenue = Number(p.totalRevenue);
      const cost = Number(p.totalCost);
      const profit = revenue - cost;
      return {
        // Товар мог быть удалён — LEFT JOIN отдаёт по нему null, и в таблице
        // оставалась пустая ячейка без всякого объяснения.
        name: p.productName ?? t("Без названия", "Nomsiz"),
        qty: Number(p.totalQty),
        unit: p.unit ?? null,
        revenue,
        cost,
        profit,
        margin: revenue > 0 ? (profit / revenue) * 100 : 0,
      };
    })
    // Вопрос раздела — «на чём заработали», значит первым идёт то, что
    // принесло больше всего. Сервер сортирует по выручке, а выручка и
    // прибыль — разные списки: самый ходовой товар бывает самым бесприбыльным.
    .sort((a, b) => b.profit - a.profit);

  const maxProfit = Math.max(0, ...rows.map((r) => Math.abs(r.profit)));
  const diverging = rows.some((r) => r.profit < 0);
  const totalProfit = rows.reduce((s, r) => s + r.profit, 0);

  const phone = useIsMobile();
  const tablet = useIsTablet();
  type Item = (typeof rows)[number];
  // С дробью и единицей: «.toFixed(0)» превращал 25,5 кг в «26».
  const qty = (p: Item) => `${formatQty(p.qty)}${p.unit ? ` ${unitShort(p.unit, lang)}` : ""}`;
  // В карточке телефона ноль слева: полоса от середины читалась как половина, а убыток виден по цвету.
  const bar = (p: Item) => <ContributionBar value={p.profit} max={maxProfit} diverging={diverging && !phone} />;
  // «Итого» здесь было бы неправдой: это сумма по двадцати товарам, а не по
  // всем, и без скидок заказа — с выручкой наверху страницы она не сойдётся.
  const totalLabel = t(`Прибыль по ${rows.length} показанным товарам`, `Ko'rsatilgan ${rows.length} mahsulot foydasi`);

  return (
    <section className="report-panel">
      {/* Сервер отдаёт не все товары, а двадцать лучших по выручке (LIMIT 20). */}
      <SectionHeader
        title={t("На чём заработали", "Nimadan foyda")}
        hint={t(
          "До 20 товаров с наибольшей выручкой, по убыванию прибыли",
          "Tushumi eng katta 20 tagacha mahsulot, foyda bo'yicha"
        )}
        action={period}
      />

      {error ? (
        <SectionNotice
          kind="error"
          message={t("Не удалось загрузить разбивку по товарам.", "Mahsulotlar bo'yicha ma'lumot yuklanmadi.")}
          onRetry={onRetry}
          retryLabel={t("Повторить", "Qayta urinish")}
        />
      ) : rows.length === 0 ? (
        <SectionNotice
          kind="empty"
          message={t("За выбранный период товары не продавались.", "Tanlangan davrda mahsulot sotilmagan.")}
        />
      ) : phone ? (
        <>
          <div className="list-flat">
            {rows.map((p, i) => (
              <RowCard key={`${p.name}-${i}`} title={p.name} value={fmt(p.profit)} tone={p.profit < 0 ? "danger" : "success"}
                note={<>
                  <span className="block">{t("продано", "sotildi")} {qty(p)} · {t("маржа", "marja")} <MarginPill pct={p.margin} /></span>
                  <span className="block">{t("выручка", "tushum")} {fmt(p.revenue)}</span>
                  <span className="block">{t("себестоимость", "tannarx")} {fmt(p.cost)}</span>
                  {bar(p)}
                </>} />
            ))}
          </div>
          <p className="report-sum"><span>{totalLabel}</span><b style={{ color: profitInk(totalProfit) }}>{fmt(totalProfit)}</b></p>
        </>
      ) : (
        <table className="report-table">
          <thead>
            <tr>
              <th>{t("Товар", "Mahsulot")}</th>
              {!tablet && <th className="num">{t("Объём", "Hajm")}</th>}
              <th className="num">{t("Выручка", "Daromad")}</th>
              {!tablet && <th className="num">{t("Себестоимость", "Tannarx")}</th>}
              <th className="num">{t("Прибыль", "Foyda")}</th>
              <th data-gap style={{ width: tablet ? 110 : 160 }}>{t("Вклад", "Ulush")}</th>
              <th className="num">{t("Маржа", "Marja")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p, i) => (
              <tr key={`${p.name}-${i}`}>
                <td><b>{p.name}</b>{tablet && <small>{qty(p)}</small>}</td>
                {!tablet && <td className="num" data-quiet>{qty(p)}</td>}
                <td className="num" style={{ fontWeight: 600 }}>{fmt(p.revenue)}{tablet && <small>{t("себест.", "tannarx")} {fmt(p.cost)}</small>}</td>
                {!tablet && <td className="num" data-quiet>{fmt(p.cost)}</td>}
                <td className="num" style={{ fontWeight: 700, color: profitInk(p.profit) }}>{fmt(p.profit)}</td>
                <td data-gap>{bar(p)}</td>
                <td className="num"><MarginPill pct={p.margin} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={tablet ? 2 : 4}>{totalLabel}</td>
              <td className="num" style={{ color: profitInk(totalProfit) }}>{fmt(totalProfit)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
