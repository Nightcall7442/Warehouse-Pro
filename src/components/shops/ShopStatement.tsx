import { useState } from "react";
import { bizNow, bizToday, format } from "@/lib/business-time";
import { Printer, ScrollText, FileDown } from "lucide-react";
import { exportToExcel } from "@/lib/excel";
import { trpc } from "@/providers/trpc";
import { useTranslate, useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useSellerCompany } from "@/hooks/useSellerCompany";
import { useIsMobile } from "@/hooks/use-mobile";
import { KpiIcon } from "@/components/KpiIcon";
import { SectionNotice } from "@/components/SectionNotice";
import { PremiumSelect } from "@/components/PremiumSelect";
import {
  STATEMENT_PRESETS, ALL_TIME, presetRange, dayToRu, type StatementPreset, type StatementPeriod,
} from "@contracts/statement-period";
import { reconciliationHtml, reconciliationConclusion, reconciliationDocLabel } from "@/lib/reconciliation-print";
import { printDocument } from "@/lib/print";
import { DateRangePicker } from "@/components/DateRangePicker";

/**
 * Акт сверки с магазином: откуда взялось число долга.
 *
 * ── Что было на этом месте ──────────────────────────────────────────────────
 *
 * Блок «История платежей»: последние двадцать записей таблицы payments, из
 * которых на экран выводились пять. Ни отгрузок, ни возвратов, ни остатка
 * после каждой строки, ни способа посмотреть дальше пятой записи. То есть на
 * вопрос владельца магазина «за что двенадцать миллионов?» ответить было
 * нечем, кроме как назвать сумму ещё раз.
 *
 * Спор о долге решается бумагой, которую подписывают обе стороны. У
 * поставщиков такая бумага в системе есть — та же самая, зеркальная: там мы
 * должны, здесь должны нам.
 *
 * ── Строка расхождения ──────────────────────────────────────────────────────
 *
 * Акт считает долг вторым, независимым путём — по движениям, а не формулой
 * recalcShopDebt. Совпадать они обязаны, и обычно совпадают; разница возможна
 * при переплате, потому что долг снизу ограничен нулём, а движения нет.
 *
 * Такую разницу видно строкой, а не прячут: ноль в ней означает «бумага сходится
 * с системой», не ноль — либо переплата, либо повод разбираться. Узнать об этом
 * из акта лучше, чем из спора с магазином.
 *
 * ── Два места ───────────────────────────────────────────────────────────────
 *
 * Акт живёт в карточке магазина и на своей странице «Акт сверки», где магазин
 * выбирают поиском (09.10.2026: арендатор просил «отдельно выбрать»). Блок
 * один и тот же; на странице период держит она сама — в адресе, чтобы акт
 * можно было открыть ссылкой и не терять период при смене магазина.
 */
/** Готовый отрезок или свой период: выбор отрезка сразу ставит его даты. */
export function StatementPeriodPicker({ value, onChange }: {
  value: StatementPeriod;
  onChange: (next: StatementPeriod) => void;
}) {
  const t = useTranslate();
  const { lang } = useLang();
  const pick = (preset: StatementPreset) => {
    const range = presetRange(preset, bizNow());
    // «Свой период» начинается с того, что уже видно на экране: человек
    // поправляет одну дату, а не набирает обе с нуля.
    onChange(range ? { preset, ...range } : { preset, from: value.from, to: value.to || bizToday() });
  };
  return (
    <>
      <div className="card-tools-pick">
        <PremiumSelect
          value={value.preset}
          onChange={v => pick(v as StatementPreset)}
          options={STATEMENT_PRESETS.map(p => ({ value: p.id, label: lang === "uz" ? p.uz : p.ru }))}
          width="100%"
          aria-label={t("Период", "Davr")}
        />
      </div>
      {/* Календарь — рядом со списком всегда: он показывает даты выбранного
          отрезка («Прошлый месяц» — 01.09 — 30.09), и свой период ставится в
          нём сразу, без захода в список за «Своим периодом». */}
      <DateRangePicker
        from={value.from}
        to={value.to}
        max={bizToday()}
        onChange={(from, to) => onChange({ preset: "custom", from, to })}
        active={value.preset === "custom"}
        align="start"
        aria-label={t("Период", "Davr")}
        testId="statement-range"
      />
    </>
  );
}

