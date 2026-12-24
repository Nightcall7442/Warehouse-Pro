import type { CSSProperties } from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { ProgressRing } from "@/components/ProgressRing";
import { KpiFigure } from "@/components/reports/ReportKpiCards";
import { useIsMobile } from "@/hooks/use-mobile";
import { colorMix } from "@/lib/color-mix";
import { rangeText } from "@/lib/date-range";
import { COLORS, profitInk } from "./styles";
import { formatPct } from "@/lib/format";

type T = (ru: string, uz: string) => string;

interface Totals {
  revenue?: number;
  cogs?: number;
  operatingExpenses?: number;
  /*
    Расходы двумя частями: сопутствующее по приходам и фонд оплаты труда.
    Слить их нельзя: директор видел бы «расходы выросли» и не знал бы,
    выросла закупка или зарплата, — а это два разных решения.
  */
  purchaseExpenses?: number;
  payrollExpenses?: number;
  grossProfit?: number;
  netProfit?: number;
  grossMarginPct?: number;
  netMarginPct?: number;
  orderCount?: number;
}

interface PnLHeadlineProps {
  current: Totals | undefined;
  previous: Totals | null | undefined;
  deltas:
    | {
        netProfit?: number | null;
        grossMarginPct?: number | null;
        netMarginPct?: number | null;
      }
    | undefined;
  /** Период, с которым сравнивают. */
  prevPeriod: { from: string; to: string } | null | undefined;
  fmt: (value: number) => string;
  t: T;
  lang: string;
}

/** Кольцо-показатель: доля, у которой есть смысловые пороги. */
function MarginMeter({ pct, label, delta, size, t }: { pct: number; label: string; delta?: number | null; size: number; t: T }) {
  // Маржа — состояние дела, а не оформление: пороги те же, что у значков в
  // таблицах ниже, чтобы «зелёное» на всей странице означало одно и то же.
  const ink = pct >= 20 ? "var(--color-success)" : pct >= 10 ? "var(--color-warning)" : "var(--color-danger)";
  const change = delta == null ? COLORS.textTertiary : delta >= 0 ? "var(--color-success-text)" : "var(--color-danger-text)";
  return (
    <div className="pnl-ring">
      <ProgressRing value={Math.max(0, Math.min(100, pct))} color={ink} trackColor={colorMix(ink, 14)} size={size} strokeWidth={6} label={formatPct(pct, { digits: 0 })} />
      <div>
        <span className="kpi-box-label">{label}</span>
        <b style={{ color: change }}>
          {delta == null ? t("не с чем сравнить", "taqqoslash yo'q") : `${delta >= 0 ? "+" : "−"}${Math.abs(delta).toFixed(1)} ${t("п.п.", "f.p.")}`}
        </b>
      </div>
    </div>
  );
}

/**
 * Полоса «куда ушла выручка»: числа отвечают «сколько», но не «на что ушло».
 * Подписи — под ней: узкий кусок обрезал бы слово на середине.
 */
function CompositionBar({ revenue, cogs, purchase, payroll, profit, fmt, t }: {
  revenue: number; cogs: number; purchase: number; payroll: number; profit: number; fmt: (value: number) => string; t: T;
}) {
  // При убытке расходы БОЛЬШЕ выручки, и делить их на выручку нельзя: сумма
  // долей перевалит за сто процентов и полоса уедет за карточку. Тогда за
  // основу берётся весь отток, а место, где кончилась выручка, отмечается
  // засечкой — видно ровно то, что произошло: денег ушло больше, чем пришло.
  const outflow = cogs + purchase + payroll;
  const base = profit >= 0 ? revenue : outflow;
  if (base <= 0) return null;

  // Три статьи оттока — оттенки одного цвета, светлея: всё это деньги наружу.
  // Нулевые убираются: пустая «Закупка 0» место занимает и ничего не сообщает.
  const cost = "var(--kpi-orange)";
  const segments = [
    { key: "cogs", label: t("Себестоимость", "Tannarx"), value: cogs, color: cost },
    { key: "purchase", label: t("Закупка", "Xarid"), value: purchase, color: colorMix(cost, 62) },
    { key: "payroll", label: t("Зарплата", "Ish haqi"), value: payroll, color: colorMix(cost, 38) },
    { key: "profit", label: t("Осталось", "Qoldi"), value: Math.max(0, profit), color: "var(--color-success)" },
  ].filter(s => s.value > 0);

  return (
    <>
      <div className="pnl-flow" aria-hidden>
        {segments.map(s => <i key={s.key} style={{ width: `${(s.value / base) * 100}%`, background: s.color }} />)}
        {profit < 0 && <b style={{ left: `${(revenue / base) * 100}%` }} title={t("Здесь кончилась выручка", "Tushum shu yerda tugadi")} />}
      </div>
      <div className="pnl-legend">
        {segments.map(s => (
          <div key={s.key} style={{ "--dot": s.color } as CSSProperties}>
            <span>{s.label}</span>
            <b>{fmt(s.value)}</b>
            <small>{revenue > 0 ? formatPct((s.value / revenue) * 100, { digits: 0 }) : "—"}</small>
          </div>
        ))}
        {profit < 0 && <div data-mark><span>{t("Выручка кончилась здесь", "Tushum shu yerda tugadi")}</span></div>}
      </div>
    </>
  );
}

