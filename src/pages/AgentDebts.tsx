import { useMemo, useState } from "react";
import { bizTime, format } from "@/lib/business-time";
import { dateLocale } from "@/lib/date-locale";
import { Banknote, CheckCircle2, Loader2, MapPin, Phone, Wallet } from "lucide-react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { notify } from "@/lib/toast";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { AppModal } from "@/components/ui/AppModal";
import { PageHead } from "@/components/PageHead";
import { SearchField } from "@/components/phone/kit";
import { plural } from "@/lib/plural";
import { errorText } from "@/lib/error-text";
import { parseSum } from "@/lib/decimal-input";

/**
 * «Мои долги» — то, что магазины должны по заказам этого агента.
 *
 * Долговый заказ — обещание магазина заплатить позже, и собирать его едет тот
 * же агент. Места, где он видел бы свой список, в приложении не было: долг
 * показывался сводной цифрой на «Дне» и полностью — в отчёте, куда агента не
 * пускают. Собрать деньги можно было только через карточку заказа, до которой
 * ещё надо было додуматься.
 *
 * Что здесь считается долгом — ровно то же, что в расчёте долга магазина
 * (api/services/agent-debts.ts берёт выражение из shop-debt.ts): иначе суммы у
 * агента и у офиса разошлись бы. Наличные, которые курьер взял, а касса ещё не
 * приняла, у офиса остаются долгом — здесь они названы отдельно, чтобы их не
 * спросили у магазина второй раз.
 *
 * Оплата записывается тем же путём, что и везде (order.recordPartialPayment):
 * он сам ограничивает агента его собственными заказами, не даёт принять больше
 * остатка и оставляет след — запись в журнале и уведомление офису.
 */

type Debt = {
  orderId: number;
  orderNumber: string;
  paymentMethod: string;
  status: string;
  createdAt: string | Date;
  shopId: number;
  shopName: string;
  shopPhone: string | null;
  shopAddress: string | null;
  total: string;
  returned: string;
  /** Взято наличными, касса ещё не приняла. */
  inHand: string;
  /** Осталось попросить у магазина. */
  remaining: string;
};

