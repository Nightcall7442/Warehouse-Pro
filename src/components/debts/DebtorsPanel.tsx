import { useMemo } from "react";
import { FileDown, Printer } from "lucide-react";
import { Link, useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import { exportToExcel } from "@/lib/excel";
import { printSimpleReport } from "@/lib/print";
import { debtorsForPrint, debtTone, formatDebtorsForExport, oldestBucket } from "@/lib/debtors-export";
import { DebtAge } from "./DebtAge";

/**
 * Кто нам должен и как давно.
 *
 * ── Почему это отдельная часть, а не строка в отчётах ───────────────────────
 *
 * «Где деньги зависли» — один из четырёх вопросов, с которыми открывают
 * отчёты, и единственный, ответа на который на странице не было: долг жил
 * одной карточкой выгрузки в каталоге. Увидеть его можно было, только скачав
 * файл.
 *
 * ── Почему тот же кусок стоит и на странице магазинов ───────────────────────
 *
 * Владелец сказал прямо: забрать должников файлом можно только в отчётах, а
 * нужно там, где этот долг и видишь. Часть одна на оба места — иначе к
 * очередной правке два экрана начнут считать долг по-разному, чем эта система
 * уже болела.
 */
export function DebtorsPanel({ t, lang, limit }: {
  t: (ru: string, uz: string) => string;
  lang: string;
  /** Сколько строк показывать на экране. В файл уходят все. */
  limit?: number;
}) {
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const navigate = useNavigate();
  const q = trpc.shop.receivablesAging.useQuery();

  const debtors = useMemo(
    () => (q.data?.shops ?? []).filter(s => s.debt > 0).sort((a, b) => b.debt - a.debt),
    [q.data],
  );

  if (q.isLoadingError) {
    return (
      <SectionNotice
        kind="error"
        message={t("Не удалось загрузить долги магазинов", "Do'konlar qarzini yuklab bo'lmadi")}
        onRetry={() => q.refetch()}
        retryLabel={t("Повторить", "Qayta urinish")}
      />
    );
  }
  if (q.isLoading) {
    return <div className="rows-wait" aria-busy><i /><i /><i /><i /></div>;
  }
  if (debtors.length === 0) {
    return (
      <SectionNotice
        kind="empty"
        message={t("Долгов нет — магазины рассчитались", "Qarz yo'q — do'konlar hisob-kitob qilishgan")}
      />
    );
  }

  const data = q.data!;
  const rows = limit ? debtors.slice(0, limit) : debtors;

  const title = t("Должники и задолженность", "Qarzdorlar va qarzdorlik");
  const handleExcel = () => exportToExcel(formatDebtorsForExport(debtors, lang), "debtors", t("Должники", "Qarzdorlar"), title);
  // Печать — теми же строками, что и файл: два способа забрать один ответ не должны показывать разное.
  const handlePrint = () => printSimpleReport({
    title,
    subtitle: t(
      `Всего долг: ${fmt(data.totalDebt)} · должников: ${data.debtorCount}`,
      `Jami qarz: ${fmt(data.totalDebt)} · qarzdorlar: ${data.debtorCount}`,
    ),
    ...debtorsForPrint(debtors, lang),
  });

  const age = (days: number | null) => (days === null ? "—" : `${days} ${t("дн.", "kun")} · ${oldestBucket(days, lang)}`);
  const ageColor = (days: number | null) => debtTone(days) && { color: `var(--color-${debtTone(days)}-text)` };
  const button = "tool-btn" + (phone ? "" : " tool-btn-wide");

  return (
    <div className="report-debts">
      <div className="report-head" style={{ flexWrap: "nowrap", margin: 0 }}>
        <div className="report-total">
          <span>{t("Должны нам", "Bizga qarzdor")}</span>
          <strong>{fmt(data.totalDebt)}</strong>
          <small>{t(`Должников: ${data.debtorCount}`, `Qarzdorlar: ${data.debtorCount}`)}</small>
        </div>
        <div style={{ display: "flex", gap: "8px", alignSelf: "flex-start" }}>
          <button type="button" onClick={handleExcel} className={button} aria-label="Excel">
            <FileDown size={phone ? 18 : 15} aria-hidden />{!phone && "Excel"}
          </button>
          <button type="button" onClick={handlePrint} className={button} aria-label={t("Печать", "Chop etish")}>
            <Printer size={phone ? 18 : 15} aria-hidden />{!phone && t("Печать", "Chop etish")}
          </button>
        </div>
      </div>

      <DebtAge buckets={data.buckets} unattributed={data.unattributed} />

      {/* Кто именно должен */}
      {phone ? (
        <div className="list-flat">
          {rows.map(s => (
            <RowCard key={s.shopId} title={s.shopName} value={fmt(s.debt)} onClick={() => navigate(`/shops/${s.shopId}`)}
              note={<><span style={ageColor(s.oldestDays)}>{age(s.oldestDays)}</span>{s.agentName && ` · ${s.agentName}`}</>} />
          ))}
        </div>
      ) : (
        <table className="report-table">
          <thead>
            <tr>
              <th>{t("Магазин", "Do'kon")}</th>
              <th>{t("Агент", "Agent")}</th>
              <th className="num">{t("Долг", "Qarz")}</th>
              <th className="num">{t("Возраст", "Yosh")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(s => (
              <tr key={s.shopId}>
                <td><Link to={`/shops/${s.shopId}`} className="report-name">{s.shopName}</Link>{s.phone && <small className="cell-sub">{s.phone}</small>}</td>
                <td>{s.agentName ?? "—"}</td>
                <td className="num" style={{ fontWeight: 700 }}>{fmt(s.debt)}</td>
                <td className="num" data-quiet style={ageColor(s.oldestDays)}>{age(s.oldestDays)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {limit && debtors.length > limit && (
        <p className="report-hint">
          {t(
            `Показаны ${limit} из ${debtors.length}. В файл уходят все.`,
            `${debtors.length} tadan ${limit} ta ko'rsatildi. Faylga hammasi tushadi.`,
          )}
        </p>
      )}
    </div>
  );
}
