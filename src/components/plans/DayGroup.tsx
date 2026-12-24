import { useState, type ReactNode } from "react";
import { ArrowRightLeft, CalendarClock, CheckCircle2, Clock, ImageOff, Loader2, Trash2 } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../api/router";
import { noOrderReasonText, type NoOrderReason } from "@contracts/no-order-reason";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { PLAN_STATUS_LABEL } from "@/lib/entity-labels";
import { bizToday, format } from "@/lib/business-time";
import { plural } from "@/lib/plural";
import { useConfirm } from "@/components/ConfirmDialog";
import { useCurrency } from "@/hooks/useCurrency";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { MoveVisitsWindow } from "./MoveVisitsWindow";

export type DayPlan = inferRouterOutputs<AppRouter>["agent"]["getPlans"][number];

/* Слово — из общего словаря, здесь только классы плашки. */
const STATUS_CLS: Record<string, string> = {
  planned: "bg-info/15 text-info border-info/30",
  visited: "bg-success/15 text-success border-success/30",
  skipped: "bg-warning/15 text-warning border-warning/30",
};

const NOTHING: ReadonlySet<number> = new Set<number>();
const HINT = { fontSize: "11.5px", color: "var(--color-text-tertiary)" } as const;

/*
  День одного сотрудника: магазины плана, отметки и правка назначенного.

  ── Правка ──────────────────────────────────────────────────────────────────

  Поставленный по ошибке визит убрать было нечем: ни снять, ни перенести, ни
  отдать другому. Оставалось стереть незакрытое за весь месяц у всех сразу.

  Визиты выбираются галочками, и действие одно на всё выбранное: и на один
  магазин, и на весь день заболевшего. Галочка есть только у запланированного с
  сегодняшнего дня — отмеченное и прошедшее уже история, из неё считают балл.
*/
export function DayGroup({ agentId, agentName, plans, day, lang, geoOpen, onGeo, children }: {
  agentId: number;
  agentName: string;
  plans: DayPlan[];
  day: string;
  lang: string;
  geoOpen: boolean;
  onGeo: () => void;
  /** Разбор дня (GeoDay): раскрывает страница — один на всех. */
  children?: ReactNode;
}) {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const { confirm, dialog } = useConfirm();
  const utils = trpc.useUtils();
  const [picked, setPicked] = useState<ReadonlySet<number>>(NOTHING);
  const [moving, setMoving] = useState<"move" | "give" | null>(null);

  const refresh = () => {
    utils.agent.getPlans.invalidate();
    utils.schedule.monthOverview.invalidate();
  };
  const updatePlan = trpc.agent.updatePlanStatus.useMutation({
    onSuccess: () => { refresh(); notify.success(t("Статус обновлён", "Holat yangilandi")); },
    onError: e => notify.error(errorText(e)),
  });
  const remove = trpc.agent.removePlans.useMutation({
    onSuccess: ({ removed, kept }) => {
      refresh();
      setPicked(NOTHING);
      notify.success(t(`Снято визитов: ${removed}`, `Olib tashlandi: ${removed} ta tashrif`)
        + (kept > 0 ? t(`. Остались: ${kept} — их уже отметили`, `. Qoldi: ${kept} ta — ular belgilab bo'lingan`) : ""));
    },
    onError: e => notify.error(errorText(e)),
  });

  const visited = plans.filter(p => p.status === "visited").length;
  const progress = plans.length > 0 ? Math.round((visited / plans.length) * 100) : 0;
  const allVisited = plans.length > 0 && visited === plans.length;

  const open = day >= bizToday() ? plans.filter(p => p.status === "planned") : [];
  // Пока галочка стояла, агент мог закрыть визит сам — такой уже не выбран.
  const chosen = open.filter(p => picked.has(p.id));
  const chosenIds = chosen.map(p => p.id);
  const toggle = (id: number) => {
    const next = new Set(chosenIds);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  const askRemove = async () => {
    const what = chosen.length === 1
      ? chosen[0].shopName ?? "—"
      : `${chosen.length} ${t(plural(chosen.length, "визит", "визита", "визитов"), "ta tashrif")}`;
    const ok = await confirm({
      title: t("Снять с плана?", "Rejadan olib tashlansinmi?"),
      message: `${agentName}: ${what}. ${t("Сотрудник получит уведомление.", "Xodimga xabar boradi.")}`,
      confirmText: t("Снять", "Olib tashlash"),
      danger: true,
    });
    if (ok) remove.mutate({ planIds: chosenIds });
  };

  const barButton = "neo-btn tap flex items-center justify-center gap-1.5";

  return (
    // overflow: панель выбранного прилипает к низу экрана, а не к низу карточки.
    <div className="neo-card neo-card-static" style={{ padding: "20px", overflow: "visible" }} data-testid={`day-group-${agentId}`}>
      {dialog}
      {moving && (
        <MoveVisitsWindow lang={lang} onClose={() => setMoving(null)} onDone={() => setPicked(NOTHING)}
          target={{ kind: moving, from: { id: agentId, name: agentName }, planIds: chosenIds, day }} />
      )}

      <div className="flex items-center justify-between flex-wrap gap-3" style={{ marginBottom: "12px" }}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div style={{
            width: "36px", height: "36px", borderRadius: "10px", flexShrink: 0,
            display: "flex", alignItems: "center", justifyContent: "center",
            background: allVisited ? "var(--color-success-subtle)" : "var(--color-primary-subtle)",
            color: allVisited ? "var(--color-success-text)" : "var(--color-primary-text)",
            fontWeight: 700, fontSize: "14px",
          }}>
            {(agentName || "—")[0].toUpperCase()}
          </div>
          <div className="min-w-0">
            <p style={{ fontSize: "14px", fontWeight: 600, color: "var(--color-text-primary)", margin: 0 }}>{agentName}</p>
            <p style={{ ...HINT, margin: "2px 0 0" }}>
              {visited}/{plans.length} {t("магазинов", "do'kon")} · {progress}%
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <div style={{ width: "80px", height: "6px", borderRadius: "3px", background: "var(--color-surface-light)", overflow: "hidden" }}>
            <div style={{ height: "100%", borderRadius: "3px", width: `${progress}%`, background: allVisited ? "var(--color-success)" : "var(--color-primary)", transition: "width 0.5s" }} />
          </div>
          {/*
            Отметки в списке ниже говорят, что агент СКАЗАЛ. Разбор дня говорит,
            где он был: во сколько подъехал, сколько простоял, сколько намотал
            между точками и какие отметки ничем не подтверждены.
          */}
          <button onClick={onGeo} aria-expanded={geoOpen} className="neo-btn tap" style={{ fontSize: "12px", padding: "6px 12px", whiteSpace: "nowrap" }}>
            {geoOpen ? t("Свернуть день", "Kunni yopish") : t("Как прошёл день", "Kun qanday o'tdi")}
          </button>
        </div>
      </div>

      {children && (
        <div style={{ marginBottom: "12px", paddingBottom: "12px", borderBottom: "1px solid var(--color-border)" }}>{children}</div>
      )}

      {open.length > 1 && (
        <label className="flex items-center" style={{ gap: "10px", minHeight: "40px", padding: "0 12px", cursor: "pointer", fontSize: "12.5px", color: "var(--color-text-secondary)" }}>
          <input type="checkbox" style={{ width: "18px", height: "18px", flexShrink: 0 }}
            checked={chosen.length === open.length}
            ref={el => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < open.length; }}
            onChange={() => setPicked(chosen.length === open.length ? NOTHING : new Set(open.map(p => p.id)))} />
          {t("Выбрать все незакрытые — перенести, передать или снять", "Yopilmaganlarning hammasini tanlash — ko'chirish, berish yoki olib tashlash")}
        </label>
      )}

      <div className="flex flex-col" style={{ gap: "6px" }}>
        {plans.map(plan => {
          // Неизвестное состояние не притворяется запланированным.
          const word = PLAN_STATUS_LABEL[plan.status as keyof typeof PLAN_STATUS_LABEL] ?? { ru: plan.status, uz: plan.status };
          const changeable = open.includes(plan);
          const noOrder = plan.status === "visited" && !plan.hasOrder && plan.noOrderReason
            ? noOrderReasonText(plan.noOrderReason as NoOrderReason, plan.noOrderNote, lang)
            : null;
          const under = [plan.shopCity, noOrder && t(`без заказа: ${noOrder.toLowerCase()}`, `buyurtmasiz: ${noOrder.toLowerCase()}`)].filter(Boolean).join(" · ");
          return (
            <div key={plan.id} className="flex items-center flex-wrap" style={{ gap: "8px 10px", padding: "8px 12px", borderRadius: "10px", background: "var(--color-surface-light)" }}>
              {changeable && (
                <label className="flex items-center" style={{ minHeight: "40px", paddingRight: "4px", cursor: "pointer" }}>
                  <input type="checkbox" style={{ width: "18px", height: "18px" }} checked={picked.has(plan.id)} onChange={() => toggle(plan.id)}
                    aria-label={t(`Выбрать: ${plan.shopName ?? "—"}`, `Tanlash: ${plan.shopName ?? "—"}`)} />
                </label>
              )}
              <span className={`status-badge ${STATUS_CLS[plan.status] ?? ""}`} style={{ fontSize: "11px", padding: "2px 8px", flexShrink: 0 }}>
                {lang === "uz" ? word.uz : word.ru}
              </span>
              <span style={{ flex: "1 1 150px", minWidth: 0 }}>
                <span style={{ display: "block", fontSize: "13.5px", color: "var(--color-text-primary)", fontWeight: 500 }}>{plan.shopName ?? "—"}</span>
                {under && <span style={{ ...HINT, display: "block" }}>{under}</span>}
              </span>
              {Number(plan.shopDebt ?? 0) > 0 && (
                <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--color-danger-text)", whiteSpace: "nowrap" }}>{fmt(plan.shopDebt ?? 0)}</span>
              )}
              {/*
                Время визита — рядом с отметкой, а не только в выгрузке. «Посещён»
                без часа не отличает утренний обход от отметки задним числом.
              */}
              {plan.visitedAt && <span style={{ ...HINT, whiteSpace: "nowrap" }}>{format(new Date(plan.visitedAt), "HH:mm")}</span>}
              {/*
                Фотоотчёт агента. Снимок хранился с самого начала, проходил
                фрод-проверку — и не показывался нигде: доказательство, на
                которое нельзя посмотреть, доказательством не является.
                Открывается отдельной вкладкой: витрину удобнее разглядывать во
                весь экран, а не в миниатюре.
              */}
              {plan.photoUrl && (
                <a href={plan.photoUrl} target="_blank" rel="noreferrer" title={t("Открыть фотоотчёт", "Foto hisobotni ochish")} style={{ display: "flex", flexShrink: 0 }}>
                  <PhotoOrIcon src={plan.photoUrl} alt={t("Фотоотчёт о визите", "Tashrif foto hisoboti")}
                    style={{ width: "36px", height: "36px", borderRadius: "8px", objectFit: "cover", border: "1px solid var(--color-border)" }}
                    fallback={<ImageOff size={16} style={{ color: "var(--color-text-tertiary)" }} />} />
                </a>
              )}
              {plan.status === "skipped" && day >= bizToday() && (
                <button onClick={() => updatePlan.mutate({ planId: plan.id, status: "planned" })} disabled={updatePlan.isPending} className="neo-btn tap px-3 text-xs ml-auto">
                  {t("Вернуть в план", "Rejaga qaytarish")}
                </button>
              )}
              {plan.status === "planned" && (
                <span className="flex gap-1.5 ml-auto">
                  <button onClick={() => updatePlan.mutate({ planId: plan.id, status: "visited" })} disabled={updatePlan.isPending}
                    title={t("Отметить магазин посещённым", "Do'konni tashrif buyurilgan deb belgilash")}
                    className="neo-btn-primary tap px-3 text-xs flex items-center justify-center gap-1">
                    <CheckCircle2 size={14} /> {t("Посещён", "Tashrif")}
                  </button>
                  <button onClick={() => updatePlan.mutate({ planId: plan.id, status: "skipped" })} disabled={updatePlan.isPending}
                    title={t("Отметить визит пропущенным", "Tashrifni o'tkazib yuborilgan deb belgilash")}
                    className="neo-btn tap px-3 text-xs flex items-center justify-center gap-1">
                    <Clock size={14} /> {t("Пропущен", "O'tkazildi")}
                  </button>
                </span>
              )}
            </div>
          );
        })}
      </div>

      {chosen.length > 0 && (
        <div role="group" aria-label={t("Выбранные визиты", "Tanlangan tashriflar")}
          className="sticky flex items-center flex-wrap gap-2 bottom-[calc(68px+env(safe-area-inset-bottom,0px))] md:bottom-4"
          style={{ zIndex: 5, marginTop: "12px", padding: "10px 12px 10px 16px", borderRadius: "16px", background: "var(--color-surface-raised, var(--color-surface))", border: "1px solid var(--color-border)", boxShadow: "var(--shadow-lg)" }}>
          <b style={{ fontSize: "13.5px", color: "var(--color-text-primary)", marginRight: "auto" }}>{t(`Выбрано: ${chosen.length}`, `Tanlandi: ${chosen.length}`)}</b>
          <button type="button" className={barButton} style={{ fontSize: "13px", padding: "0 14px" }} onClick={() => setMoving("move")}>
            <CalendarClock size={15} /> {t("Перенести", "Ko'chirish")}
          </button>
          <button type="button" className={barButton} style={{ fontSize: "13px", padding: "0 14px" }} onClick={() => setMoving("give")}>
            <ArrowRightLeft size={15} /> {t("Передать", "Berish")}
          </button>
          <button type="button" className={barButton} style={{ fontSize: "13px", padding: "0 14px", color: "var(--color-danger-text)" }} disabled={remove.isPending} onClick={() => void askRemove()}>
            {remove.isPending ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />} {t("Снять", "Olib tashlash")}
          </button>
        </div>
      )}
    </div>
  );
}
