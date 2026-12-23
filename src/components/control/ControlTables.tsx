import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, HandCoins, MessageSquareWarning, ShieldAlert, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { format } from "@/lib/business-time";
import { labelled, ROLE_LABEL } from "@/lib/entity-labels";
import { RISK_LABEL, LEVEL_LABEL, riskDetail, type RiskLevel } from "@/lib/risk-labels";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import type { ControlView, Dispute, OnHand, RiskPerson, SectionState, Shortage } from "./control-model";

const LEVEL_COLOR: Record<RiskLevel, string> = { calm: "var(--color-success-text)", watch: "var(--color-warning-text)", act: "var(--color-danger-text)" };
const DANGER = { color: "var(--color-danger-text)" };
const stamp = (at: string | Date | null | undefined) => (at ? format(new Date(at), "dd.MM HH:mm") : "");

/** Строка, открывающая заказ, — мышью и с клавиатуры. */
const opens = (act: () => void) => ({ tabIndex: 0, onClick: act, onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter" && e.target === e.currentTarget) act(); } });

/** Раздел страницы: имя, сколько записей и то, что вместо них — «считаю», «не ответил» или «нечего показать». */
function Section({ icon: Icon, title, count, state, empty, onRetry, testId, t, children }: {
  icon: LucideIcon; title: string; count?: number; state: SectionState; empty: string;
  onRetry?: () => void; testId?: string; t: ControlView["t"]; children: ReactNode;
}) {
  return (
    <section className="report-panel" data-testid={testId}>
      <div className="report-head"><h2><Icon size={17} />{title}</h2>{count !== undefined && state !== "loading" && state !== "error" && <span className="control-count">{count}</span>}</div>
      {state === "loading" ? <p className="report-hint">{t("Считаю…", "Hisoblayapman…")}</p>
        : state === "error" ? <SectionNotice kind="error" message={t("Не удалось загрузить. Попробуйте ещё раз.", "Yuklab bo'lmadi. Qayta urinib ko'ring.")} onRetry={onRetry} />
        : state === "empty" ? <SectionNotice kind="empty" message={empty} />
        : children}
    </section>
  );
}

export function OnHandsTable({ rows, view: { phone, go, fmt, lang, t } }: { rows: OnHand[]; view: ControlView }) {
  /*
    Строка курьера — его заказы, ждущие расчёта: оттуда их принимают пачкой («Принять по заявленному»).
    У агента наличные бывают за чужие заказы (собрал старый долг) — ему общая очередь.
  */
  const to = (h: OnHand) => (h.role === "courier" ? `/orders?status=money&courier=${h.userId}` : "/orders?status=money");
  const late = (h: OnHand) => h.hours >= 24;
  const since = (h: OnHand) => `${stamp(h.since)}${late(h) ? ` · ${Math.floor(h.hours / 24)} ${t("дн.", "kun")}` : ""}`;
  return (
    <Section icon={HandCoins} title={t("Наличные на руках", "Qo'ldagi naqd pul")} state="ready" empty="" testId="control-on-hands" t={t}>
      {phone ? (
        <div className="list-flat">
          {rows.map(h => (
            <RowCard key={h.userId} testId={`on-hands-${h.userId}`} onClick={() => go(to(h))} title={h.name} value={fmt(h.amount)} tone={late(h) ? "danger" : undefined}
              note={<>{labelled(ROLE_LABEL, h.role, lang)} · {t("заказов", "buyurtma")} {h.orders}<br /><span style={late(h) ? DANGER : undefined}>{t("с", "")} {since(h)}{lang === "uz" ? " dan" : ""}</span></>} />
          ))}
        </div>
      ) : (
        <table className="report-table" data-bleed="">
          <thead><tr><th>{t("Сотрудник", "Xodim")}</th><th className="num">{t("Заказов", "Buyurtma")}</th><th>{t("С какого часа", "Qaysi soatdan")}</th><th className="num">{t("На руках", "Qo'lda")}</th></tr></thead>
          <tbody>
            {rows.map(h => (
              <tr key={h.userId} data-testid={`on-hands-${h.userId}`} {...opens(() => go(to(h)))}>
                <td><b>{h.name}</b><small>{labelled(ROLE_LABEL, h.role, lang)}</small></td>
                <td className="num">{h.orders}</td>
                <td className="num" style={{ textAlign: "left", ...(late(h) ? DANGER : undefined) }}>{since(h)}</td>
                <td className="num" style={late(h) ? DANGER : undefined}><b>{fmt(h.amount)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

/** Сотрудники по индексу риска: баллы, уровень и главные причины; строка раскрывается в объяснение каждого балла. */
export function RiskTable({ people, state, onRetry, view: { phone, tight, fmt, lang, t } }: { people: RiskPerson[]; state: SectionState; onRetry: () => void; view: ControlView }) {
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const toggle = (id: number) => setOpen(o => ({ ...o, [id]: !o[id] }));
  const score = (e: RiskPerson) => <span className="icon-tile control-score" style={{ "--tile": LEVEL_COLOR[e.level] } as CSSProperties} data-testid={`risk-score-${e.id}`}>{e.score}</span>;
  const level = (e: RiskPerson) => <span className="state-pill" style={{ "--pill": LEVEL_COLOR[e.level] } as CSSProperties}>{LEVEL_LABEL[e.level][lang]}</span>;
  const why = (e: RiskPerson) => (e.factors.length === 0 ? "—" : e.factors.slice(0, 3).map(f => RISK_LABEL[f.code][lang]).join(" · ") + (e.factors.length > 3 ? ` +${e.factors.length - 3}` : ""));
  const disputed = (e: RiskPerson) => e.disputed > 0 && <span style={DANGER}> · {t("спорных", "bahsli")} {e.disputed}</span>;
  const lack = (e: RiskPerson) => e.shortage > 0 && <small style={DANGER}>{t("недостача", "kamomad")} {fmt(e.shortage)}</small>;
  const reasons = (e: RiskPerson) => (
    <ul className="control-why">
      {e.factors.map(f => <li key={f.code}><b style={{ color: LEVEL_COLOR[e.level] }}>+{f.points}</b><span>{RISK_LABEL[f.code][lang]}{riskDetail(f, lang, fmt) ? ` — ${riskDetail(f, lang, fmt)}` : ""}</span></li>)}
    </ul>
  );
  return (
    <Section icon={Users} title={t("Сотрудники по индексу риска", "Xodimlar xavf indeksi bo'yicha")} state={state} onRetry={onRetry} empty={t("Полевых сотрудников нет", "Dala xodimlari yo'q")} t={t}>
      {phone ? (
        <div className="list-flat">
          {people.map(e => (
            <RowCard key={e.id} testId={`risk-${e.id}`} lead={score(e)} title={e.name} value={level(e)}
              note={<>{labelled(ROLE_LABEL, e.role, lang)} · {t("доставлено", "yetkazildi")} {e.delivered} · {t("подтверждено", "tasdiqlandi")} {e.confirmed}{disputed(e)}
                {(e.onHand > 0 || e.shortage > 0) && <><br />{t("на руках", "qo'lda")} {fmt(e.onHand)}{e.shortage > 0 && <span style={DANGER}> · {t("недостача", "kamomad")} {fmt(e.shortage)}</span>}</>}</>}>
              {e.factors.length > 0 && (
                <div className="control-person">
                  <button type="button" className="tap" aria-expanded={!!open[e.id]} onClick={() => toggle(e.id)}><span>{open[e.id] ? t("За что баллы", "Ball nima uchun") : why(e)}</span><ChevronDown size={16} /></button>
                  {open[e.id] && <div data-testid={`risk-why-${e.id}`}>{reasons(e)}</div>}
                </div>
              )}
            </RowCard>
          ))}
        </div>
      ) : (
        <table className="report-table control-people" data-bleed="">
          <thead>
            <tr>
              <th>{t("Баллы", "Ball")}</th><th>{t("Сотрудник", "Xodim")}</th>{!tight && <th>{t("Уровень", "Daraja")}</th>}
              {!tight && <th>{t("Почему", "Nima uchun")}</th>}
              <th className="num">{tight ? t("Доставки", "Yetkazish") : t("Доставлено · подтверждено", "Yetkazildi · tasdiqlandi")}</th><th className="num">{t("На руках", "Qo'lda")}</th><th aria-label={t("Подробнее", "Batafsil")} />
            </tr>
          </thead>
          {people.map(e => {
            const can = e.factors.length > 0;
            return (
              <tbody key={e.id}>
                <tr data-testid={`risk-${e.id}`} data-more={can || undefined} onClick={() => can && toggle(e.id)}>
                  <td>{score(e)}</td>
                  {/* На планшете уровень стоит у имени: отдельной колонкой он сжимал имя до двух слов в столбик. */}
                  <td><span className="control-name"><b>{e.name}</b>{tight && level(e)}</span><small>{labelled(ROLE_LABEL, e.role, lang)}</small>{tight && can && <small>{why(e)}</small>}</td>
                  {!tight && <td>{level(e)}</td>}
                  {!tight && <td data-quiet="">{why(e)}</td>}
                  <td className="num">{e.delivered} · {e.confirmed}{disputed(e)}</td>
                  <td className="num">{fmt(e.onHand)}{lack(e)}</td>
                  {/* Нажатие кнопки доходит до строки — раскрывает она; кнопка нужна клавиатуре и чтению вслух. */}
                  <td>{can && <button type="button" className="row-btn control-open" aria-expanded={!!open[e.id]} aria-label={t("За что баллы", "Ball nima uchun")}><ChevronDown size={16} /></button>}</td>
                </tr>
                {open[e.id] && <tr data-testid={`risk-why-${e.id}`} data-why=""><td /><td colSpan={tight ? 4 : 6}>{reasons(e)}</td></tr>}
              </tbody>
            );
          })}
        </table>
      )}
    </Section>
  );
}

export function ShortagesTable({ rows, state, onRetry, view: { phone, tight, go, fmt, t } }: { rows: Shortage[]; state: SectionState; onRetry: () => void; view: ControlView }) {
  return (
    <Section icon={ShieldAlert} title={t("Недостачи при расчёте", "Hisob-kitobdagi kamomadlar")} count={rows.length} state={state} onRetry={onRetry} empty={t("Недостач за период нет", "Davrda kamomad yo'q")} testId="control-shortages" t={t}>
      {phone ? (
        <div className="list-flat">
          {rows.map(x => (
            <RowCard key={x.shortageId} testId={`shortage-${x.id}`} onClick={() => go(`/orders/${x.id}`)} title={x.shopName} value={fmt(x.amount)} tone="danger"
              note={<>{x.number} · {x.userName ?? "—"} · {stamp(x.closedAt)}{x.note && <><br />{x.note}</>}{x.closedByName && <><br />{t("принял", "qabul qildi")} {x.closedByName}</>}</>} />
          ))}
        </div>
      ) : (
        <table className="report-table" data-bleed="">
          <thead>
            <tr>
              <th>{t("Заказ", "Buyurtma")}</th><th>{t("Магазин", "Do'kon")}</th><th>{t("На ком", "Kimda")}</th>
              {!tight && <th>{t("Когда", "Qachon")}</th>}{!tight && <th>{t("Заметка", "Izoh")}</th>}{!tight && <th>{t("Принял", "Qabul qildi")}</th>}
              <th className="num">{t("Недостача", "Kamomad")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(x => (
              <tr key={x.shortageId} data-testid={`shortage-${x.id}`} {...opens(() => go(`/orders/${x.id}`))}>
                <td className="control-doc"><b>{x.number}</b>{tight && <small>{stamp(x.closedAt)}</small>}</td>
                <td>{x.shopName}{tight && x.note && <small>{x.note}</small>}</td>
                <td>{x.userName ?? "—"}{tight && x.closedByName && <small>{t("принял", "qabul qildi")} {x.closedByName}</small>}</td>
                {!tight && <td className="control-doc">{stamp(x.closedAt)}</td>}{!tight && <td data-quiet="">{x.note ?? ""}</td>}{!tight && <td>{x.closedByName ?? ""}</td>}
                <td className="num" style={DANGER}><b>{fmt(x.amount)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}

export function DisputesTable({ rows, state, onRetry, view: { phone, tight, go, fmt, t } }: { rows: Dispute[]; state: SectionState; onRetry: () => void; view: ControlView }) {
  return (
    <Section icon={MessageSquareWarning} title={t("Спорные доставки", "Nizoli yetkazishlar")} count={rows.length} state={state} onRetry={onRetry} empty={t("Магазины ничего не оспаривали", "Do'konlar hech narsani rad etmagan")} t={t}>
      {phone ? (
        <div className="list-flat">
          {rows.map(x => (
            <RowCard key={x.id} testId={`dispute-${x.id}`} onClick={() => go(`/orders/${x.id}`)} title={x.shopName} value={fmt(x.total)}
              note={<><span style={DANGER}>«{x.note}»</span><br />{x.number} · {x.courierName ?? "—"} · {stamp(x.disputedAt)}</>} />
          ))}
        </div>
      ) : (
        <table className="report-table" data-bleed="">
          <thead>
            <tr>
              <th>{t("Заказ", "Buyurtma")}</th><th>{t("Магазин", "Do'kon")}</th>{!tight && <th>{t("Кто вёз", "Kim olib bordi")}</th>}{!tight && <th>{t("Когда", "Qachon")}</th>}
              <th>{t("Что не сходится", "Nima to'g'ri kelmaydi")}</th><th className="num">{t("Сумма", "Summa")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(x => (
              <tr key={x.id} data-testid={`dispute-${x.id}`} {...opens(() => go(`/orders/${x.id}`))}>
                <td className="control-doc"><b>{x.number}</b>{tight && <small>{stamp(x.disputedAt)}</small>}</td>
                <td>{x.shopName}{tight && <small>{t("вёз", "olib bordi")} {x.courierName ?? "—"}</small>}</td>
                {!tight && <td>{x.courierName ?? "—"}</td>}{!tight && <td className="control-doc">{stamp(x.disputedAt)}</td>}
                <td style={DANGER}>«{x.note}»</td>
                <td className="num"><b>{fmt(x.total)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Section>
  );
}
