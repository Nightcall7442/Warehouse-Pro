import { useAuth } from "@/hooks/useAuth";
import { CheckCircle2, Lock, LogOut } from "lucide-react";
import { useLang, useTranslate } from "@/i18n";
import { trpc } from "@/providers/trpc";
import { KpiIcon } from "@/components/KpiIcon";
import { FieldPlanCard } from "@/components/billing/FieldPlanCard";
import { GrandfatherNotice } from "@/components/billing/GrandfatherNotice";
import { usePlanRequest } from "@/components/billing/usePlanRequest";

/**
 * Подписка кончилась — продлить можно прямо здесь.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Кнопка вела на /settings/billing, внутрь общего Layout. Тот сразу
 * спрашивает уведомления, поддержку и «Справку» — а эти ручки закрыты
 * подпиской (api/middleware.ts), и отказ возвращал обратно сюда. Круг: ни
 * тарифов, ни кнопки заявки. Организация, которая хотела заплатить, не могла.
 *
 * ── Как теперь ──────────────────────────────────────────────────────────────
 *
 * Тарифы и заявка — на этом же экране, вне Layout, и зовут только billing.*:
 * эти ручки открыты при истёкшей подписке. Уходить отсюда некуда и не нужно.
 * Заявку подаёт директор (billing.requestUpgrade — только ему); остальным
 * сказано, к кому идти.
 */
export default function SubscriptionBlocked() {
  const { user, logout } = useAuth();
  const { t: tk } = useLang();
  const t = useTranslate();
  const isCeo = user?.role === "ceo";
  const { data: billing } = trpc.billing.status.useQuery(undefined, { enabled: isCeo });
  const { request, sent } = usePlanRequest();
  const legacy = billing?.plans.find(p => p.legacy);

  return (
    <div className="blocked">
      <div className="bill-page" data-alone={!billing || undefined}>
        <div className="bill-grid">
          <section className="section-card blocked-card">
            <KpiIcon icon={Lock} color="red" size={60} iconSize={27} />
            <h1>{tk("auth.subscriptionBlocked.title")}</h1>
            <p>{tk("auth.subscriptionBlocked.hint")}</p>
            <p>
              {isCeo
                ? t("Оставьте заявку ниже — оператор свяжется с вами и включит подписку.", "Quyida so'rov qoldiring — operator siz bilan bog'lanib, obunani yoqadi.")
                : t("Продлить подписку может руководитель организации.", "Obunani tashkilot rahbari uzaytira oladi.")}
            </p>
            {sent && <p className="notice" data-tone="success" role="status" data-testid="plan-request-sent"><CheckCircle2 size={18} /><span>{sent}</span></p>}
            <button type="button" className="neo-btn" onClick={() => logout()}><LogOut size={16} />{tk("auth.subscriptionBlocked.logout")}</button>
          </section>

          {/*
            Продлить прямо здесь: «Стандарт» за полевых, а прежнему тарифу — ещё
            и продление по прежней цене, пока он действует (contracts/pricing.ts).
          */}
          {billing?.pricing.model === "legacy" && legacy && (
            <GrandfatherNotice
              planName={legacy.name}
              pricing={billing.pricing}
              isPending={request.isPending}
              onRenew={() => request.mutate({ plan: legacy.key as "basic" | "pro" | "exclusive", period: "month" })}
              t={t}
            />
          )}
          {billing && (
            <FieldPlanCard
              fieldUsers={billing.fieldUsers}
              byRole={billing.fieldByRole}
              mode={billing.pricing.model === "legacy" ? "switch" : billing.effectivePlan === "standard" ? "renew" : "connect"}
              isPending={request.isPending}
              onRequest={period => request.mutate({ plan: "standard", period })}
              t={t}
              compact
            />
          )}
        </div>
      </div>
    </div>
  );
}
