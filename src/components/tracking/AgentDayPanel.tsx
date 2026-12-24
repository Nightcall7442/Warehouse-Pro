import { useEffect, useRef } from "react";
import { Camera, Clock, Route, ImageOff } from "lucide-react";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { countTo, sweepRing, revealRows, pulse } from "@/lib/tracking-motion";
import { bizTimeText } from "@/lib/business-time";
import { plural } from "@/lib/plural";
import { SectionNotice } from "@/components/SectionNotice";
import { Battery } from "./Battery";

/**
 * День выбранного агента: что сделано, насколько это норма и чем подтверждено.
 *
 * ── Зачем панель ────────────────────────────────────────────────────────────
 *
 * Карта отвечала на один вопрос — ГДЕ человек. Директор приходит сюда с
 * другим: ЧТО ОН СЕГОДНЯ СДЕЛАЛ. Ответ был рассыпан по трём экранам: визиты
 * на «Планах визитов», норма на «Планах продаж», фотоотчёт не показывался
 * нигде вовсе. Свести их на карту — не украшение: решение принимают, глядя на
 * точку, и три вкладки между вопросом и ответом это решение откладывают.
 *
 * ── Почему кольца, а не полоски ─────────────────────────────────────────────
 *
 * Здесь два разных прогресса рядом — обход и выручка, — и они меряются в
 * разном: штуки и деньги. Две полоски одинаковой ширины читались бы как одна
 * шкала, разбитая надвое. Кольца различаются формой, а не только подписью, и
 * не выстраиваются в ложное сравнение.
 *
 * ── Числа считаются, а не подставляются ─────────────────────────────────────
 *
 * Экран живой: точки приходят каждые тридцать секунд, и «7 из 9» становится
 * «8 из 9» само. Подставленное число такую перемену не показывает — экран
 * просто выглядит другим. Досчёт от прежнего значения показывает ровно то,
 * что случилось.
 */

export interface AgentDay {
  /** Сколько точек обошли из запланированных. */
  visited: number;
  planned: number;
  /** Доля выполнения плана продаж, проценты. null — плана на месяц нет. */
  normPct: number | null;
  /** Что не загрузилось: сбой — не «плана на день нет» и не «визитов ещё не было». */
  plansFailed?: boolean;
  normFailed?: boolean;
  /** Заряд телефона, проценты. null — телефон не сообщал. */
  battery: number | null;
  /** Пройдено за день по точкам GPS, километры. null — точек меньше двух. */
  distanceKm: number | null;
  /** Фотоотчёты сегодняшних визитов: ссылка и подпись магазина. */
  photos: Array<{ planId: number; url: string; shopName: string; at: Date | null }>;
}

const RING_R = 26;
const RING_C = 2 * Math.PI * RING_R;

/** Кольцо прогресса с подписью внутри. */
function Ring({
  pct, label, caption, tint, valueText,
}: {
  pct: number | null;
  label: string;
  caption: string;
  tint: string;
  valueText: string;
}) {
  const arcRef = useRef<SVGCircleElement>(null);

  useEffect(() => {
    sweepRing(arcRef.current, pct ?? 0, RING_C);
  }, [pct]);

  return (
    <div className="flex items-center gap-2.5">
      <div className="relative flex-shrink-0" style={{ width: 62, height: 62 }}>
        <svg width="62" height="62" viewBox="0 0 62 62" style={{ transform: "rotate(-90deg)" }}>
          <circle
            cx="31" cy="31" r={RING_R} fill="none" strokeWidth="6"
            stroke="var(--color-border-subtle)"
          />
          {/*
            Пустое кольцо задаётся сдвигом на всю длину окружности, и ставится
            оно здесь, а не анимацией: не выполнится сценарий — человек увидит
            пустое кольцо с верной подписью рядом, а не полное с чужой долей.
          */}
          <circle
            ref={arcRef}
            cx="31" cy="31" r={RING_R} fill="none" strokeWidth="6" strokeLinecap="round"
            stroke={tint}
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C}
          />
        </svg>
        <span
          className="absolute inset-0 flex items-center justify-center"
          style={{ fontSize: 14, fontWeight: 700, color: "var(--color-text-primary)" }}
        >
          {valueText}
        </span>
      </div>
      <div className="day-ring-text"><b>{label}</b><small>{caption}</small></div>
    </div>
  );
}

