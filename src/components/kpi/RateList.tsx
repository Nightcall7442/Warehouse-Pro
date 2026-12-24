import { useState } from "react";
import { Loader2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { KpiColor } from "@/components/KpiIcon";
import { SectionCard } from "@/components/SectionCard";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { notify } from "@/lib/toast";
import type { Tr } from "./kpi-types";

/**
 * Вид ставки: в чём её задают и как она называется.
 *
 * У агента вид один — процент. У курьера их два, и выбирает арендатор: сумма за
 * довезённую заявку или процент от довезённого. Способ хранится по человеку,
 * поэтому в одной организации могут работать оба.
 */
export interface RateKind {
  id: string;
  /*
    Слово на переключателе: «сум» или «%».

    Не `unit`: в проекте так называется единица измерения товара (шт, ящик,
    литр), и её нельзя подставлять в разметку кодом из базы — на это есть
    отдельная проверка. Здесь слово наше и уже переведённое.
  */
  label: string;
  max: number;
  saved: (personId: number) => number;
  onSave: (personId: number, value: number) => void;
}

/**
 * Список «человек — ставка».
 *
 * Одна и та же таблица для разных ставок: у агента процент, у курьера сумма за
 * доставку. Различаются они подписью, единицей и потолком — всё остальное,
 * включая разбор ввода, одинаково.
 */
export function RateList({ t, icon, color, people, savingId, title, hint, empty, kinds, modeOf, onMode }: {
  t: Tr;
  icon: LucideIcon; color: KpiColor;
  people: { id: number; name: string }[];
  savingId: number | null;
  title: string; hint: string; empty: string;
  /*
    Один вид — одно поле. Два с переключателем — поле того вида, которым
    платят этому человеку. Два без переключателя (обед и дорога) — оба поля
    рядом: раньше показывалось только первое и без подписи, и дорожные задать
    было негде.
  */
  kinds: RateKind[];
  modeOf?: (personId: number) => string;
  onMode?: (personId: number, kindId: string) => void;
}) {
  /*
    Черновики правок — строками и по человеку. Отдельно от сохранённого: пока
    он набирает, на экране его цифра, а на сервере прежняя, и путать их нельзя.

    Черновик хранится СТРОКОЙ, а не числом. Было `parseFloat(value) || 0`:
    стоило стереть содержимое, чтобы набрать заново, как в поле мгновенно
    появлялся ноль — и он же уходил на сервер при уходе из поля. Пустая
    строка — разрешённое промежуточное состояние: человек стирает, чтобы
    набрать, а не чтобы обнулить ставку.
  */
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  /** Какие ставки правятся у этого человека. */
  const fieldsOf = (id: number): RateKind[] =>
    onMode ? [kinds.find(k => k.id === modeOf?.(id)) ?? kinds[0]] : kinds;

  const keyOf = (id: number, kind: RateKind) => `${id}:${kind.id}`;
  const forget = (key: string) => setDrafts(prev => { const next = { ...prev }; delete next[key]; return next; });

  /**
   * Сохранить ставку, если она вообще может быть ставкой.
   *
   * Здесь стояло `if (val >= 0 && val <= 50) mutate(...)` — и всё. Ввели 60:
   * не происходит НИЧЕГО, поле показывает 60, на сервере лежит прежнее число,
   * и человек уходит уверенным, что поставил шестьдесят.
   */
  const commit = (id: number, kind: RateKind) => {
    const key = keyOf(id, kind);
    const raw = drafts[key];
    if (raw === undefined) return;

    const { label, max } = kind;
    const val = Number(raw);
    const stored = kind.saved(id);

    if (raw.trim() === "" || !Number.isFinite(val)) {
      notify.error(t("Введите ставку числом", "Stavkani raqam bilan kiriting"));
      forget(key);
      return;
    }
    if (val < 0 || val > max) {
      notify.error(t(
        `Ставка задаётся от 0 до ${max} ${label} — введено ${val}`,
        `Stavka 0 dan ${max} ${label} gacha — kiritildi ${val}`,
      ));
      // Поле возвращается к тому, что действительно лежит на сервере: иначе на
      // экране осталось бы непринятое число.
      forget(key);
      return;
    }
    // Не тревожим сервер, если ничего не изменилось.
    if (Math.abs(val - stored) < 0.001) { forget(key); return; }

    kind.onSave(id, val);
    forget(key);
  };

  return (
    <SectionCard icon={icon} color={color} title={title} note={hint}>
      {people.length === 0 ? (
        // Пустая таблица без слов читается как поломка. Здесь она означает ровно одно: таких сотрудников нет.
        <p className="text-[13px]" style={{ color: "var(--color-text-tertiary)", margin: 0 }}>{empty}</p>
      ) : people.map(person => {
        const fields = fieldsOf(person.id);
        const busy = savingId === person.id;
        const edited = fields.some(k => drafts[keyOf(person.id, k)] !== undefined);
        return (
          <div key={person.id} className="rate-row" data-slim={fields.length === 1 && !onMode ? "" : undefined}>
            <span className="row-letter">{person.name.charAt(0).toUpperCase()}</span>
            <span className="rate-row-name">
              {person.name}
              {/* Признак того, что происходит именно с ЭТОЙ строкой: общий всплывающий значок
                  на тридцать человек не отвечает, сохранилось ли у Азиза. */}
              {busy ? <Loader2 size={14} className="animate-spin" style={{ color: "var(--color-text-tertiary)" }} aria-hidden />
                : edited && <small>{t("не сохранено", "saqlanmadi")}</small>}
            </span>
            <span className="rate-row-field" data-pair={fields.length > 1 ? "" : undefined}>
              {/* Смена вида сбрасывает черновик: «5» как процент и «5» как сумма за
                  доставку — разные деньги, и отправлять одно вместо другого нельзя. */}
              {kinds.length > 1 && onMode && (
                <span role="group" aria-label={t("Чем платить", "Nima bilan to'lash")} className="seg">
                  {kinds.map(k => (
                    <button key={k.id} type="button" aria-pressed={fields[0].id === k.id} onClick={() => { forget(keyOf(person.id, fields[0])); onMode(person.id, k.id); }}>{k.label}</button>
                  ))}
                </span>
              )}
              {fields.map(kind => {
                // «15.000» за доставку — пятнадцать тысяч, а «7.5» процента — семь с половиной.
                const RateInput = kind.id === "percent" ? DecimalInput : SumInput;
                return (
                <label key={kind.id} className="rate-field">
                  <RateInput
                    aria-label={`${title}: ${person.name}${kinds.length > 1 ? `, ${kind.label}` : ""}`}
                    value={drafts[keyOf(person.id, kind)] ?? String(kind.saved(person.id))}
                    onValueChange={v => setDrafts(prev => ({ ...prev, [keyOf(person.id, kind)]: v }))}
                    onBlur={() => commit(person.id, kind)}
                    // Enter сохраняет, не заставляя уводить палец с поля.
                    onKeyDown={e => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                    className="rate-input"
                    style={{ width: kind.id === "percent" ? 88 : 112 }}
                  />
                  {/* Где есть переключатель, единицу уже назвал он. */}
                  {!onMode && <small>{kind.label}</small>}
                </label>
                );
              })}
            </span>
          </div>
        );
      })}
    </SectionCard>
  );
}
