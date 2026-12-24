import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useConfirm } from "@/components/ConfirmDialog";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { AppModal, modalSectionLabel } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { SectionNotice } from "@/components/SectionNotice";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { Check } from "lucide-react";
import type { VanRef } from "./VansTab";

/*
  Вечерний расчёт: товар и деньги одним документом.

  Количество не подставлено заранее: поле, заполненное учётным остатком,
  проводят не глядя, и недостача не всплывает никогда. Сошлось всё — для этого
  есть кнопка «Всё на месте», и это осознанное нажатие.
*/
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function VanSettleModal({ van, onClose }: { van: VanRef; onClose: () => void }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const { confirm, dialog } = useConfirm();
  const invalidate = useInvalidateOrderCaches();
  // Расчёт — только по свежим числам: пока окно закрыто, курьер продавал.
  const day = trpc.van.day.useQuery({ vanId: van.id }, { staleTime: 0, refetchOnMount: "always" });
  const [counted, setCounted] = useState<Record<number, string>>({});
  const [cash, setCash] = useState("");
  const [note, setNote] = useState("");

  const stock = (day.data?.lines ?? []).filter(l => l.onHand > 0);
  const claimed = day.data?.totals.cash ?? 0;
  const left = stock.filter(l => (counted[l.productId] ?? "") === "").length;
  const cashLeft = claimed > 0 && cash === "";
  const goodsShort = round2(stock.reduce((s, l) => (counted[l.productId] ?? "") === "" ? s : s + round2(Math.max(0, round2(l.onHand - Number(counted[l.productId]))) * l.unitPrice), 0));
  const cashShort = cash === "" ? 0 : round2(claimed - Number(cash));
  const nothing = day.data != null && !stock.length && day.data.sales.every(s => s.closed);

  const settle = trpc.van.settle.useMutation({
    onSuccess: r => {
      invalidate();
      if (r.goodsShortage > 0 || r.cashShortage > 0) notify.success(t(`Расчёт проведён. Недостача: товар ${fmt(r.goodsShortage)}, наличные ${fmt(r.cashShortage)}`, `Hisob-kitob o'tkazildi. Kamomad: tovar ${fmt(r.goodsShortage)}, naqd ${fmt(r.cashShortage)}`));
      else notify.success(t("Расчёт проведён, всё сошлось", "Hisob-kitob o'tkazildi, hammasi to'g'ri"));
      onClose();
    },
    onError: e => { notify.error(errorText(e)); day.refetch(); },
  });

  const submit = async () => {
    if (!day.data) return;
    if (left) return notify.error(t(`Посчитайте все товары — осталось ${left}`, `Barcha tovarlarni sanang — ${left} ta qoldi`));
    if (cashLeft) return notify.error(t("Укажите, сколько наличных отдал курьер", "Kuryer qancha naqd berganini kiriting"));
    if (cashShort < 0) return notify.error(t("Наличных больше, чем записано продажами", "Naqd pul sotuvlardagidan ko'p"));
    const who = van.driverName ?? "";
    const parts = [
      ...(goodsShort > 0 ? [t(`товара не хватает на ${fmt(goodsShort)} — это станет долгом`, `${fmt(goodsShort)} lik tovar yetishmaydi — bu qarzga yoziladi`)] : []),
      ...(cashShort > 0 ? [t(`наличных не хватает ${fmt(cashShort)} — это недостача для удержания из зарплаты`, `naqd ${fmt(cashShort)} yetishmaydi — bu ish haqidan ushlanadigan kamomad`)] : []),
    ];
    if (parts.length && !(await confirm({ title: t("Есть недостача", "Kamomad bor"), message: `${who}: ${parts.join("; ")}. ${t("Провести расчёт?", "Hisob-kitob o'tkazilsinmi?")}`, confirmText: t("Провести", "O'tkazish"), danger: true }))) return;
    settle.mutate({
      vanId: van.id, lines: stock.map(l => ({ productId: l.productId, expected: l.onHand, returned: Number(counted[l.productId]) })),
      cashExpected: claimed, cashReceived: Number(cash || 0), note: note.trim() || undefined,
    });
  };

  const totals = day.data?.totals;
  const short = goodsShort + Math.max(0, cashShort);
  return (
    <AppModal open onClose={onClose} dirty={Object.keys(counted).length > 0 || cash !== ""} maxWidth={680} title={t(`Вечерний расчёт «${van.name}»`, `«${van.name}» kechki hisob-kitobi`)} subtitle={van.driverName ?? undefined}
      footer={<ModalFoot onCancel={onClose} icon={Check} label={t("Провести расчёт", "Hisob-kitobni o'tkazish")} busy={settle.isPending}
        disabled={!day.data || nothing || day.isFetching} onSubmit={submit} testId="van-settle-submit"
        note={short > 0 && <p className="modal-foot-line" data-testid="van-settle-shortage"><span>{t("Недостача", "Kamomad")}</span><b data-tone="danger">{fmt(short)}</b></p>} />}>
      {dialog}
      {day.isError ? <SectionNotice kind="error" message={errorText(day.error)} onRetry={() => day.refetch()} /> : !day.data || !totals ? <SectionNotice kind="empty" message={t("Загрузка…", "Yuklanmoqda…")} />
        : nothing ? <SectionNotice kind="empty" message={t("Рассчитывать нечего: машина пуста, деньги приняты", "Hisoblaydigan narsa yo'q: mashina bo'sh, pul qabul qilingan")} /> : (
        <>
          <div className="wells" data-bare="">
            {([
              [t("Продажи", "Sotuvlar"), fmt(totals.total), `${t("продаж", "sotuv")}: ${totals.count}`],
              [t("Наличные у курьера", "Kuryerdagi naqd"), fmt(totals.cash), null],
              [t("Карта и перечисление", "Karta va o'tkazma"), fmt(totals.nonCash), null],
              [t("В долг магазинам", "Do'konlar qarziga"), fmt(totals.credit), null],
            ] as const).map(([label, value, sub]) => (
              <div key={label}><span>{label}</span><b>{value}</b>{sub && <small>{sub}</small>}</div>
            ))}
          </div>

          {stock.length > 0 && (
            <div>
              <div className="modal-line">
                <p className={modalSectionLabel}>{t("Сколько вернулось", "Qancha qaytdi")}</p>
                <button type="button" className="row-btn row-btn-main tap" onClick={() => setCounted(Object.fromEntries(stock.map(l => [l.productId, String(l.onHand)])))} data-testid="van-settle-all"><Check size={16} />{t("Всё на месте", "Hammasi joyida")}</button>
              </div>
              <div className="count-list">
                {stock.map(l => {
                  const v = counted[l.productId] ?? "";
                  const diff = v === "" ? null : round2(Number(v) - l.onHand);
                  return (
                    <div key={l.productId} className="count-row">
                      <p>
                        <b>{l.name}</b>
                        <small>{t("Должно быть", "Bo'lishi kerak")} <strong>{formatQty(l.onHand)}</strong> · {t("загружено", "yuklangan")} {formatQty(l.loaded)}, {t("продано", "sotilgan")} {formatQty(l.sold)}</small>
                        {!!diff && <em data-tone={diff < 0 ? "danger" : "warning"}>{diff < 0
                          ? `${t("не хватает", "yetishmaydi")} ${formatQty(-diff)} · ${fmt(-diff * l.unitPrice)}`
                          : `${t("лишнее", "ortiqcha")} ${formatQty(diff)}`}</em>}
                      </p>
                      <DecimalInput className="neo-input" placeholder="—" value={v} onValueChange={x => setCounted(c => ({ ...c, [l.productId]: x }))} aria-label={l.name} data-testid={`van-count-${l.productId}`} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {claimed > 0 && (
            <div>
              <div className="modal-line">
                <p className={modalSectionLabel}>{t("Наличные", "Naqd pul")}</p>
                <button type="button" className="row-btn row-btn-main tap" onClick={() => setCash(String(claimed))} data-testid="van-settle-cash-all"><Check size={16} />{t("Вся сумма", "Butun summa")}</button>
              </div>
              <label className="field">
                <span>{t("Курьер отдал наличными", "Kuryer naqd berdi")}</span>
                <SumInput className="neo-input done-paid" value={cash} onValueChange={setCash} placeholder={fmt(claimed)} data-testid="van-settle-cash" />
                {cashShort > 0 && <small data-tone="danger">{t("Не хватает", "Yetishmaydi")} {fmt(cashShort)}</small>}
                {cashShort < 0 && <small data-tone="danger">{t("Больше, чем записано продажами", "Sotuvlardagidan ko'p")}</small>}
              </label>
            </div>
          )}
          <label className="field">
            <span>{t("Примечание", "Izoh")}</span>
            <input className="neo-input" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder={t("Необязательно", "Ixtiyoriy")} />
          </label>
        </>
      )}
    </AppModal>
  );
}