export default function AgentDebts() {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (r: string, u: string) => (lang === "uz" ? u : r);
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const phone = useIsMobile();

  const { data, isLoading, isLoadingError, refetch } = trpc.agent.myDebts.useQuery({ withCash: true });
  const debts = useMemo(() => (data ?? []) as Debt[], [data]);

  const total = useMemo(() => debts.reduce((s, d) => s + Number(d.remaining), 0), [debts]);
  const inHand = useMemo(() => debts.reduce((s, d) => s + Number(d.inHand), 0), [debts]);

  const [collecting, setCollecting] = useState<Debt | null>(null);
  const [search, setSearch] = useState("");
  const navigate = useNavigate();
  // Магазинов, а не строк: «шесть точек» — это шесть остановок за день.
  const shops = useMemo(() => new Set(debts.filter(d => Number(d.remaining) > 0).map(d => d.shopId)).size, [debts]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const found = q ? debts.filter(d => d.shopName.toLowerCase().includes(q) || d.orderNumber.toLowerCase().includes(q)) : debts;
    // Где деньги уже взяты, ехать не за чем — в конец списка.
    return [...found.filter(d => Number(d.remaining) > 0), ...found.filter(d => Number(d.remaining) <= 0)];
  }, [debts, search]);
  // Время открытия экрана — одно на все строки; при отрисовке часы не спрашиваем.
  const [now] = useState(() => Date.now());

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;

  /*
    Вид — «Мои долги» мобилки v8 (Warehouse-Pro-Mobile, app/debts.tsx): сумма
    и число точек, поиск, карточка долга с возрастом в днях и строкой звонка;
    нажатие открывает заказ. «Принять оплату» — своё у веба, остаётся.
  */
  const summary = isLoading
    ? t("Считаем…", "Hisoblanmoqda…")
    : t(`${fmt(total)} · ${shops} ${plural(shops, "магазин", "магазина", "магазинов")}`, `${fmt(total)} · ${shops} ta do'kon`);
  return (
    <div className="page-stack" style={{ gap: 14 }} data-testid="agent-debts">
      <PageHead quiet title={t("Мои долги", "Mening qarzlarim")} subtitle={phone ? undefined : summary} />
      {phone && <p style={{ fontSize: 14, fontWeight: 600, color: "var(--color-text-secondary)", margin: 0 }}>{summary}</p>}
      {inHand > 0 && (
        <p className="quiet-line" data-testid="debts-in-hand">
          {t(`Ещё ${fmt(inHand)} взято наличными, касса пока не приняла`, `Yana ${fmt(inHand)} naqd olingan, kassa hali qabul qilmagan`)}
        </p>
      )}

      {debts.length > 0 && (
        <div className="flex" style={{ maxWidth: 520 }}>
          <SearchField value={search} onChange={setSearch} placeholder={t("Магазин или номер заказа", "Do'kon yoki buyurtma raqami")} />
        </div>
      )}

      {isLoading && (
        <div className="place-grid">
          {[0, 1, 2].map(i => <div key={i} className="rounded-3xl h-[124px] animate-pulse" style={{ background: "var(--color-surface-light)" }} />)}
        </div>
      )}

      {!isLoading && shown.length === 0 && (
        <div className="empty-card">
          <CheckCircle2 size={38} color={search ? undefined : "var(--color-success-text)"} />
          <p>{search ? t("Ничего не нашлось", "Hech narsa topilmadi") : t("Долгов нет", "Qarz yo'q")}</p>
          <small>{search ? t("Попробуйте другое название", "Boshqa nom bilan urinib ko'ring") : t("По вашим заказам всё оплачено", "Buyurtmalaringiz bo'yicha hammasi to'langan")}</small>
        </div>
      )}

      <div className="place-grid">
        {shown.map(d => {
          const remaining = Number(d.remaining);
          const cash = Number(d.inHand);
          const returned = Number(d.returned);
          const created = bizTime(d.createdAt);
          // Сколько дней висит: «вчера отгрузили» и «забыли полгода назад» по сумме одинаковы.
          const days = Math.max(0, Math.floor((now - created.getTime()) / 86_400_000));
          return (
            <article key={d.orderId} className="place-card" data-testid="agent-debt-card">
              <button type="button" onClick={() => navigate(`/orders/${d.orderId}`)} className="place-top">
                <span className="place-main">
                  <span className="place-name">{d.shopName}</span>
                  <small>{d.orderNumber} · {format(created, "d MMMM", { locale: dateLocale(lang) })}{days > 0 ? t(` · ${days}\u00a0дн.`, ` · ${days}\u00a0kun`) : ""}</small>
                </span>
                <span className="place-sum" data-tone={remaining > 0 ? "danger" : undefined}>
                  {fmt(remaining > 0 ? remaining : cash)}
                  {/* Частично оплаченное отличается от неоплаченного: «внесли половину» — другой разговор в точке. */}
                  {remaining > 0 && remaining < Number(d.total) && <small>{t(`из ${fmt(Number(d.total))}`, `${fmt(Number(d.total))} dan`)}</small>}
                </span>
              </button>
              {(d.shopAddress || d.shopPhone) && (
                <div className="place-facts">
                  {d.shopAddress && <p><MapPin size={15} />{d.shopAddress}</p>}
                  {d.shopPhone && <p><Phone size={15} />{d.shopPhone}</p>}
                </div>
              )}
              {(cash > 0 || returned > 0) && (
                <p className="quiet-line" data-testid={`debt-note-${d.orderId}`}>
                  {[
                    cash > 0 && (remaining > 0
                      ? t(`Ещё ${fmt(cash)} взято наличными, ждёт кассы`, `Yana ${fmt(cash)} naqd olingan, kassani kutmoqda`)
                      : t("Деньги уже взяты наличными, ждут кассы", "Pul naqd olingan, kassani kutmoqda")),
                    returned > 0 && t(`Вернули товара на ${fmt(returned)}`, `${fmt(returned)}lik tovar qaytarilgan`),
                  ].filter(Boolean).join(". ")}
                </p>
              )}
              <div className="place-actions">
                {remaining > 0 && (
                  <button type="button" onClick={() => setCollecting(d)} className="row-btn row-btn-main row-btn-tall" data-testid={`collect-${d.orderId}`}>
                    <Banknote size={17} />{t("Принять оплату", "To'lovni qabul qilish")}
                  </button>
                )}
                {d.shopPhone && (
                  <a href={`tel:${d.shopPhone}`} aria-label={t(`Позвонить в ${d.shopName}`, `${d.shopName} ga qo'ng'iroq`)} className="row-btn row-btn-tall" data-icon="">
                    <Phone size={17} />
                  </a>
                )}
              </div>
            </article>
          );
        })}
      </div>

      {collecting && (
        <CollectModal
          debt={collecting}
          onClose={() => setCollecting(null)}
          onDone={() => {
            setCollecting(null);
            invalidateOrderCaches();
            refetch();
          }}
        />
      )}
    </div>
  );
}

