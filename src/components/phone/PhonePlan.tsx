import { hasKpiData } from "@contracts/kpi-score";
import { useRef, useState } from "react";
import { useNavigate } from "react-router";
import { addDays, subDays } from "date-fns";
import { bizNow, bizToday, format } from "@/lib/business-time";
import { Banknote, Calendar, Camera, Check, CheckCircle2, ChevronLeft, ChevronRight, Circle, Clock, Loader2, MapPin, PlusCircle, ShoppingCart, AlertCircle } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/hooks/useCurrency";
import { pingNow } from "@/hooks/useLocationPing";
import { notify } from "@/lib/toast";
import { tintInk } from "@/lib/color-mix";
import { compactNumber } from "@/lib/compact-number";
import { compressImage } from "@/lib/compress-image";
import { dateLocale } from "@/lib/date-locale";
import { Donut, ProgressBar, EmptyState, StatusPill } from "./kit";
import { CARD } from "./tones";
import { useNoOrderGate } from "@/components/visits/useNoOrderGate";
import type { NoOrderChoice } from "@/components/visits/NoOrderReason";
import { noOrderReasonText } from "@contracts/no-order-reason";
import { quotaOverall } from "@contracts/plan-forecast";
import { errorText } from "@/lib/error-text";

/*
  «План» на телефоне — экран мобилки v8 (Warehouse-Pro-Mobile,
  app/(tabs)/plan.tsx): норма месяца, визиты на сегодня с полосой, карточки
  визитов «Отложить / Готово», долги магазинов маршрута и показатели месяца
  с зарплатой. Владелец, 25.09.2026: «все сделай абсолютно».

  «Готово» у мерчендайзера — не отметка, а отчёт о визите (фото полки,
  чек-лист): кнопка ведёт на него, как в мобилке.

  При переносе на v8 экран потерял четыре вещи страницы большого экрана:
  отметку со снимком, заметку супервайзера к визиту, «Заказ» из визита и
  переход по дням (запрос был прибит к сегодня). Агент с телефона не мог ни
  приложить доказательство, ни отметить вчерашний визит. Вернули все четыре;
  снимок — общим useVisitPhoto, тем же, что у большого экрана.
*/

/*
  Отметка визита со снимком — одна на оба вида «Плана».

  Ручка та же, что у приложения (agent.saveVisitPhoto): она и статус ставит,
  и снимок кладёт, и прогоняет проверку на подлог. Открыта она ролям
  merchVisitQuery — среди них все, кого пускает маршрут /agent/plans.

  capture="environment" на телефоне открывает заднюю камеру сразу, на
  настольном браузере остаётся обычным выбором файла: снимок могли сделать и
  телефоном, а отметить с ноутбука. Один выбор файла на страницу: какой план
  снимаем, помнит photoFor.
*/
// eslint-disable-next-line react-refresh/only-export-components
export function useVisitPhoto() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const utils = trpc.useUtils();
  const fileRef = useRef<HTMLInputElement>(null);
  // Какой план снимаем и с какой причиной «без заказа» (её спросили до камеры).
  const [photoFor, setPhotoFor] = useState<{ planId: number; choice?: NoOrderChoice } | null>(null);

  const save = trpc.agent.saveVisitPhoto.useMutation({
    onSuccess: () => {
      pingNow();
      utils.agent.getPlans.invalidate();
      utils.salesTarget.myQuota.invalidate();
      notify.success(t("Визит отмечен с фото", "Tashrif foto bilan belgilandi"));
    },
    onError: e => notify.error(errorText(e)),
    onSettled: () => setPhotoFor(null),
  });

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || photoFor == null) { setPhotoFor(null); return; }
    try {
      // Сжатие обязательно: камера телефона отдаёт снимок на несколько
      // мегабайт, а ручка принимает не больше пяти и хранит строку в базе.
      save.mutate({ planId: photoFor.planId, photoUrl: await compressImage(file), ...(photoFor.choice ?? {}) });
    } catch {
      notify.error(t("Не удалось обработать снимок", "Rasmni qayta ishlab bo'lmadi"));
      setPhotoFor(null);
    }
  };

  return {
    input: <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={onFile} style={{ display: "none" }} data-testid="visit-photo-input" />,
    start: (planId: number, choice?: NoOrderChoice) => { setPhotoFor({ planId, choice }); fileRef.current?.click(); },
    isPending: save.isPending,
    busyFor: save.isPending ? photoFor?.planId ?? null : null,
  };
}
const tone = (pct: number) => pct >= 100 ? "var(--color-success-text)" : pct >= 70 ? "var(--color-warning-text)" : "var(--color-danger-text)";
const fill = (pct: number) => pct >= 100 ? "var(--color-success)" : pct >= 70 ? "var(--color-warning)" : "var(--color-danger)";

