import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronRight, ClipboardList, ListChecks, Loader2, PackageCheck, Printer, Trash2, Truck } from "lucide-react";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { unitShort } from "@/lib/units";
import { PremiumSelect } from "@/components/PremiumSelect";
import { trpc } from "@/providers/trpc";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { notify } from "@/lib/toast";
import { useLang } from "@/i18n";
import { useConfirm } from "@/components/ConfirmDialog";
import { AppModal } from "@/components/ui/AppModal";
import { labelled, LOADING_LIST_STATUS_LABEL } from "@/lib/entity-labels";
import { printLoadingList, type LoadingListData } from "@/lib/documents";
import { useSellerCompany } from "@/hooks/useSellerCompany";
import { errorText } from "@/lib/error-text";
import { plural } from "@/lib/plural";

/** Оттенок состояния листа: ждёт — жёлтый, в пути — синий, отгружен — зелёный. */
const TONE: Record<string, string> = { preparing: "var(--color-warning-text)", delivered: "var(--color-success-text)" };

/** «12.00» → «12», «1.50» → «1.5»: кладовщику незачем видеть хвост decimal. */
const qty = (v: string | number | null | undefined) => String(Number(v ?? 0));

/**
 * Сборка по строкам.
 *
 * Лист был бумагой: SUM по товару и печать. Сколько собрали на самом деле,
 * никто не записывал — недостача всплывала у магазина как «частичная
 * доставка». Здесь кладовщик подтверждает каждую строку: по умолчанию —
 * сколько нужно, меньше — недостача, которая уходит офису сразу. Партии —
 * подсказка по тому же порядку, что и списание при отгрузке.
 */
