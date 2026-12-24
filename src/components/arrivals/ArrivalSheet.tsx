import { Fragment, useMemo, useState } from "react";
import { X, Package, Check, ChevronDown } from "lucide-react";
import { useLang } from "@/i18n";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { SumInput } from "@/components/ui/SumInput";
import { unitShort } from "@/lib/units";
import { formatQty } from "@/lib/format";
import {
  type SheetRow, type EditableCol, MONEY_COLS, diff, markupPct, pctText, boxesToQuantity, quantityToBoxes, pasteRange, problems, daysLeft,
} from "@/lib/arrival-sheet";
import { gridKey, pastedRange } from "@/lib/grid-nav";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMedia } from "@/hooks/use-width";
import { ArrivalRowCard } from "./ArrivalRowCard";

const GRID = "arrival";

/**
 * Сетка прихода: строка — товар, число — Enter — число.
 *
 * Прежняя форма давала на каждый товар карточку из десяти полей и
 * выпадающий список из всего каталога. Сорок позиций — сорок прокруток
 * списка и четыреста полей вразброс. Здесь товары выбираются сразу
 * пачкой, а количества вбиваются столбцом, как в Excel: Enter и стрелки
 * ходят по столбцу, столбец из Excel вставляется целиком.
 *
 * Тринадцать столбцов помещаются только на широком экране. Уже — сумма
 * уходит под закупку, наценка под продажу; на планшете партия и срок
 * раскрываются под строкой; на телефоне строка — карточка с крупным «Пришло»
 * (ArrivalRowCard). Вбок не прокручивается нигде.
 */
