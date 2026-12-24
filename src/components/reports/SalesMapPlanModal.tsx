import { useState } from "react";
import { addDays } from "date-fns";
import { bizNow, bizToday, format } from "@/lib/business-time";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { PremiumSelect } from "@/components/PremiumSelect";
import { AppModal, modalFieldLabel } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { visitorOptions } from "@/components/plans/visitors";
import type { PlanTarget } from "./sales-map-text";

/** Поставить в план до стольких магазинов за раз — потолок agent.createPlans. */
const PLAN_MAX = 500;

export function SalesMapPlanModal({ target, onClose, t }: { target: PlanTarget; onClose: () => void; t: (ru: string, uz: string) => string }) {
  const utils = trpc.useUtils();
  const { data: agents } = trpc.agent.listVisitors.useQuery();
  const [agentId, setAgentId] = useState(target.agentId != null ? String(target.agentId) : "");
  const [day, setDay] = useState(() => format(addDays(bizNow(), 1), "yyyy-MM-dd"));
  const [withIdle, setWithIdle] = useState(target.silentIds.length === 0);
  const ids = [...target.silentIds, ...(withIdle ? target.idleIds : [])];
  const send = ids.slice(0, PLAN_MAX);
  const m = trpc.agent.createPlans.useMutation({
    onSuccess: res => {
      void utils.agent.getPlans.invalidate();
      void utils.schedule.monthOverview.invalidate();
      notify.success([
        t(`Визиты поставлены: ${res.created}`, `Tashriflar qo'yildi: ${res.created}`),
        res.skipped > 0 && t(`уже стояли в плане: ${res.skipped}`, `rejada bor edi: ${res.skipped}`),
        res.closed > 0 && t(`магазины в архиве: ${res.closed}`, `arxivdagi do'konlar: ${res.closed}`),
      ].filter(Boolean).join(", "));
      onClose();
    },
    onError: e => notify.error(errorText(e)),
  });
  const agentOptions = [
    { value: "", label: t("Выберите сотрудника", "Xodimni tanlang") },
    ...visitorOptions(agents, t("ru", "uz")),
  ];
  return (
    <AppModal open onClose={onClose} title={t("Поставить визиты", "Tashrif rejalashtirish")} subtitle={target.title} maxWidth={480}
      footer={<ModalFoot onCancel={onClose} testId="sales-map-plan-save" busy={m.isPending} disabled={!agentId || send.length === 0 || !day}
        label={t(`Поставить визиты: ${send.length}`, `Tashriflarni qo'yish: ${send.length}`)}
        onSubmit={() => m.mutate({ agentId: Number(agentId), shopIds: send, planDate: day, notes: t("Карта продаж: вернуть магазин", "Savdo xaritasi: do'konni qaytarish") })} />}>
      <div className="space-y-4">
        <div>
          <span className={modalFieldLabel}>{t("Сотрудник", "Xodim")}</span>
          <PremiumSelect value={agentId} onChange={setAgentId} options={agentOptions} aria-label={t("Сотрудник", "Xodim")} />
        </div>
        <label className="block">
          <span className={modalFieldLabel}>{t("День визита", "Tashrif kuni")}</span>
          <input type="date" className="neo-input w-full" value={day} min={bizToday()} onChange={e => setDay(e.target.value)} />
        </label>
        {target.silentIds.length > 0 && (
          <p style={{ fontSize: 14, color: "var(--color-text-primary)" }}>{t(`Перестали заказывать: ${target.silentIds.length}`, `Buyurtmani to'xtatganlar: ${target.silentIds.length}`)}</p>
        )}
        {target.idleIds.length > 0 && (
          <label className="tick-card" data-on={withIdle ? "" : undefined}>
            <input type="checkbox" checked={withIdle} onChange={e => setWithIdle(e.target.checked)} />
            {t(`И те, кто не заказывает: ${target.idleIds.length}`, `Buyurtma bermaydiganlar ham: ${target.idleIds.length}`)}
          </label>
        )}
        {ids.length > PLAN_MAX && (
          <p className="report-hint" style={{ color: "var(--color-warning-text)" }}>
            {t(`За раз — не больше ${PLAN_MAX}; поставятся первые ${PLAN_MAX}`, `Bir martada ${PLAN_MAX} tadan ko'p emas; birinchi ${PLAN_MAX} tasi qo'yiladi`)}
          </p>
        )}
        <p className="report-hint">{t("Уже стоящие у сотрудника на этот день пропускаются.", "Xodimda shu kunga bor tashriflar o'tkazib yuboriladi.")}</p>
      </div>
    </AppModal>
  );
}
