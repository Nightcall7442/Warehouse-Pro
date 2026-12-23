import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { Navigate, useSearchParams } from "react-router";
import { useEffect, type CSSProperties } from "react";
import {
  CheckCircle2, AlertTriangle, Check, Zap, ExternalLink, Loader2,
} from "lucide-react";
import { PageHead } from "@/components/PageHead";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { SkeletonBlock } from "@/components/billing/SkeletonBlock";
import { format } from "@/lib/business-time";
import { PLANS } from '../../contracts/constants';
import { FIELD_PRICE_UZS, GRANDFATHER_UNTIL, LEGACY_PRICES_UZS, formatDay, formatSum, isGrandfathered, isLegacyPlan } from '../../contracts/pricing';
import { labelled, SUBSCRIPTION_STATUS_LABEL, TENANT_PLAN_LABEL } from "@/lib/entity-labels";
import type { Label } from "@/lib/entity-labels";
import { useLang, useTranslate } from "@/i18n";
import { errorText } from "@/lib/error-text";

/*
  Карточный путь (Stripe, доллары) — те же тарифы, что на /billing.

  С 05.10.2026 продаётся один «Стандарт»: цена за полевого сотрудника, в
  Stripe — цена ЗА МЕСТО, количество ставит сервер (stripe-router). Прежний
  тариф показывается рядом, только пока он действует (GRANDFATHER_UNTIL), —
  чтобы его можно было продлить. Числа — из contracts/pricing.ts.
*/
const STANDARD_FEATURES: Label[] = [
  { ru: "Все функции включены", uz: "Barcha funksiyalar kiritilgan" },
  { ru: "Без ограничений по заказам, товарам и сотрудникам", uz: "Buyurtma, mahsulot va xodimlar cheklovsiz" },
  { ru: "Офис, склад, супервайзеры и директор — бесплатно", uz: "Ofis, ombor, supervayzer va direktor — bepul" },
];