function Section({ title, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section style={{ ...CARD, borderRadius: 24, padding: 20 }}>
      <div className="flex items-center justify-between gap-3 mb-3">
        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--color-text-tertiary)" }}>{title}</span>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Bar({ label, pct, color, width = 76 }: { label: string; pct: number; color: string; width?: number }) {
  return (
    <div className="flex items-center gap-2 mt-1.5">
      <span className="flex-shrink-0" style={{ fontSize: 12, fontWeight: 500, lineHeight: 1.25, color: "var(--color-text-secondary)", width }}>{label}</span>
      <div className="flex-1"><ProgressBar value={pct} height={6} color={color} /></div>
      <span className="font-data text-right flex-shrink-0" style={{ fontSize: 12, fontWeight: 700, color: tintInk(color, 60), width: 38 }}>{Math.round(pct)}%</span>
    </div>
  );
}

/** Норма месяца — QuotaCard мобилки; её же показывает профиль полевых ролей. */
export function QuotaCard() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { data: quota, isLoading } = trpc.salesTarget.myQuota.useQuery(undefined, { retry: false });
  if (isLoading) return <div className="h-40 rounded-3xl animate-pulse" style={{ background: "var(--color-surface-light)" }} />;
  const overall = quota ? quotaOverall(quota) : null;
  if (!quota || overall === null) return null;
  // Незаданную часть нормы не показываем: «0 из 0» читается как провал.
  const metrics: Array<{ icon: LucideIcon; label: string; actual: string; target: string; pct: number }> = [
    ...(quota.revenue.target > 0 ? [{ icon: Banknote, label: t("Выручка", "Tushum"), actual: compactNumber(quota.revenue.actual, lang), target: compactNumber(quota.revenue.target, lang), pct: quota.revenue.pct }] : []),
    ...(quota.orders.target > 0 ? [{ icon: ShoppingCart, label: t("Заказы", "Buyurtmalar"), actual: String(quota.orders.actual), target: String(quota.orders.target), pct: quota.orders.pct }] : []),
    ...(quota.visits.target > 0 ? [{ icon: MapPin, label: t("Визиты", "Tashriflar"), actual: `${Math.round(quota.visits.actual)}%`, target: `${Math.round(quota.visits.target)}%`, pct: quota.visits.pct }] : []),
  ];
  return (
    <Section title={t("План месяца", "Oylik reja")} aside={<span className="font-data" style={{ fontSize: 14, fontWeight: 700, color: tone(overall) }}>{overall}%</span>}>
      <div className="flex items-center gap-4 mb-3">
        <Donut size={64} stroke={6} segments={[{ value: Math.min(100, overall), color: fill(overall) }, { value: Math.max(0, 100 - overall), color: "transparent" }]} center={`${overall}%`} />
        <div className="flex-1 flex gap-2">
          {metrics.map(m => (
            <div key={m.label} className="flex-auto flex flex-col items-center whitespace-nowrap">
              <m.icon size={15} color={tone(m.pct)} />
              <span className="font-data" style={{ fontSize: 14, fontWeight: 700, color: "var(--color-text-primary)", marginTop: 2 }}>{m.actual}</span>
              <span className="font-data" style={{ fontSize: 12, color: "var(--color-text-tertiary)" }}>{t("из", "/")} {m.target}</span>
            </div>
          ))}
        </div>
      </div>
      {metrics.map(m => <Bar key={m.label} label={m.label} pct={Math.min(100, m.pct)} color={fill(m.pct)} />)}
    </Section>
  );
}

