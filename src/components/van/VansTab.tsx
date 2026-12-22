import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCan } from "@/hooks/useCan";
import { useCurrency } from "@/hooks/useCurrency";
import { SectionNotice } from "@/components/SectionNotice";
import { formatQty } from "@/lib/format";
import { errorText } from "@/lib/error-text";
import { F, COLORS } from "@/components/users/types";
import { Truck, ArrowDownToLine, ArrowUpFromLine, ClipboardCheck, ShoppingCart } from "lucide-react";
import { VanMoveModal } from "./VanMoveModal";
import { VanSaleModal } from "./VanSaleModal";
import { VanSettleModal } from "./VanSettleModal";
import { VanHistory } from "./VanHistory";

/*
  Машины на складе: утром загрузить, днём продать за водителя, вечером
  рассчитаться. Ниже — прошлые расчёты и долги за недостачу.
*/
type Action = "load" | "unload" | "sale" | "settle";
export type VanRef = { id: number; name: string; driverName: string | null };

export function VansTab() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const can = useCan();
  const vans = trpc.van.list.useQuery();
  const [open, setOpen] = useState<{ action: Action; van: VanRef } | null>(null);
  const close = () => setOpen(null);
  const canStock = can("warehouse.adjust");
  const canSettle = canStock && can("payments.accept");

  if (vans.isError) return <SectionNotice kind="error" message={errorText(vans.error)} onRetry={() => vans.refetch()} />;
  if (!vans.data) return <SectionNotice kind="empty" message={t("Загрузка…", "Yuklanmoqda…")} />;

  return (
    <div className="space-y-4">
      {vans.data.length === 0 ? (
        <SectionNotice kind="empty" message={t("Машин нет — заведите их в Настройки → Ван-селлинг", "Mashina yo'q — Sozlamalar → Van-selling bo'limida qo'shing")} />
      ) : (
        <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))]">
          {vans.data.map(v => {
            const go = (action: Action) => setOpen({ action, van: v });
            const ready = v.status === "active" && v.driverId != null;
            return (
              <div key={v.id} className="neo-card neo-card-static" style={{ borderRadius: "20px", padding: "16px", opacity: v.status === "active" ? 1 : 0.6 }} data-testid={`van-card-${v.id}`}>
                <div className="flex items-start justify-between gap-2">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontFamily: F.display, fontSize: "15px", fontWeight: 700, color: COLORS.textPrimary }}><Truck size={15} style={{ display: "inline", marginRight: 6, color: "var(--color-primary-text)" }} />{v.name}{v.plate ? <span className="font-data" style={{ color: COLORS.textTertiary, fontWeight: 500 }}> · {v.plate}</span> : null}</div>
                    <div style={{ fontSize: "12px", color: COLORS.textSecondary, marginTop: 2 }}>{v.driverName ?? t("без водителя", "haydovchisiz")}</div>
                  </div>
                  <div className="text-right">
                    <div className="font-data" style={{ fontSize: "18px", fontWeight: 700, color: v.units > 0 ? COLORS.textPrimary : COLORS.textTertiary }}>{fmt(v.value)}</div>
                    <div style={{ fontSize: "11px", color: COLORS.textTertiary }}>{v.units > 0 ? `${v.items} ${t("поз.", "poz.")} · ${formatQty(v.units)} ${t("ед.", "dona")}` : t("пусто", "bo'sh")}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  {canStock && <button type="button" className="neo-btn neo-btn-sm" disabled={!ready} onClick={() => go("load")} data-testid={`van-load-${v.id}`}><ArrowDownToLine size={14} /> {t("Загрузить", "Yuklash")}</button>}
                  {canStock && <button type="button" className="neo-btn neo-btn-sm" disabled={v.units <= 0} onClick={() => go("unload")} data-testid={`van-unload-${v.id}`}><ArrowUpFromLine size={14} /> {t("Вернуть часть", "Qismini qaytarish")}</button>}
                  <button type="button" className="neo-btn neo-btn-sm" disabled={!ready || v.units <= 0} onClick={() => go("sale")} data-testid={`van-sale-${v.id}`}><ShoppingCart size={14} /> {t("Продать", "Sotish")}</button>
                  {canSettle && <button type="button" className="neo-btn neo-btn-sm" disabled={v.driverId == null} onClick={() => go("settle")} data-testid={`van-settle-${v.id}`}><ClipboardCheck size={14} /> {t("Вечерний расчёт", "Kechki hisob-kitob")}</button>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <VanHistory canRepay={can("payments.accept")} />
      {open && (open.action === "load" || open.action === "unload") && <VanMoveModal direction={open.action} van={open.van} onClose={close} />}
      {open?.action === "sale" && <VanSaleModal van={open.van} onClose={close} />}
      {open?.action === "settle" && <VanSettleModal van={open.van} onClose={close} />}
    </div>
  );
}
