import { useState } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { AppModal, modalSectionLabel } from "@/components/ui/AppModal";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { SectionNotice } from "@/components/SectionNotice";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { COLORS } from "@/components/users/types";
import { Check, X } from "lucide-react";
import type { VanRef } from "./VansTab";

/*
  Продажа с машины, проведённая офисом за водителя: у него сел телефон или нет
  связи. Товар и деньги всё равно на водителе — так решает сервер.

  Сумму считает сервер (van.quote): у магазина может быть свой прайс-лист.
*/
type Method = "cash" | "card" | "transfer" | "debt";
type Shop = { id: number; name: string };

export function VanSaleModal({ van, onClose }: { van: VanRef; onClose: () => void }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const invalidate = useInvalidateOrderCaches();
  const [shop, setShop] = useState<Shop | null>(null);
  const [search, setSearch] = useState("");
  const [qty, setQty] = useState<Record<number, string>>({});
  const [method, setMethod] = useState<Method>("cash");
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

  const METHODS: Array<[Method, string]> = [["cash", t("Наличные", "Naqd")], ["card", t("Карта", "Karta")], ["transfer", t("Перечисление", "O'tkazma")], ["debt", t("В долг", "Qarzga")]];
  return (
    <AppModal open onClose={onClose} dirty={lines.length > 0} maxWidth={760} title={t(`Продажа с «${van.name}»`, `«${van.name}» dan sotuv`)} subtitle={van.driverName ?? undefined}
      footer={
        <div className="flex gap-2 flex-wrap items-center">
          <button type="button" className="neo-btn-primary flex items-center gap-2" onClick={submit} disabled={sale.isPending || !shop || !items.length || quote.isFetching || total == null} data-testid="van-sale-submit"><Check size={16} /> {t("Продать", "Sotish")}{total ? ` · ${fmt(total)}` : ""}</button>
          <button type="button" className="neo-btn flex items-center gap-2" onClick={onClose}><X size={16} /> {t("Отмена", "Bekor")}</button>
          {credit > 0 && <span className="text-sm" style={{ color: "var(--color-warning-text)" }}>{t("в долг магазина", "do'kon qarziga")} {fmt(credit)}</span>}
        </div>
      }>
      <div className="space-y-5">
        <div>
          <span className={modalSectionLabel} style={{ color: COLORS.textTertiary }}>{t("Магазин", "Do'kon")}</span>
          {shop ? (
            <div className="flex items-center justify-between gap-2 p-3 rounded-xl" style={{ background: "var(--color-primary-subtle)" }}>
              <b style={{ color: COLORS.textPrimary }}>{shop.name}</b>
              <button type="button" className="neo-btn neo-btn-xs" onClick={() => setShop(null)}>{t("Сменить", "Almashtirish")}</button>
            </div>
          ) : (
            <>
              <input className="neo-input w-full" value={search} onChange={e => setSearch(e.target.value)} placeholder={t("Название магазина или владелец", "Do'kon nomi yoki egasi")} data-testid="van-sale-shop" />
              <div className="mt-2 rounded-xl overflow-hidden" style={{ border: `1px solid ${COLORS.border}` }}>
                {(shops.data ?? []).slice(0, 8).map(s => (
                  <button key={s.id} type="button" className="w-full text-left px-4 py-2.5 text-sm hover:bg-surface-light flex items-center justify-between gap-3" onClick={() => setShop(s)}>
                    <span style={{ color: COLORS.textPrimary }}>{s.name} <span style={{ color: COLORS.textTertiary, fontSize: 12 }}>{s.ownerName ?? ""}</span></span>
                    {Number(s.debt ?? 0) > 0 && <span className="font-data text-xs" style={{ color: "var(--color-warning-text)" }}>{t("долг", "qarz")} {fmt(Number(s.debt))}</span>}
                  </button>
                ))}
                {!shops.data?.length && <div className="px-4 py-3 text-sm" style={{ color: COLORS.textTertiary }}>{shops.isLoading ? t("Загрузка…", "Yuklanmoqda…") : shops.isError ? errorText(shops.error) : t("Ничего не найдено", "Hech narsa topilmadi")}</div>}
              </div>
            </>
          )}
        </div>

        <div>
          <span className={modalSectionLabel} style={{ color: COLORS.textTertiary }}>{t("Товар в машине", "Mashinadagi tovar")}</span>
          {day.isError ? <SectionNotice kind="error" message={errorText(day.error)} onRetry={() => day.refetch()} /> : (
            <div className="rounded-xl overflow-hidden" style={{ border: `1px solid ${COLORS.border}` }}>
              {stock.map(l => (
                <div key={l.productId} className="flex items-center gap-3 px-3 py-2">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="text-sm truncate" style={{ color: COLORS.textPrimary }}>{l.name}</div>
                    <div className="font-data text-xs" style={{ color: COLORS.textTertiary }}>{fmt(price.get(l.productId) ?? l.unitPrice)} · {t("годного", "yaroqli")} {formatQty(l.sellable)}</div>
                  </div>
                  <DecimalInput className="neo-input font-data" style={{ width: 88, textAlign: "right" }} placeholder="0" disabled={l.sellable <= 0} value={qty[l.productId] ?? ""} onValueChange={v => setQty(q => ({ ...q, [l.productId]: v }))} aria-label={l.name} data-testid={`van-sale-qty-${l.productId}`} />
                </div>
              ))}
            </div>
          )}
          {quote.isError && <p className="text-sm mt-2" style={{ color: "var(--color-danger-text)" }}>{errorText(quote.error)}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="range-pills">{METHODS.map(([k, label]) => <button key={k} type="button" className={"range-pill tap" + (method === k ? " active" : "")} onClick={() => { setMethod(k); setPaid(""); }} data-testid={`van-sale-method-${k}`}>{label}</button>)}</div>
          {method !== "debt" && <SumInput className="neo-input font-data" style={{ width: 160 }} value={paid} onValueChange={setPaid} placeholder={total ? String(total) : ""} aria-label={t("Заплатил сейчас", "Hozir to'ladi")} data-testid="van-sale-paid" />}
        </div>
      </div>
    </AppModal>
  );
}