function KpiCard() {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const navigate = useNavigate();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { data: kpi, isLoading } = trpc.kpi.agentKpi.useQuery({ period: "month" }, { retry: false });
  // Зарплата — своей ручкой: агентский KPI её не содержит. Нет настройки — строки нет.
  const { data: salary } = trpc.kpi.salary.useQuery({ period: "month" }, { retry: false });
  if (isLoading) return <div className="h-32 rounded-3xl animate-pulse" style={{ background: "var(--color-surface-light)" }} />;
  if (!kpi) return null;
  const GRADE: Record<string, string> = { A: "var(--color-success-text)", B: "var(--color-info-text)", C: "var(--color-warning-text)", D: "var(--color-danger-text)", F: "var(--color-danger-text)" };
  const gradeColor = GRADE[kpi.kpiGrade] ?? "var(--color-text-tertiary)";
  const measured = hasKpiData(kpi);
  const rows = [
    { label: kpi.visitsOnly ? t("Визиты", "Tashriflar") : `${t("Визиты", "Tashriflar")} (30%)`, pct: kpi.visitCompletionRate, color: "var(--color-primary)" },
    { label: `${t("Выручка", "Tushum")} (25%)`, pct: Math.min(100, (kpi.revenue / 10_000_000) * 100), color: "var(--color-info)" },
    { label: `${t("Конверсия", "Konversiya")} (20%)`, pct: kpi.orderCount > 0 && kpi.totalPlans > 0 ? Math.min(100, (kpi.orderCount / kpi.totalPlans) * 100) : 0, color: "var(--color-warning)" },
    { label: `${t("Без возвратов", "Qaytarishsiz")} (15%)`, pct: Math.max(0, 100 - kpi.returnRate), color: "var(--color-success)" },
    { label: `${t("Долги", "Qarz")} (10%)`, pct: kpi.debtCollectionRate, color: "var(--color-danger)" },
  ];
  const total = salary && typeof salary === "object" && "totalSalary" in salary ? Number(salary.totalSalary) : null;
  // Балл — целым и здесь, не только на сервере: «27.900000000000002/100» на
  // телефоне агента — двоичная дробь штрафа, выведенная как есть (kpiScoreOf).
  return (
    <Section
      title={t("Показатели", "Ko'rsatkichlar")}
      aside={!measured ? (
        <span style={{ fontSize: 13, color: "var(--color-text-tertiary)" }}>{t("нет данных", "ma'lumot yo'q")}</span>
      ) : (
        <span className="flex items-center gap-1.5">
          <span className="flex items-center justify-center" style={{ width: 28, height: 28, borderRadius: 8, background: `color-mix(in srgb, ${gradeColor} 14%, transparent)`, color: gradeColor, fontSize: 14, fontWeight: 800 }}>{kpi.kpiGrade}</span>
          <span className="font-data" style={{ fontSize: 13, fontWeight: 700, color: "var(--color-text-primary)" }}>{Math.round(kpi.kpiScore)}/100</span>
        </span>
      )}
    >
      {measured
        ? rows.slice(0, kpi.visitsOnly ? 1 : undefined).map(r => <Bar key={r.label} label={r.label} pct={r.pct} color={r.color} width={124} />)
        : <p style={{ fontSize: 13, color: "var(--color-text-secondary)" }}>{t("Балл появится после первого визита или заказа в этом месяце.", "Ball shu oydagi birinchi tashrif yoki buyurtmadan keyin chiqadi.")}</p>}
      {total != null && (
        <button type="button" onClick={() => navigate("/agent/kpi")} className="w-full flex items-center justify-between mt-3 pt-3" style={{ borderTop: "1px solid var(--color-border-subtle)" }}>
          <span style={{ fontSize: 13, fontWeight: 500, color: "var(--color-text-secondary)" }}>{t("Зарплата", "Oylik")}</span>
          <span className="flex items-center gap-1.5">
            <span className="font-data" style={{ fontSize: 17, fontWeight: 800, color: "var(--color-text-primary)" }}>{fmt(total)}</span>
            <ChevronRight size={16} color="var(--color-text-tertiary)" />
          </span>
        </button>
      )}
    </Section>
  );
}

