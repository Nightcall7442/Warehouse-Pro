import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Plus } from "lucide-react";
import { useTranslate } from "@/i18n";
import { finder } from "@contracts/search-text";
import { sameCategory } from "@contracts/category";
import { PRODUCT_TEXT_MAX } from "@contracts/product-text";

const GAP = 4;
const MAX_PANEL = 264;
/** Меньше этого внизу — список открывается вверх, если там просторнее. */
const ENOUGH = 190;

/**
 * Поле категории: выбрать из заведённых или вписать новую.
 *
 * Список рисуется поверх страницы (position: fixed), поэтому место считается
 * заново при каждой прокрутке. Замерялось оно только в миг открытия и всегда
 * вниз — у низко стоящей формы список уезжал за край экрана, и «категорию не
 * выбрать».
 */
export function CategoryAutocomplete({ value, onChange, categories, placeholder }: {
  value: string;
  onChange: (value: string) => void;
  categories: string[];
  placeholder?: string;
}) {
  const t = useTranslate();
  const id = useId();
  const [open, setOpen] = useState(false);
  /**
   * Печатал ли человек в поле. В правке товара оно уже заполнено, и отбор по
   * нему оставлял в списке одну строку — ту, что и так стоит.
   */
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const [place, setPlace] = useState<React.CSSProperties>({});

  const hit = finder(value);
  const found = typed && value ? categories.filter(c => hit(c)) : categories;
  const isNew = typed && value.trim() !== "" && !categories.some(c => sameCategory(c, value));
  const options = isNew ? [...found, value.trim()] : found;

  const measure = useCallback(() => {
    const r = inputRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - GAP - 8, above = r.top - GAP - 8;
    const up = below < ENOUGH && above > below;
    setPlace({ left: r.left, width: r.width, maxHeight: Math.min(MAX_PANEL, up ? above : below), ...(up ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP }) });
  }, []);
  useEffect(() => {
    if (!open) return;
    measure();
    // capture — чтобы считалась прокрутка любого родителя, не только окна.
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => { window.removeEventListener("scroll", measure, true); window.removeEventListener("resize", measure); };
  }, [open, measure]);

  const show = () => { setTyped(false); setActive(-1); setOpen(true); };
  const pick = (category: string) => { onChange(category); setTyped(false); setOpen(false); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) { show(); return; }
      if (options.length) setActive(i => (i + (e.key === "ArrowDown" ? 1 : i < 0 ? 0 : -1) + options.length) % options.length);
    } else if (open && e.key === "Enter" && active >= 0 && options[active]) { e.preventDefault(); pick(options[active]); }
    else if (open && e.key === "Escape") { e.preventDefault(); setOpen(false); }
  };
  useEffect(() => { if (open && active >= 0) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" }); }, [open, active, id]);

  return (
    <div className="cat-field">
      <input ref={inputRef} className="neo-input" value={value} maxLength={PRODUCT_TEXT_MAX.category} placeholder={placeholder ?? t("Категория", "Kategoriya")} autoComplete="off"
        role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        onFocus={show} onClick={() => { if (!open) show(); }} onBlur={() => setOpen(false)} onKeyDown={onKey}
        onChange={e => { onChange(e.target.value); setTyped(true); setActive(-1); setOpen(true); }} />
      {/* preventDefault на нажатии: фокус остаётся в поле, и список не закрывается раньше выбора. */}
      <button type="button" tabIndex={-1} aria-label={t("Показать категории", "Kategoriyalarni ko'rsatish")} data-open={open || undefined}
        onMouseDown={e => e.preventDefault()} onClick={() => { if (open) setOpen(false); else { inputRef.current?.focus(); show(); } }}><ChevronDown size={17} /></button>
      {open && createPortal(
        <div className="cat-pop" id={`${id}-list`} role="listbox" style={place} onMouseDown={e => e.preventDefault()}>
          {options.map((category, i) => {
            const fresh = isNew && i === options.length - 1;
            return (
              <button key={fresh ? "+" : category} id={`${id}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={category === value && !fresh} data-active={i === active || undefined} data-new={fresh || undefined} onClick={() => pick(category)}>
                {fresh ? <><Plus size={15} />{t(`Новая: «${category}»`, `Yangi: «${category}»`)}</> : <><span>{category}</span>{category === value && <Check size={15} />}</>}
              </button>
            );
          })}
          {options.length === 0 && <p>{t("Категорий пока нет — впишите первую", "Hozircha kategoriya yo'q — birinchisini yozing")}</p>}
        </div>,
        document.body,
      )}
    </div>
  );
}
