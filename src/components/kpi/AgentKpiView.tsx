import { AlertTriangle, Gauge, MapPin, Radar as RadarIcon, Receipt, RotateCcw, ShoppingCart, Star, Store, Target, TrendingUp, Truck, Wallet } from "lucide-react";
import { RadarChart, PolarGrid, PolarAngleAxis, Radar, ResponsiveContainer } from "recharts";
import { trpc } from "@/providers/trpc";
import type { Lang } from "@/i18n";
import { Amount } from "@/components/Amount";
import { GamificationCard } from "@/components/GamificationCard";
import { ProgressRing } from "@/components/ProgressRing";
import { SectionCard } from "@/components/SectionCard";
import { StatTile } from "@/components/StatTile";
import { ShortageLine } from "@/components/salaries/ShortageLine";
import { hasKpiData } from "@contracts/kpi-score";
import { MyPayouts } from "./MyPayouts";
import { MiniStat, PayRow, ScoreBar } from "./parts";
import { GRADES, pct, type Fmt, type KpiData, type SalaryData, type Tr } from "./kpi-types";
import { formatPct } from "@/lib/format";

/** Показатели одного агента. `self` — экран смотрит он сам: только тогда уместны его выплаты и место в команде (запросы «про меня»). */
export function AgentKpiView({ kpi, salary, self = false, fmt, t, lang }: {
  kpi: KpiData; salary?: SalaryData; self?: boolean; fmt: Fmt; t: Tr; lang: Lang;
}) {
  // Ни заказов, ни визитов в плане — мерить нечего: «25 · F» было бы приговором работе, которой не было.
  const measured = hasKpiData(kpi);
  const grade = measured ? GRADES[kpi.kpiGrade] ?? GRADES.F : { color: "var(--color-text-tertiary)", ru: "нет данных", uz: "ma'lumot yo'q" };
  const revenueScore = Math.min(100, Math.round((kpi.revenue / 10_000_000) * 100));
  const conversion = kpi.orderCount > 0 && kpi.totalPlans > 0 ? Math.min(100, Math.round((kpi.orderCount / kpi.totalPlans) * 100)) : 0;
  const kept = Math.max(0, 100 - kpi.returnRate);
  const target = kpi.targetProgress >= 100 ? "success" : kpi.targetProgress >= 70 ? "warning" : "danger";
  const manyReturns = kpi.returnRate > 10;

  return (
    <div className="page-stack">
      <div className="tile-grid" data-n="6">
        <StatTile lead icon={Star} color="amber" label={t("Общий балл", "Umumiy ball")} value={measured ? Math.round(kpi.kpiScore) : "—"}
          note={<span style={{ color: grade.color }}>{grade[lang]}</span>}
          side={<ProgressRing value={measured ? kpi.kpiScore : 0} size={40} strokeWidth={5} color={grade.color} />} />
        <StatTile icon={Target} color="indigo" label={t("План", "Reja")} value={pct(kpi.visitCompletionRate)}
          note={t(`${kpi.visitedPlans} из ${kpi.totalPlans} визитов`, `${kpi.totalPlans} tashrifdan ${kpi.visitedPlans}`)} />
        <StatTile icon={ShoppingCart} color="green" label={t("Заказы", "Buyurtma")} value={kpi.orderCount} note={<Amount value={kpi.revenue} short unitSize="1em" />} />
        <StatTile icon={Receipt} color="blue" label={t("Средний чек", "O'rtacha")} value={<Amount value={kpi.avgOrderValue} short />} />
        <StatTile icon={RotateCcw} color={manyReturns ? "red" : "teal"} label={t("Возвраты", "Qaytarish")} value={pct(kpi.returnRate)}
          note={`${kpi.returnCount} ${t("шт", "dona")}`} noteTone={manyReturns ? "danger" : undefined} />
        <StatTile icon={Store} color="purple" label={t("Магазины", "Do'kon")} value={kpi.assignedShops}
          note={<><Amount value={kpi.totalDebt} short unitSize="1em" /> {t("долг", "qarz")}</>} />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-[14px] md:gap-5">
        <SectionCard icon={Gauge} title={t("Детализация балла", "Ball tafsilotlari")}>
          <div className="flex flex-col gap-4">
            <ScoreBar label={t("План", "Reja")} value={kpi.visitCompletionRate} weight={kpi.visitsOnly ? 100 : 30} color="var(--color-primary)" />
            {!kpi.visitsOnly && <>
              <ScoreBar label={t("Выручка", "Tushum")} value={revenueScore} weight={25} color="var(--color-success)" />
              <ScoreBar label={t("Конверсия", "Konversiya")} value={conversion} weight={20} color="var(--kpi-orange)" />
              <ScoreBar label={t("Без возвратов", "Qaytarishsiz")} value={kept} weight={15} color="var(--kpi-purple)" />
              <ScoreBar label={t("Долги", "Qarz")} value={kpi.debtCollectionRate} weight={10} color="var(--kpi-teal)" />
            </>}
          </div>
        </SectionCard>

        {/* У того, кто не продаёт, из шести осей осмысленна одна. */}
        {!kpi.visitsOnly && <SectionCard icon={RadarIcon} color="indigo" title={t("Профиль агента", "Agent profili")}>
          <ResponsiveContainer width="100%" height={228}>
            <RadarChart data={[
              { metric: t("План", "Reja"), value: kpi.visitCompletionRate },
              { metric: t("Выручка", "Tushum"), value: revenueScore },
              { metric: t("Конверсия", "Konversiya"), value: conversion },
              { metric: t("Возвраты", "Qaytarish"), value: kept },
              { metric: t("Долги", "Qarz"), value: kpi.debtCollectionRate },
              { metric: t("Честность", "Halollik"), value: 100 - kpi.fraudRate },
            ]}>
              <PolarGrid stroke="var(--color-border)" />
              <PolarAngleAxis dataKey="metric" tick={{ fontSize: 12, fill: "var(--color-text-secondary)" }} />
              <Radar name="KPI" dataKey="value" stroke="var(--color-primary)" fill="var(--color-primary)" fillOpacity={0.15} strokeWidth={2} />
            </RadarChart>
          </ResponsiveContainer>
        </SectionCard>}
      </div>

      {kpi.targetRevenue > 0 && (
        <SectionCard icon={TrendingUp} color="green" title={t("Норма выручки на месяц", "Oylik tushum normasi")}
          actions={<b className="card-figure" style={{ color: `var(--color-${target}-text)` }}>{pct(kpi.targetProgress)}</b>}>
          <div className="meter" data-tall=""><span style={{ width: `${Math.min(100, kpi.targetProgress)}%`, background: `var(--color-${target})` }} /></div>
          <div className="score-line" style={{ margin: "10px 0 0" }}>
            <span>{t("Факт", "Fakt")} <b>{fmt(kpi.revenue)}</b></span>
            <span>{t("План", "Reja")} <b>{fmt(kpi.targetRevenue)}</b></span>
          </div>
        </SectionCard>
      )}

      {kpi.suspiciousVisits > 0 && (
        <SectionCard alert icon={AlertTriangle} color="red" title={t("Подозрительная активность", "Shubhali faoliyat")}>
          <div className="mini-stats">
            <MiniStat label={t("Подозр. визитов", "Shubhali tashrif")} value={kpi.suspiciousVisits} tone="danger" />
            <MiniStat label={t("Их доля", "Ulushi")} value={pct(kpi.fraudRate)} />
            <MiniStat label={t("Ср. время визита", "O'rtacha vaqt")} value={`${kpi.avgVisitDuration} ${t("мин", "daq")}`} />
          </div>
        </SectionCard>
      )}

      {/*
        Как я на фоне остальных: свой балл и свою выручку агент видит выше, но
        «много это или мало» из них не следует.
      */}
      {self && <TeamStanding />}

      {salary && <SalarySection salary={salary} fmt={fmt} t={t} />}

      {/* Что уже выдали на руки — рядом с расчётом, из которого сумма сложилась; здесь же подтверждают получение. */}
      {self && <MyPayouts t={t} />}

      <SectionCard icon={MapPin} color="blue" title={t("Визиты", "Tashriflar")}>
        <div className="mini-stats">
          <MiniStat label={t("Всего визитов", "Jami tashrif")} value={kpi.totalPlans} note={`${kpi.visitedPlans} ${t("посещено", "tashrif")}`} />
          <MiniStat label={t("GPS пингов", "GPS ping")} value={kpi.gpsPings.toLocaleString("ru-RU")} note={kpi.isOnline ? t("Онлайн", "Onlayn") : t("Оффлайн", "Oflayn")} />
          <MiniStat label={t("Фотоотчёты", "Foto hisobot")} value={kpi.visitReportCount} note={kpi.lastReportTime ? t("есть отчёт", "hisobot bor") : "—"} />
        </div>
      </SectionCard>

      {kpi.deliveryCount > 0 && (
        <SectionCard icon={Truck} color="teal" title={t("Доставки", "Yetkazish")}>
          <div className="mini-stats" data-n="4">
            <MiniStat label={t("Всего", "Jami")} value={kpi.deliveryCount} />
            <MiniStat label={t("Доставлено", "Yetkazilgan")} value={kpi.deliveredCount} />
            <MiniStat label={t("Ошибки", "Xato")} value={kpi.failedCount} tone={kpi.failedCount > 0 ? "danger" : undefined} />
            <MiniStat label={t("Собрано", "Yig'ilgan")} value={<Amount value={kpi.cashCollected} short />} />
          </div>
        </SectionCard>
      )}
    </div>
  );
}

