import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKey } from "react";
import { useNavigate } from "react-router";
import { ArrowDown, ArrowUp, CornerDownLeft, RotateCcw, Search, SearchX, X } from "lucide-react";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { usePaletteSearch } from "@/hooks/usePaletteSearch";
import { NAV_ICONS } from "@/lib/nav-icons";
import { useOverlay } from "@/lib/overlay";
import { placesFor } from "@/lib/palette";
import { KpiIcon } from "@/components/KpiIcon";

/*
  Поиск по программе: Ctrl+K с любой страницы или «/», если на странице нет
  своего поля поиска. Разделы — из меню роли (lib/palette.ts), остальное
  спрашивается у сервера (hooks/usePaletteSearch.ts).

  Подвал окна давно обещал «↑↓ навигация, ↵ выбрать», а клавиш этих не слушал
  никто: до строки можно было дойти только мышью или перебором Tab.
*/

const isPaletteKey = (e: KeyboardEvent) =>
  (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.code === "KeyK" || e.key === "k");

export function CommandPalette() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);

  // Ctrl+K — по месту клавиши (e.code): в русской раскладке e.key здесь «л»,
  // и палитра не открывалась, пока человек не переключит язык.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPaletteKey(e)) return;
      e.preventDefault();
      // Поверх открытого окна не встаёт: переход из поиска унёс бы набранное в нём.
      setOpen(now => !now && document.querySelector('[aria-modal="true"]') === null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return open ? <PaletteWindow role={user?.role} onClose={() => setOpen(false)} /> : null;
}

interface Row {
  id: string; to: string; title: string; note?: string; value?: string;
  mark?: { text: string; color?: string };
  /** Ответ на прошлые буквы: виден, пока едет новый, но по Enter не открывается. */
  stale?: boolean;
}

function PaletteWindow({ role, onClose }: { role: string | undefined; onClose: () => void }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useOverlay({ open: true, onClose });
  // После useOverlay: он запоминает, куда вернуть фокус, и поле запоминать не должен.
  useEffect(() => { input.current?.focus(); }, []);

  const places = useMemo(() => placesFor(role, query, lang), [role, query, lang]);
  const { groups, waiting, failed, retry, searches, short } = usePaletteSearch(query, role);

  const sections = [
    { id: "places", label: t("Разделы", "Bo'limlar"), icon: null, color: "amber" as const, rows: places.map((p): Row => ({ id: `place-${p.path}`, title: p.label, note: p.group, to: p.path })) },
    ...groups.map(g => ({ ...g, rows: g.rows.map((r): Row => ({ ...r, stale: waiting })) })),
  ].filter(s => s.rows.length > 0);
  const rows = sections.flatMap(s => s.rows);
  // Выбранная строка помнится по имени, а не по номеру: пришёл ответ сервера,
  // строк стало больше — выбор остался там, где человек его поставил.
  const at = Math.max(0, rows.findIndex(r => r.id === picked));
  const active = rows[at];

  useEffect(() => {
    if (picked) document.getElementById(picked)?.scrollIntoView({ block: "nearest" });
  }, [picked]);

  const go = (row: Row | undefined) => {
    if (!row || row.stale) return;
    onClose();
    navigate(row.to);
  };
  const step = (by: number) => { if (rows.length) setPicked(rows[(at + by + rows.length) % rows.length].id); };
  const onKeyDown = (e: ReactKey) => {
    // Tab — тоже шаг по списку: за окном лежит страница, и уходить туда ему нельзя.
    if (e.key === "ArrowDown" || (e.key === "Tab" && !e.shiftKey)) { e.preventDefault(); step(1); }
    else if (e.key === "ArrowUp" || e.key === "Tab") { e.preventDefault(); step(-1); }
    else if (e.key === "Enter") { e.preventDefault(); go(active); }
  };

  const label = searches ? t("Поиск по программе", "Dastur bo'yicha qidiruv") : t("Перейти в раздел", "Bo'limga o'tish");
  return (
    <div className="fixed inset-0 find" role="dialog" aria-modal="true" aria-label={label} onClick={onClose} data-testid="palette">
      <div className="find-box" onClick={e => e.stopPropagation()}>
        <div className="find-field">
          <Search size={19} aria-hidden />
          <input ref={input} value={query} onChange={e => { setQuery(e.target.value); setPicked(null); }} onKeyDown={onKeyDown}
            role="combobox" aria-expanded="true" aria-controls="find-list" aria-autocomplete="list" aria-activedescendant={active?.id} aria-label={label}
            placeholder={searches ? t("Магазин, заказ или товар", "Do'kon, buyurtma, mahsulot") : t("Название раздела", "Bo'lim nomi")}
            autoComplete="off" spellCheck={false} data-testid="palette-input" />
          <button type="button" className="find-close" onClick={onClose} tabIndex={-1} aria-label={t("Закрыть поиск", "Qidiruvni yopish")}><kbd>Esc</kbd><X size={18} /></button>
        </div>

        <div id="find-list" className="find-list premium-scrollbar" role="listbox" aria-label={label} aria-busy={waiting}>
          {sections.map(s => (
            <div key={s.id} role="group" aria-label={s.label} data-stale={(waiting && s.id !== "places") || undefined}>
              <p aria-hidden>{s.label}</p>
              {s.rows.map(r => {
                const icon = s.icon ?? NAV_ICONS[places.find(p => p.path === r.to)?.icon ?? ""];
                return (
                  <button key={r.id} id={r.id} type="button" role="option" aria-selected={r === active} tabIndex={-1} className="find-row"
                    onMouseMove={() => { if (r !== active) setPicked(r.id); }} onClick={() => go(r)}>
                    {icon && <KpiIcon icon={icon} color={s.color} size={34} iconSize={17} />}
                    <span className="find-name"><b>{r.title}</b>{r.note && <small>{r.note}</small>}</span>
                    {(r.value || r.mark) && (
                      <span className="find-side">
                        {r.value && <b className="font-data">{r.value}</b>}
                        {r.mark && <small style={{ color: r.mark.color }}>{r.mark.text}</small>}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}

          {failed && (
            <div className="notice" data-tone="danger" role="alert">
              <span>{t("Поиск не ответил", "Qidiruv javob bermadi")}</span>
              <button type="button" className="row-btn" onClick={retry}><RotateCcw size={15} />{t("Повторить", "Qayta urinish")}</button>
            </div>
          )}
          {waiting && groups.length === 0 && !failed && <div className="rows-wait" aria-label={t("Ищем…", "Qidirilmoqda…")}><i /><i /></div>}
          {!waiting && !failed && rows.length === 0 && (
            <div className="find-none" data-testid="palette-empty">
              {short ? <Search size={26} aria-hidden /> : <SearchX size={26} aria-hidden />}
              <b>{short ? t("Ещё одна буква — и ищем", "Yana bir harf — va qidiramiz") : t(`«${query.trim()}» — ничего не нашлось`, `«${query.trim()}» — hech narsa topilmadi`)}</b>
              {searches && <p>{t("Ищем по названию магазина, владельцу, телефону, номеру заказа, названию и коду товара.", "Do'kon nomi, egasi, telefoni, buyurtma raqami, mahsulot nomi va kodi bo'yicha qidiramiz.")}</p>}
            </div>
          )}
        </div>

        <div className="find-keys" aria-hidden>
          <span><kbd><ArrowUp size={11} /></kbd><kbd><ArrowDown size={11} /></kbd>{t("выбрать", "tanlash")}</span>
          <span><kbd><CornerDownLeft size={11} /></kbd>{t("открыть", "ochish")}</span>
        </div>
      </div>
    </div>
  );
}
