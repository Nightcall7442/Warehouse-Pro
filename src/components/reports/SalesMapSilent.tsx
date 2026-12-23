import { useState, type CSSProperties } from "react";
import { CalendarPlus, Crosshair, ExternalLink, FileDown, MapPinOff } from "lucide-react";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { RowCard } from "@/components/RowCard";
import type { SalesShopState, SilentShop } from "@contracts/sales-map";
import { lightColorLabel, lightReasonText } from "@contracts/shop-light";
import { isNoOrderReason, noOrderReasonText } from "@contracts/no-order-reason";
import { dmy } from "./report-period";
import { LIGHT_DOT, nb, STATE_DOT } from "./sales-map-text";
import { MapAction } from "./SalesMapAreas";

type T = (ru: string, uz: string) => string;

/** Почему магазин замолчал: светофор и последний визит без заказа. */
export function SilentWhy({ s, lang, t }: { s: SilentShop; lang: string; t: T }) {
  const { fmt } = useCurrency();
  return (
    <>
      {s.light && s.light.reasons.length > 0 && (
        <span className="block">{s.light.reasons.map(x => lightReasonText(x, lang, n => nb(fmt(n)))).join(" · ")}</span>
      )}
      {s.lastNoOrder && (
        <span className="block">
          {t("Визит без заказа", "Buyurtmasiz tashrif")} {dmy(s.lastNoOrder.date)}: {noOrderReasonText(isNoOrderReason(s.lastNoOrder.reason) ? s.lastNoOrder.reason : null, s.lastNoOrder.note, lang)}
        </span>
      )}
    </>
  );
}

