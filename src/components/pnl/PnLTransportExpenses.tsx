import { format } from "@/lib/business-time";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import type { ReactNode } from "react";
import { SectionHeader } from "./SectionHeader";

interface Arrival {
  id: number;
  arrivalNumber: string;
  arrivalDate: Date | string | null;
  truckId: string | null;
  fuelCost: number | string;
  tollCost: number | string;
  otherCost?: number | string;
  totalExpense: number | string;
  status: string;
}

interface PnLTransportExpensesProps {
  arrivals: Arrival[] | undefined;
  /** Границы периода — те же, по которым сервер считает расходы в карточке. */
  from: string;
  to: string;
  error?: boolean;
  onRetry?: () => void;
  fmt: (value: number) => string;
  lang: string;
  /** Календарь раздела (SectionPeriodPicker) — справа в шапке. */
  period?: ReactNode;
}

const SHOWN = 20;

/** День прихода в виде «2026-08-14» — для сравнения с границами периода. */
function day(value: Date | string | null): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : format(d, "yyyy-MM-dd");
}

export function PnLTransportExpenses({
  arrivals,
  from,
  to,
  error,
  onRetry,
  fmt,
  lang,
  period,
}: PnLTransportExpensesProps) {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  const phone = useIsMobile();
  const tablet = useIsTablet();

  /*
    Отбор — по тем же датам, что у «Расходов» наверху: раздел показывал
    приходы за всё время работы, и две цифры об одном и том же расходились.

    Потолок остаётся: запрос берёт тысячу последних приходов без учёта дат,
    поэтому для давнего периода нужных строк в ней может уже не быть.
  */
  const rows = (Array.isArray(arrivals) ? arrivals : [])
    .filter((a) => {
      if (a.status !== "completed") return false;
      const d = day(a.arrivalDate);
      return d !== null && d >= from && d <= to;
    })
    .map((a) => ({ ...a, expense: Number(a.totalExpense) || 0 }))
    .sort((a, b) => b.expense - a.expense);

  const total = rows.reduce((s, a) => s + a.expense, 0);
  const shown = rows.slice(0, SHOWN);

  // «Прочее» стоит рядом, только если оно есть: без него «Топливо» и «Дорога» не сходились с «Итого».
  const hasOther = shown.some(a => Number(a.otherCost) > 0);
  const when = (a: Arrival) => (a.arrivalDate ? format(new Date(a.arrivalDate), "dd.MM.yyyy") : "—");
  const cost = (v: number | string | undefined) => fmt(Number(v) || 0);
  // Итог — по ВСЕМ приходам периода, а не только по показанным двадцати.
  const totalLabel = <>
    {t("Итого за период", "Davr uchun jami")}
    {rows.length > shown.length && (
      <small>{t(`показаны ${shown.length} из ${rows.length}`, `${rows.length} tadan ${shown.length} tasi ko'rsatilgan`)}</small>
    )}
  </>;

  return (
    <section className="report-panel">
      <SectionHeader
        title={t("Куда ушло на доставку", "Yetkazishga qayerga ketdi")}
        hint={t(
          "Завершённые приходы за выбранный период, от самого дорогого",
          "Tanlangan davrdagi yakunlangan kirimlar, eng qimmatidan"
        )}
        action={period}
      />

      {error ? (
        <SectionNotice
          kind="error"
          message={t("Не удалось загрузить приходы.", "Kirimlarni yuklab bo'lmadi.")}
          onRetry={onRetry}
          retryLabel={t("Повторить", "Qayta urinish")}
        />
      ) : rows.length === 0 ? (
        <SectionNotice
          kind="empty"
          message={t(
            "За выбранный период завершённых приходов не было.",
            "Tanlangan davrda yakunlangan kirim bo'lmagan."
          )}
        />
      ) : phone ? (
        <>
          <div className="list-flat">
            {shown.map(a => (
              <RowCard key={a.id} title={a.arrivalNumber} value={fmt(a.expense)}
                note={<>
                  <span className="block">{when(a)}{a.truckId && ` · ${a.truckId}`}</span>
                  <span className="block">
                    {t("топливо", "yoqilg'i")} {cost(a.fuelCost)} · {t("дорога", "yo'l")} {cost(a.tollCost)}
                    {Number(a.otherCost) > 0 && <> · {t("прочее", "boshqa")} {cost(a.otherCost)}</>}
                  </span>
                </>} />
            ))}
          </div>
          <p className="report-sum"><span>{totalLabel}</span><b style={{ color: "var(--color-danger-text)" }}>{fmt(total)}</b></p>
        </>
      ) : (
        <table className="report-table">
          <thead>
            <tr>
              <th>{t("Приход", "Kirim")}</th>
              {!tablet && <th>{t("Дата", "Sana")}</th>}
              {!tablet && <th>{t("Машина", "Mashina")}</th>}
              <th className="num">{t("Топливо", "Yoqilg'i")}</th>
              <th className="num">{t("Дорога", "Yo'l")}</th>
              {hasOther && <th className="num">{t("Прочее", "Boshqa")}</th>}
              <th className="num">{t("Итого", "Jami")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(a => (
              <tr key={a.id}>
                <td><b>{a.arrivalNumber}</b>{tablet && <small>{when(a)}{a.truckId && ` · ${a.truckId}`}</small>}</td>
                {!tablet && <td data-quiet>{when(a)}</td>}
                {!tablet && <td data-quiet>{a.truckId ?? "—"}</td>}
                <td className="num" data-quiet>{cost(a.fuelCost)}</td>
                <td className="num" data-quiet>{cost(a.tollCost)}</td>
                {hasOther && <td className="num" data-quiet>{cost(a.otherCost)}</td>}
                <td className="num" style={{ fontWeight: 700 }}>{fmt(a.expense)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={(tablet ? 3 : 5) + (hasOther ? 1 : 0)}>{totalLabel}</td>
              <td className="num" style={{ color: "var(--color-danger-text)" }}>{fmt(total)}</td>
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
