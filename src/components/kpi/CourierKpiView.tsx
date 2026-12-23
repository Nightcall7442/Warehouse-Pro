import { Banknote, PackageCheck, PackageX, RotateCcw, Wallet } from "lucide-react";
import { Amount } from "@/components/Amount";
import { SectionCard } from "@/components/SectionCard";
import { StatTile } from "@/components/StatTile";
import { PayRow } from "./parts";
import { pct, type Fmt, type Tr } from "./kpi-types";

/**
 * Показатели и зарплата курьера.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Курьер открывал тот же экран, что и агент, и видел ноль по всем строкам:
 * визиты, планы, выручка, оценка «F». Все они меряют оформление заказов, а
 * курьер заказов не оформляет — orders.agentId у него пуст. Он не работал
 * плохо, его мерили не тем.
 *
 * Зарплата ему вовсе не показывалась: запрос был отключён именно потому, что
 * агентский расчёт давал «оклад и три нуля».
 *
 * ── Как теперь ──────────────────────────────────────────────────────────────
 *
 * Меряется то, что курьер делает: довёз, не довёз, вернул, привёз ли деньги.
 * Платится фиксированная сумма за каждую довезённую заявку — решение владельца;
 * срывы её не уменьшают, они видны, но платят за факт.
 */
export interface CourierStatsView {
  delivered: number;
  failed: number;
  returned: number;
  deliveredAmount: number;
  cashCollected: number;
  successRate: number;
}

export interface CourierSalaryView {
  baseSalary: number;
  /*
    Чем платят: суммой за довезённую заявку или процентом от довезённого.
    Способ решает арендатор — платформа обоих не навязывает.
  */
  courierPayMode: "per_delivery" | "percent";
  deliveryRate: number;
  commissionRate: number;
  deliveredCount: number;
  deliveredAmount: number;
  deliveryPay: number;
  /*
    Обед и дорожные — за один рабочий день, и сколько таких дней вышло.

    Эти деньги курьер получал наличными в течение месяца, а в расчёте их не
    было вовсе: в конце месяца ему платили полный расчёт СВЕРХ уже выданного.
    Показывать их надо разложенными, иначе человек видит в итоге сумму больше
    ожидаемой и не понимает, откуда она.
  */
  mealAllowance: number;
  travelAllowance: number;
  workDays: number;
  allowancePay: number;
  totalSalary: number;
  /** Недостача наличных — вычет, поэтому с минусом. */
  breakdown?: { cashShortage?: number };
}

export function CourierKpiView({ stats, salary, fmt, t }: {
  stats: CourierStatsView;
  salary?: CourierSalaryView | null;
  fmt: Fmt;
  t: Tr;
}) {
  const assigned = stats.delivered + stats.failed;

  /*
    Строка расчёта зависит от способа, и обе должны читаться как школьное
    умножение: «12 × 15 000» или «3 200 000 × 5%». Человек, получающий деньги,
    должен пересчитать их в уме — иначе спор «мне недоплатили» разрешать нечем.
  */
  const percent = salary?.courierPayMode === "percent";
  const rateSet = percent ? (salary?.commissionRate ?? 0) > 0 : (salary?.deliveryRate ?? 0) > 0;
  const formula = !salary ? ""
    : percent
      ? `${fmt(salary.deliveredAmount)} × ${salary.commissionRate}%`
      : `${salary.deliveredCount} × ${fmt(salary.deliveryRate)}`;

  return (
    <div className="page-stack">
      <div className="tile-grid" data-n="4">
        <StatTile icon={PackageCheck} color="green" label={t("Довезено", "Yetkazildi")} value={stats.delivered}
          note={assigned > 0 ? `${pct(stats.successRate)} ${t("из назначенных", "tayinlanganlardan")}` : undefined} />
        <StatTile icon={PackageX} color={stats.failed > 0 ? "red" : "gray"} label={t("Сорвано", "Bajarilmadi")} value={stats.failed}
          note={t("закрыто, отказ, не дозвонились", "yopiq, rad etildi, telefon ko'tarilmadi")} />
        <StatTile icon={RotateCcw} color={stats.returned > 0 ? "orange" : "gray"} label={t("Возвраты", "Qaytarishlar")} value={stats.returned}
          note={t("товар вернулся с рейса", "mahsulot reysdan qaytdi")} />
        <StatTile icon={Banknote} color="amber" label={t("Привезено денег", "Pul olib kelindi")} value={<Amount value={stats.cashCollected} short />}
          note={t("наличными в кассу", "kassaga naqd")} />
      </div>

      {assigned === 0 && (
        <p className="quiet-line">{t("За этот период заявок не назначали — считать нечего.", "Bu davrda arizalar tayinlanmagan — hisoblash uchun narsa yo'q.")}</p>
      )}

      {/*
        Расчёт целиком, строка за строкой: человек, получающий деньги, должен
        видеть, из чего они сложились, — иначе спор «мне недоплатили» разрешать
        нечем.
      */}
      {salary && (
        <SectionCard icon={Wallet} color="green" title={t("Зарплата", "Oylik")} note={t("За период: из чего сложилась сумма", "Davr uchun: summa nimadan tashkil topgan")}
          actions={<b className="card-figure" style={{ color: "var(--color-success-text)" }}>{fmt(salary.totalSalary)}</b>}>
          <PayRow label={t("Оклад", "Oylik")} value={fmt(salary.baseSalary)} />
          {rateSet ? (
            <PayRow label={t("За доставки", "Yetkazishlar uchun")} value={fmt(salary.deliveryPay)}
              note={`${percent ? t("Сумма довезённого × процент", "Yetkazilgan summa × foiz") : t("Довезено × ставка", "Yetkazildi × stavka")}: ${formula}`} />
          ) : (
            <PayRow tone="muted" value={t("не назначена", "tayinlanmagan")}
              label={percent ? t("Процент за доставку", "Yetkazish foizi") : t("Ставка за доставку", "Yetkazish stavkasi")} />
          )}
          {/* Школьным умножением, как и всё остальное: одной суммой человек не может её проверить, а речь о деньгах, которые он уже держал в руках по частям. */}
          {salary.allowancePay > 0 && (
            <PayRow label={t("Обед и дорожные", "Tushlik va yo'l")} value={fmt(salary.allowancePay)}
              note={`${t("Рабочих дней × (обед + дорожные)", "Ish kunlari × (tushlik + yo'l)")}: ${salary.workDays} × ${fmt(salary.mealAllowance + salary.travelAllowance)}`} />
          )}
          {(salary.breakdown?.cashShortage ?? 0) < 0 && (
            <PayRow tone="danger" label={t("Недостача наличных", "Naqd kamomadi")} value={fmt(salary.breakdown!.cashShortage!)} />
          )}
          {stats.failed > 0 && (
            <PayRow tone="muted" label={t("Сорванные доставки", "Bajarilmagan yetkazishlar")}
              value={t(`${stats.failed} — на выплату не влияют`, `${stats.failed} — to'lovga ta'sir qilmaydi`)} />
          )}
          <PayRow total label={t("К выплате", "To'lovga")} value={fmt(salary.totalSalary)} />
        </SectionCard>
      )}
    </div>
  );
}
