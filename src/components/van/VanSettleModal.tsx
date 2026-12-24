import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useConfirm } from "@/components/ConfirmDialog";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { AppModal, modalSectionLabel } from "@/components/ui/AppModal";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { SectionNotice } from "@/components/SectionNotice";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { COLORS, thStyle, tdStyle } from "@/components/users/types";
import { Check, X } from "lucide-react";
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
  return (
    <AppModal open onClose={onClose} dirty={Object.keys(counted).length > 0 || cash !== ""} maxWidth={820} title={t(`Вечерний расчёт «${van.name}»`, `«${van.name}» kechki hisob-kitobi`)} subtitle={van.driverName ?? undefined}
      footer={
        <div className="flex gap-2 flex-wrap items-center">
          <button type="button" className="neo-btn-primary flex items-center gap-2" onClick={submit} disabled={!day.data || nothing || day.isFetching || settle.isPending} data-testid="van-settle-submit"><Check size={16} /> {t("Провести расчёт", "Hisob-kitobni o'tkazish")}</button>
          <button type="button" className="neo-btn flex items-center gap-2" onClick={onClose}><X size={16} /> {t("Отмена", "Bekor")}</button>
          {(goodsShort > 0 || cashShort > 0) && <span className="text-sm font-data" style={{ color: "var(--color-danger-text)" }} data-testid="van-settle-shortage">{t("Недостача", "Kamomad")}: {fmt(goodsShort + Math.max(0, cashShort))}</span>}
        </div>
      }>
      {dialog}
      {day.isError ? <SectionNotice kind="error" message={errorText(day.error)} onRetry={() => day.refetch()} /> : !day.data || !totals ? <SectionNotice kind="empty" message={t("Загрузка…", "Yuklanmoqda…")} />
        : nothing ? <SectionNotice kind="empty" message={t("Рассчитывать нечего: машина пуста, деньги приняты", "Hisoblaydigan narsa yo'q: mashina bo'sh, pul qabul qilingan")} /> : (
        <div className="space-y-5">
          <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(130px,1fr))]">
            {([
              [t("Продажи", "Sotuvlar"), `${fmt(totals.total)} · ${totals.count}`],
              [t("Наличные у курьера", "Kuryerdagi naqd"), fmt(totals.cash)],
              [t("Карта и перевод", "Karta va o'tkazma"), fmt(totals.nonCash)],
              [t("В долг магазинам", "Do'konlar qarziga"), fmt(totals.credit)],
            ] as const).map(([label, value]) => (
              <div key={label}><div className="text-xs" style={{ color: COLORS.textTertiary }}>{label}</div><div className="font-data" style={{ fontSize: "16px", fontWeight: 700, color: COLORS.textPrimary }}>{value}</div></div>
            ))}
          </div>

          {stock.length > 0 && (
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className={modalSectionLabel} style={{ color: COLORS.textTertiary, marginBottom: 0 }}>{t("Товар в машине", "Mashinadagi tovar")}</span>
                <button type="button" className="neo-btn neo-btn-sm" onClick={() => setCounted(Object.fromEntries(stock.map(l => [l.productId, String(l.onHand)])))} data-testid="van-settle-all"><Check size={14} /> {t("Всё на месте", "Hammasi joyida")}</button>
              </div>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead><tr>
                    <th style={thStyle}>{t("Товар", "Tovar")}</th><th style={{ ...thStyle, textAlign: "right" }}>{t("Загружено", "Yuklangan")}</th><th style={{ ...thStyle, textAlign: "right" }}>{t("Продано", "Sotilgan")}</th>
                    <th style={{ ...thStyle, textAlign: "right" }}>{t("Должно быть", "Bo'lishi kerak")}</th><th style={{ ...thStyle, textAlign: "right" }}>{t("Вернул", "Qaytardi")}</th><th style={{ ...thStyle, textAlign: "right" }}>{t("Разница", "Farq")}</th>
                  </tr></thead>
                  <tbody>{stock.map(l => {
                    const v = counted[l.productId] ?? "";
                    const diff = v === "" ? null : round2(Number(v) - l.onHand);
                    return (
                      <tr key={l.productId}>
                        <td style={tdStyle}>{l.name}</td>
                        <td className="font-data" style={{ ...tdStyle, textAlign: "right", color: COLORS.textSecondary }}>{formatQty(l.loaded)}</td>
                        <td className="font-data" style={{ ...tdStyle, textAlign: "right", color: COLORS.textSecondary }}>{formatQty(l.sold)}</td>
                        <td className="font-data" style={{ ...tdStyle, textAlign: "right", fontWeight: 600 }}>{formatQty(l.onHand)}</td>
                        <td style={{ ...tdStyle, textAlign: "right" }}><DecimalInput className="neo-input font-data" style={{ width: 96, textAlign: "right" }} value={v} onValueChange={x => setCounted(c => ({ ...c, [l.productId]: x }))} aria-label={l.name} data-testid={`van-count-${l.productId}`} /></td>
                        <td className="font-data" style={{ ...tdStyle, textAlign: "right", fontWeight: 600, whiteSpace: "nowrap", color: !diff ? COLORS.textTertiary : diff < 0 ? "var(--color-danger-text)" : "var(--color-warning-text)" }}>{diff == null ? "—" : diff === 0 ? "0" : diff < 0 ? `${formatQty(diff)} · ${fmt(-diff * l.unitPrice)}` : `+${formatQty(diff)}`}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            </div>
          )}

          {claimed > 0 && (
            <div>
              <span className={modalSectionLabel} style={{ color: COLORS.textTertiary }}>{t("Наличные", "Naqd pul")}</span>
              <div className="flex flex-wrap items-center gap-3">
                <SumInput className="neo-input font-data" style={{ width: 180 }} value={cash} onValueChange={setCash} aria-label={t("Курьер отдал наличными", "Kuryer naqd berdi")} placeholder={t("Сколько отдал", "Qancha berdi")} data-testid="van-settle-cash" />
                <button type="button" className="neo-btn neo-btn-sm" onClick={() => setCash(String(claimed))} data-testid="van-settle-cash-all">{t("Вся сумма", "Butun summa")} · {fmt(claimed)}</button>
                {cashShort > 0 && <span className="text-sm" style={{ color: "var(--color-danger-text)" }}>{t("не хватает", "yetishmaydi")} {fmt(cashShort)}</span>}
              </div>
            </div>
          )}
          <input className="neo-input w-full" maxLength={300} value={note} onChange={e => setNote(e.target.value)} placeholder={t("Примечание (необязательно)", "Izoh (ixtiyoriy)")} />
        </div>
      )}
    </AppModal>
  );
}
