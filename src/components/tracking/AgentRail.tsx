import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { ChevronDown, ChevronUp, Navigation, ShieldAlert } from "lucide-react";
import { revealRows } from "@/lib/tracking-motion";
import { cssVar } from "@/lib/css-var";
import { readableInk } from "@/lib/contrast";
import { plural } from "@/lib/plural";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { Battery } from "./Battery";
import { STATE_TINT, timeAgo, type TrackedAgent } from "./agent-roster";

/**
 * Панель агентов на карте слежения.
 *
 * Лежит НА карте, а не отбирает у неё треть ширины: карта здесь главное, а
 * список — то, чем по ней ходят. Поэтому же он сворачивается до заголовка.
 *
 * Отдельным файлом ради проверяемости: самое частое состояние этого экрана —
 * пустое, и оно должно быть не «нет данных», а объяснением. Проверить это на
 * странице целиком значило бы поднимать tRPC, карту и Яндекс.
 */

/** Что агент сделал за сегодня — ровно то, что помещается в строку. */
export interface RailDay {
  visited: number;
  planned: number;
  /** Доля выполнения плана продаж, проценты. null — плана нет. */
  normPct: number | null;
}

interface AgentRailProps {
  rows: TrackedAgent[];
  /** День по агентам. Нет записи — у агента нет плана на сегодня. */
  day: Map<number, RailDay>;
  /** Сколько всего молчащих — не только видимых при отборе. */
  silentCount: number;
  /** Список отобран по состоянию: пусто здесь значит «в этой группе никого». */
  filtered: boolean;
  onResetFilter: () => void;
  title: string;
  open: boolean;
  onToggle: () => void;
  /** Отказ запроса без данных. Это НЕ то же самое, что «никто не делится». */
  failed: boolean;
  loading: boolean;
  onRetry: () => void;
  selected: number | null;
  onSelect: (agentId: number) => void;
  lang: string;
  t: (ru: string, uz: string) => string;
}

export function AgentRail({
  rows, day, silentCount, filtered, onResetFilter,
  title, open, onToggle, failed, loading, onRetry,
  selected, onSelect, lang, t,
}: AgentRailProps) {
  /*
    Список появляется волной, когда меняется его состав.

    Не для красоты: строки приезжают пачкой, и одновременное появление десятка
    одинаковых прямоугольников читается как мелькание. Зависимость — по числу
    строк, а не по данным: точки приходят каждые тридцать секунд, и пере-
    проигрывать волну на каждом опросе значило бы дёргать список под рукой у
    человека.
  */
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!listRef.current) return;
    revealRows(Array.from(listRef.current.children));
  }, [rows.length]);

  return (
    <aside className="map-panel map-rail" data-open={open || undefined}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="map-rail-head">
        <span>{title}</span>
        <span><b>{rows.length}</b>{open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}</span>
      </button>

      <div ref={listRef} className="map-rail-list" hidden={!open}>
        {failed ? (
          <QueryErrorFallback
            onRetry={onRetry}
            message={t("Не удалось получить местоположения агентов.",
                       "Agentlar joylashuvini olishning iloji bo'lmadi.")}
          />
        ) : loading ? (
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-surface-light animate-pulse rounded-xl" style={{ height: 60 }} />
          ))
        ) : rows.length === 0 ? (
          <EmptyRail filtered={filtered} onReset={onResetFilter} t={t} />
        ) : (
          rows.map(agent => (
            <AgentRow
              key={agent.id}
              agent={agent}
              day={day.get(agent.id)}
              selected={selected === agent.id}
              onSelect={() => onSelect(agent.id)}
              lang={lang}
              t={t}
            />
          ))
        )}
      </div>

      {/* Подвал объясняет молчание — это и есть обычное состояние экрана.
          Когда молчат все, объяснение нужно целиком: где включается и кем.
          Когда молчит часть, хватает счёта — сами строки уже в списке. */}
      {open && !failed && !loading && silentCount > 0 && (
        <div className="map-rail-foot">
          {rows.length > 0 && rows.every(r => r.state === "silent")
            ? t("Никто не делится местоположением. Геолокацию включает сам агент — на экране «GPS» в приложении.",
                "Hech kim joylashuvni ulashmayapti. Joylashuvni agent o'zi yoqadi — ilovadagi «GPS» ekranida.")
            : t(`${silentCount} ${lang === "uz" ? "agent" : plural(silentCount, "агент", "агента", "агентов")} `
                + `${plural(silentCount, "не делится", "не делятся", "не делятся")} местоположением`,
                `${silentCount} agent joylashuvni ulashmayapti`)}
        </div>
      )}
    </aside>
  );
}

/**
 * Пустой список — не «нет данных», а объяснение.
 *
 * Здесь стояло «Нет данных о локации. Агенты делятся геолокацией со страницы
 * GPS» — фраза, из которой непонятно ни кто должен что-то сделать, ни где.
 * Причём это самое частое состояние экрана, а не редкое: геолокацию включает
 * сам агент, и полсмены проходит без неё.
 */
