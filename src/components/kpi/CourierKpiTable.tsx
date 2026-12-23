import { Truck } from "lucide-react";
import { Amount } from "@/components/Amount";
import { RowCard } from "@/components/RowCard";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { Waiting } from "./parts";
import { pct, type Fmt, type Tr } from "./kpi-types";

export interface CourierRow {
  courierId: number;
  courierName: string;
  delivered: number;
  failed: number;
  returned: number;
  deliveredAmount: number;
  cashCollected: number;
  successRate: number;
}

/**
 * Курьеры — своей таблицей, а не строками в агентской.
 *
 * У курьера нет ни заказов, ни выручки, ни визитов, ни оценки по планам:
 * подмешав его к агентам, руководитель увидел бы четыре нуля и «F» на
 * человеке, который весь месяц возил. Здесь то, что курьер действительно
 * делает: довёз, сорвал, вернул, привёз ли деньги.
 */
export function CourierTable({ rows, loading, selectedId, onSelect, fmt, t }: {
  rows: CourierRow[]; loading: boolean; selectedId: number | null; onSelect: (id: number) => void; fmt: Fmt; t: Tr;
}) {
  const phone = useIsMobile();
  const tablet = useIsTablet();
  if (loading) return <Waiting />;

  if (rows.length === 0) return (
    <div className="empty-card">
      <Truck size={28} aria-hidden />
      <p>{t("Курьеров нет", "Kuryerlar yo'q")}</p>
      <small>{t("Заведите сотрудника с ролью «Курьер» — он появится здесь", "«Kuryer» rolidagi xodim qo'shing")}</small>
    </div>
  );

  /*
    Ноль назначенных — это «мерить нечего», а не «ноль процентов успеха».
    Красный ноль на курьере, которому не давали заявок, обвиняет его в чужом
    решении.
  */
  const share = (c: CourierRow) => {
    const assigned = c.delivered + c.failed;
    return assigned === 0 ? "—" : pct(c.successRate);
  };
  // Возвраты — не отдельная колонка: они редки, и пустой столбец занимал бы место у тех пяти чисел, ради которых таблицу открывают.
  const returned = (c: CourierRow) => c.returned > 0 && t(`возвратов ${c.returned}`, `${c.returned} qaytarish`);
  const summary = (c: CourierRow) => [`${t("довезено", "yetkazildi")} ${c.delivered}`, `${t("сорвано", "bajarilmadi")} ${c.failed}`, returned(c)].filter(Boolean).join(" · ");

  if (phone) return (
    <div className="list-stack">
      {rows.map(c => (
        <RowCard key={c.courierId} testId="kpi-courier-card" selected={selectedId === c.courierId} onClick={() => onSelect(c.courierId)}
          lead={<span className="row-letter">{c.courierName.charAt(0)}</span>}
          title={c.courierName} value={c.deliveredAmount > 0 ? <Amount value={c.deliveredAmount} short /> : "—"} note={summary(c)}>
          {c.delivered + c.failed > 0 && <span className="state-pill" data-plain="">{t("доля", "ulush")} {share(c)}</span>}
          {c.cashCollected > 0 && <span className="state-pill" data-plain="">{t("привёз", "olib keldi")} {fmt(c.cashCollected, true)}</span>}
        </RowCard>
      ))}
    </div>
  );

  const right = { textAlign: "right" as const };
  return (
    <div className="table-card">
      <table className="orders-table" data-tight={tablet || undefined}>
        <thead>
          <tr>
            <th style={{ textAlign: "left" }}>{t("Курьер", "Kuryer")}</th>
            {!tablet && <th style={right}>{t("Довезено", "Yetkazildi")}</th>}
            {!tablet && <th style={right}>{t("Сорвано", "Bajarilmadi")}</th>}
            <th style={right}>{t("Доля", "Ulush")}</th>
            <th style={right}>{t("Сумма довезённого", "Yetkazilgan summa")}</th>
            <th style={right}>{t("Привезено денег", "Pul olib kelindi")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(c => (
            /* Строка кликается — значит, должна и подсвечиваться, и открываться с клавиатуры. */
            <tr key={c.courierId} data-selected={selectedId === c.courierId || undefined} tabIndex={0} onClick={() => onSelect(c.courierId)}
              onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(c.courierId); } }}>
              <td data-col="shopName">
                <b className="cell-name">{c.courierName}</b>
                {(tablet || c.returned > 0) && <span className="cell-sub">{tablet ? summary(c) : returned(c)}</span>}
              </td>
              {!tablet && <td className="cell-sum" style={right}>{c.delivered}</td>}
              {!tablet && <td className="tabular-nums" style={{ ...right, color: c.failed > 0 ? "var(--color-danger-text)" : undefined }}>{c.failed}</td>}
              <td className="tabular-nums" style={right}>{share(c)}</td>
              <td className="cell-sum" style={right}>{c.deliveredAmount > 0 ? fmt(c.deliveredAmount, tablet) : "—"}</td>
              <td className="cell-sum" style={right}>{c.cashCollected > 0 ? fmt(c.cashCollected, tablet) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