/** Ответ страницы: заработали или нет, лучше или хуже прошлого, куда ушло. */
export function PnLHeadline({ current, previous, deltas, prevPeriod, fmt, t, lang }: PnLHeadlineProps) {
  const phone = useIsMobile();
  const revenue = current?.revenue ?? 0;
  const expenses = current?.operatingExpenses ?? 0;
  // Разбивки может не быть в ответе из кэша — тогда всё считается закупкой, и
  // полоса не теряет расходы вовсе.
  const payroll = current?.payrollExpenses ?? 0;
  const purchase = current?.purchaseExpenses ?? Math.max(0, expenses - payroll);
  const net = current?.netProfit ?? 0;
  const delta = deltas?.netProfit ?? null;
  const dir = Math.sign(delta ?? 0);
  const Arrow = dir > 0 ? ArrowUpRight : dir < 0 ? ArrowDownRight : Minus;
  const deltaInk = dir > 0 ? "var(--color-success-text)" : dir < 0 ? "var(--color-danger-text)" : COLORS.textTertiary;

  return (
    <section className="report-panel pnl-head">
      <div className="pnl-top">
        <div className="pnl-net">
          <span className="kpi-box-label">
            {net >= 0 ? t("ЗАРАБОТАЛИ ЗА ПЕРИОД", "DAVR UCHUN FOYDA") : t("ПОТЕРЯЛИ ЗА ПЕРИОД", "DAVR UCHUN ZARAR")}
          </span>
          {/* Единственное крупное число на странице. */}
          <strong style={{ color: profitInk(net) }}><KpiFigure text={fmt(net)} /></strong>
          {delta === null ? (
            <p>{t("Не с чем сравнивать: за прошлый период данных нет", "Oldingi davr ma'lumoti yo'q")}</p>
          ) : (
            <p>
              <b style={{ color: deltaInk }}><Arrow size={15} aria-hidden />{formatPct(delta, { signed: true })}</b>
              <span>
                {t("к прошлому периоду", "oldingi davrga")}
                {previous && <>, {t("было", "edi")} <span className="whitespace-nowrap">{fmt(previous.netProfit ?? 0)}</span></>}
              </span>
            </p>
          )}
          {prevPeriod && <small>{t("Прошлый период", "Oldingi davr")}: {rangeText(prevPeriod.from, prevPeriod.to)}</small>}
        </div>
        <div className="pnl-rings">
          <MarginMeter size={phone ? 60 : 72} pct={current?.grossMarginPct ?? 0} label={lang === "uz" ? "YALPI MARJA" : "ВАЛОВАЯ МАРЖА"} delta={deltas?.grossMarginPct} t={t} />
          <MarginMeter size={phone ? 60 : 72} pct={current?.netMarginPct ?? 0} label={lang === "uz" ? "TOZA MARJA" : "ЧИСТАЯ МАРЖА"} delta={deltas?.netMarginPct} t={t} />
        </div>
      </div>

      {(current?.orderCount ?? 0) === 0 && revenue === 0 ? (
        <p className="pnl-none">
          {expenses > 0
            ? t("Продаж за период не было — в минусе только расходы.", "Davr ichida sotuv bo'lmagan — faqat xarajatlar.")
            : t("За выбранный период продаж и расходов не было.", "Tanlangan davrda sotuv ham, xarajat ham bo'lmagan.")}
        </p>
      ) : (
        <CompositionBar revenue={revenue} cogs={current?.cogs ?? 0} purchase={purchase} payroll={payroll} profit={net} fmt={fmt} t={t} />
      )}
    </section>
  );
}
