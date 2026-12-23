import { useRef, useState } from "react";
import { CheckCircle2, HandCoins, Loader2, MinusCircle } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { notify } from "@/lib/toast";
import { AppModal, modalSectionLabel } from "@/components/ui/AppModal";
import { errorText } from "@/lib/error-text";

/*
  «Принять по заявленному» — вечерняя сдача курьера пачкой
  (api/services/order-close-batch.ts).

  До нажатия — итог: сколько заказов закроется и на какую сумму наличных,
  какие пропущены и почему. Закрываются только те, где заявленное курьером
  равно остатку точно; расхождения оператор закрывает по одному в карточке.
  После — по каждому заказу: закрыт или пропущен с причиной. Итог и
  результат — списком карточек, а не таблицей: на телефоне так же читается.
*/

type Reason = "not_found" | "not_delivered" | "closed" | "no_claim" | "mismatch" | "changed" | "error";
type PlanRow = { id: number; number: string | null; shopName: string | null; courierName: string | null; total: number; claimed: number; due: number; reason: Reason | null };
type Result = { orderId: number; closed: boolean; amount: number; reason?: Reason; message?: string };

const REASON: Record<Reason, [string, string]> = {
  mismatch: ["заявлено ≠ остаток", "e'lon qilingan ≠ qoldiq"],
  closed: ["уже закрыт", "allaqachon yopilgan"],
  no_claim: ["нет заявленного", "e'lon qilingan yo'q"],
  not_delivered: ["не доставлен", "yetkazilmagan"],
  not_found: ["не найден", "topilmadi"],
  changed: ["сумма изменилась — откройте заказ", "summa o'zgardi — buyurtmani oching"],
  error: ["не закрылся — откройте заказ", "yopilmadi — buyurtmani oching"],
};

/** Строка итога или результата: заказ, магазин и курьер слева, сумма или причина справа. */
function Line({ id, row, tone, icon, children }: { id: number; row?: PlanRow; tone: "success" | "warning"; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="line-row claim-row" data-kind={tone} data-testid={`claim-row-${id}`}>
      {icon}
      <span><b>{row?.number ?? `#${id}`}</b><small>{[row?.shopName, row?.courierName].filter(Boolean).join(" · ")}</small></span>
      <strong>{children}</strong>
    </div>
  );
}