export default function BillingSettings() {
  const { lang } = useLang();
  // useTranslate, а не своя стрелка: у неё постоянная личность, и её можно
  // держать в зависимостях эффекта, не перезапуская его на каждый рендер.
  const t = useTranslate();
  const [searchParams] = useSearchParams();
  const { data: sub, isLoading, isLoadingError, refetch } = trpc.stripe.getSubscription.useQuery();
  trpc.stripe.getPlans.useQuery();

  const checkout = trpc.stripe.createCheckoutSession.useMutation({
    onSuccess: (d) => { window.location.href = d.url; },
    onError:   (e) => notify.error(errorText(e)),
  });

  const portal = trpc.stripe.createBillingPortalSession.useMutation({
    onSuccess: (d) => { window.location.href = d.url; },
    onError:   (e) => notify.error(errorText(e)),
  });

  useEffect(() => {
    if (searchParams.get("success") === "1") {
      notify.success(t("Подписка подключена!", "Obuna ulandi!"));
      refetch();
    }
    if (searchParams.get("canceled") === "1") {
      notify.info(t("Оплата отменена.", "To'lov bekor qilindi."));
    }
  }, [searchParams, refetch, t]);

  const head = <PageHead quiet title={t("Подписка", "Obuna")} subtitle={t("Оплата картой", "Karta orqali to'lov")} />;
  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;
  if (isLoading || !sub) return <div className="page-stack bill-page">{head}<SkeletonBlock height={128} /><SkeletonBlock height={300} /></div>;
  /*
    Этот экран — оплата картой через Stripe (доллары). Он есть, только если
    Stripe правда настроен; иначе каждая «Подключить» здесь отвечала «STRIPE_
    SECRET_KEY is not configured». Тарифы в сумах и заявка живут на /billing —
    туда и уводим того, кто пришёл по старой ссылке или закладке.
  */
  if (!sub.stripeReady) return <Navigate to="/billing" replace />;

  const STATUS_STYLE: Record<string, { color: string; icon: typeof CheckCircle2 }> = {
    trialing:   { color: "var(--color-info-text)",    icon: CheckCircle2  },
    active:     { color: "var(--color-success-text)", icon: CheckCircle2  },
    past_due:   { color: "var(--color-danger-text)",  icon: AlertTriangle },
    canceled:   { color: "var(--color-danger-text)",  icon: AlertTriangle },
    incomplete: { color: "var(--color-warning-text)", icon: AlertTriangle },
  };

  /*
    Незнакомое состояние подписки не выдаётся за отменённую.

    Здесь стояло `?? STATUS_CONFIG.canceled`. Платёжная система заводит новые
    состояния сама, без нашего участия, и подмена показала бы владельцу
    «Отменена» — то есть заставила бы его звонить и разбираться с тем, чего
    не было.
  */
  const style   = STATUS_STYLE[sub.status] ?? { color: "var(--color-text-secondary)", icon: AlertTriangle };
  const cfg     = { ...style, label: labelled(SUBSCRIPTION_STATUS_LABEL, sub.status, lang) };
  const Icon    = cfg.icon;
  const hasStripe = !!sub.stripeSubscriptionId;

  const plans = [
    { key: "standard", name: t(PLANS.standard.nameRu, PLANS.standard.nameUz), price: formatSum(FIELD_PRICE_UZS), unit: t("сум/мес за полевого", "so'm/oy har bir dala xodimi"), main: true, features: STANDARD_FEATURES },
    ...(isLegacyPlan(sub.plan) && isGrandfathered(sub.plan, new Date())
      ? [{ key: sub.plan, name: PLANS[sub.plan].name, price: formatSum(LEGACY_PRICES_UZS[sub.plan]), unit: t("сум/мес", "so'm/oy"), main: false, features: [{ ru: `Прежний тариф — продление до ${formatDay(GRANDFATHER_UNTIL)}`, uz: `Avvalgi tarif — ${formatDay(GRANDFATHER_UNTIL)} gacha uzaytirish` }] as Label[] }]
      : []),
  ];

  return (
    <div className="page-stack bill-page">
      {head}

      {/* Что подключено сейчас */}
      <section className="report-panel bill-now">
        <span className="icon-tile" style={{ "--tile": cfg.color } as CSSProperties} aria-hidden><Icon size={22} /></span>
        <div>
          <h2>{labelled(TENANT_PLAN_LABEL, sub.plan, lang)}<span className="state-pill" style={{ "--pill": sub.isActive ? "var(--color-success-text)" : "var(--color-danger-text)" } as CSSProperties}>{cfg.label}</span></h2>
          {sub.isTrialing && sub.daysLeft !== null && (
            <p>
              {t("Пробный период заканчивается через", "Sinov muddati tugashiga")} <b data-late={sub.daysLeft <= 3 || undefined}>{sub.daysLeft} {t("дн.", "kun")}</b>{t("", " qoldi")}
              {sub.trialEndsAt && ` (${format(new Date(sub.trialEndsAt), "dd.MM.yyyy")})`}
            </p>
          )}
          {sub.currentPeriodEnds && !sub.isTrialing && <p>{t("Следующее списание", "Keyingi to'lov")}: {format(new Date(sub.currentPeriodEnds), "dd.MM.yyyy")}</p>}
        </div>
        {hasStripe && (
          <button type="button" className="neo-btn" onClick={() => portal.mutate()} disabled={portal.isPending}>
            {portal.isPending ? <Loader2 size={16} className="animate-spin" /> : <ExternalLink size={16} />}
            {t("Управление", "Boshqarish")}
          </button>
        )}
      </section>

      {/* Тарифы */}
      <h2 className="kpi-box-label bill-title">{t("ТАРИФЫ", "TARIFLAR")}</h2>
      <div className="bill-cards">
        {plans.map(plan => (
          <section key={plan.key} className="report-panel">
            <h3>{plan.name}</h3>
            <p><b>{plan.price}</b> {plan.unit}</p>
            <ul>{plan.features.map(f => <li key={f.ru}><Check size={15} />{f[lang]}</li>)}</ul>
            {sub.plan === plan.key && sub.isActive ? (
              <span className="state-pill" data-plain="" data-ok=""><Check size={14} />{t("Текущий тариф", "Joriy tarif")}</span>
            ) : (
              <button type="button" className={plan.main ? "neo-btn-primary" : "neo-btn"} disabled={checkout.isPending}
                onClick={() => checkout.mutate({ plan: plan.key as "standard" | "basic" | "pro" | "exclusive" })}>
                {checkout.isPending ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} />}
                {sub.isTrialing ? t("Подключить", "Ulash") : t("Перейти", "O'tish")}
              </button>
            )}
          </section>
        ))}
      </div>

      {/* Что открыто на пробном */}
      {sub.isTrialing && (
        <section className="report-panel bill-cards">
          <h2 className="kpi-box-label bill-title">{t("В ПРОБНОМ ПЕРИОДЕ ДОСТУПНО", "SINOV DAVRIDA MAVJUD")}</h2>
          <ul>{STANDARD_FEATURES.map(f => <li key={f.ru}><Check size={15} />{f[lang]}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
