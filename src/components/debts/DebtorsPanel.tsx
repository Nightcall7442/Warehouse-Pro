import { useMemo } from "react";
import { FileDown, Printer } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import { exportToExcel } from "@/lib/excel";
import { printSimpleReport } from "@/lib/print";
import { DEBT_BUCKETS, formatDebtorsForExport, oldestBucket } from "@/lib/debtors-export";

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
    return <div className="h-48 rounded-2xl animate-pulse" style={{ background: "var(--color-surface-light)" }} />;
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

  const fileRows = formatDebtorsForExport(debtors, lang);
  const title = t("Должники и задолженность", "Qarzdorlar va qarzdorlik");

  const handleExcel = () => exportToExcel(fileRows, "debtors", t("Должники", "Qarzdorlar"), title);

  /*
    Печать идёт тем же набором строк, что и файл: два способа забрать один
    ответ не должны показывать разное. Заголовки берутся из первой строки —
    их порядок задан в formatDebtorsForExport.
  */
  const handlePrint = () => {
    if (fileRows.length === 0) return;
    printSimpleReport({
      title,
      subtitle: t(
        `Всего долг: ${fmt(data.totalDebt)} · должников: ${data.debtorCount}`,
        `Jami qarz: ${fmt(data.totalDebt)} · qarzdorlar: ${data.debtorCount}`,
      ),
      headers: Object.keys(fileRows[0]),
      rows: fileRows.map(r => Object.values(r).map(v => (typeof v === "number" ? fmt(v) : String(v)))),
      numericFrom: 1,
    });
  };

  const age = (days: number | null) => (days === null ? "—" : `${days} ${t("дн.", "kun")} · ${oldestBucket(days, lang)}`);
  // Старый долг — это не «много», это «плохо»: смысловой цвет, а не фирменный.
  const ageTone = (days: number | null) => ((days ?? 0) > 60 ? "danger" : (days ?? 0) > 30 ? "warning" : undefined);
  const BUCKET_TONE = [undefined, undefined, "warning", "danger"] as const;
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

      {/* Возраст долга: доля старого видна раньше, чем прочитаны числа. */}
      <div className="report-agebar" aria-hidden>
        {DEBT_BUCKETS.map((b, i) => (data.buckets[b.key] ?? 0) > 0 && (
          <i key={b.key} data-tone={BUCKET_TONE[i]} style={{ flexGrow: data.buckets[b.key] }} />
        ))}
      </div>
      <div className="report-cells">
        {DEBT_BUCKETS.map((b, i) => (
          <div key={b.key} data-tone={BUCKET_TONE[i]}><span>{t(b.ru, b.uz)}</span><b>{fmt(data.buckets[b.key] ?? 0)}</b></div>
        ))}
      </div>

      {data.unattributed !== 0 && (
        <p className="report-hint">
          {t("Не привязано к заказу", "Buyurtmaga bog'lanmagan")}: <b>{fmt(data.unattributed)}</b>
          {" — "}
          {t("ручные начисления, оплаты без заказа и возвраты: возраст у них не считается.",
             "qo'lda kiritilgan hisoblar, buyurtmasiz to'lovlar va qaytarishlar: ularning yoshi hisoblanmaydi.")}
        </p>
      )}

      {/* Кто именно должен */}
      {phone ? (
        <div className="list-flat">
          {rows.map(s => (
            <RowCard key={s.shopId} title={s.shopName} value={fmt(s.debt)}
              note={<span style={ageTone(s.oldestDays) && { color: `var(--color-${ageTone(s.oldestDays)}-text)` }}>{age(s.oldestDays)}</span>} />
          ))}
        </div>
      ) : (
        <table className="report-table">
          <thead>
            <tr>
              <th>{t("Магазин", "Do'kon")}</th>
              <th className="num">{t("Долг", "Qarz")}</th>
              <th className="num">{t("Возраст", "Yosh")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(s => (
              <tr key={s.shopId}>
                <td><b>{s.shopName}</b></td>
                <td className="num" style={{ fontWeight: 700 }}>{fmt(s.debt)}</td>
                <td className="num" data-quiet style={ageTone(s.oldestDays) && { color: `var(--color-${ageTone(s.oldestDays)}-text)` }}>{age(s.oldestDays)}</td>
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
