import { useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { AppModal, modalFieldLabel, modalSectionLabel } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { PayWays, type PayWay } from "@/components/ui/PayWays";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { SectionNotice } from "@/components/SectionNotice";
import { PickSearch } from "@/components/orders/QuickOrderPick";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { Check, Store } from "lucide-react";
import type { VanRef } from "./VansTab";

/*
  Продажа с машины, проведённая офисом за водителя: у него сел телефон или нет
  связи. Товар и деньги всё равно на водителе — так решает сервер.

  Сумму считает сервер (van.quote): у магазина может быть свой прайс-лист.
*/
type Shop = { id: number; name: string };
const WAYS: readonly PayWay[] = ["cash", "card", "transfer", "debt"];

export function VanSaleModal({ van, onClose }: { van: VanRef; onClose: () => void }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const invalidate = useInvalidateOrderCaches();
  const [shop, setShop] = useState<Shop | null>(null);
  const [search, setSearch] = useState("");
  const [qty, setQty] = useState<Record<number, string>>({});
  const [method, setMethod] = useState<PayWay>("cash");
  const [paid, setPaid] = useState("");
  // Ключ — один на окно: повтор после обрыва связи не продаёт второй раз.
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  const day = trpc.van.day.useQuery({ vanId: van.id });
  const shops = trpc.van.shops.useQuery({ search: search.trim() || undefined }, { enabled: !shop, placeholderData: keepPreviousData });
  const stock = (day.data?.lines ?? []).filter(l => l.onHand > 0);
  const lines = stock.filter(l => Number(qty[l.productId]) > 0);
  const items = lines.map(l => ({ productId: l.productId, quantity: Number(qty[l.productId]) }));
  const over = lines.find(l => Number(qty[l.productId]) > l.sellable);
  const quote = trpc.van.quote.useQuery({ vanId: van.id, shopId: shop?.id ?? 0, items }, { enabled: !!shop && items.length > 0, staleTime: 0 });
  const total = items.length ? quote.data?.total : 0;
  const price = new Map(quote.data?.lines.map(l => [l.productId, l.price]));
  const paidNow = method === "debt" ? 0 : paid === "" ? total ?? 0 : Number(paid);
  const credit = Math.max(0, (total ?? 0) - paidNow);

  const sale = trpc.van.sale.useMutation({
    onSuccess: r => { invalidate(); notify.success(t(`Продано с машины: ${r.orderNumber}, ${fmt(r.total)}`, `Mashinadan sotildi: ${r.orderNumber}, ${fmt(r.total)}`)); onClose(); },
    onError: e => { notify.error(errorText(e)); day.refetch(); quote.refetch(); },
  });
  const submit = () => {
    if (!shop || total == null || !items.length) return;
    if (over) return notify.error(t(`«${over.name}»: в машине годного ${formatQty(over.sellable)}`, `«${over.name}»: mashinada yaroqlisi ${formatQty(over.sellable)}`));
    if (paidNow > total) return notify.error(t("Оплата больше суммы продажи", "To'lov sotuv summasidan ko'p"));
    sale.mutate({ vanId: van.id, shopId: shop.id, items, paymentMethod: method, paidAmount: paidNow, expectedTotal: total, idempotencyKey });
  };

  return (
    <AppModal open onClose={onClose} dirty={lines.length > 0} maxWidth={620} title={t(`Продажа с «${van.name}»`, `«${van.name}» dan sotuv`)} subtitle={van.driverName ?? undefined}
      footer={<ModalFoot onCancel={onClose} icon={Check} busy={sale.isPending} disabled={!shop || !items.length || quote.isFetching || total == null} onSubmit={submit} testId="van-sale-submit"
        label={<>{t("Продать", "Sotish")}{total ? ` · ${fmt(total)}` : ""}</>} />}>
      <div>
        <p className={modalSectionLabel}>{t("Магазин", "Do'kon")}</p>
        {shop ? (
          <div className="pick-box" data-h="free">
            <div className="line-row"><Store size={17} aria-hidden /><span><b>{shop.name}</b></span><button type="button" className="row-btn tap" onClick={() => setShop(null)}>{t("Сменить", "Almashtirish")}</button></div>
          </div>
        ) : (
          <>
            <PickSearch value={search} onChange={setSearch} testId="van-sale-shop" placeholder={t("Название магазина или владелец", "Do'kon nomi yoki egasi")} />
            <div className="pick-box" data-h="short">
              {(shops.data ?? []).slice(0, 8).map(s => (
                <button key={s.id} type="button" className="pick-row" onClick={() => setShop(s)}>
                  <Store size={17} aria-hidden />
                  <span><b>{s.name}</b>{s.ownerName && <small>{s.ownerName}</small>}</span>
                  {Number(s.debt ?? 0) > 0 && <strong>{t("долг", "qarz")} {fmt(Number(s.debt))}</strong>}
                </button>
              ))}
              {!shops.data?.length && <p className="pick-empty">{shops.isLoading ? t("Загрузка…", "Yuklanmoqda…") : shops.isError ? errorText(shops.error) : t("Ничего не найдено", "Hech narsa topilmadi")}</p>}
            </div>
          </>
        )}
      </div>

      <div>
        <p className={modalSectionLabel}>{t("Товар в машине", "Mashinadagi tovar")}</p>
        {day.isError ? <SectionNotice kind="error" message={errorText(day.error)} onRetry={() => day.refetch()} /> : (
          <div className="count-list">
            {stock.map(l => {
              const much = Number(qty[l.productId]) > l.sellable;
              return (
                <div key={l.productId} className="count-row" data-bad={much ? "" : undefined} data-off={l.sellable <= 0 ? "" : undefined}>
                  <p><b>{l.name}</b><small>{fmt(price.get(l.productId) ?? l.unitPrice)} · {t("годного", "yaroqli")} {formatQty(l.sellable)}</small></p>
                  <DecimalInput className="neo-input" placeholder="0" disabled={l.sellable <= 0} value={qty[l.productId] ?? ""} onValueChange={v => setQty(q => ({ ...q, [l.productId]: v }))}
                    aria-label={l.name} aria-invalid={much} data-testid={`van-sale-qty-${l.productId}`} />
                </div>
              );
            })}
            {day.data && !stock.length && <p className="pick-empty">{t("В машине пусто", "Mashina bo'sh")}</p>}
          </div>
        )}
        {quote.isError && <p className="notice" data-tone="danger">{errorText(quote.error)}</p>}
      </div>

      <div>
        <p className={modalFieldLabel}>{t("Способ оплаты", "To'lov usuli")}</p>
        <PayWays ways={WAYS} value={method} onPick={k => { setMethod(k); setPaid(""); }} testId="van-sale-method" />
      </div>
      {method !== "debt" && (
        <label className="field">
          <span>{t("Заплатил сейчас", "Hozir to'ladi")}</span>
          <SumInput className="neo-input" value={paid} onValueChange={setPaid} placeholder={total ? fmt(total) : t("вся сумма", "butun summa")} data-testid="van-sale-paid" />
          <small>{t("Пусто — значит, заплатил всё", "Bo'sh qolsa — hammasini to'lagan")}</small>
        </label>
      )}
      {!!total && (
        <div className="sums">
          {credit > 0 && <p><span>{t("В долг магазина", "Do'kon qarziga")}</span><b data-tone="warning">{fmt(credit)}</b></p>}
          <p data-total=""><span>{t("Итого", "Jami")}</span><b>{fmt(total)}</b></p>
        </div>
      )}
    </AppModal>
  );
}