/** Приём оплаты по одному заказу. */
function CollectModal({ debt, onClose, onDone }: { debt: Debt; onClose: () => void; onDone: () => void }) {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (r: string, u: string) => (lang === "uz" ? u : r);

  const remaining = Number(debt.remaining);
  const [amount, setAmount] = useState(String(remaining));
  const [method, setMethod] = useState<"cash" | "card" | "transfer">("cash");
  // Один ключ на открытое окно: повтор после обрыва связи или двойное нажатие
  // шлёт тот же, и сервер записывает платёж один раз (см. PaymentForm.tsx).
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const record = trpc.order.recordPartialPayment.useMutation({
    onSuccess: () => {
      notify.success(t("Оплата принята", "To'lov qabul qilindi"));
      onDone();
    },
    onError: e => notify.error(errorText(e)),
  });

  // «150.000» — сто пятьдесят тысяч, а не сто пятьдесят: точка тут отделяет разряды.
  const value = parseSum(amount) ?? 0;
  /*
    Больше остатка принять нельзя — это же правило стоит и на сервере
    («Сумма оплаты не может превышать сумму заказа»). Здесь оно повторено не
    ради защиты, а ради разговора: отказ после нажатия хуже, чем погашенная
    кнопка и понятная подпись.
  */
  const tooMuch = value > remaining;
  const valid = value > 0 && !tooMuch;

  return (
    <AppModal
      open
      onClose={onClose}
      title={t("Принять оплату", "To'lovni qabul qilish")}
      subtitle={`${debt.shopName} · ${debt.orderNumber}`}
      maxWidth={420}
      footer={
        <button
          onClick={() => record.mutate({ orderId: debt.orderId, paidAmount: String(value), method, idempotencyKey })}
          disabled={!valid || record.isPending}
          className="neo-btn-primary tap w-full disabled:opacity-40"
          data-testid="collect-submit"
        >
          {record.isPending
            ? <Loader2 size={16} className="animate-spin" />
            : t("Принять", "Qabul qilish")}
        </button>
      }
    >
      <div className="form-stack">
        <label className="field">
          <span>{t("Сумма", "Summa")}</span>
          <input
            className="neo-input"
            inputMode="decimal"
            value={amount}
            onChange={e => setAmount(e.target.value)}
            data-testid="collect-amount"
          />
          <small style={tooMuch ? { fontWeight: 600, color: "var(--color-danger-text)" } : undefined}>
            {tooMuch
              ? t(`Больше остатка: ${fmt(remaining)}`, `Qoldiqdan ko'p: ${fmt(remaining)}`)
              : `${t("Остаток", "Qoldiq")}: ${fmt(remaining)}`}
          </small>
        </label>

        <div className="field">
          <span>{t("Способ", "Usul")}</span>
          <div className="seg" style={{ display: "flex" }} role="group" aria-label={t("Способ оплаты", "To'lov usuli")}>
            {(["cash", "card", "transfer"] as const).map(m => (
              <button key={m} type="button" aria-pressed={method === m} onClick={() => setMethod(m)} style={{ flex: 1, minHeight: 44, padding: "0 8px" }}>
                {m === "cash" ? t("Наличные", "Naqd") : m === "card" ? t("Карта", "Karta") : t("Перечисление", "O'tkazma")}
              </button>
            ))}
          </div>
        </div>

        {/* Говорим прямо, что оплата уйдёт в офис. Не угроза, а честность:
            человек должен знать, что действие видно, — и тогда у него нет
            повода думать, будто оно незаметно. */}
        <p className="quiet-line flex gap-2">
          <Wallet size={16} className="flex-shrink-0" style={{ marginTop: 2 }} />
          {t("Оплата записывается на ваше имя, офис получает уведомление.",
             "To'lov sizning nomingizga yoziladi, ofis xabar oladi.")}
        </p>
      </div>
    </AppModal>
  );
}
