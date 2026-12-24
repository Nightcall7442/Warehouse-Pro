import { useState } from "react";
import { CalendarX2, ShoppingCart, TrendingUp } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { PremiumSelect } from "@/components/PremiumSelect";
import { RowCard } from "@/components/RowCard";
import { SectionCard } from "@/components/SectionCard";
import { formatQty } from "@/lib/format";
import { plural } from "@/lib/plural";
import { unitShort } from "@/lib/units";
import { ListBody } from "./ListBody";
import { ProductForecast, type ForecastProduct } from "./ProductForecast";

/**
 * Прогноз спроса: когда кончится и что заказать.
 *
 * ── Зачем появилось ─────────────────────────────────────────────────────────
 *
 * Пять ручек прогноза — исчерпание запасов, рекомендации к дозаказу, спрос по
 * товару, тренд категории, что лучше продаётся — написаны и не вызывались
 * ниоткуда. За ними стоит настоящая служба (services/stock-predictor.ts,
 * forecast-engine.ts): скользящее среднее, экспоненциальное сглаживание,
 * линейный тренд, недельная сезонность и выбор лучшего метода по ошибке.
 *
 * ── Чем это отличается от вкладки «Дозаказ» ─────────────────────────────────
 *
 * Соседняя вкладка отвечает «что УЖЕ ниже порога» — это состояние на сегодня.
 * Здесь другой вопрос: КОГДА кончится и СКОЛЬКО заказать с учётом времени
 * доставки. Товар может быть выше порога и всё равно кончиться через три дня,
 * если его разбирают втрое быстрее обычного.
 *
 * Так в продукте оказалось ТРИ ответа на близкие вопросы: warehouse.
 * reorderSuggestions (вкладка «Дозаказ»), warehouseReports.reorderAlerts
 * (мобилка) и forecast.reorderRecommendation (эта вкладка). Свести их в один —
 * отдельная работа, и она про сервер: у мобильного приложения свой контракт, и
 * менять его надо вместе с его выпуском.
 */

/** 999 и больше — сервер так говорит «не расходуется». */
const NEVER = 999;