/**
 * Недельный список команды — только когда в ней есть с кем себя сравнить.
 *
 * У агента-одиночки список из одной строки сообщает «вы первый из одного», а
 * достижения без соперников превращаются в счётчик собственных заказов,
 * который стоит строкой выше. Поэтому блока просто нет.
 */
function TeamStanding() {
  const { data } = trpc.agent.gamification.useQuery();
  if (!data || data.leaderboard.length < 2) return null;
  return <GamificationCard data={data} />;
}

function SalarySection({ salary, fmt, t }: { salary: SalaryData; fmt: Fmt; t: Tr }) {
  const { fraudDeduction } = salary.breakdown;
  return (
    <SectionCard icon={Wallet} color="green" title={t("Зарплата", "Oylik")} note={t("Из чего сложилась сумма", "Summa nimadan tashkil topgan")}
      actions={<b className="card-figure" style={{ color: "var(--color-success-text)" }}>{fmt(salary.totalSalary)}</b>}>
      <PayRow label={t("Оклад", "Oylik")} value={fmt(salary.baseSalary)} />
      {/*
        Строка перестаёт быть простым умножением, как только у товаров
        появляются свои проценты: «10 млн × 5%» тогда не сходится с суммой, и
        человек читает расхождение как ошибку. Поэтому при исключениях сказано,
        ЧТО произошло, а не выдуманное умножение.
      */}
      <PayRow label={t("Комиссия", "Komissiya")} value={fmt(salary.commissionAmount)}
        note={salary.productRateCount > 0
          ? <>{t("Выручка за период", "Davr uchun tushum")} {fmt(salary.salesAmount)}, {t("ставка", "stavka")} {formatPct(salary.commissionRate, { digits: 2 })}, {t(`по ${salary.productRateCount} товарам свой процент`, `${salary.productRateCount} tovarga o'z foizi`)}</>
          : <>{t("Выручка за период", "Davr uchun tushum")} {fmt(salary.salesAmount)} × {formatPct(salary.commissionRate, { digits: 2 })}</>} />
      {fraudDeduction < 0 && (
        <PayRow tone="danger" label={t("Вычет за подозрительные визиты", "Shubhali tashriflar uchun ushlab qolish")} value={fmt(fraudDeduction)}
          note={`${fmt(salary.baseSalary)} × ${Math.round((Math.abs(fraudDeduction) / salary.baseSalary) * 100)}%`} />
      )}
      <ShortageLine salary={salary} fmt={fmt} testId="agent-shortage" />
      {/*
        Балл KPI остался, а строки премии нет: балл показывает работу, но денег
        больше не двигает. Решение владельца 11.09.2026 — премия платилась по
        двум процентам, зашитым в код, которых никто не назначал.
      */}
      <PayRow tone="muted" label={t("KPI балл", "KPI bali")} value={`${Math.round(salary.kpiScore)}/100`} />
      <PayRow total label={t("Итого к выплате", "Jami to'lov")} value={fmt(salary.totalSalary)} />
    </SectionCard>
  );
}
