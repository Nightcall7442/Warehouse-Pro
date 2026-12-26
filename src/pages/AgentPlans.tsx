import { useState, type CSSProperties } from "react";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { pingNow } from "@/hooks/useLocationPing";
import { trpc } from "@/providers/trpc";
import { addDays, subDays } from "date-fns";
import { bizNow, bizToday, format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { AlertCircle, Calendar, Camera, CheckCircle2, ClipboardList, Clock, Loader2, MessageSquare, PlusCircle, RotateCcw } from "lucide-react";
import { useNavigate } from "react-router";
import { PageHead } from "@/components/PageHead";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { DateStep } from "@/components/plans/DateStep";
import { planStatus } from "@/components/phone/tones";
import { useIsMobile } from "@/hooks/use-mobile";
import { PhonePlan, useVisitPhoto } from "@/components/phone/PhonePlan";
import { useNoOrderGate } from "@/components/visits/useNoOrderGate";
import { noOrderReasonText } from "@contracts/no-order-reason";
import { errorText } from "@/lib/error-text";
import { notify } from "@/lib/toast";

/*
  На телефоне — «План» мобилки v8 (components/phone/PhonePlan): владелец,
  25.09.2026, «PWA точно как мобайл». Ниже — страница большого экрана: с
  переходом по дням и отметкой визита снимком.
*/
export default function AgentPlans() {
  const phone = useIsMobile();
  return phone ? <PhonePlan /> : <DesktopAgentPlans />;
}

function DesktopAgentPlans() {
  const [date, setDate] = useState<Date>(() => bizNow());
  const { fmt }   = useCurrency();
  const { lang }  = useLang();
  const { user }  = useAuth();
  const navigate  = useNavigate();
  const isMerchandiser = user?.role === "merchandiser";
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const dateStr   = format(date, "yyyy-MM-dd");
  const isToday   = dateStr === bizToday();

  const { data: plans, isLoading, isError, refetch } = trpc.agent.getPlans.useQuery({ date: dateStr });
  const utils  = trpc.useUtils();
  const update = trpc.agent.updatePlanStatus.useMutation({
    onSuccess: (_r, v) => { if (v.status === "visited") pingNow(); utils.agent.getPlans.invalidate(); utils.salesTarget.myQuota.invalidate(); },
    // Отметка не должна пропадать молча — как и в «Плане» телефона.
    onError: e => notify.error(t(`Отметка не сохранена: ${errorText(e)}`, `Belgi saqlanmadi: ${errorText(e)}`)),
  });

  /*
    Отметка визита со снимком — общий useVisitPhoto (components/phone/PhonePlan):
    тот же вызов agent.saveVisitPhoto с проверкой на подлог, что и на телефоне.
    Здесь её когда-то просто не звали — в вебе кнопки не было вовсе.
  */
  const photo = useVisitPhoto();
  // Визит без заказа закрывается только с причиной (components/visits/NoOrderReason).
  const gate = useNoOrderGate({ busy: update.isPending || photo.isPending });

  const visited = plans?.filter(p => p.status === "visited").length ?? 0;
  const total   = plans?.length ?? 0;
  const pct     = total > 0 ? Math.round((visited / total) * 100) : 0;
  const loc     = dateLocale(lang);
  const busy    = update.isPending || photo.isPending;
  const skip    = (planId: number) => update.mutate({ planId, status: "skipped" });

  return (
    <div className="page-stack">
      {photo.input}
      {gate.dialog}

      <PageHead
        title={t("План визитов", "Tashrif rejasi")}
        subtitle={isToday ? t("Маршрут на сегодня", "Bugungi marshrut") : t("Маршрут выбранного дня", "Tanlangan kun marshruti")}
        actions={
          <>
            {!isToday && <button type="button" className="row-btn row-btn-main row-btn-tall" onClick={() => setDate(bizNow())}>{t("К сегодня", "Bugunga")}</button>}
            <DateStep
              unit="day"
              title={isToday ? t("Сегодня", "Bugun") : format(date, "EEEE", { locale: loc })}
              note={format(date, "d MMMM yyyy", { locale: loc })}
              onStep={by => setDate(d => (by === 1 ? addDays(d, 1) : subDays(d, 1)))}
            />
          </>
        }
      />

      {total > 0 && (
        <div className="section-card">
          <div className="section-card-body day-bar">
            <div className="day-progress">
              <span>{t("Прогресс дня", "Kunlik progress")}</span>
              <div className="meter"><span style={{ width: `${pct}%`, background: pct === 100 ? "var(--color-success)" : "var(--color-primary)" }} /></div>
              <b>{visited}/{total} · {pct}%</b>
            </div>
            {pct === 100 && (
              <span className="state-pill" style={{ "--pill": "var(--color-success-text)" } as CSSProperties}>{t("Все визиты выполнены", "Barcha tashriflar bajarildi")}</span>
            )}
          </div>
        </div>
      )}

      {isError && <QueryErrorFallback onRetry={refetch} />}

      {isLoading ? (
        <div className="place-grid" data-wide="">
          {[0, 1, 2, 3].map(i => <div key={i} className="h-36 rounded-3xl animate-pulse" style={{ background: "var(--color-surface-light)" }} />)}
        </div>
      ) : plans?.length === 0 ? (
        <div className="empty-card">
          <Calendar size={36} />
          <p>{t("На этот день визитов нет", "Bu kun uchun tashrif yo'q")}</p>
          <small>{t("Супервайзер ещё не назначил маршрут", "Supervisor yo'l haritasini hali tayinlamadi")}</small>
        </div>
      ) : (
        <div className="place-grid" data-wide="" style={{ touchAction: "manipulation" }}>
          {plans?.map((plan, idx) => {
            const s = planStatus(plan.status ?? "planned", lang);
            const noOrder = plan.status === "visited" && !plan.hasOrder && plan.noOrderReason;
            return (
              <article key={plan.id} className="place-card" data-done={plan.status === "visited" || plan.status === "skipped" || undefined}>
                <div className="place-top">
                  <span className="row-letter" data-quiet="">{idx + 1}</span>
                  <span className="place-main">
                    <span className="place-name">{plan.shopName ?? t("Магазин", "Do'kon")}</span>
                    {plan.shopAddress && <small>{plan.shopAddress}</small>}
                  </span>
                  <span className="state-pill" style={{ "--pill": s.text } as CSSProperties}>{s.label}</span>
                </div>
                <div className="place-facts">
                  {Number(plan.shopDebt ?? 0) > 0 && <p data-tone="danger"><AlertCircle size={15} />{t("Долг", "Qarz")} {fmt(plan.shopDebt)}</p>}
                  {/* Заметка супервайзера к визиту. */}
                  {plan.notes && <p><MessageSquare size={15} />«{plan.notes}»</p>}
                  {noOrder && (
                    <p data-tone="warning" data-testid="plan-no-order">
                      {t("Без заказа", "Buyurtmasiz")}: {noOrderReasonText(plan.noOrderReason, plan.noOrderNote, lang)}
                    </p>
                  )}
                </div>
                {/* Промахнулся кнопкой — визит был закрыт навсегда. */}
                {plan.status === "skipped" && (
                  <div className="place-actions">
                    <button type="button" className="row-btn row-btn-tall" disabled={update.isPending} onClick={() => update.mutate({ planId: plan.id, status: "planned" })}>
                      <RotateCcw size={16} />{t("Вернуть в план", "Rejaga qaytarish")}
                    </button>
                  </div>
                )}
                {plan.status === "planned" && (
                  <div className="place-actions">
                    {isMerchandiser ? (
                      <button type="button" className="row-btn row-btn-main row-btn-tall"
                        onClick={() => navigate(`/agent/visit/${plan.id}?shopId=${plan.shopId ?? ""}&shopName=${encodeURIComponent(plan.shopName ?? "")}`)}>
                        <ClipboardList size={16} />{t("Отчёт о визите", "Tashrif hisoboti")}
                      </button>
                    ) : (
                      <>
                        <button type="button" className="row-btn row-btn-main row-btn-tall" disabled={busy}
                          onClick={() => gate.ask(plan, choice => update.mutate({ planId: plan.id, status: "visited", ...(choice ?? {}) }))}>
                          <CheckCircle2 size={16} />{t("Отметить", "Belgilash")}
                        </button>
                        {/* Отметить со снимком — то же действие, но с доказательством. */}
                        <button type="button" className="row-btn row-btn-tall" data-icon="" disabled={busy}
                          onClick={() => gate.ask(plan, choice => photo.start(plan.id, choice))}
                          title={t("Отметить с фото", "Foto bilan belgilash")} aria-label={t("Отметить с фото", "Foto bilan belgilash")}>
                          {photo.busyFor === plan.id ? <Loader2 size={17} className="animate-spin" /> : <Camera size={17} />}
                        </button>
                        <button type="button" className="row-btn row-btn-tall" onClick={() => navigate(`/orders/new?shopId=${plan.shopId ?? ""}`)}>
                          <PlusCircle size={16} />{t("Заказ", "Buyurtma")}
                        </button>
                      </>
                    )}
                    <button type="button" className="row-btn row-btn-tall" disabled={update.isPending} onClick={() => skip(plan.id)}>
                      <Clock size={16} />{t("Пропустить", "O'tkazish")}
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
