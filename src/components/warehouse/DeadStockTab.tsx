import type { inferRouterOutputs } from "@trpc/server";
import { Clock } from "lucide-react";
import type { AppRouter } from "../../../api/router";
import { useLang, useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { format } from "@/lib/business-time";
import { formatQty } from "@/lib/format";
import { plural } from "@/lib/plural";
import { unitShort } from "@/lib/units";
import { RowCard } from "@/components/RowCard";
import { SectionCard } from "@/components/SectionCard";
import { ShowMore } from "@/components/ShowMore";
import { ListBody, type ListQuery } from "./ListBody";

type Item = inferRouterOutputs<AppRouter>["warehouse"]["deadStock"][number];

const TERMS = [7, 14, 30, 60, 90];

/** «Мёртвый сток»: товар на полке, за выбранный срок не продан ни разу. Дорогое — сверху. */
export function DeadStockTab({ q, items, days, onDays, excel }: {
  q: ListQuery; items: Item[]; days: number; onDays: (days: number) => void; excel: React.ReactNode;
}) {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const win = useRenderWindow(items, String(days));
  const total = items.reduce((sum, r) => sum + Number(r.value ?? 0), 0);

  const idle = (r: Item) => {
    // «Ни разу» сервер присылает числом 99999.
    const n = Number(r.daysSinceOrder ?? 99999);
    return (
      <span className="state-pill" data-plain="" data-tone={n > 90 ? "danger" : n > 30 ? "warning" : undefined}>
        {n >= 99999 ? t("ни разу не продан", "hech sotilmagan") : t(`${n} ${plural(n, "день", "дня", "дней")}`, `${n} kun`)}
      </span>
    );
  };
  const last = (r: Item) => r.lastOrderDate ? format(new Date(r.lastOrderDate), "dd.MM.yyyy") : null;
  const qty = (r: Item) => `${formatQty(r.currentStock)} ${unitShort(r.unit, lang)}`;

  return (
    <SectionCard icon={Clock} color="orange" testId="dead-stock"
      title={t("Лежит без продаж", "Sotuvsiz yotibdi")}
      note={items.length > 0
        ? t(`${items.length} ${plural(items.length, "товар", "товара", "товаров")} на ${fmt(total)} по себестоимости`, `${items.length} mahsulot, tannarxi ${fmt(total)}`)
        : t("Есть на складе, но никто не берёт", "Omborda bor, lekin hech kim olmayapti")}
      actions={phone && items.length > 0 && <div className="card-acts">{excel}</div>}>
      <div className="term-pick">
        <span>{t("Дольше, чем", "Muddat")}</span>
        <div className="seg" data-fill="" role="group" aria-label={t("Без продаж дольше", "Sotuvsiz muddat")}>
          {TERMS.map(d => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => onDays(d)}>{d}<i> {t("дн", "kun")}</i></button>
          ))}
        </div>
      </div>
      <ListBody q={q} empty={items.length === 0}
        fail={t("Не удалось загрузить список", "Ro'yxatni yuklab bo'lmadi")}
        none={t(`За ${days} дней продавалось всё, что есть на складе`, `${days} kun ichida ombordagi hamma narsa sotilgan`)}>
        {phone ? (
          <div className="list-flat">
            {win.shown.map(r => (
              <RowCard key={r.productId} title={r.productName} value={fmt(Number(r.value ?? 0))}
                note={[qty(r), last(r) && t(`продан ${last(r)}`, `sotilgan ${last(r)}`)].filter(Boolean).join(" · ")}>
                {idle(r)}
              </RowCard>
            ))}
          </div>
        ) : (
          <table className="report-table">
            <thead>
              <tr>
                <th>{t("Товар", "Mahsulot")}</th>
                <th>{t("Категория", "Kategoriya")}</th>
                <th className="num">{t("Остаток", "Qoldiq")}</th>
                <th className="num">{t("Стоимость", "Qiymat")}</th>
                <th className="num">{t("Последняя продажа", "Oxirgi sotuv")}</th>
                <th className="num">{t("Без продаж", "Sotuvsiz")}</th>
              </tr>
            </thead>
            <tbody>
              {win.shown.map(r => (
                <tr key={r.productId}>
                  <td><b>{r.productName}</b><small>{r.productCode}</small></td>
                  <td>{r.category ?? "—"}</td>
                  <td className="num">{qty(r)}</td>
                  <td className="num"><b>{fmt(Number(r.value ?? 0))}</b></td>
                  <td className="num" data-quiet="">{last(r) ?? "—"}</td>
                  <td className="num">{idle(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <ShowMore win={win} testId="dead-show-more" />
      </ListBody>
    </SectionCard>
  );
}