export function AgentDayPanel({
  name, day, loading, onRetry, onPhotoOpen, t,
}: {
  name: string;
  day: AgentDay;
  loading: boolean;
  onRetry?: () => void;
  onPhotoOpen: (url: string) => void;
  t: (ru: string, uz: string) => string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const visitedRef = useRef<HTMLSpanElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);

  const visitPct = day.planned > 0 ? Math.round((day.visited / day.planned) * 100) : 0;

  // Число обойдённых точек досчитывается от прежнего значения: на живом экране
  // перемена важнее самого числа.
  useEffect(() => {
    countTo(visitedRef.current, day.visited);
  }, [day.visited]);

  // Панель отзывается на приход новых данных — иначе не видно, живой ли экран.
  useEffect(() => { pulse(rootRef.current); }, [day.visited, day.normPct, day.battery]);

  // Снимки приезжают пачкой; волна превращает мелькание в порядок.
  useEffect(() => {
    if (!stripRef.current) return;
    revealRows(Array.from(stripRef.current.children));
  }, [day.photos.length]);

  return (
    <div ref={rootRef} className="day-panel">
      <div className="day-panel-head">
        <div className="min-w-0">
          <b>{name}</b>
          <small>{t("Сегодня", "Bugun")}</small>
        </div>
        <div className="day-panel-facts">
          {day.distanceKm != null && <span><Route size={14} />{day.distanceKm.toFixed(1).replace(".", ",")} {t("км", "km")}</span>}
          {/*
            Заряд телефона — не любопытство. Агент с севшим телефоном перестанет
            присылать точки и не сможет снять фотоотчёт, и увидеть это надо ДО того,
            как он пропал, а не после.
          */}
          {day.battery != null && <Battery level={day.battery} t={t} />}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Ring
          pct={day.planned > 0 ? visitPct : null}
          tint={visitPct >= 100 ? "var(--color-success)" : "var(--color-primary)"}
          label={t("Обход", "Aylanma")}
          caption={day.planned > 0
            ? t(`из ${day.planned} ${plural(day.planned, "точки", "точек", "точек")}`, `${day.planned} nuqtadan`)
            : day.plansFailed ? t("не загрузилось", "yuklanmadi")
            : t("плана на день нет", "kunlik reja yo'q")}
          valueText={day.planned > 0 ? `${visitPct}%` : "—"}
        />
        <Ring
          pct={day.normPct}
          tint={(day.normPct ?? 0) >= 100 ? "var(--color-success)"
            : (day.normPct ?? 0) >= 60 ? "var(--color-warning)" : "var(--color-danger)"}
          label={t("Норма", "Norma")}
          caption={day.normPct != null
            ? t("плана продаж за месяц", "oylik savdo rejasi")
            : day.normFailed ? t("не загрузилось", "yuklanmadi")
            : t("план не задан", "reja belgilanmagan")}
          valueText={day.normPct != null ? `${Math.round(day.normPct)}%` : "—"}
        />
      </div>

      {day.plansFailed && (
        <SectionNotice kind="error" message={t("Визиты дня не загрузились.", "Kun tashriflari yuklanmadi.")} onRetry={onRetry} />
      )}
      {/* Узел числа остаётся на месте и при сбое: до него досчитывает анимация. */}
      <p className="day-count" hidden={day.plansFailed}>
        <b ref={visitedRef}>0</b> {t("из", "dan")} {day.planned} {t(`${plural(day.planned, "точки", "точек", "точек")} обойдено`, "nuqta aylanildi")}
      </p>

      {/*
        Фотоотчёты — доказательство обхода, и место им рядом с его долей.

        Снимок хранился с самого начала и не показывался нигде: ручки для его
        отдачи не существовало, а отчёт печатал про него «да» или «нет». Здесь
        он открывается в один щелчок — от точки на карте до фотографии витрины.
      */}
      <div hidden={day.plansFailed}>
        <p className="day-photos-title"><Camera size={15} />{t("Фотоотчёты", "Foto hisobotlar")} <b>{day.photos.length}</b></p>

        {loading ? (
          <div className="shot-row">
            {[0, 1, 2].map(i => <div key={i} className="shot animate-pulse" />)}
          </div>
        ) : day.photos.length === 0 ? (
          /*
            Пусто — это не сбой, а обычное утро: отметить визит можно и без
            снимка. Строка объясняет именно это, иначе директор считает, что
            фотографии не грузятся.
          */
          <p className="quiet-line">
            {day.visited === 0
              ? t("Сегодня визитов ещё не было", "Bugun hali tashriflar bo'lmadi")
              : t("Визиты отмечены без снимков", "Tashriflar rasmsiz belgilangan")}
          </p>
        ) : (
          <div ref={stripRef} className="shot-row" style={{ overflowX: "auto", paddingBottom: 4 }}>
            {day.photos.map(photo => (
              <button
                key={photo.planId}
                type="button"
                onClick={() => onPhotoOpen(photo.url)}
                className="shot"
                title={photo.at
                  ? `${photo.shopName} · ${bizTimeText(photo.at, "ru-RU", { hour: "2-digit", minute: "2-digit" })}`
                  : photo.shopName}
              >
                <PhotoOrIcon src={photo.url} alt={photo.shopName}
                  fallback={<ImageOff size={18} style={{ color: "var(--color-text-tertiary)" }} />} />
              </button>
            ))}
          </div>
        )}
      </div>

      {day.visited > 0 && day.photos.length < day.visited && (
        <p className="quiet-line" style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <Clock size={14} />
          {t(`Без снимка: ${day.visited - day.photos.length}`,
             `Rasmsiz: ${day.visited - day.photos.length}`)}
        </p>
      )}
    </div>
  );
}
