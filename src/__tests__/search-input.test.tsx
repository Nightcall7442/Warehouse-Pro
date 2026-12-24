// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { useCallback, useState } from "react";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { SearchInput } from "@/components/SearchInput";

/**
 * Суть жалобы: «после каждой буквы долгая пауза, слово целиком набрать нельзя».
 *
 * Причина была не в задержке запроса, а в перерисовке: строка поиска лежала в
 * состоянии страницы заказов — тысяча с лишним строк разметки и таблица на
 * полторы сотни заказов, — поэтому каждое нажатие перерисовывало всё целиком.
 *
 * Поэтому здесь проверяется именно число перерисовок родителя, а не только
 * «пришло ли значение»: тест, смотрящий лишь на итоговое значение, был бы
 * зелёным и на прежнем, тормозящем варианте.
 */

afterEach(() => cleanup());

/** Родитель, считающий собственные перерисовки. */
function Page({ onSearch, renders }: { onSearch: (v: string) => void; renders: { count: number } }) {
  const [applied, setApplied] = useState("");
  // Счётчик перерисовок — предмет самой проверки: жалоба была не на
  // задержку запроса, а на перерисовку всей страницы заказов на каждую
  // букву. Тест, смотрящий только на итоговое значение, был бы зелёным и на
  // сломанном варианте. Считать перерисовки, не трогая ничего в render,
  // нельзя по определению.
  // eslint-disable-next-line react-hooks/immutability
  renders.count++;
  const handle = useCallback((v: string) => { setApplied(v); onSearch(v); }, [onSearch]);
  return (
    <div>
      <SearchInput placeholder="Поиск заказов…" value={applied} onSearch={handle} delayMs={50} />
      <span data-testid="applied">{applied}</span>
    </div>
  );
}

describe("SearchInput", () => {
  it("набор слова не перерисовывает страницу на каждую букву", async () => {
    const onSearch = vi.fn();
    const renders = { count: 0 };
    render(<Page onSearch={onSearch} renders={renders} />);
    const before = renders.count;

    const input = screen.getByPlaceholderText("Поиск заказов…");
    for (const ch of "Дилшод") {
      fireEvent.change(input, { target: { value: input.getAttribute("value")! + ch } });
    }

    // Шесть букв — и ни одной перерисовки родителя, пока набор идёт.
    expect(renders.count).toBe(before);
    // Введённое при этом видно сразу: поле остаётся отзывчивым.
    expect((input as HTMLInputElement).value).toBe("Дилшод");

    // И только когда набор остановился — одно обновление наверх.
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith("Дилшод"));
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it("очистка поля применяется сразу, без ожидания", () => {
    // Стёр строку — хочет увидеть полный список немедленно.
    const onSearch = vi.fn();
    render(<SearchInput placeholder="Поиск" value="abc" onSearch={onSearch} delayMs={5000} />);
    fireEvent.change(screen.getByPlaceholderText("Поиск"), { target: { value: "" } });
    expect(onSearch.mock.calls).toEqual([[""]]);
  });

  it("Enter ищет сразу; крестик очищает и возвращает курсор в поле", () => {
    const onSearch = vi.fn();
    render(<SearchInput placeholder="Поиск" value="" onSearch={onSearch} delayMs={5000} />);
    const input = screen.getByPlaceholderText("Поиск") as HTMLInputElement;
    expect(screen.queryByRole("button")).toBeNull();
    fireEvent.change(input, { target: { value: "сок" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSearch.mock.calls).toEqual([["сок"]]);
    fireEvent.click(screen.getByRole("button", { name: "Очистить поиск" }));
    expect(onSearch.mock.calls).toEqual([["сок"], [""]]);
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
  });

  it("не дёргает родителя, пока отбор не менялся: ни при открытии, ни когда набрали и стёрли", async () => {
    const onSearch = vi.fn();
    render(<SearchInput placeholder="Поиск" value="" onSearch={onSearch} delayMs={10} />);
    const input = screen.getByPlaceholderText("Поиск");
    fireEvent.change(input, { target: { value: "я" } });
    fireEvent.change(input, { target: { value: "" } });
    await new Promise(r => setTimeout(r, 60));
    expect(onSearch).not.toHaveBeenCalled();
  });
});

/**
 * Отбор «Магазинов», «Товаров» и «Пользователей» лежит в адресе, а роутер
 * меняет адрес переходом: новое значение приходит в поле не сразу. Пока поле
 * брало значение прямо из адреса, на телефоне терялись буквы, а курсор прыгал в
 * конец («amolokobv» вместо «abvmoloko»).
 */
describe("отбор возвращается с опозданием", () => {
  function setup() {
    const back: string[] = [];
    const node = (value: string) => <SearchInput placeholder="Поиск" value={value} onSearch={v => back.push(v)} delayMs={5000} />;
    const view = render(node(""));
    const input = screen.getByPlaceholderText("Поиск") as HTMLInputElement;
    return { back, input, answer: (value: string) => view.rerender(node(value)), type: (value: string) => fireEvent.change(input, { target: { value } }), enter: () => fireEvent.keyDown(input, { key: "Enter" }) };
  }
  it("буквы, набранные за это время, остаются", () => {
    const { back, input, answer, type, enter } = setup();
    type("мол"); enter(); type("моло");
    answer("мол");
    expect(input.value).toBe("моло");
    type("молок"); enter(); type("молоко");
    enter();
    answer("молок");
    expect(input.value, "пришёл ответ на позапрошлый набор — и стёр последнюю букву").toBe("молоко");
    type("молоко 1");
    answer("молоко");
    expect(input.value, "второй ответ за набором — и тоже стёр буквы").toBe("молоко 1");
    expect(back).toEqual(["мол", "молок", "молоко"]);
  });
  it("отбор сменили не набором — поле встаёт на новый", () => {
    const { input, answer, type, enter } = setup();
    type("молоко"); enter(); answer("молоко");
    answer("");
    expect(input.value, "«Показать все» сбросило список, а в поле остался старый запрос").toBe("");
    answer("Рахмат Савдо");
    expect(input.value).toBe("Рахмат Савдо");
    // Недобранное тоже: ссылка важнее половины слова.
    type("Рахмат Савдо 2"); answer("Чорсу");
    expect(input.value).toBe("Чорсу");
  });
});

describe("поле ввода не берёт значение прямо из адреса", () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? (f === "__tests__" ? [] : walk(p)) : /\.tsx$/.test(p) ? [p] : []; });
  it("ни на одной странице", () => {
    const offenders = walk(join(process.cwd(), "src")).flatMap(file => {
      const src = readFileSync(file, "utf8");
      const fromUrl = [...src.matchAll(/const \[(\w+)[^\]]*\] = useUrlState\(/g)].map(m => m[1]);
      // «Организации» и «Журнал» консоли брали строку из адреса напрямую — и теряли буквы так же.
      if (src.includes("useSearchParams(")) {
        fromUrl.push(...[...src.matchAll(/const (\w+) = \w*[pP]arams\.get\(/g)].map(m => m[1]));
        for (const m of src.matchAll(/const \{([^}]*)\} = \w+\(params\)/g)) fromUrl.push(...m[1].split(",").map(x => x.split(":").pop()!.trim()).filter(Boolean));
      }
      return fromUrl.filter(name => new RegExp(`<(input|textarea)\\b[^>]*\\bvalue=\\{${name}\\}`).test(src)).map(name => `${file}: ${name}`);
    });
    expect(offenders).toEqual([]);
  });
});
