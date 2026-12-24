import { useMemo, useState } from "react";
import { format } from "@/lib/business-time";
import { Wallet, CheckCircle2, TriangleAlert, Landmark, Banknote, CreditCard, Loader2, Undo2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCan } from "@/hooks/useCan";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/hooks/useCurrency";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { notify } from "@/lib/toast";
import { SumInput } from "@/components/ui/SumInput";
import { SectionNotice } from "@/components/SectionNotice";
import { KpiIcon } from "@/components/KpiIcon";
import { PremiumSelect } from "@/components/PremiumSelect";
import { PAYMENT } from "@/components/orders/theme-tokens";
import { errorText } from "@/lib/error-text";

/*
  ДЕНЬГИ ПО ЗАКАЗУ — расчёт вместо кассы (services/order-close.ts).

  Доставленный заказ ждёт расчёта, пока офис не примет по нему деньги.
  Блок отвечает на три вопроса оператора: сколько заявил курьер и держит на
  руках, сколько уже в офисе или на счёте, сколько магазин ещё должен. И
  даёт одно действие — «Закрыть расчёт»: оператор вводит, сколько наличных
  получил (по умолчанию — сколько заявлено), при нужде дописывает карту или
  перевод, а остаток либо ноль, либо явно остаётся долгом магазина.

  Меньше заявленного — недостача курьера, показывается до нажатия, чтобы
  человек видел, что именно он сейчас запишет.
*/

type Method = "cash" | "card" | "transfer";
const METHOD_ICON: Record<string, typeof Banknote> = { cash: Banknote, card: CreditCard, transfer: Landmark };
const clean = (n: number) => (Math.round(n * 100) / 100).toLocaleString("ru-RU", { maximumFractionDigits: 2 });

type Tone = "success" | "warning" | "danger" | "quiet";
const Row = ({ label, value, tone, strong }: { label: string; value: string; tone?: Tone; strong?: boolean }) => (
  <p data-total={strong ? "" : undefined}><span>{label}</span><b data-tone={tone}>{value}</b></p>
);

