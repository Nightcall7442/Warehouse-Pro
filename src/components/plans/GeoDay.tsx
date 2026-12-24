import { AlertTriangle, Camera, Car, ClipboardList, Clock, Loader2, MapPin, Navigation } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { bizTimeText } from "@/lib/business-time";

/*
  ── Как прошёл день ─────────────────────────────────────────────────────────

  Координаты агента пишутся давно, а читались ровно в одном месте: «где все
  сейчас» на карте. Здесь из тех же точек собирается день целиком — во сколько
  вышел, где стоял и сколько, сколько намотал между точками, и какие отметки
  ничем не подтверждены.

  Шаги визита восстановлены, а не записаны: кнопок «пришёл / ушёл» в мобильном
  приложении нет, и заводить ручку под них раньше самого приложения значило бы
  добавить седьмую написанную и никем не вызываемую. Приезд — первый пинг в
  зоне магазина, уход — последний того же захода. Нажать «пришёл» сидя дома
  можно; подделать след труднее.
*/

const hhmm = (iso: string | null) =>
  iso ? bizTimeText(iso, "ru-RU", { hour: "2-digit", minute: "2-digit" }) : "—";

/** Минуты человеческим языком: 95 → «1 ч 35 мин». */
function dur(min: number | null, lang: string): string {
  if (min == null) return "—";
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  if (min < 60) return `${min} ${t("мин", "daq")}`;
  return `${Math.floor(min / 60)} ${t("ч", "s")} ${min % 60} ${t("мин", "daq")}`;
}

function Fact({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: string; tone?: "danger" }) {
  return (
    <div className="mini-stat" data-tone={tone}>
      <span><Icon size={14} aria-hidden /> {label}</span>
      <b>{value}</b>
    </div>
  );
}

export function GeoDay({ agentId, day, lang }: { agentId: number; day: string; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const { data, isLoading, isError } = trpc.geo.day.useQuery({ agentId, day });

  if (isLoading) return <div className="flex justify-center" style={{ padding: 20 }}><Loader2 size={20} className="animate-spin" style={{ color: "var(--color-primary-text)" }} /></div>;
  if (isError || !data) return <p className="quiet-line">{t("Не удалось собрать день", "Kunni yig'ib bo'lmadi")}</p>;

  /*
    Точек нет вовсе — это не «ноль километров», а «не знаем».

    Отдельным сообщением, потому что причин ровно две и обе действия требуют:
    приложение не отправляло координаты или человек не выходил на маршрут.
  */
  if (data.pings === 0) return (
    <div>
      <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: "var(--color-text-primary)" }}>
        {t("За этот день от приложения не пришло ни одной точки GPS.",
           "Bu kunda ilovadan bironta GPS nuqtasi kelmadi.")}
      </p>
      <p className="quiet-line" style={{ marginTop: 4 }}>
        {t("Значит, подтвердить визиты нечем — ни один из них не проверен по координатам.",
           "Demak, tashriflarni tasdiqlash uchun hech narsa yo'q — birortasi ham koordinata bo'yicha tekshirilmagan.")}
      </p>
    </div>
  );

  return (
    <div className="flex flex-col" style={{ gap: 14 }}>
      <div className="mini-stats" data-flow="">
        <Fact icon={Navigation} label={t("Пробег за день", "Kunlik masofa")}
          value={data.distanceKm == null ? "—" : `${data.distanceKm.toFixed(1).replace(".", ",")} ${t("км", "km")}`} />
        <Fact icon={MapPin} label={t("В точках", "Nuqtalarda")} value={dur(data.minutesInShops, lang)} />
        <Fact icon={Car} label={t("В дороге", "Yo'lda")} value={dur(data.minutesOnRoad, lang)} />
        <Fact icon={Clock} label={t("Начало — конец", "Boshi — oxiri")} value={`${hhmm(data.firstPingAt)} — ${hhmm(data.lastPingAt)}`} />
        {data.problems > 0 && (
          <Fact icon={AlertTriangle} label={t("Визитов с замечаниями", "Izohli tashriflar")} value={String(data.problems)} tone="danger" />
        )}
      </div>

      {data.steps.length === 0 ? (
        <p className="quiet-line">{t("На этот день планов визитов не было.", "Bu kunga tashrif rejalari yo'q edi.")}</p>
      ) : (
        <div className="flex flex-col" style={{ gap: 8 }}>
          {data.steps.map(step => {
            const wasThere = !!step.arrivedAt;
            return (
              <div key={step.planId} className="geo-step" data-tone={step.flags.length > 0 ? "danger" : wasThere ? "success" : undefined}>
                <div className="geo-step-head">
                  <b>{step.shopName}</b>
                  {wasThere
                    ? <span>{step.minutes == null ? hhmm(step.arrivedAt) : `${hhmm(step.arrivedAt)} — ${hhmm(step.leftAt)} · ${dur(step.minutes, lang)}`}</span>
                    : <span>
                        {step.closestM == null
                          ? t("координат магазина нет", "do'kon koordinatasi yo'q")
                          : t(`ближайшая точка — ${step.closestM} м`, `eng yaqin nuqta — ${step.closestM} m`)}
                      </span>}
                </div>

                {/* Чем визит подтверждён. Отметка сама по себе — не доказательство. */}
                <div className="geo-step-proof">
                  {step.visitedAt && <span>{t("отметка", "belgi")} {hhmm(step.visitedAt)}</span>}
                  {step.hasPhoto && <span><Camera size={13} />{t("фото", "surat")}</span>}
                  {step.reportedAt && <span><ClipboardList size={13} />{t("отчёт", "hisobot")} {hhmm(step.reportedAt)}</span>}
                  {!step.visitedAt && !wasThere && <span>{t("не посещён", "tashrif bo'lmadi")}</span>}
                </div>

                {(lang === "uz" ? step.flagsUz : step.flags).map(flag => <p key={flag}>{flag}</p>)}
              </div>
            );
          })}
        </div>
      )}

      <p className="quiet-line" style={{ fontSize: 12 }}>
        {t(
          "Приход и уход восстановлены по координатам: первая и последняя точка захода ближе 500 м к магазину. Телефон шлёт точку, когда человек идёт, поэтому на деле визит мог быть дольше. Отметка в приложении сама по себе визит не подтверждает.",
          "Kelish va ketish koordinatalar bo'yicha tiklandi: do'konga 500 m dan yaqin birinchi va oxirgi nuqta. Telefon nuqtani odam yurganda yuboradi, shuning uchun tashrif aslida uzoqroq bo'lishi mumkin. Ilovadagi belgining o'zi tashrifni tasdiqlamaydi.",
        )}
      </p>
    </div>
  );
}