export function AcceptClaimedModal({ open, orderIds, onClose, onDone }: {
  open: boolean;
  orderIds: number[];
  onClose: () => void;
  /** Пачка прошла — выделение больше не нужно. Зовётся при закрытии окна с результатом. */
  onDone?: () => void;
}) {
  const t = useTranslate();
  const { fmt } = useCurrency();
  const money = (n: number) => fmt(n, { decimals: Number.isInteger(n) ? 0 : 2 });
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const plan = trpc.order.claimPlan.useQuery({ orderIds }, { enabled: open && orderIds.length > 0 && orderIds.length <= 50 });
  // Итог на момент нажатия: после записи план перечитается и покажет «уже закрыт» у всех.
  const [done, setDone] = useState<{ rows: PlanRow[]; results: Result[]; closed: number; amount: number } | null>(null);
  const snapshot = useRef<PlanRow[]>([]);
  const accept = trpc.order.acceptClaimed.useMutation({
    onSuccess: r => { setDone({ rows: snapshot.current, ...r }); invalidateOrderCaches(); },
    onError: e => notify.error(errorText(e)),
  });

  const close = () => {
    if (done) onDone?.();
    setDone(null);
    onClose();
  };

  const rows = (plan.data?.rows ?? []) as PlanRow[];
  const ready = rows.filter(r => r.reason == null);
  const skipped = rows.filter(r => r.reason != null);
  const why = (reason: Reason | undefined, message?: string) => (reason === "error" && message) ? message : reason ? t(...REASON[reason]) : "";
  const footer = done ? (
    <button type="button" className="neo-btn-primary flex-1" onClick={close} data-testid="claim-done">{t("Готово", "Tayyor")}</button>
  ) : (
    <>
      <button type="button" className="neo-btn-primary flex-1" data-testid="claim-accept"
        disabled={ready.length === 0 || accept.isPending || plan.isFetching}
        onClick={() => { snapshot.current = rows; accept.mutate({ items: ready.map(r => ({ orderId: r.id, claimed: r.claimed })) }); }}>
        {accept.isPending ? t("Закрываю…", "Yopilmoqda…") : t(`Принять ${ready.length}`, `${ready.length} tasini qabul qilish`)}
      </button>
      <button type="button" className="neo-btn flex-1" onClick={close} disabled={accept.isPending}>{t("Отмена", "Bekor qilish")}</button>
    </>
  );

  return (
    <AppModal
      open={open}
      onClose={close}
      dirty={accept.isPending}
      title={t("Принять по заявленному", "E'lon qilingani bo'yicha qabul qilish")}
      subtitle={t("Закроется только то, где заявленное курьером равно остатку", "Faqat kuryer e'lon qilgani qoldiqqa teng bo'lganlari yopiladi")}
      maxWidth={560}
      footer={footer}
    >
      {done ? (
        <div data-testid="claim-result">
          <div className="notice" data-testid="claim-result-total">
            <HandCoins size={19} aria-hidden />
            <p>
              <b>{t(`Закрыто: ${done.closed}`, `Yopildi: ${done.closed}`)}</b>
              {" · "}{t("принято наличными", "naqd qabul qilindi")} <b>{money(done.amount)}</b>
              {done.results.length > done.closed && <>{" · "}{t(`пропущено: ${done.results.length - done.closed}`, `o'tkazib yuborildi: ${done.results.length - done.closed}`)}</>}
            </p>
          </div>
          <div className="pick-box claim-list" data-h="free">
            {done.results.map(r => {
              const row = done.rows.find(x => x.id === r.orderId);
              return r.closed
                ? <Line key={r.orderId} id={r.orderId} row={row} tone="success" icon={<CheckCircle2 size={19} />}>{money(r.amount)}<small>{t("закрыт", "yopildi")}</small></Line>
                : <Line key={r.orderId} id={r.orderId} row={row} tone="warning" icon={<MinusCircle size={19} />}>{t("пропущен", "o'tkazildi")} — {why(r.reason, r.message)}</Line>;
            })}
          </div>
        </div>
      ) : plan.isLoading ? (
        <p className="pick-empty"><Loader2 size={16} className="animate-spin" /> {t("Считаю…", "Hisoblanmoqda…")}</p>
      ) : (
        <>
          <div className="notice" data-testid="claim-plan-total">
            <HandCoins size={19} aria-hidden />
            <div>
              <p><b>{t(`Закроется: ${ready.length}`, `Yopiladi: ${ready.length}`)}</b> {t("на", "summasi")} <b>{money(plan.data?.ready.amount ?? 0)}</b></p>
              {skipped.length > 0 && <p>{t(`Пропущено: ${skipped.length} — их закройте по одному в карточке`, `O'tkazib yuboriladi: ${skipped.length} — ularni kartada bittadan yoping`)}</p>}
            </div>
          </div>
          {ready.length > 0 && (
            <div>
              <p className={modalSectionLabel}>{t("Закроются", "Yopiladi")}</p>
              <div className="pick-box" data-h="free">
                {ready.map(r => <Line key={r.id} id={r.id} row={r} tone="success" icon={<CheckCircle2 size={19} />}>{money(r.claimed)}</Line>)}
              </div>
            </div>
          )}
          {skipped.length > 0 && (
            <div>
              <p className={modalSectionLabel}>{t("Пропущены", "O'tkazib yuboriladi")}</p>
              <div className="pick-box" data-h="free">
                {skipped.map(r => (
                  <Line key={r.id} id={r.id} row={r} tone="warning" icon={<MinusCircle size={19} />}>
                    {why(r.reason ?? undefined)}
                    {r.reason === "mismatch" && <small>{money(r.claimed)} ≠ {money(r.due)}</small>}
                  </Line>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </AppModal>
  );
}