export function DemandForecast() {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = useTranslate();
  const isMobile = useIsMobile();

  const [leadTime, setLeadTime] = useState(3);
  const [period, setPeriod] = useState<"7d" | "30d">("7d");
  const [picked, setPicked] = useState<ForecastProduct | null>(null);

  const stockoutQ = trpc.forecast.stockoutPrediction.useQuery({ lookbackDays: 30 });
  const reorderQ = trpc.forecast.reorderRecommendation.useQuery({ lookbackDays: 30, leadTimeDays: leadTime });
  const trendingQ = trpc.forecast.trendingProducts.useQuery({ period });

  /*
    Показываются только те, кому что-то грозит.

    Полный список «всё в порядке» — это шум: вкладка отвечает на вопрос «что
    делать», а не «как дела». Товар без риска в ней не нужен.
  */
  const atRisk = (stockoutQ.data ?? []).filter(p => p.urgency !== "ok");
  const toOrder = reorderQ.data ?? [];
  const trending = trendingQ.data ?? [];

  type Row = { productId: number; productName: string; unit?: string | null };
  const open = (p: Row) => () => setPicked({ id: p.productId, name: p.productName, unit: p.unit ?? null });
  /* Единица — неразрывным пробелом: «3,2 шт» не рвётся между строками. */
  const qty = (n: number, unit?: string | null, digits = 2) => `${formatQty(n, digits)}${unit ? `\u00a0${unitShort(unit, lang)}` : ""}`;
  const days = (n: number) => t(`${n} ${plural(n, "день", "дня", "дней")}`, `${n} kun`);
  const lasts = (p: { daysUntilStockout: number; currentStock: number; urgency: string }) => (
    <span className="state-pill" data-plain="" data-tone={p.urgency === "critical" ? "danger" : p.urgency === "warning" ? "warning" : undefined}>
      {p.currentStock <= 0 ? t("уже нет", "tugagan")
        : p.daysUntilStockout >= NEVER ? t("не расходуется", "sarflanmaydi")
        : p.daysUntilStockout === 0 ? t("меньше дня", "bir kundan kam") : days(p.daysUntilStockout)}
    </span>
  );
  const rowProps = (p: Row) => ({
    tabIndex: 0, onClick: open(p),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter" && e.target === e.currentTarget) open(p)(); },
  });

  return (
    <div className="stock-stack">
      <SectionCard icon={CalendarX2} color="orange" testId="forecast-stockout"
        title={t("Когда кончится", "Qachon tugaydi")}
        note={t("По скорости продаж за 30 дней: товар бывает выше порога и всё равно кончается через три дня", "30 kunlik sotuv tezligi bo'yicha: mahsulot chegaradan yuqori bo'lsa ham uch kunda tugashi mumkin")}>
        <ListBody q={stockoutQ} empty={atRisk.length === 0}
          fail={t("Не удалось построить прогноз", "Prognozni tuzib bo'lmadi")}
          none={t("Ничему не грозит закончиться", "Hech narsa tugash arafasida emas")}>
          {isMobile ? (
            <div className="list-flat">
              {atRisk.map(p => (
                <RowCard key={p.productId} title={p.productName} value={lasts(p)} onClick={open(p)}
                  note={t(`Остаток ${qty(p.currentStock, p.unit)}, уходит ${qty(p.avgDailyConsumption, p.unit, 1)} в день`, `Qoldiq ${qty(p.currentStock, p.unit)}, kuniga ${qty(p.avgDailyConsumption, p.unit, 1)} ketadi`)}>
                  {p.pendingArrivals > 0 && <span>{t("в пути", "yo'lda")} {qty(p.pendingArrivals, p.unit)}</span>}
                </RowCard>
              ))}
            </div>
          ) : (
            <table className="report-table">
              <thead>
                <tr>
                  <th>{t("Товар", "Mahsulot")}</th>
                  <th className="num">{t("Остаток", "Qoldiq")}</th>
                  <th className="num">{t("Уходит в день", "Kuniga ketadi")}</th>
                  <th className="num">{t("В пути", "Yo'lda")}</th>
                  <th className="num">{t("Хватит на", "Yetadi")}</th>
                </tr>
              </thead>
              <tbody>
                {atRisk.map(p => (
                  <tr key={p.productId} {...rowProps(p)}>
                    <td><b>{p.productName}</b><small>{p.productCode}</small></td>
                    <td className="num">{qty(p.currentStock, p.unit)}</td>
                    <td className="num" data-quiet="">{qty(p.avgDailyConsumption, p.unit, 1)}</td>
                    {/* Уже заказанное у поставщика: без него дозаказ был бы вторым. */}
                    <td className="num" data-quiet="">{p.pendingArrivals > 0 ? qty(p.pendingArrivals, p.unit) : "—"}</td>
                    <td className="num">{lasts(p)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </ListBody>
      </SectionCard>

      <SectionCard icon={ShoppingCart} color="amber" testId="forecast-order"
        title={t("Что заказать", "Nima buyurtma qilish")}
        note={t(`Запас на ${days(leadTime + 14)} продаж: пока едет и две недели сверху`, `${leadTime + 14} kunlik sotuvga zaxira: yo'lda va yana ikki hafta`)}
        actions={
          <div className="card-pick">
            <span>{t("Доставка идёт", "Yetkazish davomiyligi")}</span>
            <PremiumSelect value={String(leadTime)} onChange={v => setLeadTime(Number(v))} aria-label={t("Доставка идёт", "Yetkazish davomiyligi")}
              options={[1, 3, 7, 14, 30].map(d => ({ value: String(d), label: days(d) }))} />
          </div>
        }>
        <ListBody q={reorderQ} empty={toOrder.length === 0}
          fail={t("Не удалось посчитать дозаказ", "Qayta buyurtmani hisoblab bo'lmadi")}
          none={t("Дозаказывать нечего", "Qayta buyurtma qilish shart emas")}>
          {isMobile ? (
            <div className="list-flat">
              {toOrder.map(r => (
                <RowCard key={r.productId} title={r.productName} value={qty(r.suggestedQuantity, r.unit)} onClick={open(r)}
                  note={<span className="note-pill">{t("Остаток", "Qoldiq")} {qty(r.currentStock, r.unit)} {lasts(r)}</span>} />
              ))}
            </div>
          ) : (
            <table className="report-table">
              <thead>
                <tr>
                  <th>{t("Товар", "Mahsulot")}</th>
                  <th className="num">{t("Остаток", "Qoldiq")}</th>
                  <th className="num">{t("Хватит на", "Yetadi")}</th>
                  <th className="num">{t("Заказать", "Buyurtma")}</th>
                </tr>
              </thead>
              <tbody>
                {toOrder.map(r => (
                  <tr key={r.productId} {...rowProps(r)}>
                    <td><b>{r.productName}</b><small>{r.productCode}</small></td>
                    <td className="num">{qty(r.currentStock, r.unit)}</td>
                    <td className="num">{lasts(r)}</td>
                    <td className="num"><b>{qty(r.suggestedQuantity, r.unit)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </ListBody>
      </SectionCard>

      <SectionCard icon={TrendingUp} color="green" testId="forecast-trending"
        title={t("Что разбирают", "Nima ko'p ketmoqda")}
        note={t("Десять товаров, которых ушло больше всего", "Eng ko'p ketgan o'nta mahsulot")}
        actions={
          <PremiumSelect value={period} onChange={v => setPeriod(v as "7d" | "30d")} aria-label={t("За какой срок", "Qaysi muddat uchun")}
            options={[{ value: "7d", label: t("7 дней", "7 kun") }, { value: "30d", label: t("30 дней", "30 kun") }]} />
        }>
        <ListBody q={trendingQ} empty={trending.length === 0}
          fail={t("Не удалось загрузить", "Yuklab bo'lmadi")}
          none={t("Продаж за период не было", "Davr ichida sotuv bo'lmagan")}>
          {isMobile ? (
            <div className="list-flat">
              {trending.map(p => <RowCard key={p.productId} title={p.productName} value={qty(p.totalQuantity, p.unit)} note={fmt(p.totalRevenue)} onClick={open(p)} />)}
            </div>
          ) : (
            <table className="report-table">
              <thead>
                <tr>
                  <th>{t("Товар", "Mahsulot")}</th>
                  <th className="num">{t("Ушло", "Ketdi")}</th>
                  <th className="num">{t("На сумму", "Summaga")}</th>
                </tr>
              </thead>
              <tbody>
                {trending.map(p => (
                  <tr key={p.productId} {...rowProps(p)}>
                    <td><b>{p.productName}</b><small>{p.productCode}</small></td>
                    <td className="num"><b>{qty(p.totalQuantity, p.unit)}</b></td>
                    <td className="num">{fmt(p.totalRevenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </ListBody>
      </SectionCard>

      {picked && <ProductForecast product={picked} onClose={() => setPicked(null)} />}
    </div>
  );
}
