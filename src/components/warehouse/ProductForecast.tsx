import { useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { SectionNotice } from "@/components/SectionNotice";
import { AppModal } from "@/components/ui/AppModal";
import { formatQty } from "@/lib/format";
import { plural } from "@/lib/plural";
import { unitShort } from "@/lib/units";

export type ForecastProduct = { id: number; name: string; unit: string | null };
type Point = { date: string; predicted: number; range: [number, number] };

const HORIZONS = [7, 14, 30, 60];

/**
 * Прогноз по одному товару — окном поверх списка.
 *
 * Он вставал карточкой над всеми разделами: на телефоне нажатие на товар внизу
 * списка меняло что-то на два экрана выше, и казалось, что ничего не случилось.
 *
 * Метод выбирается сам: служба сравнивает скользящее среднее, экспоненциальное
 * сглаживание и линейный тренд по ошибке на истории и берёт лучший. Как считали
 * — пишется словами, а не «SMA-14»: иначе число на графике выглядит как истина,
 * а не как оценка.
 */
export function ProductForecast({ product, onClose }: { product: ForecastProduct; onClose: () => void }) {
  const { lang } = useLang();
  const t = useTranslate();
  const phone = useIsMobile();
  const [horizon, setHorizon] = useState(14);
  const q = trpc.forecast.demandForecast.useQuery({ productId: product.id, horizon, method: "auto" });

  /*
    Прогноз приходит с границами (lower/upper) — и они рисуются полосой.

    Одна линия читается как факт: «столько и продадим». Полоса вокруг неё
    говорит правду — это оценка, и разброс у неё вот такой. Решение о закупке
    принимают по верхней границе, а не по середине.
  */
  const points: Point[] = (q.data?.forecast ?? []).map(f => ({
    date: String(f.date).slice(5).split("-").reverse().join("."),
    predicted: Number(f.predicted ?? 0),
    range: [Number(f.lower ?? 0), Number(f.upper ?? 0)],
  }));
  const sum = (of: (p: Point) => number) => Math.round(points.reduce((s, p) => s + of(p), 0));
  const u = product.unit ? `\u00a0${unitShort(product.unit, lang)}` : "";
  const qty = (n: number) => `${formatQty(n, 1)}${u}`;

  // Ответ службы — объединение: «прогноза нет» и «прогноз есть». Число дней
  // истории живёт только во второй ветке, и читать его надо, разобрав союз.
  const history = q.data && "historicalPoints" in q.data ? q.data.historicalPoints ?? 0 : 0;
  const HOW: Record<string, string> = {
    "SMA-7": t("среднее за последние 7 дней", "oxirgi 7 kunning o'rtachasi"),
    "SMA-14": t("среднее за последние 14 дней", "oxirgi 14 kunning o'rtachasi"),
    "ES-0.3": t("среднее, где свежие дни весят больше", "o'rtacha, yangi kunlar ko'proq hisobga olinadi"),
    "Linear": t("по росту или спаду продаж", "sotuvning o'sishi yoki pasayishi bo'yicha"),
  };
  const how = q.data?.method ? HOW[q.data.method] : undefined;
  const axis = { fontSize: 11.5, fill: "var(--color-text-tertiary)" };

  return (
    <AppModal open onClose={onClose} maxWidth={720} title={product.name} subtitle={t("Сколько уйдёт в ближайшие дни", "Yaqin kunlarda qancha ketadi")}>
      <div className="seg" data-fill="" role="group" aria-label={t("На сколько дней вперёд", "Necha kun oldinga")}>
        {HORIZONS.map(d => <button key={d} type="button" aria-pressed={horizon === d} onClick={() => setHorizon(d)}>{t(`${d} ${phone ? "дн" : plural(d, "день", "дня", "дней")}`, `${d} kun`)}</button>)}
      </div>

      {q.isLoadingError ? (
        <SectionNotice kind="error" message={t("Не удалось построить прогноз", "Prognozni tuzib bo'lmadi")} onRetry={() => q.refetch()} />
      ) : q.isLoading ? (
        <div className="h-64 bg-surface-light animate-pulse rounded-2xl" aria-busy />
      ) : points.length === 0 ? (
        /* Меньше семи дней истории — это не поломка, а честный отказ. Пустой график вместо него соврал бы формой. */
        <SectionNotice kind="empty" message={t("Пока мало продаж: для прогноза нужна хотя бы неделя истории", "Hozircha sotuv kam: prognoz uchun kamida bir haftalik tarix kerak")} />
      ) : (
        <>
          <div className="wells" data-bare="" data-three="">
            <div><span>{t("Скорее всего уйдёт", "Ehtimol ketadi")}</span><b>{qty(sum(p => p.predicted))}</b></div>
            <div><span>{t("Не меньше", "Kamida")}</span><b>{qty(sum(p => p.range[0]))}</b></div>
            <div><span>{t("С запасом", "Zaxira bilan")}</span><b>{qty(sum(p => p.range[1]))}</b></div>
          </div>
          <div style={{ height: phone ? 210 : 260 }} data-testid="forecast-chart">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={points} margin={{ top: 8, right: 6, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--color-border-subtle)" />
                <XAxis dataKey="date" tick={axis} axisLine={false} tickLine={false} dy={6} minTickGap={phone ? 18 : 12} interval="equidistantPreserveStart" />
                <YAxis width={40} tick={axis} axisLine={false} tickLine={false} tickCount={4} allowDecimals={false} tickFormatter={v => formatQty(v, 1)} />
                <Tooltip content={<Hint qty={qty} words={[t("скорее всего", "ehtimol"), t("разброс", "oraliq")]} />} cursor={{ stroke: "var(--color-primary)", strokeOpacity: .5, strokeWidth: 1 }} />
                <Area type="monotone" dataKey="range" stroke="none" fill="var(--color-primary)" fillOpacity={0.16} isAnimationActive={false} activeDot={false} />
                <Line type="monotone" dataKey="predicted" stroke="var(--color-primary)" strokeWidth={2.5} dot={false} activeDot={{ r: 5, fill: "var(--color-primary)", stroke: "var(--color-surface)", strokeWidth: 2 }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <p className="modal-note">
            {t("Линия — прогноз по дням, полоса — возможный разброс. Закупать спокойнее по верхнему краю.", "Chiziq — kunlik prognoz, yo'lak — mumkin bo'lgan oraliq. Yuqori chet bo'yicha xarid qilish xavfsizroq.")}
            {how && <> {t("Считали так:", "Shunday hisoblandi:")} {how}{history > 0 && t(`, история — ${history} ${plural(history, "день", "дня", "дней")}`, `, tarix — ${history} kun`)}.</>}
          </p>
        </>
      )}
    </AppModal>
  );
}

function Hint({ active, payload, label, qty, words }: {
  active?: boolean; payload?: Array<{ payload: Point }>; label?: string; qty: (n: number) => string; words: [string, string];
}) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  return (
    <div className="chart-hint">
      <p>{label}</p>
      <p><span>{words[0]}</span><b>{qty(p.predicted)}</b></p>
      <p><span>{words[1]}</span><b>{formatQty(p.range[0], 1)} – {qty(p.range[1])}</b></p>
    </div>
  );
}