export function MoneyBlock({ orderId, status, courierName }: { orderId: number; status: string; courierName?: string | null }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { symbol } = useCurrency();
  const { user } = useAuth();
  const can = useCan();
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const isOffice = user?.role === "ceo" || user?.role === "operator";
  const canClose = isOffice && can("payments.accept");

  const q = trpc.order.money.useQuery({ orderId }, { enabled: orderId > 0 });
  const m = q.data;

  // Пусто — поле не трогали: показывается заявленное. Обычная сдача совпадает
  // с ним, и оператору остаётся нажать одну кнопку.
  const [cashInput, setCashInput] = useState<string | null>(null);
  const [extraMethod, setExtraMethod] = useState<Method>("card");
  const [extra, setExtra] = useState("");
  const [acceptDebt, setAcceptDebt] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [note, setNote] = useState("");
  const cash = cashInput ?? (m && m.claimed > 0 ? String(m.claimed) : "");

  /*
    Расчёт двигает не только этот заказ: долг магазина, «Контроль», деньги на
    руках у курьера, «По агентам», отчёты. Обновлялись четыре запроса заказов,
    и рядом ещё полминуты стояли прежние долг и «Ждут расчёта». После отказа —
    тоже: ответ мог потеряться уже после записи.
  */
  const onError = (e: unknown) => { notify.error(errorText(e)); invalidateOrderCaches(); };
  const close = trpc.order.close.useMutation({
    onSuccess: r => {
      invalidateOrderCaches();
      notify.success(r.shortage > 0
        ? t(`Расчёт закрыт. Недостача ${clean(r.shortage)} ${symbol} — на курьере`, `Hisob-kitob yopildi. Kamomad ${clean(r.shortage)} ${symbol} — kuryerda`)
        : r.remainder > 0 ? t(`Расчёт закрыт. Долг магазина ${clean(r.remainder)} ${symbol}`, `Hisob-kitob yopildi. Do'kon qarzi ${clean(r.remainder)} ${symbol}`)
        : t("Расчёт закрыт — оплачено полностью", "Hisob-kitob yopildi — to'liq to'langan"));
    },
    onError,
  });
  const acceptExcess = trpc.order.acceptExcess.useMutation({
    onSuccess: r => { invalidateOrderCaches(); notify.success(t(`Излишек ${clean(r.amount)} ${symbol} принят`, `Ortiqcha ${clean(r.amount)} ${symbol} qabul qilindi`)); },
    onError,
  });
  const confirmBank = trpc.order.confirmBank.useMutation({
    onSuccess: () => { invalidateOrderCaches(); notify.success(t("Отмечено: пришло на счёт", "Belgilandi: hisobga keldi")); },
    onError,
  });

  // Предпросмотр того, что запишет «Закрыть расчёт» — та же арифметика, что на сервере (closeMath).
  const preview = useMemo(() => {
    if (!m) return null;
    const got = Number(cash || 0), add = Number(extra || 0);
    const shortage = Math.max(0, m.claimed - got);
    const added = Math.max(0, got - m.claimed) + add;
    const owed = Math.max(0, m.total - m.returned);
    const over = added > 0 && m.paid + added > owed + 0.005;
    const remainder = Math.max(0, owed - m.paid - added);
    return { shortage, added, over, remainder, valid: Number.isFinite(got) && got >= 0 && Number.isFinite(add) && add >= 0 && !over && (remainder <= 0.005 || acceptDebt) };
  }, [m, cash, extra, acceptDebt]);

  if (q.isError) return <div className="section-card section-card-body"><SectionNotice kind="error" message={t("Не удалось загрузить деньги по заказу", "Buyurtma pullarini yuklab bo'lmadi")} onRetry={() => q.refetch()} /></div>;
  if (!m) return <div className="section-card" style={{ padding: 20 }}><div className="h-24 bg-surface-light animate-pulse rounded" /></div>;

  const money = (n: number) => `${clean(n)} ${symbol}`;
  const stateTone: Tone | undefined = m.closedAt ? "success" : m.awaiting ? "warning" : undefined;
  const stateText = m.closedAt
    ? `${t("Рассчитан", "Hisoblangan")} ${format(new Date(m.closedAt), "dd.MM HH:mm")}${m.closedByName ? ` · ${m.closedByName}` : ""}`
    : m.awaiting ? t("Ждёт расчёта", "Hisob-kitob kutmoqda") : status === "delivered" ? "" : t("После доставки", "Yetkazilgandan keyin");

  return (
    <section className="section-card" data-testid="order-money">
      <div className="section-card-head">
        <div className="card-title"><KpiIcon icon={Wallet} color="green" size={38} />
          <div>
            <h2>{t("Деньги", "Pul")}</h2>
            {stateText && <p data-tone={stateTone} data-testid="order-money-state">{stateText}</p>}
          </div>
        </div>
      </div>

      <div className="section-card-body">
        <div className="sums">
          <Row label={t("Итого по заказу", "Buyurtma jami")} value={money(m.total)} strong />
          {m.returned > 0 && <Row label={t("Возвращено товаром", "Mahsulot qaytarilgan")} value={`−${money(m.returned)}`} tone="quiet" />}
          <Row label={t("Получено", "Olindi")} value={money(m.received)} tone={m.received > 0 ? "success" : "quiet"} />
          {m.claimed > 0 && <Row label={`${t("На руках", "Qo'lda")}${m.holders.length ? ` · ${m.holders.map(h => h.name).join(", ")}` : ""}`} value={money(m.claimed)} tone="warning" />}
          {m.inTransit > 0 && <Row label={t("Безнал в пути", "Naqdsiz yo'lda")} value={money(m.inTransit)} tone="quiet" />}
          <Row label={m.closedAt ? t("Долг магазина", "Do'kon qarzi") : t("Остаток", "Qoldiq")} value={money(m.remainder)} tone={m.remainder > 0 ? "danger" : "quiet"} />
        </div>
        {m.excessPending > 0 && m.closedAt && canClose && (
          <div className="notice" data-tone="warning" data-testid="order-excess-pending">
            <p>{t("Излишек сверх заказа на руках", "Buyurtmadan ortiqcha pul qo'lda")} · <b>{money(m.excessPending)}</b></p>
            <button type="button" className="row-btn row-btn-main" disabled={acceptExcess.isPending} onClick={() => acceptExcess.mutate({ orderId })} data-testid="accept-excess">
              {t("Принять", "Qabul qilish")}
            </button>
          </div>
        )}
        {m.shortage && (
          <div className="notice" data-tone="danger" data-testid="order-shortage">
            <TriangleAlert size={17} />
            <p><b>{t("Недостача", "Kamomad")} {money(m.shortage.amount)}</b>{m.shortage.userName ? ` · ${m.shortage.userName}` : ""}{m.shortage.note ? ` · ${m.shortage.note}` : ""}</p>
          </div>
        )}
      </div>

      {m.payments.length > 0 && (
        <div className="line-list">
          {m.payments.map(p => {
            const Icon = METHOD_ICON[p.method ?? "cash"] ?? Banknote;
            const reversal = p.reversalOf != null || p.status === "reversed";
            const pm = PAYMENT[p.method ?? "cash"];
            const state = p.excess && !reversal ? `${t("излишек", "ortiqcha")} · ${p.settled ? t("получено", "olindi") : t("на руках", "qo'lda")}` : reversal ? t("сторно", "storno") : p.settled ? t("получено", "olindi") : p.method === "cash" ? t("на руках", "qo'lda") : t("в пути", "yo'lda");
            const canConfirm = canClose && !reversal && !p.settled && p.method !== "cash" && p.type === "payment";
            return (
              <div key={p.id} className="line-row" data-off={reversal || undefined} data-testid={`order-payment-${p.id}`}>
                {reversal ? <Undo2 size={17} /> : <Icon size={17} style={{ color: pm?.color }} />}
                <span><b>{pm ? (lang === "uz" ? pm.uz : pm.ru) : p.method}</b><small>{format(new Date(p.createdAt), "dd.MM HH:mm")}{p.createdByName ? ` · ${p.createdByName}` : ""}</small></span>
                <strong>{clean(p.amount)}<small data-tone={reversal ? undefined : p.settled ? "success" : "warning"}>{state}</small></strong>
                {canConfirm && (
                  <button type="button" className="row-btn row-btn-main" disabled={confirmBank.isPending} onClick={() => confirmBank.mutate({ ids: [p.id] })} data-testid={`bank-confirm-${p.id}`}>
                    {t("Пришло", "Keldi")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {m.awaiting && canClose && preview && (
        <div className="section-card-body money-close" data-testid="order-close-form">
          <h3>{t("Принять деньги", "Pulni qabul qilish")}{courierName ? ` · ${courierName}` : ""}</h3>
          <div className="doc-fields">
            <label className="field" data-wide="">
              <span>{t("Получено наличными", "Naqd olindi")}</span>
              <SumInput className="neo-input" value={cash} onValueChange={setCashInput} data-testid="close-cash" />
              {m.claimed > 0 && <small>{t("Заявлено", "E'lon qilingan")}: {money(m.claimed)}</small>}
            </label>
            <label className="field">
              <span>{t("Ещё принято", "Yana qabul qilindi")}</span>
              <PremiumSelect value={extraMethod} onChange={v => setExtraMethod(v as Method)} width="100%" aria-label={t("Чем ещё принято", "Yana qanday qabul qilindi")}
                options={(["card", "transfer", "cash"] as Method[]).map(k => ({ value: k, label: lang === "uz" ? PAYMENT[k].uz : PAYMENT[k].ru }))} />
            </label>
            <label className="field">
              <span>{t("Сумма", "Summa")}</span>
              <SumInput className="neo-input" value={extra} onValueChange={setExtra} placeholder="0" data-testid="close-extra" />
            </label>
          </div>

          {preview.shortage > 0 && (
            <div className="notice" data-tone="danger" data-testid="close-shortage">
              <TriangleAlert size={17} />
              <p><b>{t("Недостача", "Kamomad")} {money(preview.shortage)}</b> — {t("останется на курьере и уйдёт в удержание", "kuryerda qoladi va ushlab qolinadi")}</p>
            </div>
          )}
          {preview.over && <div className="notice" data-tone="danger"><TriangleAlert size={17} /><p>{t("Принято больше суммы заказа", "Buyurtma summasidan ko'p qabul qilindi")}</p></div>}
          {preview.remainder > 0.005 && !preview.over && (
            <div className="notice" data-tone="warning">
              <div>
                <label className="check-line">
                  <input type="checkbox" checked={acceptDebt} onChange={e => setAcceptDebt(e.target.checked)} data-testid="close-accept-debt" />
                  <span>{t("Остаток", "Qoldiq")} <b>{money(preview.remainder)}</b> — {t("в долг магазину", "do'kon qarziga")}</span>
                </label>
                {acceptDebt && (
                  <label className="field">
                    <span>{t("Вернёт до", "Qaytarish muddati")}</span>
                    <input type="date" className="neo-input" value={dueDate} onChange={e => setDueDate(e.target.value)} data-testid="close-due" />
                  </label>
                )}
              </div>
            </div>
          )}
          {preview.shortage > 0 && (
            <input className="neo-input" value={note} onChange={e => setNote(e.target.value.slice(0, 300))} placeholder={t("Заметка к недостаче", "Kamomad izohi")} data-testid="close-note" />
          )}
          <button type="button" className="neo-btn-primary tap w-full" disabled={!preview.valid || close.isPending} data-testid="close-order"
            onClick={() => close.mutate({
              orderId, cashReceived: Number(cash || 0),
              extra: Number(extra || 0) > 0 ? [{ method: extraMethod, amount: Number(extra) }] : undefined,
              acceptDebt: acceptDebt || undefined, debtDueDate: acceptDebt && dueDate ? dueDate : undefined, note: note.trim() || undefined,
            })}>
            {close.isPending ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} {t("Закрыть расчёт", "Hisob-kitobni yopish")}
          </button>
        </div>
      )}
      {m.awaiting && !canClose && (
        <p className="line-empty">{t("Расчёт закрывает офис, когда примет деньги.", "Hisob-kitobni ofis pulni qabul qilganda yopadi.")}</p>
      )}
    </section>
  );
}
