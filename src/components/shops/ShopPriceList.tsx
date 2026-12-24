import { Tag } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCan } from "@/hooks/useCan";
import { useAuth } from "@/hooks/useAuth";
import { notify } from "@/lib/toast";
import { KpiIcon } from "@/components/KpiIcon";
import { PremiumSelect } from "@/components/PremiumSelect";
import { errorText } from "@/lib/error-text";
import { formatPct } from "@/lib/format";

/*
  Прайс-лист магазина — на его карточке, а не только в настройках.

  Раньше список назначался из «Настройки → Прайс-листы → магазины», и на
  карточке магазина нельзя было ни увидеть, ни сменить, по каким ценам он
  покупает. Здесь — один выбор: «по карточке товара» или список; он же
  подставляется в новый заказ по умолчанию.
*/
export function ShopPriceList({ shopId }: { shopId: number }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { user } = useAuth();
  const can = useCan();
  const utils = trpc.useUtils();
  const q = trpc.priceList.forShop.useQuery({ shopId });
  const set = trpc.priceList.setForShop.useMutation({
    onSuccess: () => { utils.priceList.forShop.invalidate({ shopId }); utils.product.invalidate(); notify.success(t("Прайс-лист магазина изменён", "Do'kon narxlar ro'yxati o'zgartirildi")); },
    onError: e => notify.error(errorText(e)),
  });
  const canManage = (user?.role === "ceo" || user?.role === "operator") && can("prices.manage");
  if (!q.data) return null;
  if (q.data.lists.length === 0 && !q.data.current) return null;
  const label = (l: { name: string; markupPct: string | null }) => l.markupPct != null ? `${l.name} (${formatPct(l.markupPct, { digits: 2, signed: true })})` : l.name;
  return (
    <section className="section-card" data-testid="shop-price-list">
      <div className="section-card-head">
        <div className="card-title"><KpiIcon icon={Tag} color="purple" size={38} iconSize={18} />
          <div><h2>{t("Прайс-лист", "Narxlar ro'yxati")}</h2><p>{t("По этим ценам считаются заказы магазина", "Do'kon buyurtmalari shu narxlar bo'yicha hisoblanadi")}</p></div>
        </div>
      </div>
      <div className="section-card-body">
        {canManage ? (
          <PremiumSelect
            value={q.data.current ? String(q.data.current.id) : ""}
            onChange={v => set.mutate({ shopId, priceListId: v ? Number(v) : null })}
            options={[{ value: "", label: t("По карточке товара", "Tovar kartasi bo'yicha") }, ...q.data.lists.map(l => ({ value: String(l.id), label: label(l) }))]}
            width="100%"
            aria-label={t("Прайс-лист", "Narxlar ro'yxati")}
          />
        ) : (
          <b style={{ fontSize: 15, color: "var(--color-text-primary)" }}>{q.data.current ? q.data.current.name : t("По карточке товара", "Tovar kartasi bo'yicha")}</b>
        )}
      </div>
    </section>
  );
}
