import type { CSSProperties } from "react";
import { CheckCircle2, ChevronDown, Clock, ImageOff } from "lucide-react";
import { useCurrency } from "@/hooks/useCurrency";
import { format } from "@/lib/business-time";
import { PLAN_STATUS_LABEL, labelled } from "@/lib/entity-labels";
import { plural } from "@/lib/plural";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import type { Lang } from "@/i18n";
import { GeoDay } from "./GeoDay";

/** Что нужно от визита этому экрану. */
export interface DayPlan {
  id: number; status: string;
  shopName: string | null; shopCity?: string | null; shopDebt?: string | number | null;
  visitedAt?: Date | string | null; photoUrl?: string | null;
}

const STATUS_TONE: Record<string, string> = {
  planned: "var(--kpi-indigo)",
  visited: "var(--color-success-text)",
  skipped: "var(--color-warning-text)",
};

/** День одного агента: сколько закрыто, разбор по координатам и его магазины. */
export function AgentDay({ agentId, agentName, shops, visited, day, lang, geoOpen, onGeo, busy, onStatus }: {
  agentId: number; agentName: string; shops: DayPlan[]; visited: number; day: string; lang: Lang;
  geoOpen: boolean; onGeo: () => void;
  busy: boolean; onStatus: (planId: number, status: "visited" | "skipped") => void;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const { fmt } = useCurrency();
  const total = shops.length;
  const progress = total > 0 ? Math.round((visited / total) * 100) : 0;
  const done = total > 0 && visited === total;

  return (
    <section className="section-card" data-testid="agent-day">
      <div className="section-card-head">
        <div className="card-title" style={{ flex: "1 1 200px" }}>
          <span className="row-letter" data-tone={done ? "success" : undefined} aria-hidden>{agentName[0]?.toUpperCase()}</span>
          <div className="min-w-0" style={{ flex: 1 }}>
            <h2>{agentName}</h2>
            <p>{visited}/{total} {t(plural(total, "магазин", "магазина", "магазинов"), "do'kon")} · {progress}%</p>
          </div>
        </div>
        {/*
          Отметки в списке ниже говорят, что агент СКАЗАЛ. Разбор
          дня говорит, где он был: во сколько подъехал, сколько
          простоял, сколько намотал между точками и какие отметки
          ничем не подтверждены.
        */}
        <button type="button" onClick={onGeo} aria-expanded={geoOpen} className="tool-btn tool-btn-wide geo-toggle">
          {geoOpen ? t("Свернуть день", "Kunni yopish") : t("Как прошёл день", "Kun qanday o'tdi")}
          <ChevronDown size={16} style={geoOpen ? { transform: "rotate(180deg)" } : undefined} />
        </button>
      </div>
      <div className="meter meter-edge" aria-hidden><span style={{ width: `${progress}%`, background: done ? "var(--color-success)" : "var(--color-primary)" }} /></div>

      {geoOpen && <div className="geo-day"><GeoDay agentId={agentId} day={day} lang={lang} /></div>}

      <div className="visit-list">
        {shops.map(plan => {
          const debt = Number(plan.shopDebt ?? 0);
          const where = [plan.shopCity, plan.visitedAt && format(new Date(plan.visitedAt), "HH:mm")].filter(Boolean).join(" · ");
          return (
            <div key={plan.id} className="visit-row">
              <div className="visit-row-main">
                <b>{plan.shopName ?? "—"}</b>
                <small>
                  {/*
                    Время визита — рядом с отметкой, а не только в
                    выгрузке. «Посещён» без часа не отличает утренний
                    обход от отметки задним числом вечером.
                  */}
                  {where}
                  {debt > 0 && <>{where && " · "}<span className="visit-row-debt">{t("долг", "qarz")} {fmt(debt)}</span></>}
                </small>
              </div>
              {/*
                Фотоотчёт агента.

                Снимок хранился с самого начала, проходил
                фрод-проверку — и не показывался нигде: ручки для
                его отдачи не было, а журнал визитов печатал про
                него «да» или «нет». Доказательство, на которое
                нельзя посмотреть, доказательством не является.

                Открывается отдельной вкладкой: ответ отдаётся с
                sandbox и nosniff (api/photos.ts), и разглядывать
                витрину удобнее во весь экран, а не в миниатюре.
              */}
              {plan.photoUrl && (
                <a href={plan.photoUrl} target="_blank" rel="noreferrer" className="visit-photo"
                  title={t("Открыть фотоотчёт", "Foto hisobotni ochish")} aria-label={t("Открыть фотоотчёт", "Foto hisobotni ochish")}>
                  <PhotoOrIcon
                    src={plan.photoUrl}
                    alt={t("Фотоотчёт о визите", "Tashrif foto hisoboti")}
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    fallback={<ImageOff size={18} style={{ color: "var(--color-text-tertiary)" }} />}
                  />
                </a>
              )}
              {/* Неизвестное состояние не притворяется запланированным: словарь отдаёт его как есть. */}
              <span className="state-pill" style={{ "--pill": STATUS_TONE[plan.status] ?? "var(--color-text-secondary)" } as CSSProperties}>
                {labelled(PLAN_STATUS_LABEL, plan.status, lang)}
              </span>
              {/*
                Две кнопки были значками в десять пикселей без
                подписи: галочка и часы. Что делают часы — «отложить»,
                «пропустить», «время визита»? — не читалось. Теперь
                подпись словом, а значок — при ней.
              */}
              {plan.status === "planned" && (
                <div className="visit-row-actions">
                  <button type="button" onClick={() => onStatus(plan.id, "visited")} disabled={busy} className="row-btn row-btn-main row-btn-tall"
                    title={t("Отметить магазин посещённым", "Do'konni tashrif buyurilgan deb belgilash")}>
                    <CheckCircle2 size={16} /> {t("Посещён", "Tashrif")}
                  </button>
                  <button type="button" onClick={() => onStatus(plan.id, "skipped")} disabled={busy} className="row-btn row-btn-tall"
                    title={t("Отметить визит пропущенным", "Tashrifni o'tkazib yuborilgan deb belgilash")}>
                    <Clock size={16} /> {t("Пропущен", "O'tkazildi")}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
