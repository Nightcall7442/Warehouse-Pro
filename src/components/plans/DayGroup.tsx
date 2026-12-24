import { useState, type CSSProperties, type ReactNode } from "react";
import { ArrowRightLeft, CalendarClock, CheckCircle2, ChevronDown, Clock, ImageOff, Loader2, RotateCcw, Trash2 } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../api/router";
import { noOrderReasonText, type NoOrderReason } from "@contracts/no-order-reason";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { bizToday, format } from "@/lib/business-time";
import { plural } from "@/lib/plural";
import { useConfirm } from "@/components/ConfirmDialog";
import { useCurrency } from "@/hooks/useCurrency";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { planStatus } from "@/components/phone/tones";
import type { Lang } from "@/i18n";
import { MoveVisitsWindow } from "./MoveVisitsWindow";

export type DayPlan = inferRouterOutputs<AppRouter>["agent"]["getPlans"][number];

const NOTHING: ReadonlySet<number> = new Set<number>();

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
  lang: Lang;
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

  const total = plans.length;
  const visited = plans.filter(p => p.status === "visited").length;
  const progress = total > 0 ? Math.round((visited / total) * 100) : 0;
  const done = total > 0 && visited === total;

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

  return (
    <section className="section-card day-group" data-testid={`day-group-${agentId}`}>
      {dialog}
      {moving && (
        <MoveVisitsWindow lang={lang} onClose={() => setMoving(null)} onDone={() => setPicked(NOTHING)}
          target={{ kind: moving, from: { id: agentId, name: agentName }, planIds: chosenIds, day }} />
      )}

      <div className="section-card-head">
        <div className="card-title" style={{ flex: "1 1 200px" }}>
          <span className="row-letter" data-tone={done ? "success" : undefined} aria-hidden>{(agentName || "—")[0].toUpperCase()}</span>
          <div className="min-w-0" style={{ flex: 1 }}>
            <h2>{agentName}</h2>
            <p>{t(`Посещено ${visited} из ${total}`, `${total} tadan ${visited} tasiga borildi`)} · {progress}%</p>
          </div>
        </div>
        {/*
          Отметки в списке ниже говорят, что агент СКАЗАЛ. Разбор дня говорит,
          где он был: во сколько подъехал, сколько простоял, сколько намотал
          между точками и какие отметки ничем не подтверждены.
        */}
        <button type="button" onClick={onGeo} aria-expanded={geoOpen} className="tool-btn tool-btn-wide geo-toggle">
          {geoOpen ? t("Свернуть день", "Kunni yopish") : t("Как прошёл день", "Kun qanday o'tdi")}
          <ChevronDown size={16} style={geoOpen ? { transform: "rotate(180deg)" } : undefined} />
        </button>
      </div>
      <div className="meter meter-edge" aria-hidden><span style={{ width: `${progress}%`, background: done ? "var(--color-success)" : "var(--color-primary)" }} /></div>

      {children && <div className="geo-day">{children}</div>}

      {open.length > 1 && (
        <label className="visit-all">
          <input type="checkbox" checked={chosen.length === open.length}
            ref={el => { if (el) el.indeterminate = chosen.length > 0 && chosen.length < open.length; }}
            onChange={() => setPicked(chosen.length === open.length ? NOTHING : new Set(open.map(p => p.id)))} />
          {t("Выбрать все незакрытые — перенести, передать или снять", "Yopilmaganlarning hammasini tanlash — ko'chirish, berish yoki olib tashlash")}
        </label>
      )}

      <div className="visit-list">
        {plans.map(plan => {
          // Неизвестное состояние не притворяется запланированным: словарь отдаёт его как есть.
          const status = planStatus(plan.status, lang);
          const noOrder = plan.status === "visited" && !plan.hasOrder && plan.noOrderReason
            ? noOrderReasonText(plan.noOrderReason as NoOrderReason, plan.noOrderNote, lang).toLowerCase()
            : null;
          const debt = Number(plan.shopDebt ?? 0);
          // Время визита — рядом с отметкой, а не только в выгрузке. «Посещён» без
          // часа не отличает утренний обход от отметки задним числом вечером.
          const under = [
            plan.shopCity,
            plan.visitedAt && format(new Date(plan.visitedAt), "HH:mm"),
            noOrder && t(`без заказа: ${noOrder}`, `buyurtmasiz: ${noOrder}`),
          ].filter(Boolean).join(" · ");
          return (
            <div key={plan.id} className="visit-row">
              {open.includes(plan) && (
                <label className="visit-pick">
                  <input type="checkbox" checked={picked.has(plan.id)} onChange={() => toggle(plan.id)}
                    aria-label={t(`Выбрать: ${plan.shopName ?? "—"}`, `Tanlash: ${plan.shopName ?? "—"}`)} />
                </label>
              )}
              <div className="visit-row-main">
                <b>{plan.shopName ?? "—"}</b>
                <small>
                  {under}
                  {/* Без точки: строка на телефоне рвётся перед долгом, и точка повисала на конце. */}
                  {debt > 0 && <>{under && "\u2002"}<span className="visit-row-debt">{t("долг", "qarz")} {fmt(debt)}</span></>}
                </small>
              </div>
              {/*
                Фотоотчёт агента. Снимок хранился с самого начала, проходил
                фрод-проверку — и не показывался нигде: доказательство, на
                которое нельзя посмотреть, доказательством не является.
                Открывается отдельной вкладкой: витрину удобнее разглядывать во
                весь экран, а не в миниатюре.
              */}
              {plan.photoUrl && (
                <a href={plan.photoUrl} target="_blank" rel="noreferrer" className="visit-photo"
                  title={t("Открыть фотоотчёт", "Foto hisobotni ochish")} aria-label={t("Открыть фотоотчёт", "Foto hisobotni ochish")}>
                  <PhotoOrIcon src={plan.photoUrl} alt={t("Фотоотчёт о визите", "Tashrif foto hisoboti")}
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    fallback={<ImageOff size={18} style={{ color: "var(--color-text-tertiary)" }} />} />
                </a>
              )}
              <span className="state-pill" style={{ "--pill": status.text } as CSSProperties}>{status.label}</span>
              {plan.status === "skipped" && day >= bizToday() && (
                <div className="visit-row-actions" data-one="">
                  <button type="button" onClick={() => updatePlan.mutate({ planId: plan.id, status: "planned" })} disabled={updatePlan.isPending} className="row-btn row-btn-tall">
                    <RotateCcw size={16} /> {t("Вернуть в план", "Rejaga qaytarish")}
                  </button>
                </div>
              )}
              {plan.status === "planned" && (
                <div className="visit-row-actions">
                  <button type="button" onClick={() => updatePlan.mutate({ planId: plan.id, status: "visited" })} disabled={updatePlan.isPending}
                    title={t("Отметить магазин посещённым", "Do'konni tashrif buyurilgan deb belgilash")} className="row-btn row-btn-main row-btn-tall">
                    <CheckCircle2 size={16} /> {t("Посещён", "Tashrif")}
                  </button>
                  <button type="button" onClick={() => updatePlan.mutate({ planId: plan.id, status: "skipped" })} disabled={updatePlan.isPending}
                    title={t("Отметить визит пропущенным", "Tashrifni o'tkazib yuborilgan deb belgilash")} className="row-btn row-btn-tall">
                    <Clock size={16} /> {t("Пропущен", "O'tkazildi")}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {chosen.length > 0 && (
        <div role="group" aria-label={t("Выбранные визиты", "Tanlangan tashriflar")} className="select-bar visit-bar">
          <b>{t(`Выбрано: ${chosen.length}`, `Tanlandi: ${chosen.length}`)}</b>
          <div className="visit-bar-actions">
            <button type="button" className="row-btn row-btn-tall" onClick={() => setMoving("move")}><CalendarClock size={16} /> {t("Перенести", "Ko'chirish")}</button>
            <button type="button" className="row-btn row-btn-tall" onClick={() => setMoving("give")}><ArrowRightLeft size={16} /> {t("Передать", "Berish")}</button>
            <button type="button" className="row-btn row-btn-tall row-btn-no" disabled={remove.isPending} onClick={() => void askRemove()}>
              {remove.isPending ? <Loader2 size={16} className="animate-spin" /> : <Trash2 size={16} />} {t("Снять", "Olib tashlash")}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
