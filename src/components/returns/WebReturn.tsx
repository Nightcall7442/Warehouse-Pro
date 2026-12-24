/* ═══════════════════════════════════════════════════════════════════════════
   Возврат от магазина — из веба.

   ── Что было ────────────────────────────────────────────────────────────────
   Магазин на следующий день отдаёт просрочку или брак, а оформить это из веба
   было нечем: ни в карточке заказа, ни в карточке магазина кнопки не было.
   Офис обходил дыру корректировкой остатка и сторно платежа — и ломал этим
   долг магазина и выручку: корректировка не знает заказа, сторно не знает
   товара, и ни то ни другое не попадает в свод возвратов.

   ── Как теперь ──────────────────────────────────────────────────────────────
   Окно заводит тот же документ, что и телефон агента (returns.create), и он
   встаёт в ту же очередь «Возвраты» на рассмотрение. Проводит его тот же круг
   людей тем же путём — «Одобрить» → «На склад» / «Списать». Отдельного
   «провести сразу» нет намеренно: решение владельца, чтобы у возврата была
   одна дорога и один след.

   ── Кто решает, сколько можно вернуть ───────────────────────────────────────
   Сервер. Окно берёт остаток по строке из returns.returnable — ту же функцию,
   по которой create отвергает лишнее (api/services/returnable.ts), — и только
   не даёт вписать больше. Цену тоже называет сервер: по заказу, а не по
   тому, что пришлёт экран.
   ═══════════════════════════════════════════════════════════════════════════ */
import { useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, ChevronRight, RotateCcw } from "lucide-react";
import { format } from "@/lib/business-time";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/hooks/useCurrency";
import { notify } from "@/lib/toast";
import { returnDraft, clampQty, returnLink, type DraftLine } from "@/lib/return-draft";
import { RETURN_REASON_LABEL } from "@/lib/entity-labels";
import { canFileReturn, canOperate } from "@/lib/permissions";
import { unitShort } from "@/lib/units";
import { ActionButton } from "@/components/ActionBar";
import { AppModal, modalSectionLabel } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { SectionNotice } from "@/components/SectionNotice";
import { KpiIcon } from "@/components/KpiIcon";
import type { Return } from "@contracts/types";
import { errorText } from "@/lib/error-text";

type Reason = Return["reason"];
type ReturnStatus = Return["status"];

/** Порядок — от частого к редкому: магазины чаще всего сдают просрочку и брак. */
const REASONS = Object.keys(RETURN_REASON_LABEL) as Reason[];

/* ─── Окно ─────────────────────────────────────────────────────────────────── */

