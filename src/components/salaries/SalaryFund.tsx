import type { CSSProperties, ReactNode } from "react";
import { Wallet } from "lucide-react";
import { Amount } from "@/components/Amount";
import { KpiIcon } from "@/components/KpiIcon";
import type { Fmt, SalaryTotals, T } from "./salary-model";

/**
 * Фонд оплаты и его состав.
 *
 * Это ОДНО число и его разложение: начислено = выплачено + осталось, а авансы —
 * часть выплаченного. Четырьмя равными плитками «выплачено 5 млн, авансы 2 млн»
 * читалось как семь.
 */
export function SalaryFund({ totals, fmt, t }: { totals: SalaryTotals; fmt: Fmt; t: T }) {
  const paidPct = totals.total > 0 ? Math.min(100, Math.round((totals.paid / totals.total) * 100)) : 0;
  return (
    <div className="wage-top">
      <section className="report-panel">
        <div className="wage-fund">
          <div className="report-total">
            <span><span className="kpi-box-label">{t("ФОНД ОПЛАТЫ", "ISH HAQI FONDI")}</span></span>
            <strong><Amount value={totals.total} /></strong>
          </div>
          <div className="wage-share">
            <KpiIcon icon={Wallet} color="amber" size={42} iconSize={19} />
            <span><b>{paidPct}%</b><small>{t("фонд закрыт", "fond yopildi")}</small></span>
          </div>
        </div>
        <FundBar paid={totals.paid} advances={totals.advances} total={totals.total} />
        {/* Полоса без чисел показывает пропорцию, а директору нужно, сколько ещё раздать. */}
        <div className="wage-legend">
          <Legend dot="var(--color-primary)" label={t("ВЫПЛАЧЕНО", "TO'LANGAN")} value={fmt(totals.paid)}
            note={totals.advances > 0 && t(`из них авансы ${fmt(totals.advances)}`, `shundan avanslar ${fmt(totals.advances)}`)} />
          <Legend rest label={t("К ВЫПЛАТЕ", "TO'LANADI")} value={fmt(totals.due)}
            note={totals.due > 0 ? t("остаток по людям", "odamlar bo'yicha qoldiq") : t("раздано всё", "hammasi berildi")} />
        </div>
      </section>

      {/* Вопрос директора обычно не «сколько всего», а «почему столько». */}
      <section className="report-panel wage-made">
        <span className="kpi-box-label">{t("СОСТАВ НАЧИСЛЕНИЯ", "HISOBLASH TARKIBI")}</span>
        <Part label={t("ОКЛАДЫ", "MAOSHLAR")} value={totals.base} total={totals.total} fmt={fmt} />
        <Part label={t("КОМИССИЯ", "KOMISSIYA")} value={totals.commission} total={totals.total} fmt={fmt} />
        {/* Курьерские части — только когда они есть: без курьеров две нулевые строки сообщали бы ничего. */}
        {totals.delivery > 0 && <Part label={t("ЗА ДОСТАВКИ", "YETKAZISH UCHUN")} value={totals.delivery} total={totals.total} fmt={fmt} />}
        {totals.allowance > 0 && <Part label={t("ОБЕД И ДОРОЖНЫЕ", "TUSHLIK VA YO'L")} value={totals.allowance} total={totals.total} fmt={fmt} />}
        {/* Без этой строки части не складывались в фонд: недостача и вычет уходили из итога молча. */}
        {totals.held > 0 && <Part minus label={t("УДЕРЖАНО", "USHLAB QOLINDI")} value={totals.held} total={totals.total} fmt={fmt} />}
      </section>
    </div>
  );
}

/** Сколько отдано и сколько осталось. Авансы — светлее, но внутри выплаченного: они его часть, а не пятая величина. */
function FundBar({ paid, advances, total }: { paid: number; advances: number; total: number }) {
  const share = (v: number) => `${total > 0 ? Math.max(0, Math.min(100, (v / total) * 100)) : 0}%`;
  return (
    <div className="wage-bar">
      <i style={{ width: share(paid - advances) }} />
      <i data-advance="" style={{ width: share(advances) }} />
    </div>
  );
}

/** Подпись под полосой: квадратик её цвета, слово, сумма. `rest` — незалитая часть. */
function Legend({ dot, label, value, note, rest }: { dot?: string; label: string; value: string; note: ReactNode; rest?: boolean }) {
  return (
    <div data-rest={rest || undefined} style={dot ? { "--dot": dot } as CSSProperties : undefined}>
      <span className="kpi-box-label">{label}</span>
      <b>{value}</b>
      {note && <small>{note}</small>}
    </div>
  );
}

/** Доля — полоской, а не процентом: три доли рядом сравниваются глазом, три числа приходится вычитать в уме. */
function Part({ label, value, total, fmt, minus }: { label: string; value: number; total: number; fmt: Fmt; minus?: boolean }) {
  const pct = total > 0 ? Math.max(0, Math.min(100, (value / total) * 100)) : 0;
  return (
    <div className="report-meter" data-minus={minus || undefined}>
      <span><span className="kpi-box-label">{label}</span><b>{minus && "−"}{fmt(value)}</b></span>
      <i><b style={{ width: `${pct}%` }} /></i>
    </div>
  );
}