/** «Перестали заказывать»: сначала те, кто брал больше всего. */
export function SalesMapSilent({ silent, titleOf, canPlan, onShow, onPlan, onExport, lang, t }: {
  silent: SilentShop[]; titleOf: (areaKey: string) => string; canPlan: boolean;
  onShow: (id: number) => void; onPlan: (s: SilentShop) => void; onExport: () => void; lang: string; t: T;
}) {
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const [shown, setShown] = useState(phone ? 6 : 12);

  const name = (s: SilentShop) => (
    <span className="report-dot" title={s.light ? lightColorLabel(s.light.color, lang) : undefined}
      style={{ "--dot": s.light ? LIGHT_DOT[s.light.color] : STATE_DOT.silent } as CSSProperties}>
      <b>{s.name}</b>{s.agentName && <small> · {s.agentName}</small>}
    </span>
  );
  const actions = (s: SilentShop) => (
    <div className="report-acts">
      {s.hasGps && <MapAction onClick={() => onShow(s.id)} icon={<Crosshair size={15} aria-hidden />} label={t("На карте", "Xaritada")} />}
      <MapAction to={`/shops/${s.id}`} icon={<ExternalLink size={15} aria-hidden />} label={t("Открыть", "Ochish")} />
      {canPlan && <MapAction onClick={() => onPlan(s)} icon={<CalendarPlus size={15} aria-hidden />} label={t("Визит", "Tashrif")} />}
    </div>
  );

  return (
    <section className="report-panel" data-testid="sales-map-silent">
      <div className="report-head" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
        <div className="min-w-0">
          <h3>{t(`Перестали заказывать — ${silent.length}`, `Buyurtmani to'xtatganlar — ${silent.length}`)}</h3>
          <p style={{ margin: "3px 0 0" }}>
            {t("Сначала те, кто в прошлом периоде брал больше всего. Цвет — светофор магазина: долг и ритм заказов.", "Avval o'tgan davrda eng ko'p olganlar. Rang — do'kon svetofori: qarz va buyurtma ritmi.")}
          </p>
        </div>
        <button type="button" onClick={onExport} disabled={silent.length === 0} className={"tool-btn" + (phone ? "" : " tool-btn-wide")} aria-label="Excel">
          <FileDown size={phone ? 18 : 15} aria-hidden />{!phone && "Excel"}
        </button>
      </div>
      {silent.length === 0 ? (
        <p className="report-empty">{t("Все, кто заказывал раньше, заказывают и сейчас", "Avval buyurtma berganlarning hammasi hozir ham buyurtma beradi")}</p>
      ) : phone || tablet ? (
        <div className="list-flat" data-testid="sales-map-silent-table">
          {silent.slice(0, shown).map(s => (
            <RowCard key={s.id} testId="sales-map-silent-row" title={name(s)} value={fmt(s.prevRevenue, phone)}
              note={<>
                <span className="block">{titleOf(s.areaKey)}{s.lastOrderDay ? ` · ${t("последний заказ", "oxirgi buyurtma")} ${dmy(s.lastOrderDay)}` : ""}</span>
                <SilentWhy s={s} lang={lang} t={t} />
              </>}>
              {actions(s)}
            </RowCard>
          ))}
        </div>
      ) : (
        <table className="report-table" data-testid="sales-map-silent-table">
          <thead><tr>
            <th>{t("Магазин", "Do'kon")}</th>
            <th>{t("Район", "Hudud")}</th>
            <th className="num">{t("До периода", "Davrdan oldin")}</th>
            <th data-gap>{t("Последний заказ", "Oxirgi buyurtma")}</th>
            <th />
          </tr></thead>
          <tbody>
            {silent.slice(0, shown).map(s => (
              <tr key={s.id} data-testid="sales-map-silent-row">
                <td>{name(s)}<small><SilentWhy s={s} lang={lang} t={t} /></small></td>
                <td data-quiet>{titleOf(s.areaKey)}</td>
                <td className="num" style={{ fontWeight: 700 }}>{fmt(s.prevRevenue)}</td>
                <td data-gap data-quiet style={{ whiteSpace: "nowrap" }}>{s.lastOrderDay ? dmy(s.lastOrderDay) : "—"}</td>
                <td>{actions(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {silent.length > shown && (
        <button type="button" onClick={() => setShown(n => n + 20)} className="neo-btn tap report-more">
          {t(`Показать ещё (осталось ${silent.length - shown})`, `Yana ko'rsatish (qoldi ${silent.length - shown})`)}
        </button>
      )}
    </section>
  );
}

/** Магазины без координат — со ссылкой туда, где их ставят. */
export function SalesMapNoGps({ shops, total, titleOf, canFix, t }: {
  shops: Array<{ id: number; name: string; areaKey: string; revenue: number; state: SalesShopState }>;
  total: number; titleOf: (areaKey: string) => string; canFix: boolean; t: T;
}) {
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const list = shops.slice(0, phone ? 6 : 10);
  return (
    <section className="report-panel" data-testid="sales-map-nogps">
      <div className="report-note">
        <MapPinOff size={18} aria-hidden />
        <span>
          {t(`Магазинов без координат: ${total}. На карте их нет, в районах и списках выше они есть.`, `Koordinatasiz do'konlar: ${total}. Xaritada ular yo'q, yuqoridagi hududlar va ro'yxatlarda bor.`)}
          {" "}
          {canFix
            ? t("Координаты ставят в карточке магазина: «Изменить» → «Координаты» (точка или ссылка на карту).", "Koordinata do'kon kartasida qo'yiladi: «O'zgartirish» → «Koordinatalar» (nuqta yoki xarita havolasi).")
            : t("Координаты ставит директор или офис в карточке магазина.", "Koordinatani direktor yoki ofis do'kon kartasida qo'yadi.")}
        </span>
      </div>
      <div className="report-rows" data-wrap>
        {list.map(s => (
          <div key={s.id} data-testid="sales-map-nogps-row">
            <span className="report-dot" style={{ "--dot": STATE_DOT[s.state] } as CSSProperties}>
              <b>{s.name}</b><small> · {titleOf(s.areaKey)} · <span style={{ whiteSpace: "nowrap" }}>{fmt(s.revenue)}</span></small>
            </span>
            {canFix
              ? <MapAction to={`/shops/${s.id}?edit=gps`} icon={<MapPinOff size={15} aria-hidden />} label={t("Указать координаты", "Koordinata kiritish")} testid="sales-map-fix-gps" />
              : <MapAction to={`/shops/${s.id}`} icon={<ExternalLink size={15} aria-hidden />} label={t("Открыть", "Ochish")} />}
          </div>
        ))}
      </div>
      {total > list.length && (
        <p className="report-hint" style={{ marginTop: 10 }}>
          {t(`Показаны самые денежные; всего без координат — ${total}`, `Eng daromadlilari ko'rsatilgan; jami koordinatasiz — ${total}`)}
        </p>
      )}
    </section>
  );
}