export function ReturnDialog({ orderId, onClose }: { orderId: number; onClose: () => void }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const { user } = useAuth();
  const utils = trpc.useUtils();

  const orderQ = trpc.order.getById.useQuery({ id: orderId });
  const leftQ = trpc.returns.returnable.useQuery({ orderId });

  const [qty, setQty] = useState<Record<number, string>>({});
  const [reason, setReason] = useState<Reason | null>(null);
  const [notes, setNotes] = useState("");
  const [created, setCreated] = useState<{ id: number; returnNumber: string } | null>(null);

  const create = trpc.returns.create.useMutation({
    onSuccess: (res) => {
      setCreated(res);
      notify.success(t(`Возврат ${res.returnNumber} заведён — ждёт проведения`, `Qaytarish ${res.returnNumber} kiritildi — o'tkazilishini kutmoqda`));
      utils.returns.list.invalidate();
      utils.returns.returnable.invalidate();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const order = orderQ.data;
  const names = new Map((order?.items ?? []).map(i => [Number(i.productId), i]));
  const lines: DraftLine[] = (leftQ.data ?? []).map(l => ({
    productId: l.productId,
    name: names.get(l.productId)?.productName ?? `#${l.productId}`,
    unit: names.get(l.productId)?.unit ?? null,
    unitPrice: l.unitPrice,
    left: l.left,
  }));
  const draft = returnDraft(lines, qty);
  const canSend = !!order && reason !== null && draft.items.length > 0 && !create.isPending;

  const send = () => {
    if (!canSend || !order) return;
    create.mutate({
      orderId, shopId: Number(order.shopId), reason: reason!,
      notes: notes.trim() || undefined,
      items: draft.items,
    });
  };

  if (created) {
    return (
      <AppModal open onClose={onClose} maxWidth={480} title={t("Возврат заведён", "Qaytarish kiritildi")} subtitle={order?.orderNumber}
        footer={<button type="button" onClick={onClose} className="neo-btn-primary">{t("Готово", "Tayyor")}</button>}>
        <div className="done-word" data-testid="return-created">
          <KpiIcon icon={CheckCircle2} color="green" size={52} iconSize={26} />
          <p>
            {t("Возврат", "Qaytarish")} <b>{created.returnNumber}</b> — {t("ждёт проведения в «Возвратах». Остаток и долг магазина изменятся после проведения.", "«Qaytarishlar»da o'tkazilishini kutmoqda. Qoldiq va do'kon qarzi o'tkazilgandan keyin o'zgaradi.")}
          </p>
          {canOperate(user?.role) && (
            <Link to={returnLink(created.id)} className="row-btn row-btn-tall" data-testid="return-created-link">
              {t("Открыть в «Возвратах»", "«Qaytarishlar»da ochish")} <ChevronRight size={15} />
            </Link>
          )}
        </div>
      </AppModal>
    );
  }

  return (
    <AppModal open onClose={onClose} dirty={draft.items.length > 0 || notes !== ""} maxWidth={560}
      title={t("Оформить возврат", "Qaytarishni rasmiylashtirish")}
      subtitle={order ? `${order.orderNumber} · ${order.shop?.name ?? ""}` : undefined}
      footer={<ModalFoot onCancel={onClose} busy={create.isPending} disabled={!canSend} onSubmit={send} testId="return-submit"
        label={<>{t("Оформить", "Rasmiylashtirish")}{draft.total > 0 ? ` · ${fmt(draft.total)}` : ""}</>} />}
    >
      {(orderQ.isLoading || leftQ.isLoading) && <p className="pick-empty">{t("Загрузка…", "Yuklanmoqda…")}</p>}
      {leftQ.isError && <SectionNotice kind="error" message={errorText(leftQ.error)} onRetry={() => leftQ.refetch()} />}

      {lines.length > 0 && (
        <div>
          <p className={modalSectionLabel}>{t("Что возвращают", "Nima qaytariladi")}</p>
          <div className="count-list">
            {lines.map(l => (
              <div key={l.productId} className="count-row" data-off={l.left <= 0 ? "" : undefined} data-testid={`return-line-${l.productId}`}>
                <p>
                  <b>{l.name}</b>
                  <small>
                    {fmt(l.unitPrice)} · {l.left > 0
                      ? t(`можно вернуть до ${l.left} ${unitShort(l.unit, "ru")}`, `${l.left} ${unitShort(l.unit, "uz")} gacha qaytarish mumkin`)
                      : t("уже возвращено всё", "hammasi qaytarilgan")}
                  </small>
                </p>
                <input
                  data-testid={`return-qty-${l.productId}`}
                  aria-label={t(`Вернуть: ${l.name}`, `Qaytarish: ${l.name}`)}
                  type="text" inputMode="decimal" placeholder="0"
                  disabled={l.left <= 0}
                  className="neo-input"
                  value={qty[l.productId] ?? ""}
                  onChange={e => setQty(q => ({ ...q, [l.productId]: clampQty(e.target.value, l.left) }))}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="field">
        <span>{t("Причина", "Sabab")}</span>
        <div className="pick-many" role="group" aria-label={t("Причина", "Sabab")}>
          {REASONS.map(r => (
            <button key={r} type="button" aria-pressed={reason === r} onClick={() => setReason(r)} data-testid={`return-reason-${r}`}>
              {RETURN_REASON_LABEL[r][lang === "uz" ? "uz" : "ru"]}
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span>{t("Комментарий", "Izoh")}</span>
        <textarea data-testid="return-notes" className="neo-input resize-none" rows={2} value={notes} onChange={e => setNotes(e.target.value)}
          placeholder={t("Например: партия от 12.09, вздутые банки", "Masalan: 12.09 partiyasi, shishgan bankalar")} />
      </label>
    </AppModal>
  );
}

/* ─── Карточка заказа ─────────────────────────────────────────────────────── */

/** Кнопка — у доставленного заказа и тем, кому сервер разрешает returns.create. */
export function OrderReturnButton({ orderId, status, deleted }: { orderId: number; status: string; deleted: boolean }) {
  const { lang } = useLang();
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  if (!canFileReturn(user?.role) || status !== "delivered" || deleted) return null;
  return (
    <>
      <ActionButton icon={RotateCcw} label={lang === "uz" ? "Qaytarishni rasmiylashtirish" : "Оформить возврат"} short={lang === "uz" ? "Qaytarish" : "Возврат"} onClick={() => setOpen(true)} testId="order-return" />
      {open && <ReturnDialog orderId={orderId} onClose={() => setOpen(false)} />}
    </>
  );
}

const MARK: Record<ReturnStatus, { ru: string; uz: string; color: string }> = {
  pending:   { ru: "ждёт проведения",          uz: "o'tkazilishini kutmoqda",          color: "var(--color-warning-text)" },
  approved:  { ru: "одобрен, ждёт проведения", uz: "tasdiqlangan, o'tkazilishini kutmoqda", color: "var(--color-warning-text)" },
  completed: { ru: "проведён",                 uz: "o'tkazilgan",                      color: "var(--color-text-secondary)" },
  rejected:  { ru: "отклонён",                 uz: "rad etilgan",                      color: "var(--color-text-tertiary)" },
};

/**
 * Пометка в карточке заказа: по нему заведён возврат. Без неё оператор,
 * вернувшись к заказу, не видел бы, что возврат уже оформлен, и заводил бы
 * второй — сервер его отверг бы, но уже после того, как человек всё вписал.
 */
export function OrderReturnMarks({ orderId }: { orderId: number }) {
  const { lang } = useLang();
  const { user } = useAuth();
  const office = canOperate(user?.role);
  const { data } = trpc.returns.list.useQuery({ orderId, pageSize: 20 }, { enabled: canFileReturn(user?.role) });
  const rows = data?.data ?? [];
  if (rows.length === 0) return null;
  return (
    <div className="notice" data-testid="order-return-marks">
      <RotateCcw size={18} />
      <div>{rows.map(r => {
        const m = MARK[r.status as ReturnStatus];
        const label = <>{lang === "uz" ? "Qaytarish" : "Возврат"} №{r.returnNumber}</>;
        return (
          <p key={r.id} data-testid={`order-return-mark-${r.id}`}>
            {office ? <Link to={returnLink(r.id)}>{label}</Link> : <b>{label}</b>}
            <span style={{ color: m?.color }}> — {m ? m[lang === "uz" ? "uz" : "ru"] : r.status}</span>
          </p>
        );
      })}</div>
    </div>
  );
}

/* ─── Карточка магазина ───────────────────────────────────────────────────── */

/**
 * «Оформить возврат» из карточки магазина: сначала выбрать доставленный заказ
 * (последние сверху — магазин обычно сдаёт вчерашнее), потом то же окно.
 */
export function ShopReturnButton({ shopId, shopName }: { shopId: number; shopName: string }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const { user } = useAuth();
  const [picking, setPicking] = useState(false);
  const [orderId, setOrderId] = useState<number | null>(null);
  const ordersQ = trpc.order.list.useQuery(
    { shopId, status: "delivered", pageSize: 30, sortBy: "createdAt", sortDir: "desc" },
    { enabled: picking },
  );
  if (!canFileReturn(user?.role)) return null;
  const rows = ordersQ.data?.data ?? [];
  return (
    <>
      <ActionButton icon={RotateCcw} label={t("Оформить возврат", "Qaytarishni rasmiylashtirish")} short={t("Возврат", "Qaytarish")} onClick={() => setPicking(true)} testId="shop-return" />
      {picking && (
        <AppModal open onClose={() => setPicking(false)} maxWidth={480}
          title={t("Возврат: какой заказ?", "Qaytarish: qaysi buyurtma?")} subtitle={shopName}
          footer={<button type="button" onClick={() => setPicking(false)} className="neo-btn">{t("Отмена", "Bekor qilish")}</button>}>
          {ordersQ.isError && <SectionNotice kind="error" message={errorText(ordersQ.error)} onRetry={() => ordersQ.refetch()} />}
          {ordersQ.isLoading && <p className="pick-empty">{t("Загрузка…", "Yuklanmoqda…")}</p>}
          {ordersQ.isSuccess && rows.length === 0 && (
            <p className="pick-empty" data-testid="shop-return-empty">{t("Доставленных заказов у магазина нет — возвращать нечего.", "Do'konda yetkazilgan buyurtmalar yo'q — qaytaradigan narsa yo'q.")}</p>
          )}
          {rows.length > 0 && (
            <div className="pick-box" data-h="free">
              {rows.map(o => (
                <button key={o.id} type="button" className="pick-row" data-testid={`shop-return-order-${o.id}`} onClick={() => { setPicking(false); setOrderId(o.id); }}>
                  <span><b>{o.orderNumber}</b><small>{t("доставлен", "yetkazilgan")} {format(new Date(o.deliveredAt ?? o.createdAt), "dd.MM.yyyy")}</small></span>
                  <strong data-tone="quiet">{fmt(o.total)}</strong>
                  <ChevronRight size={16} aria-hidden />
                </button>
              ))}
            </div>
          )}
        </AppModal>
      )}
      {orderId !== null && <ReturnDialog orderId={orderId} onClose={() => setOrderId(null)} />}
    </>
  );
}
