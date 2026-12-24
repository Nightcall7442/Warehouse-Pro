import { memo, useEffect, useEffectEvent, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { useTranslate } from "@/i18n";

/**
 * Поле поиска списка. Набранное живёт в нём самом, наверх уходит один раз —
 * когда человек перестал печатать.
 *
 * ── Почему не в состоянии страницы ──────────────────────────────────────────
 *
 * Страница заказов — тысяча строк разметки, и КАЖДАЯ буква перерисовывала её
 * целиком: между нажатиями появлялась пауза, слово целиком было не набрать.
 * Придержанный запрос эту беду не лечит — он откладывает поход на сервер, а
 * перерисовка идёт от самого setState.
 *
 * ── Почему не в адресе ──────────────────────────────────────────────────────
 *
 * Отбор «Магазинов» и «Пользователей» лежит в адресе, и поле брало значение
 * прямо оттуда. Но роутер меняет адрес переходом (startTransition), а полю
 * ввода так нельзя: на миг в него возвращалось прежнее значение, курсор прыгал
 * в конец — правка в середине слова давала «amolokobv», — а на телефоне,
 * где страница рисуется дольше паузы между буквами, буквы терялись.
 *
 * Отбор сменили не набором («Показать всех», ссылка, «Назад») — поле это видит
 * и встаёт на новое значение.
 */
export const SearchInput = memo(function SearchInput({ placeholder, label, value, onSearch, delayMs = 300, style, testId }: {
  placeholder: string;
  /** Имя поля вслух, когда подсказка короче, чем нужно. */
  label?: string;
  /** Применённый отбор: из адреса или из состояния страницы. */
  value: string;
  /** Набор остановился, нажали Enter или поле очистили. */
  onSearch: (value: string) => void;
  delayMs?: number;
  /** Сколько места поле просит в своей строке. */
  style?: React.CSSProperties;
  testId?: string;
}) {
  const t = useTranslate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(value);
  const [seen, setSeen] = useState(value);
  /** Отданное наверх и ещё не вернувшееся значением — по порядку. */
  const [sent, setSent] = useState<readonly string[]>([]);
  if (value !== seen) {
    setSeen(value);
    // Свой же ответ, дошедший с опозданием, набранного не трогает: пока адрес
    // менялся, человек допечатал ещё две буквы.
    const own = sent.indexOf(value);
    setSent(own < 0 ? [] : sent.slice(own + 1));
    if (own < 0) setTyped(value);
  }
  /** Что наверху уже знают. */
  const known = sent[sent.length - 1] ?? value;

  const apply = (text: string) => { if (text !== known) { setSent(was => [...was, text]); onSearch(text); } };
  const applyLater = useEffectEvent(apply);
  useEffect(() => {
    if (typed === known) return;
    const id = setTimeout(() => applyLater(typed), delayMs);
    return () => clearTimeout(id);
  }, [typed, known, delayMs]);

  // Стёр строку — хочет увидеть весь список сейчас, а не через треть секунды.
  const type = (text: string) => { setTyped(text); if (text === "") apply(""); };

  return (
    <div className="search-box" style={style}>
      <Search size={17} aria-hidden />
      <input ref={inputRef} className="tool-search" placeholder={placeholder} aria-label={label ?? placeholder} data-hotkey-search="" data-testid={testId}
        autoComplete="off" enterKeyHint="search" value={typed} onChange={e => type(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") apply(typed); }} />
      {typed !== "" && (
        <button type="button" className="search-clear" aria-label={t("Очистить поиск", "Qidiruvni tozalash")} onClick={() => { type(""); inputRef.current?.focus(); }}><X size={16} /></button>
      )}
    </div>
  );
});