export function ArrivalSheet({ rows, onChange, readOnly, arrivalDate, onAddClick }: {
  rows: SheetRow[];
  onChange: (rows: SheetRow[]) => void;
  readOnly?: boolean;
  arrivalDate: string;
  onAddClick?: () => void;
}) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const phone = useIsMobile();
  const wide = useMedia("(min-width: 1440px)");
  const fold = useMedia("(max-width: 1099.98px)");
  const [opened, setOpened] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number) => setOpened(s => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  const withPacks = rows.some(r => r.packSize > 0);
  const bad = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of problems(rows, arrivalDate)) m.set(`${p.row}:${p.col}`, p.message[lang === "uz" ? "uz" : "ru"]);
    return m;
  }, [rows, arrivalDate, lang]);

  const set = (i: number, patch: Partial<SheetRow>) => onChange(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const remove = (i: number) => onChange(rows.filter((_, idx) => idx !== i));

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, row: number, col: string) => gridKey(e, GRID, { row, col }, rows.length);

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>, row: number, col: EditableCol | "boxes") => {
    const matrix = pastedRange(e);
    if (!matrix) return;
    if (col === "boxes") {
      onChange(rows.map((r, i) => {
        const line = matrix[i - row];
        return line && i >= row ? { ...r, quantity: boxesToQuantity(line[0] ?? "", r.packSize) || r.quantity } : r;
      }));
      return;
    }
    onChange(pasteRange(rows, row, col, matrix));
  };

  const cell = (i: number, col: EditableCol, opts: { numeric?: boolean; type?: string; placeholder?: string; min?: string } = {}) => {
    const r = rows[i];
    const err = bad.get(`${i}:${col}`);
    const common = {
      "data-grid": GRID, "data-row": i, "data-col": col,
      className: `sheet-input${opts.numeric ? " num" : ""}`,
      "aria-invalid": err ? true : undefined, title: err,
      placeholder: opts.placeholder,
      onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => onKeyDown(e, i, col),
      onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => onPaste(e, i, col),
      onFocus: (e: React.FocusEvent<HTMLInputElement>) => e.currentTarget.select(),
      "data-testid": `arrival-cell-${col}-${i}`,
    };
    return MONEY_COLS.has(col)
      ? <SumInput {...common} value={r[col]} onValueChange={v => set(i, { [col]: v })} />
      : opts.numeric
      ? <DecimalInput {...common} value={r[col]} onValueChange={v => set(i, { [col]: v })} />
      : <input {...common} type={opts.type ?? "text"} min={opts.min} value={r[col]} onChange={e => set(i, { [col]: e.target.value })} />;
  };

  if (rows.length === 0) {
    return (
      <div className="section-card" data-testid="arrival-sheet-empty" style={{ padding: "36px 20px", textAlign: "center", border: "1px dashed var(--color-border-strong)" }}>
        <Package size={28} style={{ color: "var(--color-text-tertiary)", margin: "0 auto 10px" }} />
        <p style={{ fontSize: 14, fontWeight: 600, color: "var(--color-text-primary)", margin: 0 }}>
          {t("В приходе пока нет товаров", "Kelishda hali mahsulot yo'q")}
        </p>
        <p style={{ fontSize: 13, color: "var(--color-text-secondary)", margin: "6px 0 16px" }}>
          {t("Выберите сразу все позиции из накладной — количества впишете столбцом.", "Hujjatdagi barcha pozitsiyalarni birdaniga tanlang — miqdorlarni ustun bo'yicha yozasiz.")}
        </p>
        {!readOnly && onAddClick && (
          <button type="button" className="neo-btn-primary" style={{ minHeight: 44, padding: "0 22px" }} onClick={onAddClick} data-testid="arrival-add-empty">
            {t("Выбрать товары", "Mahsulotlarni tanlash")}
          </button>
        )}
      </div>
    );
  }

  const ro = (v: string, numeric = false) => (
    <span style={{ display: "block", padding: "6px 8px", textAlign: numeric ? "right" : "left", fontVariantNumeric: "tabular-nums", color: v ? "var(--color-text-primary)" : "var(--color-text-tertiary)" }}>
      {v || "—"}
    </span>
  );

  const boxes = (i: number) => {
    const r = rows[i];
    return r.packSize > 0 && !readOnly ? (
      <DecimalInput
        data-grid={GRID} data-row={i} data-col="boxes"
        className="sheet-input num"
        title={`${r.packLabel || t("упаковка", "qadoq")} × ${formatQty(r.packSize)}`}
        placeholder={`× ${formatQty(r.packSize)}`}
        value={quantityToBoxes(r.quantity, r.packSize)}
        onValueChange={v => set(i, { quantity: boxesToQuantity(v, r.packSize) })}
        onKeyDown={e => onKeyDown(e, i, "boxes")}
        onPaste={e => onPaste(e, i, "boxes")}
        data-testid={`arrival-cell-boxes-${i}`}
      />
    ) : ro(r.packSize > 0 ? quantityToBoxes(r.quantity, r.packSize) : "", true);
  };
  const mark = (i: number) => {
    const d = diff(rows[i]);
    return (
      <span className="sheet-diff" data-testid={`arrival-diff-${i}`} data-tone={d == null || d === 0 ? undefined : d < 0 ? "danger" : "warning"}>
        {d == null ? "" : d === 0 ? <Check size={15} aria-label={t("Сошлось", "Mos keldi")} /> : `${d > 0 ? "+" : ""}${formatQty(d)}`}
      </span>
    );
  };
  /*
    Просроченное и то, что горит на днях, — словом, а не только цветом:
    кладовщик не станет вычитать дату из сегодняшнего числа в уме.
  */
  const expiry = (i: number) => {
    const day = rows[i].expiresAt;
    const left = day ? daysLeft(day) : null;
    if (left == null || left > 30) return null;
    return (
      <span data-testid={`arrival-expiry-${i}`} className="sheet-sub" data-tone={left < 0 ? "danger" : "warning"}>
        {left < 0 ? t("просрочен", "muddati o'tgan") : t(`${left} дн.`, `${left} kun`)}
      </span>
    );
  };
  const plain = (n: number) => n.toLocaleString("ru-RU", { maximumFractionDigits: 2 });
  const day = (v: string) => v ? v.split("-").reverse().join(".") : "";
  const cost = (i: number) => readOnly ? ro(rows[i].costPrice ? plain(Number(rows[i].costPrice)) : "", true) : cell(i, "costPrice", { numeric: true });
  const sale = (i: number) => readOnly ? ro(rows[i].sellingPrice ? plain(Number(rows[i].sellingPrice)) : "", true) : cell(i, "sellingPrice", { numeric: true });
  const batch = (i: number) => readOnly ? ro(rows[i].batchNumber) : cell(i, "batchNumber", { placeholder: "—" });
  const expires = (i: number) => <>{readOnly ? ro(day(rows[i].expiresAt)) : cell(i, "expiresAt", { type: "date", min: arrivalDate })}{expiry(i)}</>;
  const sumOf = (r: SheetRow) => Number(r.quantity || 0) * Number(r.costPrice || 0);
  const removeBtn = (i: number) => !readOnly && (
    <button type="button" className="sheet-remove" onClick={() => remove(i)} aria-label={t("Убрать строку", "Qatorni olib tashlash")} data-testid={`arrival-remove-${i}`}><X size={16} /></button>
  );
  /** Свёрнутое с ошибкой раскрывается само: иначе «Строка 7: срок раньше прихода» не найти. */
  const isOpen = (r: SheetRow, i: number, cols: EditableCol[]) => opened.has(r.productId) || cols.some(c => bad.has(`${i}:${c}`));

  if (phone) return (
    <div className="list-stack" data-testid="arrival-sheet">
      {rows.map((r, i) => (
        <ArrivalRowCard key={r.productId} index={i} row={r} readOnly={readOnly} sum={sumOf(r)} markup={pctText(markupPct(r.costPrice, r.sellingPrice))}
          open={isOpen(r, i, ["costPrice", "sellingPrice", "batchNumber", "expiresAt"])} onToggle={() => toggle(r.productId)}
          parts={{
            expected: cell(i, "expected", { numeric: true }), quantity: cell(i, "quantity", { numeric: true, placeholder: r.expected || "0" }),
            boxes: r.packSize > 0 ? boxes(i) : null, mark: mark(i), cost: cost(i), sale: sale(i), batch: batch(i), expires: expires(i), expiry: expiry(i), remove: removeBtn(i),
          }} />
      ))}
    </div>
  );

  return (
    <div className="table-card">
      <div style={{ overflowX: "auto", maxHeight: fold ? undefined : "min(70vh, 900px)", overflowY: "auto" }} data-testid="arrival-sheet">
        <table className="sheet-table" data-fold={fold || undefined}>
          <thead>
            <tr>
              <th className="sticky-col">{t("Товар", "Mahsulot")}</th>
              <th className="num">{fold ? t("Накл.", "Hujjat") : t("По накладной", "Hujjat bo'yicha")}</th>
              {withPacks && <th className="num">{t("Упак.", "Qadoq")}</th>}
              <th className="num">{t("Пришло", "Keldi")}</th>
              <th className="num">±</th>
              <th className="num">{t("Закупка", "Xarid")}</th>
              {wide && <th className="num">{t("Сумма", "Summa")}</th>}
              <th className="num">{t("Продажа", "Sotuv")}</th>
              {wide && <th className="num">{t("Наценка", "Ustama")}</th>}
              {!fold && <th>{t("Партия", "Partiya")}</th>}
              {!fold && <th>{t("Годен до", "Muddati")}</th>}
              {(!readOnly || fold) && <th aria-label={t("Действия", "Amallar")} />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const m = markupPct(r.costPrice, r.sellingPrice);
              const sum = sumOf(r);
              const open = fold && isOpen(r, i, ["batchNumber", "expiresAt"]);
              return (
                <Fragment key={r.productId}>
                  <tr data-testid={`arrival-row-${i}`} data-open={open || undefined}>
                    <td className="sticky-col sheet-name">
                      <span className="sheet-no">{i + 1}</span>
                      <span className="sheet-title"><b>{r.name}</b><small>{[r.code, unitShort(r.unit)].filter(Boolean).join(" · ")}</small></span>
                    </td>
                    <td className="num" data-w="qty">{readOnly ? ro(r.expected ? formatQty(r.expected) : "", true) : cell(i, "expected", { numeric: true })}</td>
                    {withPacks && <td className="num" data-w="qty">{boxes(i)}</td>}
                    <td className="num" data-w="qty">{readOnly ? ro(r.quantity ? formatQty(r.quantity) : "", true) : cell(i, "quantity", { numeric: true, placeholder: r.expected || "0" })}</td>
                    <td className="num">{mark(i)}</td>
                    <td className="num" data-w="price">{cost(i)}{!wide && sum > 0 && <span className="sheet-sub">= {plain(sum)}</span>}</td>
                    {wide && <td className="num sheet-total">{sum > 0 ? plain(sum) : ""}</td>}
                    <td className="num" data-w="price">{sale(i)}{!wide && m != null && <span className="sheet-sub" data-tone={m < 0 ? "danger" : undefined}>{pctText(m)}</span>}</td>
                    {wide && <td className="num sheet-total" data-tone={m != null && m < 0 ? "danger" : "quiet"}>{pctText(m)}</td>}
                    {!fold && <td data-w="batch">{batch(i)}</td>}
                    {!fold && <td data-w="date">{expires(i)}</td>}
                    {(!readOnly || fold) && (
                      <td data-w="act">
                        <span className="cell-actions" style={{ gap: 0 }}>
                          {fold && <button type="button" className="sheet-remove" onClick={() => toggle(r.productId)} aria-expanded={open} aria-label={t("Партия и срок", "Partiya va muddat")} data-testid={`arrival-more-${i}`}><ChevronDown size={17} style={{ transform: open ? "rotate(180deg)" : undefined, transition: "transform .15s ease" }} /></button>}
                          {removeBtn(i)}
                        </span>
                      </td>
                    )}
                  </tr>
                  {open && (
                    <tr className="sheet-more"><td colSpan={withPacks ? 8 : 7}>
                      <div>
                        <label className="field"><span>{t("Партия", "Partiya")}</span>{batch(i)}</label>
                        <label className="field"><span>{t("Годен до", "Muddati")}</span>{expires(i)}</label>
                      </div>
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
