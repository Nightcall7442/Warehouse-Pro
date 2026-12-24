import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft, Check, ClipboardList, Package, ScanBarcode, ScanLine, X } from "lucide-react";
import { barcodeVariants } from "@contracts/barcode";
import { trpc } from "@/providers/trpc";
import { useLang, useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { useConfirm } from "@/components/ConfirmDialog";
import { PickSearch } from "@/components/orders/QuickOrderPick";
import { SectionCard } from "@/components/SectionCard";
import { SectionNotice } from "@/components/SectionNotice";
import { ShowMore } from "@/components/ShowMore";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { format } from "@/lib/business-time";
import { errorText } from "@/lib/error-text";
import { formatQty } from "@/lib/format";
import { gridKey, nextCell } from "@/lib/grid-nav";
import { notify } from "@/lib/toast";
import { qtyByUnit, unitShort } from "@/lib/units";
import { finder } from "@contracts/search-text";

type Shown = "all" | "left" | "diff";

/** Разница строки: null — не считали. */
const diffOf = (it: { counted: string | null; book: string }) =>
  it.counted == null ? null : Math.round((Number(it.counted) - Number(it.book)) * 100) / 100;

export function CountStatus({ status }: { status: string }) {
  const t = useTranslate();
  if (status === "applied") return <span className="state-pill" data-tone="success">{t("применена", "qo'llandi")}</span>;
  if (status === "cancelled") return <span className="state-pill">{t("отменена", "bekor qilindi")}</span>;
  return <span className="state-pill" data-tone="warning">{t("черновик", "qoralama")}</span>;
}

/** Один документ инвентаризации: итоги сверху, ниже — товары с полем «посчитано». */
export function StockCountSheet({ id, warehouses, onBack }: { id: number; warehouses: Array<{ id: number; name: string }>; onBack: () => void }) {
  const { lang } = useLang();
  const t = useTranslate();
  const { fmt } = useCurrency();
  const isMobile = useIsMobile();
  const { confirm, dialog } = useConfirm();
  const utils = trpc.useUtils();
  const q = trpc.stockCount.get.useQuery({ id });
  const [search, setSearch] = useState("");
  const [wedge, setWedge] = useState("");
  const [scanning, setScanning] = useState(false);
  const [lastScanned, setLastScanned] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown>("all");

  /*
    Записанное видно сразу, а весь документ перечитывается один раз — когда
    считающий остановился. Он перечитывался после каждого «+1» сканера: на
    складе в две тысячи товаров телефон качал их заново на каждый писк.
  */
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Ушли с листа любой дорогой, хоть кнопкой «Назад» телефона, — список показывает, сколько насчитано и чем кончилось.
  useEffect(() => () => {
    clearTimeout(pause.current);
    void utils.stockCount.list.invalidate();
  }, [utils]);
  const setCounted = trpc.stockCount.setCounted.useMutation({
    onSuccess: (r, sent) => {
      utils.stockCount.get.setData({ id }, old => old && {
        ...old,
        items: old.items.map(i => i.productId === sent.productId ? { ...i, counted: r.counted == null ? null : String(r.counted), book: r.book == null ? i.book : String(r.book) } : i),
      });
      clearTimeout(pause.current);
      pause.current = setTimeout(() => { utils.stockCount.get.invalidate({ id }); }, 3000);
    },
  });
  const apply = trpc.stockCount.applyCount.useMutation({
    onSuccess: r => {
      utils.stockCount.get.invalidate({ id });
      utils.warehouseMulti.getStock.invalidate();
      utils.warehouse.valuation.invalidate();
      notify.success(t(`${r.number} применена: остаток изменился у ${r.changed} из ${r.applied} посчитанных товаров`, `${r.number} qo'llandi: hisoblangan ${r.applied} tadan ${r.changed} tasining qoldig'i o'zgardi`));
    },
    onError: e => notify.error(errorText(e)),
  });
  const cancel = trpc.stockCount.cancel.useMutation({
    onSuccess: () => { notify.info(t("Инвентаризация отменена", "Inventarizatsiya bekor qilindi")); onBack(); },
    onError: e => notify.error(errorText(e)),
  });

  const doc = q.data;
  const draft = doc?.status === "draft";
  const items = useMemo(() => doc?.items ?? [], [doc]);
  type Item = (typeof items)[number];

  const sum = useMemo(() => {
    const more: Array<{ unit: string | null; totalQty: number }> = [], less: typeof more = [];
    let plus = 0, minus = 0, counted = 0, differ = 0, noPrice = 0;
    for (const it of items) {
      const d = diffOf(it);
      if (d == null) continue;
      counted++;
      if (d === 0) continue;
      differ++;
      const cost = Number(it.costPrice ?? 0);
      if (!(cost > 0)) noPrice++;
      if (d > 0) { more.push({ unit: it.unit, totalQty: d }); plus += d * cost; }
      else { less.push({ unit: it.unit, totalQty: -d }); minus += -d * cost; }
    }
    return { more: qtyByUnit(more, lang), less: qtyByUnit(less, lang), plus, minus, counted, differ, noPrice, left: items.length - counted };
  }, [items, lang]);

  const visible = useMemo(() => {
    const hit = finder(search);
    return items.filter(it => {
      if (!hit(it.productName, it.productCode, it.barcode)) return false;
      if (shown === "left") return it.counted == null;
      if (shown === "diff") { const d = diffOf(it); return d != null && d !== 0; }
      return true;
    });
  }, [items, search, shown]);
  const win = useRenderWindow(visible, `${shown}:${search}`);

  const note = (e: unknown) => { const text = errorText(e); setLastScanned(text); notify.error(text); };

  /** Скан или код + Enter: товару +1. Нет в документе — ищем в каталоге: на полке он есть, значит, по учёту его было ноль. */
  const scanned = async (raw: string) => {
    const code = raw.trim();
    if (!code) return;
    const same = new Set(barcodeVariants(code));
    const row = items.find(i => i.barcode && same.has(i.barcode.trim())) ?? items.find(i => (i.productCode ?? "").toLowerCase() === code.toLowerCase());
    try {
      const found = row ? { id: row.productId, name: row.productName, unit: row.unit } : await utils.product.findByBarcode.fetch({ barcode: code });
      if (!found) { const text = t(`Нет товара с кодом ${code}`, `${code} kodli mahsulot yo'q`); setLastScanned(text); notify.error(text); return; }
      const r = await setCounted.mutateAsync({ id, productId: found.id, delta: 1 });
      if (!row) {
        utils.stockCount.get.invalidate({ id });
        notify.info(t(`${found.name}: по учёту на этом складе не было, добавлен в документ`, `${found.name}: hisobda bu omborda yo'q edi, hujjatga qo'shildi`));
      }
      setLastScanned(`${found.name}: ${formatQty(r.counted ?? 0)} ${unitShort(found.unit, lang)}`);
    } catch (e) { note(e); }
  };

  const onApply = async () => {
    const money = (n: number) => fmt(Math.round(n));
    const parts = [
      sum.plus > 0 || sum.more !== "0" ? t(`излишек ${sum.more} на ${money(sum.plus)}`, `ortiqcha ${sum.more}, ${money(sum.plus)}`) : "",
      sum.minus > 0 || sum.less !== "0" ? t(`недостача ${sum.less} на ${money(sum.minus)}`, `kamomad ${sum.less}, ${money(sum.minus)}`) : "",
    ].filter(Boolean).join(", ");
    const ok = await confirm({
      title: t("Применить инвентаризацию?", "Inventarizatsiyani qo'llash?"),
      message: t(
        `Посчитано ${sum.counted} из ${items.length}${parts ? `: ${parts}` : ", расхождений нет"}. Остатки изменятся на эту разницу, продажи и приходы после счёта сохранятся. ${sum.left > 0 ? "Непосчитанные товары останутся как есть. " : ""}Отменить нельзя.`,
        `${items.length} tadan ${sum.counted} tasi hisoblandi${parts ? `: ${parts}` : ", farq yo'q"}. Qoldiqlar shu farqqa o'zgaradi, hisobdan keyingi sotuv va kirimlar saqlanadi. ${sum.left > 0 ? "Hisoblanmaganlar o'zgarmaydi. " : ""}Bekor qilib bo'lmaydi.`,
      ),
      confirmText: t("Применить", "Qo'llash"),
      danger: sum.minus > 0 || sum.less !== "0",
    });
    if (ok) apply.mutate({ id });
  };
  const onCancel = async () => {
    const ok = await confirm({
      title: t("Отменить инвентаризацию?", "Inventarizatsiya bekor qilinsinmi?"),
      message: t("Посчитанное пропадёт, остатки не изменятся.", "Hisoblanganlar yo'qoladi, qoldiqlar o'zgarmaydi."),
      confirmText: t("Отменить счёт", "Bekor qilish"), danger: true,
    });
    if (ok) cancel.mutate({ id });
  };

  const back = (
    <button type="button" className="neo-btn count-back" onClick={onBack}><ArrowLeft size={16} /> {t("Все инвентаризации", "Barcha inventarizatsiyalar")}</button>
  );
  if (!doc) {
    return (
      <div className="stock-stack">
        {back}
        <SectionCard icon={ClipboardList} color="indigo" title={t("Инвентаризация", "Inventarizatsiya")}>
          {q.isLoadingError
            ? <SectionNotice kind="error" message={errorText(q.error, t("Не удалось открыть документ", "Hujjatni ochib bo'lmadi"))} onRetry={() => q.refetch()} />
            : <div className="rows-wait" aria-busy><i /><i /><i /><i /></div>}
        </SectionCard>
      </div>
    );
  }

  const at = (d: string | Date) => format(new Date(d), "dd.MM.yyyy HH:mm");
  const place = warehouses.find(w => w.id === doc.warehouseId)?.name;
  const total = sum.plus - sum.minus;
  const sign = (n: number) => `${n > 0 ? "+" : ""}${formatQty(n)}`;
  const tone = (d: number | null) => d == null || d === 0 ? undefined : d > 0 ? "success" : "danger";
  const field = (it: Item, i: number) => (
    <CountedInput value={it.counted} label={it.productName} row={i} rows={win.shown.length}
      onCommit={v => setCounted.mutateAsync({ id, productId: it.productId, counted: v })} />
  );
  const FILTERS: Array<[Shown, string, number]> = [
    ["all", t("Все", "Hammasi"), items.length],
    ["left", t("Осталось", "Qoldi"), sum.left],
    ["diff", t("Расходятся", "Farqli"), sum.differ],
  ];

  return (
    <div className="stock-stack">
      {scanning && <BarcodeScanner continuous lastResult={lastScanned} onScan={scanned} onClose={() => setScanning(false)}
        label={t("Сканируйте товары: каждый код прибавляет единицу", "Mahsulotlarni skanerlang: har bir kod bittadan qo'shadi")} />}
      {back}

      <SectionCard icon={ClipboardList} color="indigo"
        title={<span className="count-title">{doc.number} <CountStatus status={doc.status} /></span>}
        note={[place, t(`начата ${at(doc.createdAt)}`, `boshlandi ${at(doc.createdAt)}`), doc.appliedAt && t(`применена ${at(doc.appliedAt)}`, `qo'llandi ${at(doc.appliedAt)}`)].filter(Boolean).join(" · ")}
        actions={draft && (
          <div className="count-acts">
            <button type="button" className="neo-btn" style={{ color: "var(--color-danger-text)" }} disabled={cancel.isPending} onClick={onCancel}><X size={16} /> {t("Отменить", "Bekor qilish")}</button>
            <button type="button" className="neo-btn-primary" disabled={apply.isPending || sum.counted === 0} onClick={onApply} data-testid="stock-count-apply"><Check size={17} /> {t("Применить", "Qo'llash")}</button>
          </div>
        )}>
        <div className="wells" data-bare="" data-four="">
          <div>
            <span>{t("Посчитано", "Hisoblandi")}</span>
            <b>{t(`${sum.counted} из ${items.length}`, `${items.length} dan ${sum.counted}`)}</b>
            <div className="meter" aria-hidden><span style={{ width: `${items.length ? sum.counted / items.length * 100 : 0}%`, background: "var(--color-primary)" }} /></div>
          </div>
          <div><span>{t("Излишек", "Ortiqcha")}</span><b data-tone={sum.more !== "0" ? "success" : undefined}>{fmt(Math.round(sum.plus))}</b>{sum.more !== "0" && <small>{sum.more}</small>}</div>
          <div><span>{t("Недостача", "Kamomad")}</span><b data-tone={sum.less !== "0" ? "danger" : undefined}>{fmt(Math.round(sum.minus))}</b>{sum.less !== "0" && <small>{sum.less}</small>}</div>
          <div>
            <span>{t("Итого по себестоимости", "Tannarx bo'yicha jami")}</span>
            <b>{total > 0 ? "+" : total < 0 ? "−" : ""}{fmt(Math.round(Math.abs(total)))}</b>
            {sum.noPrice > 0 && <small>{t(`товаров без закупочной цены: ${sum.noPrice}`, `xarid narxi yo'q: ${sum.noPrice}`)}</small>}
          </div>
        </div>
      </SectionCard>

      <SectionCard icon={Package} color="amber"
        title={t("Товары", "Mahsulotlar")}
        note={draft ? t("Введите, сколько лежит на полке. Пустое поле — не считали, остаток не изменится", "Javonda qancha borligini kiriting. Bo'sh maydon — hisoblanmagan, qoldiq o'zgarmaydi") : undefined}>
        <div className="pick-top">
          <PickSearch value={search} onChange={setSearch} hotkey placeholder={t("Название или код", "Nomi yoki kodi")} />
          {draft && <div className="scan-line">
            <label className="pick-search">
              <ScanBarcode size={17} aria-hidden />
              <input className="neo-input" placeholder={isMobile ? t("Штрих-код", "Shtrix-kod") : t("Штрих-код + Enter", "Shtrix-kod + Enter")} aria-label={t("Штрих-код", "Shtrix-kod")} value={wedge} autoComplete="off" enterKeyHint="done"
                onChange={e => setWedge(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter" && wedge.trim()) { e.preventDefault(); void scanned(wedge); setWedge(""); } }}
                data-testid="stock-count-wedge" />
            </label>
            <button type="button" className="neo-btn" onClick={() => { setLastScanned(null); setScanning(true); }} data-testid="stock-count-scan"><ScanLine size={17} /> {t("Сканер", "Skaner")}</button>
          </div>}
        </div>
        <div className="seg" data-fill="" role="group" aria-label={t("Какие товары показать", "Qaysi mahsulotlar")}>
          {FILTERS.map(([key, label, n]) => <button key={key} type="button" aria-pressed={shown === key} onClick={() => setShown(key)}>{label} {n}</button>)}
        </div>

        {visible.length === 0 ? (
          <SectionNotice kind="empty" message={
            items.length === 0 ? t("По учёту на этом складе пусто. Сканируйте то, что нашли на полке", "Hisob bo'yicha bu ombor bo'sh. Javondagilarni skanerlang")
              : search.trim() ? t("Ничего не найдено", "Hech narsa topilmadi")
              : shown === "left" ? t("Всё посчитано", "Hammasi hisoblandi") : t("Расхождений нет", "Farq yo'q")
          } />
        ) : isMobile ? (
          <div className="count-list" data-loose="">
            {win.shown.map((it, i) => {
              const d = diffOf(it);
              return (
                <div key={it.id} className="count-row" data-testid={`count-row-${it.productId}`}>
                  <p>
                    <b>{it.productName}</b>
                    <small>{it.productCode ? `${it.productCode} · ` : ""}{t("по учёту", "hisobda")} {formatQty(it.book)} {unitShort(it.unit, lang)}</small>
                    {d != null && <em data-tone={tone(d) ?? "ok"}>{d === 0 ? t("сходится", "mos keladi") : `${sign(d)} ${unitShort(it.unit, lang)}`}</em>}
                  </p>
                  {draft ? field(it, i) : <strong>{it.counted == null ? "—" : formatQty(it.counted)}</strong>}
                </div>
              );
            })}
          </div>
        ) : (
          <table className="report-table count-table">
            <thead>
              <tr>
                <th>{t("Товар", "Mahsulot")}</th>
                <th className="num">{t("По учёту", "Hisobda")}</th>
                <th className="num">{t("Посчитано", "Hisoblandi")}</th>
                <th className="num">{t("Разница", "Farq")}</th>
              </tr>
            </thead>
            <tbody>
              {win.shown.map((it, i) => {
                const d = diffOf(it);
                return (
                  <tr key={it.id} data-testid={`count-row-${it.productId}`}>
                    <td><b>{it.productName}</b>{it.productCode && <small>{it.productCode}</small>}</td>
                    <td className="num" data-quiet="">{formatQty(it.book)} {unitShort(it.unit, lang)}</td>
                    <td className="num">{draft ? field(it, i) : it.counted == null ? "—" : formatQty(it.counted)}</td>
                    <td className="num"><b className="diff" data-tone={tone(d)}>{d == null ? "—" : sign(d)}</b></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <ShowMore win={win} testId="stock-count-show-more" />
      </SectionCard>
      {dialog}
    </div>
  );
}

/**
 * Поле «посчитано»: пишется по Enter или уходу с поля; пусто — «не считали».
 *
 * Enter ведёт к следующему товару: по полке идут подряд. Не записалось —
 * поле краснеет и держит набранное: раньше число оставалось на вид
 * записанным, а в документе его не было.
 */
function CountedInput({ value, label, row, rows, onCommit }: {
  value: string | null; label: string; row: number; rows: number; onCommit: (v: number | null) => Promise<unknown>;
}) {
  const t = useTranslate();
  /** null — показываем записанное, строка — набирают. */
  const [typed, setTyped] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const saved = value == null ? "" : String(Number(value));

  const commit = async () => {
    if (typed === null) return;
    const text = typed.endsWith(".") ? typed.slice(0, -1) : typed;
    if (text === saved || (text !== "" && saved !== "" && Number(text) === Number(saved))) { setTyped(null); setFailed(false); return; }
    try {
      await onCommit(text === "" ? null : Number(text));
      setFailed(false);
      // Пока записывалось, число могли поправить — новое не затираем.
      setTyped(now => now === typed ? null : now);
    } catch (e) {
      setFailed(true);
      notify.error(`${label}: ${errorText(e)}`);
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const at = { row, col: "counted" };
    if (e.key === "Enter" && !nextCell(e.key, at, rows, e.shiftKey)) { e.preventDefault(); e.currentTarget.blur(); return; }
    gridKey(e, "stock-count", at, rows);
  };
  return (
    <DecimalInput className="neo-input cell-input" value={typed ?? saved} aria-label={label} aria-invalid={failed || undefined} enterKeyHint="next"
      title={failed ? t("Не записалось. Нажмите Enter ещё раз", "Saqlanmadi. Enter tugmasini yana bosing") : undefined}
      data-grid="stock-count" data-row={row} data-col="counted"
      onFocus={e => e.currentTarget.select()} onValueChange={v => setTyped(v.replace("-", ""))} onBlur={() => { void commit(); }} onKeyDown={onKeyDown} />
  );
}