function EmptyRail({ filtered, onReset, t }: {
  filtered: boolean;
  onReset: () => void;
  t: (ru: string, uz: string) => string;
}) {
  if (filtered) {
    return (
      <div className="empty-inline">
        <p>{t("В этой группе никого нет", "Bu guruhda hech kim yo'q")}</p>
        <button type="button" onClick={onReset} className="tool-btn tool-btn-wide">{t("Показать всех", "Hammasini ko'rsatish")}</button>
      </div>
    );
  }
  return (
    <div className="empty-inline">
      <Navigation size={28} strokeWidth={1.6} />
      <p>{t("Агентов пока нет", "Hozircha agent yo'q")}</p>
      <small>
        {t("Сотрудников с ролью «Агент» заводит руководитель в разделе «Пользователи».",
           "«Agent» rolidagi xodimlarni rahbar «Foydalanuvchilar» bo'limida qo'shadi.")}
      </small>
    </div>
  );
}

function AgentRow({ agent, day, selected, onSelect, lang, t }: {
  agent: TrackedAgent;
  day?: RailDay;
  selected: boolean;
  onSelect: () => void;
  lang: string;
  t: (ru: string, uz: string) => string;
}) {
  const hasPoint = agent.lat != null && agent.lng != null;
  const tint = cssVar(...STATE_TINT[agent.state]);
  const name = agent.name ?? `${t("Агент", "Agent")} #${agent.id}`;

  return (
    // Без точки карта не сдвинется, но день — визиты, снимки, норма — откроется:
    // чаще всего спрашивают как раз про того, кто выключил геолокацию.
    <button type="button" onClick={onSelect} className="rail-row" data-on={selected || undefined} data-quiet={hasPoint ? undefined : ""}>
      <span className="rail-row-top">
        {/* Надпись на заливке — через readableInk: цвета темы у арендатора
            свои, и «белым по светло-зелёному» в тёмной теме уже было — там
            --color-success равен #00e68a, контраст с белым 1.7:1. */}
        <span className="rail-letter" style={{ background: tint, color: readableInk(tint) }}>{name[0].toUpperCase()}</span>
        <span className="rail-row-name">
          <b>{name}</b>
          <small>
            {agent.state === "silent"
              ? t("Нет сигнала больше суток", "Bir sutkadan beri signal yo'q")
              : `${agent.state === "online" ? t("На связи", "Aloqada") : t("Сигнал был", "Signal bo'lgan")}`
                + `${agent.at ? ` · ${timeAgo(agent.at, lang)}` : ""}`}
          </small>
        </span>
        <span className="rail-row-side">
          {agent.batteryLevel != null && <Battery level={agent.batteryLevel} t={t} />}
          {agent.accuracy != null && Number.isFinite(agent.accuracy) && <small>±{Math.round(agent.accuracy)} {t("м", "m")}</small>}
        </span>
      </span>

      {/*
        Подмена координат — красным и словами. Флаг mocked писался в базу с
        первого дня и нигде не читался: агент с приложением-подделкой
        выглядел на карте как честно едущий.
      */}
      {agent.mocked && (
        <span
          className="state-pill" data-plain=""
          title={t("Телефон сообщил, что координаты подменены приложением", "Telefon koordinatalar ilova tomonidan almashtirilganini xabar qildi")}
          style={{ "--pill": "var(--color-danger-text)", color: "var(--color-danger-text)", alignSelf: "flex-start" } as CSSProperties}
        >
          <ShieldAlert size={13} /> {t("подмена координат", "koordinata almashtirilgan")}
        </span>
      )}

      {/*
        Обход и норма — прямо в строке.

        Кого окликнуть первым, по прежней строке понять было нельзя: у одного
        из девяти точек обойдено две, у другого восемь, и выглядели они
        одинаково. Полоска показывает долю обхода, число справа — норму за
        месяц; вместе они и есть ответ на «кто отстаёт».
      */}
      {day && (day.planned > 0 || day.normPct != null) && (
        <span className="rail-row-day">
          {day.planned > 0 ? `${day.visited}/${day.planned}` : t("без плана", "rejasiz")}
          <span className="meter">
            <span style={{
              width: `${day.planned > 0 ? Math.min(100, Math.round((day.visited / day.planned) * 100)) : 0}%`,
              background: day.visited >= day.planned ? "var(--color-success)" : "var(--color-primary)",
            }} />
          </span>
          {day.normPct != null && (
            <b title={t("Выполнение плана продаж за месяц", "Oylik savdo rejasining bajarilishi")}
              style={{ color: day.normPct >= 100 ? "var(--color-success-text)" : day.normPct >= 60 ? "var(--color-warning-text)" : "var(--color-danger-text)" }}>
              {Math.round(day.normPct)}%
            </b>
          )}
        </span>
      )}
    </button>
  );
}
