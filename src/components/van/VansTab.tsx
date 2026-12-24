import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCan } from "@/hooks/useCan";
import { useCurrency } from "@/hooks/useCurrency";
import { SectionNotice } from "@/components/SectionNotice";
import { KpiIcon } from "@/components/KpiIcon";
import { formatQty } from "@/lib/format";
import { errorText } from "@/lib/error-text";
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
    <div className="van-stack">
      {vans.data.length === 0 ? (
        <SectionNotice kind="empty" message={t("Машин нет — заведите их в Настройки → Ван-селлинг", "Mashina yo'q — Sozlamalar → Van-selling bo'limida qo'shing")} />
      ) : (
        <div className="van-grid">
          {vans.data.map(v => {
            const go = (action: Action) => setOpen({ action, van: v });
            const ready = v.status === "active" && v.driverId != null;
            return (
              <section key={v.id} className="van-card" data-off={v.status === "active" ? undefined : ""} data-testid={`van-card-${v.id}`}>
                <header>
                  <KpiIcon icon={Truck} color="amber" size={44} iconSize={21} />
                  <p>
                    <b>{v.name}</b>
                    <small>{[v.plate, v.driverName ?? t("без водителя", "haydovchisiz")].filter(Boolean).join(" · ")}</small>
                  </p>
                  <p data-side="">
                    <b data-tone={v.units > 0 ? undefined : "quiet"}>{fmt(v.value)}</b>
                    <small>{v.units > 0 ? `${v.items} ${t("поз.", "poz.")} · ${formatQty(v.units)} ${t("ед.", "dona")}` : t("пусто", "bo'sh")}</small>
                  </p>
                </header>
                <div className="van-acts">
                  {canStock && <button type="button" className="row-btn tap" disabled={!ready} onClick={() => go("load")} data-testid={`van-load-${v.id}`}><ArrowDownToLine size={16} />{t("Загрузить", "Yuklash")}</button>}
                  {canStock && <button type="button" className="row-btn tap" disabled={v.units <= 0} onClick={() => go("unload")} data-testid={`van-unload-${v.id}`}><ArrowUpFromLine size={16} />{t("Вернуть часть", "Qismini qaytarish")}</button>}
                  <button type="button" className="row-btn tap" disabled={!ready || v.units <= 0} onClick={() => go("sale")} data-testid={`van-sale-${v.id}`}><ShoppingCart size={16} />{t("Продать", "Sotish")}</button>
                  {canSettle && <button type="button" className="row-btn row-btn-main tap" disabled={v.driverId == null} onClick={() => go("settle")} data-testid={`van-settle-${v.id}`}><ClipboardCheck size={16} />{t("Вечерний расчёт", "Kechki hisob-kitob")}</button>}
                </div>
              </section>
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
