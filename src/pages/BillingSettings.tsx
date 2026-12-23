import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { Navigate, useSearchParams } from "react-router";
import { useEffect } from "react";
import { AlertTriangle, Check, CheckCircle2, ExternalLink, Loader2, Sparkles } from "lucide-react";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";
import { PageHead } from "@/components/PageHead";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { SkeletonBlock } from "@/components/billing/SkeletonBlock";
import { format } from "@/lib/business-time";
import { plural } from "@/lib/plural";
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

  const STATUS_STYLE: Record<string, { color: KpiColor; icon: typeof CheckCircle2 }> = {
    trialing:   { color: "blue",  icon: CheckCircle2  },
    active:     { color: "green", icon: CheckCircle2  },
    past_due:   { color: "red",   icon: AlertTriangle },
    canceled:   { color: "red",   icon: AlertTriangle },
    incomplete: { color: "amber", icon: AlertTriangle },
  };

  /*
    Незнакомое состояние подписки не выдаётся за отменённую.

    Здесь стояло `?? STATUS_CONFIG.canceled`. Платёжная система заводит новые
    состояния сама, без нашего участия, и подмена показала бы владельцу
    «Отменена» — то есть заставила бы его звонить и разбираться с тем, чего
    не было.
  */
  const style   = STATUS_STYLE[sub.status] ?? { color: "gray" as const, icon: AlertTriangle };

  const plans = [
    { key: "standard", name: t(PLANS.standard.nameRu, PLANS.standard.nameUz), price: formatSum(FIELD_PRICE_UZS), unit: t("сум/мес за полевого", "so'm/oy har bir dala xodimi"), main: true, features: STANDARD_FEATURES },
    ...(isLegacyPlan(sub.plan) && isGrandfathered(sub.plan, new Date())
      ? [{ key: sub.plan, name: PLANS[sub.plan].name, price: formatSum(LEGACY_PRICES_UZS[sub.plan]), unit: t("сум/мес", "so'm/oy"), main: false, features: [{ ru: `Прежний тариф — продление до ${formatDay(GRANDFATHER_UNTIL)}`, uz: `Avvalgi tarif — ${formatDay(GRANDFATHER_UNTIL)} gacha uzaytirish` }] as Label[] }]
      : []),
  ];

  return (
    <div className="page-stack bill-page">
      {head}
      <div className="bill-grid">
        {/* Что подключено сейчас */}
        <section className="section-card bill-was">
          <KpiIcon icon={style.icon} color={style.color} size={48} iconSize={23} />
          <div>
            <h2>{!sub.isTrialing && `${labelled(TENANT_PLAN_LABEL, sub.plan, lang)} — `}{labelled(SUBSCRIPTION_STATUS_LABEL, sub.status, lang)}</h2>
            {sub.isTrialing && sub.daysLeft !== null && (
              <p>
                {t(`Пробный период заканчивается через ${sub.daysLeft} ${plural(sub.daysLeft, "день", "дня", "дней")}`, `Sinov muddati tugashiga ${sub.daysLeft} kun qoldi`)}
                {sub.trialEndsAt && ` — ${format(new Date(sub.trialEndsAt), "dd.MM.yyyy")}`}
              </p>
            )}
            {sub.currentPeriodEnds && !sub.isTrialing && <p>{t("Следующее списание", "Keyingi to'lov")}: {format(new Date(sub.currentPeriodEnds), "dd.MM.yyyy")}</p>}
          </div>
          {!!sub.stripeSubscriptionId && (
            <button type="button" className="neo-btn" onClick={() => portal.mutate()} disabled={portal.isPending}>
              {portal.isPending ? <Loader2 size={16} className="animate-spin" /> : <ExternalLink size={16} />}
              {t("Управление", "Boshqarish")}
            </button>
          )}
        </section>

        {/* Тарифы */}
        {plans.map(plan => (
          <section key={plan.key} className="section-card bill-offer bill-half" data-lead={plan.main ? "" : undefined} data-testid={`card-plan-${plan.key}`}>
            <h3>{t("Тариф", "Tarif")} «{plan.name}»</h3>
            <p><b>{plan.price}</b> {plan.unit}</p>
            <ul>{plan.features.map(f => <li key={f.ru}><Check size={15} />{f[lang]}</li>)}</ul>
            {sub.plan === plan.key && sub.isActive ? (
              <p className="bill-mine"><CheckCircle2 size={17} />{t("Текущий тариф", "Joriy tarif")}</p>
            ) : (
              <button type="button" className={plan.main ? "neo-btn-primary" : "neo-btn"} disabled={checkout.isPending}
                onClick={() => checkout.mutate({ plan: plan.key as "standard" | "basic" | "pro" | "exclusive" })}>
                {checkout.isPending && <Loader2 size={16} className="animate-spin" />}
                {sub.isTrialing ? t("Подключить", "Ulash") : t("Перейти", "O'tish")}
              </button>
            )}
          </section>
        ))}

        {/* Что открыто на пробном */}
        {sub.isTrialing && (
          <section className="section-card bill-half">
            <div className="section-card-head">
              <div className="card-title">
                <KpiIcon icon={Sparkles} color="green" size={42} iconSize={20} />
                <div><h2>{t("Уже открыто в пробном периоде", "Sinov davrida ochiq")}</h2></div>
              </div>
            </div>
            <ul className="bill-list" data-long="">{STANDARD_FEATURES.map(f => <li key={f.ru}><Check size={17} />{f[lang]}</li>)}</ul>
          </section>
        )}
      </div>
    </div>
  );
}