function PickingPanel({ listId, onClose }: { listId: number; onClose: () => void }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.order.loadingListLines.useQuery({ listId });
  const [picks, setPicks] = useState<Record<number, string>>({});

  const confirmPicking = trpc.order.confirmPicking.useMutation({
    onSuccess: (r) => {
      utils.order.listLoadingLists.invalidate();
      if (r.shortages.length === 0) notify.success(t(`${r.listNumber} собран полностью`, `${r.listNumber} to'liq yig'ildi`));
      else notify.info(t(`${r.listNumber}: недостача по ${r.shortages.length} поз. — офис уведомлён`, `${r.listNumber}: ${r.shortages.length} ta qatorda kamomad — ofis xabardor`));
      onClose();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const lines = data?.lines ?? [];
  const valueOf = (l: { productId: number; requiredQty: string }) => picks[l.productId] ?? qty(l.requiredQty);
  const short = lines.filter(l => Number(valueOf(l)) < Number(l.requiredQty)).length;
  const dd = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
  const batchesText = (b: Array<{ batch: string | null; expires: string | null; qty: number }> | null) =>
    b && b.length > 0
      ? b.map(x => `${x.batch ?? t("б/н", "raqamsiz")}${x.expires ? ` ${t("до", "gacha")} ${dd(x.expires)}` : ""} ×${qty(x.qty)}`).join("; ")
      : null;

  const submit = () => confirmPicking.mutate({
    listId,
    lines: lines.map(l => ({ productId: l.productId, pickedQty: Number(valueOf(l)).toFixed(2) })),
  });

  return (
    <div className="gather">
      {isLoading ? (
        <p className="pick-empty"><Loader2 size={15} className="animate-spin" /> {t("Загрузка…", "Yuklanmoqda…")}</p>
      ) : lines.map(l => {
        const batches = batchesText(l.batches);
        return (
          <div key={l.productId} className="gather-row">
            <p>
              <b>{l.productName}</b>
              <small>{[l.productCode, batches && `${t("партии", "partiyalar")}: ${batches}`].filter(Boolean).join(" · ") || "—"}</small>
            </p>
            <p><small>{t("Нужно", "Kerak")}</small><b>{qty(l.requiredQty)} {unitShort(l.unit, lang)}</b></p>
            <label>
              <small>{t("Собрано", "Yig'ildi")}</small>
              <DecimalInput
                value={valueOf(l)}
                onValueChange={v => setPicks(p => ({ ...p, [l.productId]: v }))}
                aria-label={t(`Собрано: ${l.productName}`, `Yig'ildi: ${l.productName}`)}
                className="neo-input"
                data-short={Number(valueOf(l)) < Number(l.requiredQty) ? "" : undefined}
              />
            </label>
          </div>
        );
      })}
      <div className="gather-foot">
        <p data-tone={short > 0 ? "warning" : "success"}>
          {short > 0 ? <><AlertTriangle size={15} /> {t(`Недостача: ${short} поз.`, `Kamomad: ${short} ta qator`)}</> : <><CheckCircle2 size={15} /> {t("Всё по списку", "Hammasi ro'yxat bo'yicha")}</>}
        </p>
        <button type="button" className="neo-btn" onClick={onClose}>{t("Отмена", "Bekor")}</button>
        <button type="button" className="neo-btn-primary" disabled={isLoading || lines.length === 0 || confirmPicking.isPending} onClick={submit}>
          {confirmPicking.isPending ? <Loader2 size={16} className="animate-spin" /> : <ListChecks size={16} />}
          {t("Подтвердить сборку", "Yig'ishni tasdiqlash")}
        </button>
      </div>
    </div>
  );
}

/**
 * Погрузочные листы: посмотреть, продвинуть, удалить ошибочный.
 *
 * ── Чего не было ────────────────────────────────────────────────────────────
 *
 * Экрана погрузочных листов не существовало вовсе. Ручки `listLoadingLists` и
 * `updateLoadingListStatus` были написаны и выставлены наружу — и НЕ
 * ВЫЗЫВАЛИСЬ НИОТКУДА: интерфейс умел листы только создавать.
 *
 * При этом незакрытый лист держит свои заказы: собрать их во второй лист
 * нельзя, иначе склад соберёт их дважды. Система честно писала «закройте
 * прежний лист» — а закрыть его через неё было НЕЧЕМ.
 *
 * У арендатора это кончилось тем, что одиннадцать заказов оказались заперты в
 * листе ZL-20260908-JPXE навсегда, и сборка встала.
 *
 * ── Почему удаление, а не «доставлен» ───────────────────────────────────────
 *
 * Перевод в «доставлен» разблокировал бы заказы, но записал бы доставку,
 * которой не было. Лист, собранный по ошибке, надо удалять, а не выдавать за
 * отгруженный.
 */
export function LoadingListsModal({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const utils = trpc.useUtils();
  const { confirm, dialog } = useConfirm();
  const [busy, setBusy] = useState<number | null>(null);
  /** Лист, у которого раскрыта сборка по строкам. */
  const [picking, setPicking] = useState<number | null>(null);

  const { data, isLoading } = trpc.order.listLoadingLists.useQuery({ page: 1, pageSize: 50 }, { enabled: open });

  /*
    Печать из списка.

    Лист печатался один раз — из окна создания. «Готово, без печати»,
    заблокированное окно, кончившаяся бумага — и лист оставался без бумаги
    навсегда: заказы держит, а напечатать нечем. Сводный формат — тот, за
    которым приходят почти всегда; «по маршруту» остаётся в окне создания.
  */
  const { company: seller, currency } = useSellerCompany();
  const [printing, setPrinting] = useState<number | null>(null);
  const reprint = async (listId: number) => {
    setPrinting(listId);
    try {
      const d = await utils.order.loadingListPrintData.fetch({ listId });
      printLoadingList({ ...(d as LoadingListData), companyName: seller.name || undefined }, "aggregated", currency);
    } catch (e) {
      notify.error(errorText(e, t("Не удалось подготовить лист", "Varaqani tayyorlab bo'lmadi")));
    } finally {
      setPrinting(null);
    }
  };

  // Отгрузка листа и курьер меняют заказы, склад и рейс курьера — обновляется всё, что их показывает.
  const refresh = useInvalidateOrderCaches();

  const advance = trpc.order.updateLoadingListStatus.useMutation({
    onSuccess: () => { refresh(); notify.success(t("Статус изменён", "Holat o'zgartirildi")); },
    onError: (e) => notify.error(errorText(e)),
    onSettled: () => setBusy(null),
  });

  /*
    Кому отдать рейс.

    Список курьеров нужен здесь же: выбирать человека, уходя на другой экран и
    возвращаясь, — то же самое, что не выбирать.
  */
  const { data: couriers } = trpc.user.list.useQuery({ page: 1, pageSize: 100 }, { enabled: open });
  const courierOptions = ((couriers?.data ?? []) as { id: number; name: string; role: string; status: string }[])
    .filter(u => u.role === "courier" && u.status === "active");

  const assignCourier = trpc.order.assignCourierToList.useMutation({
    onSuccess: (r) => {
      refresh();
      notify.success(t(
        `${r.listNumber} → ${r.courierName}: назначено заказов ${r.assigned} из ${r.total}`,
        `${r.listNumber} → ${r.courierName}: ${r.total} dan ${r.assigned} ta`,
      ));
    },
    onError: (e) => notify.error(errorText(e)),
    onSettled: () => setBusy(null),
  });

  const remove = trpc.order.deleteLoadingList.useMutation({
    onSuccess: (r) => { refresh(); notify.success(t(`Лист ${r.listNumber} удалён — заказы освобождены`, `${r.listNumber} o'chirildi — buyurtmalar bo'shatildi`)); },
    onError: (e) => notify.error(errorText(e)),
    onSettled: () => setBusy(null),
  });

  /** Следующий шаг по цепочке. У отгруженного его нет. */
  const nextStatus: Record<string, string | undefined> = {
    preparing: "ready", ready: "loading", loading: "loaded", loaded: "delivered",
  };

  const askAndDelete = async (id: number, listNumber: string, orders: number) => {
    const ok = await confirm({
      title: t("Удалить погрузочный лист?", "Yuklash varaqasi o'chirilsinmi?"),
      message: t(
        `Лист ${listNumber} будет удалён, а ${orders} ${plural(orders, "заказ", "заказа", "заказов")} из него можно будет собрать снова. Сами заказы не тронутся.`,
        `${listNumber} o'chiriladi va undagi ${orders} ta buyurtma bo'shatiladi — ularni qaytadan yig'ish mumkin bo'ladi. Buyurtmalarning o'ziga tegilmaydi.`,
      ),
      confirmText: t("Удалить", "O'chirish"),
      danger: true,
    });
    if (!ok) return;
    setBusy(id);
    remove.mutate({ listId: id });
  };

  const lists = data?.data ?? [];

  return (
    <>
      <AppModal
        open={open}
        onClose={() => onOpenChange(false)}
        title={t("Погрузочные листы", "Yuklash varaqalari")}
        subtitle={t("Незакрытый лист держит свои заказы — их нельзя собрать второй раз", "Yopilmagan varaqa buyurtmalarni ushlab turadi")}
        maxWidth={720}
      >
        {isLoading ? (
          <p className="pick-empty"><Loader2 size={16} className="animate-spin" /> {t("Загрузка…", "Yuklanmoqda…")}</p>
        ) : lists.length === 0 ? (
          <div className="pick-empty" data-tall="">
            <i className="icon-tile"><ClipboardList size={20} /></i>
            <b>{t("Листов пока нет", "Hozircha varaqalar yo'q")}</b>
            <span>{t("Выберите заказы в списке и соберите лист", "Ro'yxatdan buyurtmalarni tanlab varaqa yarating")}</span>
          </div>
        ) : (
          <div className="load-list">
            {lists.map(l => {
              const next = nextStatus[l.status];
              const done = l.status === "delivered";
              const working = busy === l.id;
              const tone = TONE[l.status] ?? "var(--color-info-text)";
              return (
                <section key={l.id}>
                  <div className="load-head">
                    <i className="icon-tile" style={{ "--tile": tone } as React.CSSProperties}>{done ? <PackageCheck size={19} /> : <ClipboardList size={19} />}</i>
                    <div>
                      <b>{l.listNumber}</b>
                      <small>{[t(`${l.totalOrders} ${plural(l.totalOrders, "заказ", "заказа", "заказов")}`, `${l.totalOrders} ta buyurtma`), l.agentName, done && l.courierName].filter(Boolean).join(" · ")}</small>
                      {/* Недостача видна в списке, а не только внутри строк. */}
                      {Number(l.shortLines) > 0 && <small data-tone="warning"><AlertTriangle size={13} />{t(`недостача: ${l.shortLines} поз.`, `kamomad: ${l.shortLines} ta`)}</small>}
                    </div>
                    <span className="state-pill" style={{ "--pill": tone } as React.CSSProperties}>{labelled(LOADING_LIST_STATUS_LABEL, l.status, lang)}</span>
                  </div>

                  <div className="load-tools">
                    {/*
                      Кто везёт — на виду, а не в карточке каждого заказа.

                      Пока курьера назначали поштучно, ответить «кто повезёт
                      этот лист» можно было, только открыв все его заказы по
                      очереди.
                    */}
                    {!done && (
                      <div className="load-courier">
                        {working && assignCourier.isPending ? <Loader2 size={16} className="animate-spin" /> : <Truck size={16} aria-hidden />}
                        <PremiumSelect
                          value={l.courierId ? String(l.courierId) : ""}
                          onChange={v => {
                            if (!v) return;
                            setBusy(l.id);
                            assignCourier.mutate({ listId: l.id, courierId: Number(v) });
                          }}
                          width="100%"
                          aria-label={t("Кому отдать рейс", "Reysni kimga berish")}
                          options={[
                            { value: "", label: t("Курьер не назначен", "Kuryer tayinlanmagan") },
                            ...courierOptions.map(c => ({ value: String(c.id), label: c.name })),
                          ]}
                        />
                      </div>
                    )}
                    <button
                      type="button" className="tool-btn" disabled={printing === l.id} onClick={() => void reprint(l.id)}
                      aria-label={t("Печать листа", "Varaqani chop etish")} title={t("Напечатать лист ещё раз", "Varaqani qayta chop etish")}
                      data-testid={`list-print-${l.id}`}
                    >
                      {printing === l.id ? <Loader2 size={17} className="animate-spin" /> : <Printer size={17} />}
                    </button>
                    {/* Удалить можно только неотгруженный: отгруженный ничего
                        не держит и остаётся записью о факте. */}
                    {!done && (
                      <button
                        type="button" className="tool-btn" data-tone="danger" disabled={working || remove.isPending}
                        onClick={() => void askAndDelete(l.id, l.listNumber, l.totalOrders)}
                        aria-label={t("Удалить лист", "Varaqani o'chirish")} title={t("Удалить лист и освободить заказы", "Varaqani o'chirib buyurtmalarni bo'shatish")}
                      >
                        {working && remove.isPending ? <Loader2 size={17} className="animate-spin" /> : <Trash2 size={17} />}
                      </button>
                    )}
                    {/* «Готов» — только через сборку по строкам: кнопка статуса здесь уступает место сборке. */}
                    {l.status === "preparing" ? (
                      <button type="button" className="tool-btn tool-btn-wide" data-tone="primary" disabled={working} aria-expanded={picking === l.id} onClick={() => setPicking(picking === l.id ? null : l.id)}>
                        <ListChecks size={17} /> {t("Собрать", "Yig'ish")}
                      </button>
                    ) : next && (
                      <button type="button" className="tool-btn tool-btn-wide" data-tone="primary" disabled={working || advance.isPending} onClick={() => { setBusy(l.id); advance.mutate({ listId: l.id, status: next }); }}>
                        {working && advance.isPending ? <Loader2 size={17} className="animate-spin" /> : <ChevronRight size={17} />}
                        {labelled(LOADING_LIST_STATUS_LABEL, next, lang)}
                      </button>
                    )}
                  </div>
                  {picking === l.id && l.status === "preparing" && <PickingPanel listId={l.id} onClose={() => setPicking(null)} />}
                </section>
              );
            })}
          </div>
        )}
      </AppModal>
      {dialog}
    </>
  );
}