export function ShopStatement({ shopId, period: controlled, onPeriodChange }: {
  shopId: number;
  /** Задан — период держит страница; нет — блок сам, начиная со «всего времени». */
  period?: StatementPeriod;
  onPeriodChange?: (next: StatementPeriod) => void;
}) {
  const t = useTranslate();
  const { lang } = useLang();
  const { fmt, symbol, symbolRu, currency } = useCurrency();
  const phone = useIsMobile();
  const { company, isReady } = useSellerCompany();
  const [own, setOwn] = useState<StatementPeriod>(ALL_TIME);
  const period = controlled ?? own;
  const setPeriod = (next: StatementPeriod) => {
    if (!controlled) setOwn(next);
    onPeriodChange?.(next);
  };

  const { data, isLoading, isLoadingError, refetch } = trpc.shop.statement.useQuery({
    shopId,
    from: period.from || undefined,
    to: period.to || undefined,
  });

  if (isLoadingError) {
    return (
      <SectionNotice
        kind="error"
        message={t("Не удалось собрать акт сверки.", "Solishtirma dalolatnomani yig'ib bo'lmadi.")}
        onRetry={refetch}
      />
    );
  }
  if (isLoading || !data) {
    return <div className="section-card animate-pulse" style={{ height: 220 }} />;
  }

  const KIND: Record<string, { ru: string; uz: string }> = {
    order:   { ru: "Отгрузка",   uz: "Yuklash" },
    payment: { ru: "Оплата",     uz: "To'lov" },
    debt:    { ru: "Начисление", uz: "Hisoblash" },
    return:  { ru: "Возврат",    uz: "Qaytarish" },
  };
  const kindLabel = (k: string) => KIND[k]?.[lang] ?? k;

  // Дата «на которую» акт: конец выбранного периода, у открытого — сегодня.
  const asOf = period.to || bizToday();
  // Склонять прописью этот код умеет только сумы.
  const inWords = currency === "UZS" && symbolRu === "сум";

  const printInput = {
    shop: { name: data.shop.name, ownerName: data.shop.ownerName, taxId: data.shop.taxId, address: data.shop.address },
    company: { name: isReady ? company.name : "", inn: company.inn, director: company.director },
    period: { from: period.from, to: period.to },
    opening: data.opening,
    rows: data.rows,
    totals: data.totals,
    closing: data.closing,
    currency: symbolRu,
    inWords,
  };

  /*
    Печатная форма по-русски и по образцу 1С — см. lib/reconciliation-print.ts:
    её подшивают в папку и сверяют со своей 1С, а не читают с экрана.
  */
  const print = () => printDocument(reconciliationHtml(printInput));

  /*
    Выгрузка в Excel — по-русски и в той же раскладке, что бумага: сальдо
    начальное, движения с Дебетом и Кредитом, обороты, сальдо конечное.

    Суммы уходят ЧИСЛАМИ, а не строками: число как текст Excel не складывает
    и подсвечивает уголком. Пустая строка вместо нуля в Дебете и Кредите
    намеренно: ноль означал бы «движение на ноль», а его не было. Столбец
    «Остаток» оставлен: бухгалтеру проще найти, после какой строки разошлось.
  */
  const toExcel = async () => {
    const periodText = period.from
      ? `${dayToRu(period.from)} — ${dayToRu(asOf)}`
      : `весь период по ${dayToRu(asOf)}`;
    const saldo = (v: number) => ({ "Дебет": v > 0 ? v : "", "Кредит": v < 0 ? -v : "" });

    const rows: Array<Record<string, string | number>> = [
      { "Дата": "", "Документ": "Сальдо начальное", ...saldo(data.opening), "Остаток": data.opening },
      ...data.rows.map(r => ({
        "Дата":     format(new Date(r.date), "dd.MM.yyyy"),
        "Документ": reconciliationDocLabel(r),
        "Дебет":    r.debit || "",
        "Кредит":   r.credit || "",
        "Остаток":  r.balance,
      })),
      { "Дата": "", "Документ": "Обороты за период", "Дебет": data.totals.debit, "Кредит": data.totals.credit, "Остаток": "" },
      { "Дата": "", "Документ": "Сальдо конечное", ...saldo(data.closing), "Остаток": data.closing },
      { "Дата": "", "Документ": reconciliationConclusion(printInput, dayToRu(asOf)), "Дебет": "", "Кредит": "", "Остаток": "" },
    ];

    if (data.discrepancy !== 0) {
      rows.push({
        "Дата": "", "Документ": "Расхождение с текущим долгом в системе",
        "Дебет": "", "Кредит": "", "Остаток": data.discrepancy,
      });
    }

    await exportToExcel(
      rows,
      `akt-sverki-${data.shop.id}-${period.from || "nachalo"}_${asOf}`,
      "Акт сверки",
      `Акт сверки взаимных расчётов за ${periodText} между ${isReady ? company.name : "нашей организацией"} и ${data.shop.name}`,
      // Обороты и сальдо уже стоят строками. «ИТОГО» под ними складывало
      // остаток после каждой операции — число, которого нет ни в одном акте.
      { sum: [] },
    );
  };

  // Итог словами — тот же смысл, что фраза в конце бумаги, на языке экрана.
  const closingText = Math.round(data.closing) === 0
    ? t(`На ${dayToRu(asOf)} долга нет.`, `${dayToRu(asOf)} holatiga qarz yo'q.`)
    : data.closing > 0
      ? t(`На ${dayToRu(asOf)} магазин должен вам ${fmt(data.closing)}.`, `${dayToRu(asOf)} holatiga do'kon sizga ${fmt(data.closing)} qarzdor.`)
      : t(`На ${dayToRu(asOf)} вы должны магазину ${fmt(-data.closing)} (переплата).`, `${dayToRu(asOf)} holatiga siz do'konga ${fmt(-data.closing)} qarzdorsiz (ortiqcha to'lov).`);

  // Валюта сказана один раз в подписи: «сум» в каждой из четырёх колонок распирало таблицу шире планшета.
  const num = (n: number) => n.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
  const fromText = period.from
    ? t(`Сальдо на ${dayToRu(period.from)}`, `${dayToRu(period.from)} holatiga saldo`)
    : t("Сальдо начальное", "Boshlang'ich saldo");
  const toText = t(`Сальдо на ${dayToRu(asOf)}`, `${dayToRu(asOf)} holatiga saldo`);
  const none = t("Движений за период не было", "Davr uchun harakat bo'lmagan");

  return (
    <section className="section-card" data-testid="shop-statement">
      <div className="section-card-head">
        <div className="card-title"><KpiIcon icon={ScrollText} color="amber" size={38} iconSize={18} />
          <div><h2>{t("Акт сверки", "Solishtirma dalolatnoma")}</h2><p>{t(`Отгрузки, оплаты и остаток после каждой, ${symbol}`, `Yuklash, to'lovlar va har biridan keyingi qoldiq, ${symbol}`)}</p></div>
        </div>
        <div className="card-tools">
          <StatementPeriodPicker value={period} onChange={setPeriod} />
          <button type="button" onClick={toExcel} className="tool-btn tool-btn-wide"
            title={t("Выгрузить акт в Excel", "Dalolatnomani Excelga yuklab olish")}>
            <FileDown size={16} />Excel
          </button>
          <button type="button" onClick={print} className="tool-btn tool-btn-wide"
            title={t("Откроется окно печати. Чтобы получить файл, выберите принтер «Сохранить как PDF».",
                     "Chop etish oynasi ochiladi. Fayl olish uchun «PDF sifatida saqlash» printerini tanlang.")}>
            <Printer size={16} />{t("Печать", "Chop etish")}
          </button>
        </div>
      </div>

      {phone ? (
        /* Телефон: шесть колонок в 390 точек не влезают — движение строкой, как в выписке банка. */
        <div className="line-list">
          <div className="line-row" data-sum=""><span><b>{fromText}</b></span><strong>{num(data.opening)}</strong></div>
          {data.rows.length === 0 && <p className="line-empty">{none}</p>}
          {data.rows.map((r, i) => (
            <div key={i} className="line-row">
              <span><b>{kindLabel(r.kind)}</b><small>{[format(new Date(r.date), "dd.MM.yyyy"), r.doc ?? r.note].filter(Boolean).join(" · ")}</small></span>
              <strong style={{ color: r.debit ? "var(--color-danger-text)" : "var(--color-success-text)" }}>
                {r.debit ? `+${num(r.debit)}` : `−${num(r.credit)}`}
                <small>{t("остаток", "qoldiq")} {num(r.balance)}</small>
              </strong>
            </div>
          ))}
          <div className="line-row" data-sum=""><span><b>{t("Обороты за период", "Davr aylanmasi")}</b></span>
            <strong>+{num(data.totals.debit)}<br />−{num(data.totals.credit)}</strong>
          </div>
          <div className="line-row" data-sum=""><span><b>{toText}</b></span><strong>{num(data.closing)}</strong></div>
        </div>
      ) : (
        <div className="statement-scroll">
          <table className="orders-table" data-static="">
            <thead>
              <tr>
                <th>{t("Дата", "Sana")}</th>
                <th>{t("Операция", "Amal")}</th>
                <th>{t("Документ", "Hujjat")}</th>
                <th className="cell-num">{t("Дебет (долг +)", "Debet (qarz +)")}</th>
                <th className="cell-num">{t("Кредит (оплата −)", "Kredit (to'lov −)")}</th>
                <th className="cell-num">{t("Остаток", "Qoldiq")}</th>
              </tr>
            </thead>
            <tbody>
              <tr data-sum=""><td colSpan={5}>{fromText}</td><td className="cell-num">{num(data.opening)}</td></tr>
              {data.rows.length === 0 ? <tr><td colSpan={6}>{none}</td></tr> : data.rows.map((r, i) => (
                <tr key={i}>
                  <td className="cell-day">{format(new Date(r.date), "dd.MM.yyyy")}</td>
                  <td>{kindLabel(r.kind)}</td>
                  <td>{r.doc ?? r.note ?? "—"}</td>
                  <td className="cell-num" style={{ color: "var(--color-danger-text)" }}>{r.debit ? num(r.debit) : ""}</td>
                  <td className="cell-num" style={{ color: "var(--color-success-text)" }}>{r.credit ? num(r.credit) : ""}</td>
                  <td className="cell-num"><b>{num(r.balance)}</b></td>
                </tr>
              ))}
              <tr data-sum=""><td colSpan={3}>{t("Обороты за период", "Davr aylanmasi")}</td><td className="cell-num">{num(data.totals.debit)}</td><td className="cell-num">{num(data.totals.credit)}</td><td /></tr>
              <tr data-sum=""><td colSpan={5}>{toText}</td><td className="cell-num">{num(data.closing)}</td></tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="section-card-body statement-end">
        <p data-testid="statement-conclusion"><b>{closingText}</b></p>

        {data.cashOnHands > 0 && (
          <p data-testid="statement-cash-on-hands">
          {t(`Ещё ${fmt(data.cashOnHands)} наличными отданы сотруднику, но офис их пока не принял. Долг уменьшится после приёма.`,
             `Yana ${fmt(data.cashOnHands)} naqd pul xodimga berilgan, lekin ofis hali qabul qilmagan. Qarz qabul qilingandan keyin kamayadi.`)}
        </p>
      )}

      {/* Ноль здесь — «бумага сходится с системой». Молчать о ненулевом нельзя:
          именно этим числом закончится спор с магазином, если он случится. */}
      {data.discrepancy !== 0 && (
        <p data-tone="warning">
          {t(`Расхождение с текущим долгом в системе: ${fmt(data.discrepancy)}. Обычно это переплата: долг снизу ограничен нулём, а движения нет.`,
             `Tizimdagi joriy qarz bilan farq: ${fmt(data.discrepancy)}. Odatda bu ortiqcha to'lov: qarz noldan pastga tushmaydi, harakatlar esa tushadi.`)}
        </p>
      )}
      </div>
    </section>
  );
}
