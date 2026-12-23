import type { CSSProperties } from "react";
import { AlertTriangle } from "lucide-react";
import { RowCard } from "@/components/RowCard";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { format } from "@/lib/business-time";
import { plural } from "@/lib/plural";
import { money } from "./constants";

export interface CounterpartyRow {
  id: number;
  name: string;
  contactName: string | null;
  phone: string | null;
  inn: string | null;
  address: string | null;
  notes: string | null;
  status: string;
  debtUzs: number;
  debtUsd: number;
  overdueCount: number;
  suppliesCount: number;
  lastPaymentAt: string | null;
}

/**
 * Список контрагентов с долгом.
 *
 * Долг — двумя числами, а не одним: сумы и доллары нельзя сложить, а «итого»
 * одной суммой значило бы напечатать неверную цифру. На телефоне — карточками:
 * шесть денежных колонок в экран не помещались и уезжали вбок.
 */
export function CounterpartyList({ rows, lang, onOpen }: {
  rows: CounterpartyRow[];
  lang: string;
  onOpen: (id: number) => void;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const supplies = (n: number) => t(`${n} ${plural(n, "поставка", "поставки", "поставок")}`, `${n} yetkazib berish`);
  const paidAt = (r: CounterpartyRow) => r.lastPaymentAt ? format(new Date(r.lastPaymentAt), "dd.MM.yyyy") : null;
  const late = (r: CounterpartyRow) => r.overdueCount > 0 && (
    <span className="state-pill" data-plain="" style={{ "--pill": "var(--color-danger-text)" } as CSSProperties} title={t("Есть просроченные поставки", "Muddati o'tgan yetkazib berishlar bor")}>
      <AlertTriangle size={13} />{t(`просрочено: ${r.overdueCount}`, `muddati o'tgan: ${r.overdueCount}`)}
    </span>
  );

  if (rows.length === 0) return <p className="table-card" style={{ margin: 0, padding: "48px 24px", textAlign: "center", fontSize: 14, color: "var(--color-text-secondary)" }}>{t("Контрагентов нет", "Kontragentlar yo'q")}</p>;

  if (phone) return (
    <div className="list-stack">
      {rows.map(r => (
        <RowCard key={r.id} testId={`counterparty-row-${r.id}`} onClick={() => onOpen(r.id)}
          strip={r.overdueCount > 0 ? "var(--color-danger)" : r.debtUzs > 0 || r.debtUsd > 0 ? "var(--color-warning)" : undefined}
          title={r.name} value={r.debtUzs > 0 ? <>{money(r.debtUzs, "UZS")}{r.debtUsd > 0 && <small data-tone="danger">+ {money(r.debtUsd, "USD")}</small>}</> : r.debtUsd > 0 ? money(r.debtUsd, "USD") : undefined} tone="danger"
          note={[r.contactName, r.phone, supplies(r.suppliesCount), paidAt(r) && t(`платёж ${paidAt(r)}`, `to'lov ${paidAt(r)}`)].filter(Boolean).join(" · ")}>
          {late(r)}
        </RowCard>
      ))}
    </div>
  );

  const debt = (v: number, currency: string) => <td className="cell-num" style={v > 0 ? { fontWeight: 700, color: "var(--color-danger-text)" } : undefined}>{v > 0 ? money(v, currency) : "—"}</td>;
  return (
    <div className="table-card">
      <table className="orders-table">
        <thead>
          <tr>
            <th>{t("Контрагент", "Kontragent")}</th>
            {!tablet && <th>{t("Телефон", "Telefon")}</th>}
            <th className="cell-num">{t("Поставок", "Yetkazib berish")}</th>
            <th className="cell-num">{t("Долг, сум", "Qarz, so'm")}</th>
            <th className="cell-num">{t("Долг, $", "Qarz, $")}</th>
            <th className="cell-num">{t("Последний платёж", "Oxirgi to'lov")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.id} data-testid={`counterparty-row-${r.id}`} onClick={() => onOpen(r.id)}>
              <td style={{ width: "100%" }}>
                <span style={{ display: "inline-flex", alignItems: "center", flexWrap: "wrap", gap: "4px 10px", fontWeight: 600, color: "var(--color-text-primary)" }}>{r.name}{late(r)}</span>
                {(r.contactName || (tablet && r.phone)) && <span className="cell-sub">{[r.contactName, tablet && r.phone].filter(Boolean).join(" · ")}</span>}
              </td>
              {!tablet && <td style={{ whiteSpace: "nowrap" }}>{r.phone ?? "—"}</td>}
              <td className="cell-num">{r.suppliesCount}</td>
              {debt(r.debtUzs, "UZS")}
              {debt(r.debtUsd, "USD")}
              <td className="cell-num">{paidAt(r) ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
