import type { ReactNode } from "react";
import { Package, TriangleAlert } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useLang } from "@/i18n";
import { cleanNum } from "@/lib/invoice-templates";
import { plural } from "@/lib/plural";
import { unitShort } from "@/lib/units";
import { formatPct } from "@/lib/format";

interface Line {
  id: number; productName: string | null; productCode: string | null; unit: string | null;
  quantity: string | number; deliveredQuantity: string | number | null; returnReason: string | null;
  unitPrice: string | number; subtotal: string | number;
}

/**
 * Товары заказа и итог под ними.
 *
 * Широкий экран — таблица, телефон — строки: «24 шт × 3 500» под названием и
 * сумма справа. На телефоне каждый товар был отдельной карточкой в три этажа,
 * и заказ на восемь позиций занимал четыре экрана.
 */
export function OrderItemsCard({ items, subtotal, discount, total, children }: {
  items: Line[]; subtotal: number; discount: number; total: number;
  /** Правка состава: пока открыта, встаёт на место списка (.items-edit в index.css). */
  children?: ReactNode;
}) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { symbol } = useCurrency();
  const phone = useIsMobile();
  const n = items.length;

  const partial = (i: Line) => i.deliveredQuantity != null && Number(i.deliveredQuantity) < Number(i.quantity);
  const qty = (i: Line) => (
    <>{partial(i) && <><s>{cleanNum(i.quantity)}</s> </>}{cleanNum(partial(i) ? i.deliveredQuantity : i.quantity)} {unitShort(i.unit, lang)}</>
  );
  const short = (i: Line) => partial(i) && (
    <small data-tone="warning"><TriangleAlert size={12} />{t("Частичная доставка", "Qisman yetkazildi")}{i.returnReason && ` — ${i.returnReason}`}</small>
  );

  return (
    <section className="section-card" data-testid="order-items">
      <div className="section-card-head">
        <div className="card-title"><KpiIcon icon={Package} color="amber" size={38} />
          <div><h2>{t("Товары", "Mahsulotlar")}</h2><p>{n} {t(plural(n, "позиция", "позиции", "позиций"), "pozitsiya")}</p></div>
        </div>
        {children}
      </div>

      {phone ? (
        <div className="line-list order-lines">
          {items.map((i, k) => (
            <div key={i.id ?? k} className="line-row">
              <span><b>{i.productName ?? "—"}</b><small>{qty(i)} × {cleanNum(i.unitPrice)}{i.productCode && ` · ${i.productCode}`}</small>{short(i)}</span>
              <strong>{cleanNum(i.subtotal)}</strong>
            </div>
          ))}
        </div>
      ) : (
        <div className="order-lines">
          <table className="orders-table" data-static="">
            <thead><tr>
              <th className="cell-no">№</th><th>{t("Товар", "Mahsulot")}</th>
              <th className="cell-num">{t("Кол-во", "Miqdor")}</th><th className="cell-num">{t("Цена", "Narx")}</th><th className="cell-num">{t("Сумма", "Summa")}</th>
            </tr></thead>
            <tbody>
              {items.map((i, k) => (
                <tr key={i.id ?? k}>
                  <td className="cell-no">{k + 1}</td>
                  <td><b className="cell-name">{i.productName ?? "—"}</b>{i.productCode && <small>{i.productCode}</small>}{short(i)}</td>
                  <td className="cell-num">{qty(i)}</td>
                  <td className="cell-num">{cleanNum(i.unitPrice)}</td>
                  <td className="cell-num"><b>{cleanNum(i.subtotal)}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="section-card-body">
        <div className="sums" data-side="">
          {discount > 0 && <>
            <p><span>{t("Подитог", "Oraliq summa")}</span><b>{cleanNum(subtotal)} {symbol}</b></p>
            <p><span>{t("Скидка", "Chegirma")}{subtotal > 0 && ` ${formatPct((discount / subtotal) * 100)}`}</span><b data-tone="success">−{cleanNum(discount)} {symbol}</b></p>
          </>}
          <p data-total=""><span>{t("Итого", "Jami")}</span><b>{cleanNum(total)} {symbol}</b></p>
        </div>
      </div>
    </section>
  );
}