export function PhonePlan() {
  const { lang } = useLang();
  const { user } = useAuth();
  const { fmt } = useCurrency();
  const navigate = useNavigate();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const isMerch = user?.role === "merchandiser";
  const utils = trpc.useUtils();

  const [day, setDay] = useState<Date>(() => bizNow());
  const dayStr = format(day, "yyyy-MM-dd");
  const isToday = dayStr === bizToday();
  const { data: plans, isLoading, isError, refetch } = trpc.agent.getPlans.useQuery({ date: dayStr });
  const update = trpc.agent.updatePlanStatus.useMutation({
    onSuccess: (_r, v) => { if (v.status === "visited") pingNow(); utils.agent.getPlans.invalidate(); utils.salesTarget.myQuota.invalidate(); },
    // Отметка не должна пропадать молча: агент жмёт ещё раз и бросает.
    onError: e => notify.error(t(`Отметка не сохранена: ${errorText(e)}`, `Belgi saqlanmadi: ${errorText(e)}`)),
  });
  const photo = useVisitPhoto();
  // Визит без заказа закрывается только с причиной — и «Готово», и снимок.
  const gate = useNoOrderGate({ busy: update.isPending || photo.isPending });

  const visited = plans?.filter(p => p.status === "visited").length ?? 0;
  const total = plans?.length ?? 0;
  const pct = total > 0 ? Math.round((visited / total) * 100) : 0;
  // Два визита в один магазин — долг один.
  const debtShops = [...new Map((plans ?? []).filter(p => Number(p.shopDebt ?? 0) > 0).map(p => [p.shopId ?? -p.id, p])).values()];
  const totalDebt = debtShops.reduce((s, p) => s + Number(p.shopDebt ?? 0), 0);

  const done = (p: NonNullable<typeof plans>[number]) => {
    if (isMerch) {
      navigate(`/agent/visit/${p.id}?shopId=${p.shopId ?? ""}&shopName=${encodeURIComponent(p.shopName ?? "")}`);
      return;
    }
    gate.ask(p, choice => update.mutate({ planId: p.id, status: "visited", ...(choice ?? {}) }));
  };

  return (
    <div className="space-y-4 animate-fade-up" data-testid="phone-plan">
      <p className="first-upper" style={{ fontSize: 13, color: "var(--color-text-secondary)", margin: 0 }}>
        {format(new Date(), "LLLL yyyy", { locale: dateLocale(lang) })}
      </p>

      <QuotaCard />

      {photo.input}
      {gate.dialog}

      {/* ── День: назад / вперёд; середина возвращает к сегодня ── */}
      <div className="flex items-center gap-2" data-testid="phone-plan-day">
        <button type="button" onClick={() => setDay(d => subDays(d, 1))} aria-label={t("Предыдущий день", "Oldingi kun")}
          className="flex items-center justify-center flex-shrink-0 rounded-full" style={{ ...CARD, width: 44, height: 44, color: "var(--color-text-primary)" }}>
          <ChevronLeft size={18} />
        </button>
        <button type="button" onClick={() => setDay(bizNow())} disabled={isToday}
          className="flex-1 min-w-0 text-center" style={{ ...CARD, borderRadius: 16, padding: "6px 12px" }}>
          <span className="block first-upper truncate" style={{ fontSize: 15, fontWeight: 700, color: "var(--color-text-primary)" }}>
            {isToday ? t("Сегодня", "Bugun") : format(day, "EEEE", { locale: dateLocale(lang) })}
          </span>
          <span className="block" style={{ fontSize: 12, color: "var(--color-text-tertiary)" }}>{format(day, "d MMMM yyyy", { locale: dateLocale(lang) })}</span>
        </button>
        <button type="button" onClick={() => setDay(d => addDays(d, 1))} aria-label={t("Следующий день", "Keyingi kun")}
          className="flex items-center justify-center flex-shrink-0 rounded-full" style={{ ...CARD, width: 44, height: 44, color: "var(--color-text-primary)" }}>
          <ChevronRight size={18} />
        </button>
      </div>

      {/* ── Визиты дня ── */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span style={{ fontSize: 13, fontWeight: 700, color: "var(--color-text-tertiary)" }}>{isToday ? t("Визиты на сегодня", "Bugungi tashriflar") : t("Визиты дня", "Kun tashriflari")}</span>
          <span className="font-data" style={{ fontSize: 13, fontWeight: 700, color: pct >= 80 ? "var(--color-success-text)" : "var(--color-primary-text)" }}>{plans ? `${visited}/${total} · ${pct}%` : "—"}</span>
        </div>
        <ProgressBar value={pct} height={6} color={pct >= 80 ? "var(--color-success)" : "var(--color-primary)"} />
      </div>

      <div className="space-y-2">
        {isLoading ? [0, 1, 2].map(i => <div key={i} className="h-16 rounded-2xl animate-pulse" style={{ background: "var(--color-surface-light)" }} />)
          : isError ? (
            <div style={{ ...CARD, borderRadius: 20 }}>
              <EmptyState icon={AlertCircle} title={t("Не удалось загрузить план", "Rejani yuklab bo'lmadi")} hint={t("Это сбой связи, а не пустой день", "Bu aloqa xatosi, bo'sh kun emas")} />
              <div className="flex justify-center pb-5"><button type="button" onClick={() => refetch()} className="neo-btn-primary">{t("Повторить", "Qayta urinish")}</button></div>
            </div>
          ) : !plans?.length ? (
            <div style={{ ...CARD, borderRadius: 20 }}>
              <EmptyState icon={Calendar} title={isToday ? t("На сегодня визитов нет", "Bugun tashrif yo'q") : t("На этот день визитов нет", "Bu kun uchun tashrif yo'q")} hint={t("Планы визитов появятся здесь", "Tashrif rejalari shu yerda chiqadi")} />
            </div>
          ) : plans.map(p => {
            // Подписи — как в мобилке и в справке («Tashrif qilindi», «Rejalangan»),
            // а не из общего словаря «Моего дня»: экран — копия мобильного «Плана».
            const meta = p.status === "visited"
              ? { icon: CheckCircle2, fill: "var(--color-success)", text: "var(--color-success-text)", label: t("Посещён", "Tashrif qilindi") }
              : p.status === "skipped"
              ? { icon: Clock, fill: "var(--color-warning)", text: "var(--color-warning-text)", label: t("Пропущен", "O'tkazildi") }
              : { icon: Circle, fill: "var(--color-info)", text: "var(--color-info-text)", label: t("Запланирован", "Rejalangan") };
            const hasDebt = Number(p.shopDebt ?? 0) > 0;
            const busy = (update.isPending && update.variables?.planId === p.id) || photo.isPending;
            const ghost = { minHeight: 44, padding: "6px 8px", background: "var(--color-surface-light)", fontSize: 12.5, fontWeight: 600 } as const;
            return (
              <div key={p.id} style={{ ...CARD, borderRadius: 16, padding: 12, opacity: p.status === "visited" ? 0.75 : 1 }} data-testid="phone-plan-visit">
                <div className="flex items-center gap-2.5">
                  <span className="flex items-center justify-center flex-shrink-0 rounded-full" style={{ width: 36, height: 36, background: `color-mix(in srgb, ${meta.fill} 14%, transparent)` }}>
                    <meta.icon size={16} color={meta.text} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p style={{ fontSize: 15, fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere", color: "var(--color-text-primary)", margin: 0 }}>{p.shopName ?? t("Магазин", "Do'kon")}</p>
                    <p className="truncate" style={{ fontSize: 12, color: "var(--color-text-tertiary)", margin: "1px 0 0" }}>{p.shopAddress ?? t("Адрес не указан", "Manzil ko'rsatilmagan")}</p>
                    {hasDebt && <p className="font-data" style={{ fontSize: 12, fontWeight: 600, color: "var(--color-danger-text)", margin: "2px 0 0" }}>{t("Долг", "Qarz")}: {fmt(p.shopDebt)}</p>}
                    {/* Заметка супервайзера к визиту: «спросить про возврат», «новый владелец». */}
                    {p.notes && <p className="break-words" style={{ fontSize: 12, fontStyle: "italic", color: "var(--color-text-secondary)", margin: "4px 0 0" }} data-testid="phone-plan-note">«{p.notes}»</p>}
                    {/* Закрыт без заказа — с какой причиной: агент видит, что сказал. */}
                    {p.status === "visited" && !p.hasOrder && p.noOrderReason && (
                      <p className="break-words" style={{ fontSize: 12, color: "var(--color-warning-text)", margin: "4px 0 0" }} data-testid="phone-plan-no-order">
                        {t("Без заказа", "Buyurtmasiz")}: {noOrderReasonText(p.noOrderReason, p.noOrderNote, lang)}
                      </p>
                    )}
                  </div>
                  {p.status !== "planned" && <StatusPill dot={meta.fill} text={meta.text} label={meta.label} />}
                </div>
                {p.status === "skipped" && (
                  <button type="button" disabled={busy} onClick={() => update.mutate({ planId: p.id, status: "planned" })}
                    className="rounded-lg mt-2.5" style={{ ...ghost, color: "var(--color-primary-text)" }}>
                    {t("Вернуть в план", "Rejaga qaytarish")}
                  </button>
                )}
                {p.status === "planned" && (
                  <div className="flex gap-1.5 mt-2.5">
                    <button type="button" disabled={busy} onClick={() => update.mutate({ planId: p.id, status: "skipped" })}
                      className="flex items-center gap-1 rounded-lg" style={{ ...ghost, color: "var(--color-warning-text)" }}>
                      <Clock size={14} />{t("Отложить", "Keyinga")}
                    </button>
                    {!isMerch && (
                      <>
                        <button type="button" onClick={() => navigate(`/orders/new?shopId=${p.shopId ?? ""}`)}
                          className="flex items-center gap-1 rounded-lg" style={{ ...ghost, color: "var(--color-primary-text)" }}>
                          <PlusCircle size={14} />{t("Заказ", "Buyurtma")}
                        </button>
                        {/* Отметить со снимком — то же «Готово», но с доказательством. */}
                        <button type="button" disabled={busy} onClick={() => gate.ask(p, choice => photo.start(p.id, choice))}
                          aria-label={t("Отметить с фото", "Foto bilan belgilash")}
                          className="flex items-center justify-center rounded-lg" style={{ ...ghost, minWidth: 44, color: "var(--color-text-primary)" }}>
                          {photo.busyFor === p.id ? <Loader2 size={16} className="animate-spin" /> : <Camera size={16} />}
                        </button>
                      </>
                    )}
                    <button type="button" disabled={busy} onClick={() => done(p)}
                      className="flex-1 flex items-center justify-center gap-1 rounded-lg" style={{ minHeight: 44, padding: "6px 8px", background: "var(--color-success-text)", color: "var(--color-surface)", fontSize: 13, fontWeight: 700 }}>
                      <Check size={14} />{t("Готово", "Tayyor")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
      </div>

      {/* ── Долги магазинов маршрута: без плана и без визитов «нет долгов» — не новость, а незнание ── */}
      {!!plans?.length && <Section
        title={t("Долги", "Qarzlar")}
        aside={debtShops.length > 0
          ? <span className="font-data" style={{ fontSize: 13, fontWeight: 700, color: "var(--color-danger-text)" }}>{t(`${debtShops.length} маг.`, `${debtShops.length} ta do'kon`)} · {fmt(totalDebt)}</span>
          : <span style={{ fontSize: 13, fontWeight: 700, color: "var(--color-success-text)" }}>{t("Нет долгов", "Qarz yo'q")}</span>}
      >
        {debtShops.length > 0 ? debtShops.slice(0, 5).map((p, i) => (
          <div key={p.id} className="flex items-center justify-between py-2" style={{ borderTop: i === 0 ? "none" : "1px solid var(--color-border-subtle)" }}>
            <span className="truncate" style={{ fontSize: 13, fontWeight: 600, color: "var(--color-text-primary)" }}>{p.shopName ?? t("Магазин", "Do'kon")}</span>
            <span className="font-data flex-shrink-0" style={{ fontSize: 13, fontWeight: 700, color: "var(--color-danger-text)" }}>{fmt(p.shopDebt)}</span>
          </div>
        )) : (
          <p className="flex items-center gap-2" style={{ fontSize: 13, color: "var(--color-text-tertiary)", margin: 0 }}>
            <CheckCircle2 size={16} color="var(--color-success-text)" />{t("Все магазины без задолженности", "Hech bir do'konda qarz yo'q")}
          </p>
        )}
      </Section>}

      <KpiCard />
    </div>
  );
}
