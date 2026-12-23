import { trpc } from "@/providers/trpc";
import { CheckCircle2 } from "lucide-react";
import { useLang } from "@/i18n";
import { PageHead } from "@/components/PageHead";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { usePlanRequest } from "@/components/billing/usePlanRequest";
import { HeroStatusCard } from "@/components/billing/HeroStatusCard";
import { UsageSection } from "@/components/billing/UsageSection";
import { FieldPlanCard } from "@/components/billing/FieldPlanCard";
import { GrandfatherNotice } from "@/components/billing/GrandfatherNotice";
import { PaymentMethodsCard } from "@/components/billing/PaymentMethodsCard";
import { ExtraLimitsCard } from "@/components/billing/ExtraLimitsCard";
import { SkeletonBlock } from "@/components/billing/SkeletonBlock";

/**
 * Подписка.
 *
 * ── 05.10.2026: цена за полевого сотрудника ──────────────────────────────────
 *
 * Выбирать из трёх тарифов больше нечего: продаётся «Стандарт» — 119 000 сум
 * за агента, курьера или мерчендайзера в месяц, офис бесплатно, пределов нет
 * (contracts/pricing.ts). Экран отвечает на два вопроса директора: сколько
 * людей у меня в поле и сколько это стоит в месяц и за год.
 *
 * Прежний тариф (Basic / Pro / Exclusive) до GRANDFATHER_UNTIL живёт как
 * жил: сверху — сколько ещё по прежней цене и во что он превратится, его
 * пределы и надбавка остаются на месте. Перейти на «Стандарт» раньше — можно.
 *
 * ── Что было раньше ─────────────────────────────────────────────────────────
 *
 * Раздел жил по своей системе оформления (designTokens.ts) с тенями на
 * ступень мимо и цветами светлой палитры числами; сервер отдавал дату
 * окончания и цену, а экран их выбрасывал. Это остаётся исправленным:
 * HeroStatusCard показывает и дату, и сумму.
 */
export default function BillingPage() {
  const { data: billing, isLoading, isLoadingError, refetch } = trpc.billing.status.useQuery();
  const { lang } = useLang();
  const { request: upgrade, sent } = usePlanRequest();

  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  // Раньше на обрыве связи экран был просто пустым: ни тарифа, ни кнопки оплатить.
  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;

  const head = <PageHead quiet title={t("Подписка и тарифы", "Obuna va tariflar")} subtitle={t("Платите только за тех, кто в поле", "Faqat dalada ishlaydiganlar uchun to'laysiz")} />;
  if (isLoading || !billing) {
    return <div className="page-stack bill-page">{head}<SkeletonBlock height={140} /><SkeletonBlock height={380} /></div>;
  }

  const grandfathered = billing.pricing.model === "legacy";
  const legacy = billing.plans.find(p => p.legacy);
  /*
    У кончившегося пробного дата конца — своя, а не оплаченного срока: её тут
    не было, и директор не видел, когда именно закрылся доступ. Нет даты вовсе —
    подписка бессрочная, как её и понимает калитка: «истекла» — неправда.
  */
  const endsAt = billing.trialActive || billing.plan === "trial" ? billing.trialEndsAt : billing.planExpiresAt;

  return (
    <div className="page-stack bill-page">
      {head}
      <div className="bill-grid">
        <HeroStatusCard
          daysLeft={billing.daysLeft}
          isExpired={!!billing.isExpired && !!endsAt}
          trialActive={!!billing.trialActive}
          planName={lang === "uz" ? billing.planNameUz : billing.planNameRu}
          price={billing.trialActive ? 0 : billing.price || billing.pricing.nextMonthly}
          extraMonthly={billing.extra.priceMonthly}
          endsAt={endsAt}
          lang={lang}
          t={t}
        />

        {sent && <p className="notice" data-tone="success" role="status" data-testid="plan-request-sent"><CheckCircle2 size={18} /><span>{sent}</span></p>}

        {grandfathered && legacy && (
          <GrandfatherNotice
            planName={legacy.name}
            pricing={billing.pricing}
            isPending={upgrade.isPending}
            onRenew={() => upgrade.mutate({ plan: legacy.key as "basic" | "pro" | "exclusive", period: "month" })}
            t={t}
          />
        )}

        <FieldPlanCard
          fieldUsers={billing.fieldUsers}
          byRole={billing.fieldByRole}
          mode={grandfathered ? "switch" : billing.effectivePlan === "standard" ? "renew" : "connect"}
          isPending={upgrade.isPending}
          onRequest={period => upgrade.mutate({ plan: "standard", period })}
          t={t}
        />

        {/*
          Пределы и надбавка — только у прежнего тарифа, пока он действует: у
          «Стандарта» и пробного пределов нет, полосы «13 / ∞» ничего не говорят.
        */}
        {grandfathered && (
          <>
            <UsageSection usage={billing.usage} limits={billing.limits} extra={billing.extra} t={t} />
            <ExtraLimitsCard t={t} />
          </>
        )}

        <PaymentMethodsCard t={t} />
      </div>
    </div>
  );
}
