import { ArrowLeftRight, CalendarClock, CheckCircle2, Loader2, Tag, Trash2 } from "lucide-react";
import { useLang, useTranslate } from "@/i18n";
import { formatQty } from "@/lib/format";
import { useMoney } from "./use-money";
import { groupOf, moneyOf, reasonOf, showDay, VERDICT_LABEL, type ExpiryRowView } from "./expiry-view";

/**
 * Партия на складе: что это, уйдёт ли само, сколько денег сгорит и что сделать.
 *
 * Полоска слева — тот же цвет, что у вердикта: список читается по краю, не по
 * словам. На широком экране — четыре столбца, на планшете — два, на телефоне те
 * же блоки друг под другом, и кнопка во всю ширину.
 */
export function ExpiryRow({ r, seesCost, canPrice, canAdjust, opening, clearing, onMarkdown, onClear, onWriteOff, onMove }: {
  r: ExpiryRowView; seesCost: boolean; canPrice: boolean; canAdjust: boolean; opening: boolean; clearing: boolean;
  onMarkdown: () => void; onClear: () => void; onWriteOff: () => void; onMove: () => void;
}) {
  const { lang } = useLang();
  const t = useTranslate();
  const verdict = VERDICT_LABEL[r.verdict];
  const group = groupOf(r.verdict);
  // Цвет срока — по дням, а не по вердикту: «19 дн.» не горит, даже если продаж нет.
  const dayTone = r.daysLeft <= 7 ? "danger" : r.daysLeft <= 14 ? "warning" : "quiet";
  const days = r.daysLeft < 0
    ? t(`${-r.daysLeft} дн. назад`, `${-r.daysLeft} kun oldin`)
    : r.daysLeft === 0 ? t("сегодня", "bugun") : t(`${r.daysLeft} дн.`, `${r.daysLeft} kun`);

  return (
    <article className="expiry-row" data-tone={verdict.tone} data-testid={`expiry-row-${r.batchId}`}>
      <div data-part="what">
        <h3>{r.productName ?? "—"}</h3>
        <small>{[r.productCode, r.batchNumber && `${t("партия", "partiya")} ${r.batchNumber}`, r.warehouseName].filter(Boolean).join(" · ")}</small>
        <p className="expiry-when">
          <span className="state-pill" data-tone={dayTone} data-plain=""><CalendarClock size={13} />{days}</span>
          <span>{t(`до ${showDay(r.expiresAt)}`, `${showDay(r.expiresAt)} gacha`)} · {formatQty(r.quantity)} {r.unitLabel}</span>
        </p>
      </div>

      <div data-part="why">
        <b data-tone={verdict.tone}>{lang === "uz" ? verdict.uz : verdict.ru}</b>
        {(r.verdict === "short" || r.verdict === "sells") && (
          <span className="expiry-share" aria-hidden><i style={{ width: `${r.quantity > 0 ? Math.round(Math.min(1, r.sold / r.quantity) * 100) : 0}%` }} /></span>
        )}
        <p>{reasonOf(r, lang)}</p>
      </div>

      <Money r={r} />

      <div data-part="do">
        {r.markdown ? (
          <>
            <Marked price={r.markdown.price} endsOn={r.markdown.endsOn} />
            {canPrice && (
              <button type="button" className="row-btn" onClick={onClear} disabled={clearing} data-testid={`expiry-clear-${r.batchId}`}>
                {clearing && <Loader2 size={15} className="animate-spin" />}{t("Снять уценку", "Bekor qilish")}
              </button>
            )}
          </>
        ) : r.advice ? (
          <>
            <Advice r={r} advice={r.advice} seesCost={seesCost} />
            {!seesCost && r.needsDirector ? (
              <small>{t("Эта цена ниже закупки — уценку ставит директор", "Bu narx xariddan past — arzonlashtirishni direktor qo'yadi")}</small>
            ) : canPrice && (
              <button type="button" className="row-btn row-btn-main" onClick={onMarkdown} data-testid={`expiry-markdown-${r.batchId}`}>
                <Tag size={15} />{t("Уценить", "Arzonlashtirish")}
              </button>
            )}
          </>
        ) : r.verdict === "elsewhere" ? (
          <button type="button" className="row-btn row-btn-main" onClick={onMove}>
            <ArrowLeftRight size={15} />{t("Переместить на основной", "Asosiyga ko'chirish")}
          </button>
        ) : group === "expired" ? (
          canAdjust ? (
            <button type="button" className="row-btn row-btn-no" onClick={onWriteOff} disabled={opening} data-testid={`expiry-writeoff-${r.batchId}`}>
              {opening ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}{t("Списать", "Hisobdan chiqarish")}
            </button>
          ) : <small>{t("Списывает директор", "Direktor hisobdan chiqaradi")}</small>
        ) : (
          <p data-tone="success"><CheckCircle2 size={15} />{t("Делать ничего не нужно", "Hech narsa qilish shart emas")}</p>
        )}
      </div>
    </article>
  );
}

function Money({ r }: { r: ExpiryRowView }) {
  const t = useTranslate();
  const fmt = useMoney();
  const group = groupOf(r.verdict);
  if (group === "sells") return (
    <div data-part="money"><span>{t("Уйдёт само", "O'zi ketadi")}</span><b>{formatQty(r.quantity)} {r.unitLabel}</b></div>
  );
  return (
    <div data-part="money">
      <span>{group === "expired" ? t("Потеряно", "Yo'qotildi") : t("Сгорит", "Yonadi")}</span>
      <b data-tone={VERDICT_LABEL[r.verdict].tone}>{fmt(moneyOf(r))}</b>
      <small>{r.atRiskCost != null ? t("по закупке", "xarid bo'yicha") : t("по цене продажи", "sotuv narxida")}</small>
    </div>
  );
}

function Marked({ price, endsOn }: { price: number; endsOn: string }) {
  const t = useTranslate();
  const fmt = useMoney();
  return (
    <div>
      <p className="expiry-price"><Tag size={15} /><b>{t("Уценено:", "Arzonlashtirilgan:")} {fmt(price)}</b></p>
      <small>
        {t(`до ${showDay(endsOn)} или пока партия не продана · агенты видят «Продать первым»`,
           `${showDay(endsOn)} gacha yoki partiya sotilguncha · agentlar «Birinchi sotish»ni ko'radi`)}
      </small>
    </div>
  );
}

function Advice({ r, advice, seesCost }: { r: ExpiryRowView; advice: NonNullable<ExpiryRowView["advice"]>; seesCost: boolean }) {
  const t = useTranslate();
  const fmt = useMoney();
  const m = r.adviceMoney;
  const u = r.unitLabel;
  return (
    <div>
      <small>{t("Совет: скидка", "Maslahat: chegirma")} {advice.pct} %</small>
      <p className="expiry-price"><b>{fmt(advice.price)}</b> <s>{fmt(r.price)}</s></p>
      {seesCost && m?.costKnown && (m.belowCost ? (
        <small data-tone="warning">
          {t(`Ниже закупки на ${fmt(-m.unitMargin)} за ${u}. Но списание — минус ${fmt(m.writeOff)}, а так вернётся ${fmt(m.recovered)}`,
             `Xariddan ${u} uchun ${fmt(-m.unitMargin)} past. Lekin hisobdan chiqarish — minus ${fmt(m.writeOff)}, bunda ${fmt(m.recovered)} qaytadi`)}
        </small>
      ) : (
        <small data-tone="success">{t(`Маржа останется ${fmt(m.unitMargin)} за ${u}`, `Marja ${u} uchun ${fmt(m.unitMargin)} qoladi`)}</small>
      ))}
    </div>
  );
}
