import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Check, ChevronDown, Loader2, Percent, Power, Store, Tag, Trash2, X } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { notify } from "@/lib/toast";
import { useConfirm } from "@/components/ConfirmDialog";
import { SumInput } from "@/components/ui/SumInput";
import { ActionBar } from "@/components/ActionBar";
import { PageHead } from "@/components/PageHead";
import { SectionCard } from "@/components/SectionCard";
import { SectionNotice } from "@/components/SectionNotice";
import { SearchInput } from "@/components/SearchInput";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { PercentField } from "@/components/price-lists/PercentField";
import { PriceRowCard } from "@/components/price-lists/PriceRowCard";
import { PriceTiers } from "@/components/price-lists/PriceTiers";
import { gridKey, pastedRange, normalizeSum } from "@/lib/grid-nav";
import { markupPct, pctText } from "@/lib/arrival-sheet";
import { type PriceRow, effective, toCardPct, belowCost, changes, ruled } from "@/lib/price-sheet";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMedia } from "@/hooks/use-width";
import { ShowMore } from "@/components/ShowMore";
import { errorText } from "@/lib/error-text";
import { usePageTitle } from "@/lib/page-title";
import { plural } from "@/lib/plural";

const GRID = "price";
/** Строк за раз: каталог бывает на тысячи позиций, нужное находят поиском. На телефоне строка — карточка. */
const ROWS = 300, CARDS = 60;
// Постоянные объекты: SearchInput — memo, новый стиль на каждый рендер перерисовывал бы его.
const SEARCH_BOX = { flex: "1 1 220px", minWidth: 0 };
const NO_STYLE = {};
/** Число без валюты: в столбце «сум» на каждой строке только мешает читать. */
const plain = (v: number) => v.toLocaleString("ru-RU", { maximumFractionDigits: 2 });

/**
 * Прайс-лист — страница, а не блок в настройках.
 *
 * Две вещи, которые с ним делают: «за сколько этот товар» и «каким
 * магазинам». Цены — сеткой по всему каталогу, уже заполненной ценами
 * карточек: правят только то, что для этих магазинов другое, столбцом, с
 * Enter и вставкой из Excel; «найденным −7 %» — одной кнопкой. Магазины —
 * списком с отметками и «все найденные»; магазин в одном списке, и видно,
 * из какого он уйдёт. Раньше товар добавлялся поиском по одному, магазин —
 * выпадающим списком по одному.
 */
export default function PriceListEditor() {
  const { id } = useParams();
  const listId = Number(id);
  const navigate = useNavigate();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt } = useCurrency();
  const { confirm, dialog } = useConfirm();
  const utils = trpc.useUtils();
  const phone = useIsMobile();
  const fold = useMedia("(max-width: 1099.98px)");

  const detailQ = trpc.priceList.getById.useQuery({ id: listId }, { enabled: listId > 0 });
  const productsQ = trpc.product.list.useQuery({ page: 1, pageSize: 10000, includeAll: true });
  const shopsQ = trpc.shop.list.useQuery({ page: 1, pageSize: 10000 });
  const mapQ = trpc.priceList.shopMap.useQuery();

  const detail = detailQ.data ?? null;
  usePageTitle(detail?.name);
  const markup = detail?.markupPct == null ? null : Number(detail.markupPct);

  /* ── Цены ───────────────────────────────────────────────────────────── */
  const base = useMemo(() => {
    const own = new Map<number, string>();
    const tiers = new Map<number, number>();
    for (const i of detail?.items ?? []) {
      if (Number(i.minQuantity) <= 1) own.set(i.productId, String(Number(i.price)));
      else tiers.set(i.productId, (tiers.get(i.productId) ?? 0) + 1);
    }
    return { own, tiers };
  }, [detail]);
  const catalogRows = useMemo<PriceRow[]>(() => (productsQ.data?.data ?? []).map(p => ({
    productId: p.id, name: p.name, code: p.code ?? "", category: p.category ?? "",
    costPrice: Number(p.costPrice ?? 0), cardPrice: Number(p.unitPrice ?? 0),
    price: base.own.get(p.id) ?? "", tiers: base.tiers.get(p.id) ?? 0,
  })), [productsQ.data, base]);
  const [edits, setEdits] = useState<Map<number, string>>(new Map());
  const rows = useMemo(() => catalogRows.map(r => (edits.has(r.productId) ? { ...r, price: edits.get(r.productId)! } : r)), [catalogRows, edits]);
  const pending = useMemo(() => changes(base.own, rows), [base.own, rows]);

  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [onlyOwn, setOnlyOwn] = useState(false);
  const categories = useMemo(() => [...new Set(catalogRows.map(r => r.category).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [catalogRows]);
  const found = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter(r => (!cat || r.category === cat) && (!onlyOwn || r.price !== "")
      && (!s || r.name.toLowerCase().includes(s) || r.code.toLowerCase().includes(s)));
  }, [rows, q, cat, onlyOwn]);
  const win = useRenderWindow(found, `${q.trim().toLowerCase()}|${cat}|${onlyOwn}`, phone ? CARDS : ROWS);
  const shown = win.shown;

  const setPrice = (productId: number, v: string) => setEdits(m => new Map(m).set(productId, v));
  const [bulkPct, setBulkPct] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const applyBulk = () => {
    const pct = Number(bulkPct);
    if (!bulkPct.trim() || !Number.isFinite(pct)) return notify.error(t("Укажите процент", "Foizni kiriting"));
    // Своя цена от карточки — по той же формуле, что правило списка; без карточки — не трогаем.
    const priced = found.filter(r => r.cardPrice > 0);
    setEdits(m => { const n = new Map(m); for (const r of priced) n.set(r.productId, String(ruled(r.cardPrice, pct))); return n; });
    notify.info(t(`Цена «карточка ${pctText(pct)}» — ${priced.length} ${plural(priced.length, "товару", "товарам", "товарам")}`, `${priced.length} ta mahsulotga «karta ${pctText(pct)}»`));
  };
  const clearFound = () => setEdits(m => { const n = new Map(m); for (const r of found) n.set(r.productId, ""); return n; });

  const onPaste = (e: React.ClipboardEvent<HTMLInputElement>, row: number) => {
    const lines = pastedRange(e);
    if (!lines) return;
    setEdits(m => {
      const n = new Map(m);
      // По всему найденному, а не по нарисованному: столбец из Excel бывает длиннее окна.
      lines.forEach((line, i) => {
        const r = found[row + i];
        const v = r ? normalizeSum(line[0] ?? "") : null;
        if (r && v != null) n.set(r.productId, v);
      });
      return n;
    });
  };

  const saveItems = trpc.priceList.setItems.useMutation();
  const onSavePrices = async () => {
    if (pending.length === 0) return;
    try {
      const r = await saveItems.mutateAsync({ priceListId: listId, items: pending });
      await Promise.all([utils.priceList.invalidate(), utils.product.invalidate()]);
      setEdits(new Map());
      notify.success(t(`Цены сохранены: ${r.set}, убрано: ${r.cleared}`, `Narxlar saqlandi: ${r.set}, olib tashlandi: ${r.cleared}`));
    } catch (e) { notify.error(errorText(e)); }
  };

  /* ── Магазины ───────────────────────────────────────────────────────── */
  const currentOf = useMemo(() => new Map((mapQ.data ?? []).map(m => [m.shopId, m])), [mapQ.data]);
  const assigned = useMemo(() => new Set((detail?.assignments ?? []).map(a => a.shopId)), [detail]);
  const [shopSel, setShopSel] = useState<Set<number> | null>(null);
  const selected = shopSel ?? assigned;
  const shopsDirty = shopSel != null && (shopSel.size !== assigned.size || [...shopSel].some(s => !assigned.has(s)));
  const [sq, setSq] = useState("");
  type ShopLike = { id: number; name: string; address?: string | null; city?: string | null };
  const shopRows = useMemo(() => ((shopsQ.data?.data ?? []) as ShopLike[]), [shopsQ.data]);
  const shopsFound = useMemo(() => {
    const s = sq.trim().toLowerCase();
    return shopRows.filter(sh => !s || sh.name.toLowerCase().includes(s) || (sh.address ?? "").toLowerCase().includes(s) || (sh.city ?? "").toLowerCase().includes(s));
  }, [shopRows, sq]);
  // Рисуется окно; «Отметить найденные» по-прежнему берёт весь shopsFound.
  const shopsWin = useRenderWindow(shopsFound, sq.trim().toLowerCase());
  const toggleShop = (sid: number) => setShopSel(prev => { const n = new Set(prev ?? assigned); if (n.has(sid)) n.delete(sid); else n.add(sid); return n; });
  const allShopsOn = shopsFound.length > 0 && shopsFound.every(sh => selected.has(sh.id));
  const toggleAllShops = () => setShopSel(prev => { const n = new Set(prev ?? assigned); for (const sh of shopsFound) { if (allShopsOn) n.delete(sh.id); else n.add(sh.id); } return n; });
  const moving = [...selected].filter(sid => !assigned.has(sid) && currentOf.has(sid) && currentOf.get(sid)!.priceListId !== listId).length;

  const saveShops = trpc.priceList.setShops.useMutation();
  const onSaveShops = async () => {
    try {
      const r = await saveShops.mutateAsync({ priceListId: listId, shopIds: [...selected] });
      await utils.priceList.invalidate();
      setShopSel(null);
      notify.success(t(`Магазины сохранены: +${r.added}, −${r.removed}${r.moved ? `, перешли из других списков: ${r.moved}` : ""}`, `Do'konlar saqlandi: +${r.added}, −${r.removed}`));
    } catch (e) { notify.error(errorText(e)); }
  };

  /* ── Список: правило, приоритет, включён ────────────────────────────── */
  const update = trpc.priceList.update.useMutation();
  const remove = trpc.priceList.delete.useMutation();
  const [ruleDraft, setRuleDraft] = useState<string | null>(null);
  const ruleValue = ruleDraft ?? (markup == null ? "" : String(markup));
  const saveRule = async () => {
    const v = ruleValue.trim() === "" ? null : Number(ruleValue);
    if (v != null && (!Number.isFinite(v) || v < -99 || v > 1000)) return notify.error(t("Правило — от −99 до 1000 %", "Qoida — −99 dan 1000 % gacha"));
    try {
      await update.mutateAsync({ id: listId, markupPct: v });
      await utils.priceList.invalidate();
      setRuleDraft(null);
      notify.success(t("Правило сохранено", "Qoida saqlandi"));
    } catch (e) { notify.error(errorText(e)); }
  };
  const toggleActive = async () => {
    if (!detail) return;
    try { await update.mutateAsync({ id: listId, isActive: !detail.isActive }); await utils.priceList.invalidate(); }
    catch (e) { notify.error(errorText(e)); }
  };
  const onDelete = async () => {
    if (!detail) return;
    const ok = await confirm({
      title: t("Удалить прайс-лист?", "Narx ro'yxati o'chirilsinmi?"),
      message: t(`«${detail.name}»: магазины, которым он назначен, вернутся к обычной цене товара.`, `«${detail.name}»: unga bog'langan do'konlar oddiy narxga qaytadi.`),
      confirmText: t("Удалить", "O'chirish"), danger: true,
    });
    if (!ok) return;
    try { await remove.mutateAsync({ id: listId }); await utils.priceList.list.invalidate(); navigate("/settings?section=prices"); }
    catch (e) { notify.error(errorText(e)); }
  };

  const [tab, setTab] = useState<"prices" | "shops">("prices");

  if (detailQ.isError) return <QueryErrorFallback onRetry={() => detailQ.refetch()} />;
  if (detailQ.isLoading || productsQ.isLoading) return <div className="price-wait"><Loader2 className="animate-spin" /></div>;
  if (!detail) return <SectionNotice kind="empty" message={t("Прайс-лист не найден", "Narx ro'yxati topilmadi")} />;

  const ownCount = rows.filter(r => r.price !== "").length;
  const ruleNow = ruleValue.trim() === "" ? null : Number(ruleValue);
  const foundOwn = found.some(r => r.price !== "");

  /** Числа строки — одни для таблицы и для карточки телефона. */
  const line = (r: PriceRow, i: number) => {
    const eff = effective(r, markup);
    const loss = belowCost(r, markup);
    const rule = ruled(r.cardPrice, markup);
    const k = toCardPct(eff.price, r.cardPrice);
    return {
      loss,
      toCard: <>{pctText(k)}{eff.source === "rule" && <small>{t("правило", "qoida")}</small>}</>,
      cheaper: k != null && k < 0,
      margin: <span data-testid={`price-margin-${r.productId}`}>{pctText(markupPct(r.costPrice, eff.price))}</span>,
      input: (
        <SumInput
          data-grid={GRID} data-row={i} data-col="price"
          className="sheet-input num" aria-invalid={loss ? true : undefined}
          aria-label={t(`Цена в списке: ${r.name}`, `Ro'yxatdagi narx: ${r.name}`)}
          title={loss ? t("Ниже себестоимости", "Tannarxdan past") : undefined}
          placeholder={rule != null ? String(rule) : String(r.cardPrice)}
          value={r.price}
          onValueChange={v => setPrice(r.productId, v)}
          onKeyDown={e => gridKey(e, GRID, { row: i, col: "price" }, shown.length)}
          onPaste={e => onPaste(e, i)}
          onFocus={e => e.currentTarget.select()}
          data-testid={`price-cell-${r.productId}`}
        />
      ),
    };
  };

  const bulk = (
    <div className="price-bulk">
      <PercentField label={t("Цена всем найденным, % к карточке", "Topilganlarga narx, kartaga %")} value={bulkPct} onValueChange={setBulkPct} data-testid="price-grid-bulk-pct" />
      <button type="button" className="neo-btn" onClick={applyBulk} disabled={found.length === 0} data-testid="price-grid-bulk-apply">{t("Поставить", "Qo'yish")}</button>
      <button type="button" className="neo-btn" onClick={clearFound} disabled={!foundOwn} data-testid="price-grid-clear">{t("Убрать свои цены", "O'z narxlarini olib tashlash")}</button>
    </div>
  );

  return (
    <div className="page-stack price-page">
      {dialog}
      <PageHead
        title={detail.name}
        badge={!detail.isActive && <span className="state-pill" data-tone="warning">{t("выключен", "o'chirilgan")}</span>}
        back={{ label: t("Прайс-листы", "Narx ro'yxatlari"), onClick: () => navigate("/settings?section=prices"), testId: "price-list-back" }}
        subtitle={t(
          `Приоритет ${detail.priority}: чем больше, тем важнее. Магазин покупает по этим ценам, пока список включён.`,
          `Ustuvorlik ${detail.priority}: qancha katta, shuncha muhim. Ro'yxat yoqilgan paytda do'kon shu narxlarda oladi.`,
        )}
        actions={<ActionBar actions={[
          { icon: Power, label: detail.isActive ? t("Выключить", "O'chirib qo'yish") : t("Включить", "Yoqish"), onClick: toggleActive, disabled: update.isPending },
          { icon: Trash2, label: t("Удалить", "O'chirish"), onClick: onDelete, danger: true },
        ]} />}
      />

      {/* ── Правило: «скидка 7 % к карточке» — без строк вовсе ────────── */}
      <SectionCard icon={Percent} title={t("Правило для всего каталога", "Butun katalog uchun qoida")}
        note={t("Действует на товары без своей цены. Не задано — магазин платит цену карточки.", "O'z narxi yo'q mahsulotlarga ta'sir qiladi. Berilmasa — do'kon karta narxini to'laydi.")}>
        <div className="price-rule">
          <PercentField label={t("Правило к цене карточки, %", "Karta narxiga qoida, %")} value={ruleValue} onValueChange={setRuleDraft} placeholder="0" data-testid="price-list-rule" />
          {ruleNow != null && Number.isFinite(ruleNow) && ruleNow !== 0 && (
            <p>{t("Товар за 10 000 магазин купит за", "10 000 lik mahsulotni do'kon oladi:")} <b>{plain(ruled(10000, ruleNow) ?? 0)}</b></p>
          )}
          {ruleDraft != null && ruleDraft !== (markup == null ? "" : String(markup)) && (
            <button type="button" className="neo-btn-primary" onClick={saveRule} disabled={update.isPending} data-testid="price-list-rule-save">{t("Сохранить правило", "Qoidani saqlash")}</button>
          )}
        </div>
      </SectionCard>

      {/* ── Вкладки ───────────────────────────────────────────────────── */}
      <div className="tabs-strip">
        <div role="group" aria-label={t("Раздел прайс-листа", "Narx ro'yxati bo'limi")} className="range-pills">
          {([["prices", Tag, t(`Цены товаров · ${ownCount}`, `Mahsulot narxlari · ${ownCount}`)], ["shops", Store, t(`Магазины · ${selected.size}`, `Do'konlar · ${selected.size}`)]] as const).map(([k, Icon, label]) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} data-testid={`price-list-tab-${k}`} className={"range-pill tap flex items-center gap-2 whitespace-nowrap" + (tab === k ? " active" : "")}>
              <Icon size={16} />{label}
            </button>
          ))}
        </div>
      </div>

      {tab === "prices" && (
        <>
          <div className="tool-row price-tools">
            <SearchInput placeholder={t("Название или код", "Nomi yoki kodi")} initialValue={q} onSearch={setQ} testId="price-grid-search"
              style={SEARCH_BOX} inputClassName="tool-search" inputStyle={NO_STYLE} iconSize={17} />
            <button type="button" className="tool-btn tool-btn-wide" aria-pressed={onlyOwn} onClick={() => setOnlyOwn(v => !v)} data-testid="price-grid-only-own">
              {t("Со своей ценой", "O'z narxi bilan")}
            </button>
            {phone
              ? <button type="button" className="tool-btn tool-btn-wide" aria-expanded={bulkOpen} onClick={() => setBulkOpen(v => !v)} data-testid="price-grid-bulk-open">
                  {t("Всем найденным", "Topilganlarga")}<ChevronDown size={16} style={{ transform: bulkOpen ? "rotate(180deg)" : undefined, transition: "transform .15s ease" }} />
                </button>
              : <span className="price-tools-label">{t(`Всем найденным · ${found.length}`, `Topilganlarga · ${found.length}`)}</span>}
            {(!phone || bulkOpen) && bulk}
          </div>

          {categories.length > 0 && (
            <div className="goods-chips">
              {["", ...categories].map(c => (
                <button type="button" className="pick-chip" key={c || "*"} aria-pressed={cat === c} onClick={() => setCat(c)}>{c || t("Все", "Barchasi")}</button>
              ))}
            </div>
          )}

          {found.length === 0 ? (
            <SectionNotice kind="empty" message={onlyOwn && !q.trim() && !cat ? t("Своих цен в списке пока нет", "Ro'yxatda o'z narxlari hali yo'q") : t("Ничего не нашлось", "Hech narsa topilmadi")} />
          ) : phone ? (
            <div className="list-stack" data-testid="price-grid">
              {shown.map((r, i) => {
                const { loss, toCard, margin, input } = line(r, i);
                return (
                  <PriceRowCard key={r.productId} row={r} input={input} cardPrice={plain(r.cardPrice)} toCard={toCard} margin={margin}
                    loss={loss} cost={fmt(r.costPrice)} onClear={r.price !== "" ? () => setPrice(r.productId, "") : undefined} />
                );
              })}
            </div>
          ) : (
            <div className="table-card">
              <div className="price-scroll" data-free={fold || undefined}>
                <table className="sheet-table price-table" data-fold={fold || undefined} data-testid="price-grid">
                  <thead>
                    <tr>
                      <th className="sticky-col">{t("Товар", "Mahsulot")}</th>
                      {!fold && <th className="num">{t("Себестоимость", "Tannarx")}</th>}
                      <th className="num">{t("Карточка", "Karta")}</th>
                      <th className="num">{t("Цена в списке", "Ro'yxatdagi narx")}</th>
                      <th className="num">{t("К карточке", "Kartaga")}</th>
                      <th className="num">{t("Маржа", "Marja")}</th>
                      <th aria-label={t("Убрать", "Olib tashlash")} />
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r, i) => {
                      const { loss, toCard, cheaper, margin, input } = line(r, i);
                      const cost = r.costPrice > 0 ? plain(r.costPrice) : "—";
                      return (
                        <tr key={r.productId} data-testid={`price-row-${r.productId}`}>
                          <td className="sticky-col sheet-name">
                            <span className="sheet-title">
                              <b>{r.name}</b>
                              <small>
                                {[r.code, r.category].filter(Boolean).join(" · ")}
                                {r.tiers > 0 && <>{" "}<b className="price-steps">{t(`ступеней: ${r.tiers}`, `pog'onalar: ${r.tiers}`)}</b></>}
                              </small>
                            </span>
                          </td>
                          {!fold && <td className="num sheet-total" data-tone="quiet">{cost}</td>}
                          <td className="num sheet-total" data-tone="quiet">{plain(r.cardPrice)}</td>
                          <td className="num" data-w="list-price">{input}</td>
                          <td className="num sheet-total price-pct" data-tone={cheaper ? "success" : "quiet"}>{toCard}</td>
                          <td className="num sheet-total" data-tone={loss ? "danger" : undefined}>{margin}{fold && r.costPrice > 0 && <span className="sheet-sub">{t("себест.", "tannarx")} {cost}</span>}</td>
                          <td data-w="act">
                            {r.price !== "" && <button type="button" className="sheet-remove" onClick={() => setPrice(r.productId, "")} aria-label={t("Убрать свою цену", "O'z narxini olib tashlash")}><X size={16} /></button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          <div>
            <ShowMore win={win} testId="price-grid-show-more" />
            {found.length > 0 && (
              <p className="price-foot">
                {t(`Найдено: ${found.length}. `, `Topildi: ${found.length}. `)}
                {phone
                  ? t("Серым — цена по правилу или карточке.", "Kulrang — qoida yoki karta narxi.")
                  : t("Серым — цена по правилу или карточке. Enter — к следующей строке, столбец цен вставляется из Excel целиком.", "Kulrang — qoida yoki karta narxi. Enter — keyingi qator, narxlar ustuni Excel'dan to'liq qo'yiladi.")}
              </p>
            )}
          </div>

          <PriceTiers
            listId={listId}
            tiers={detail.items.filter(i => Number(i.minQuantity) > 1)}
            products={productsQ.data?.data ?? []}
          />

          {pending.length > 0 && (
            <PendingBar id="price-grid" busy={saveItems.isPending} onCancel={() => setEdits(new Map())} onSave={onSavePrices} save={t("Сохранить цены", "Narxlarni saqlash")}>
              {t(`Изменено цен: ${pending.length}`, `O'zgargan narxlar: ${pending.length}`)}
            </PendingBar>
          )}
        </>
      )}

      {tab === "shops" && (
        <>
          <div className="tool-row price-tools">
            <SearchInput placeholder={t("Магазин, адрес, город", "Do'kon, manzil, shahar")} initialValue={sq} onSearch={setSq} testId="price-shops-search"
              style={SEARCH_BOX} inputClassName="tool-search" inputStyle={NO_STYLE} iconSize={17} />
            {shopsFound.length > 0 && (
              <button type="button" className="tool-btn tool-btn-wide" onClick={toggleAllShops} data-testid="price-shops-all">
                {allShopsOn ? t("Снять найденные", "Topilganlarni olib tashlash") : t(`Отметить найденные · ${shopsFound.length}`, `Topilganlarni belgilash · ${shopsFound.length}`)}
              </button>
            )}
          </div>
          <p className="price-foot">{t("Магазин бывает только в одном списке: отмеченный здесь уйдёт из прежнего.", "Do'kon faqat bitta ro'yxatda bo'ladi: bu yerda belgilangani avvalgisidan chiqadi.")}</p>
          {shopsFound.length === 0 ? (
            <SectionNotice kind="empty" message={t("Ничего не нашлось", "Hech narsa topilmadi")} />
          ) : (
            <div>
              <div className="pick-box price-shops" data-h="free" data-testid="price-shops">
                {shopsWin.shown.map(sh => {
                  const on = selected.has(sh.id);
                  const cur = currentOf.get(sh.id);
                  const elsewhere = cur != null && cur.priceListId !== listId ? cur.name : null;
                  return (
                    <button type="button" key={sh.id} className="pick-row" aria-pressed={on} onClick={() => toggleShop(sh.id)} data-testid={`price-shop-${sh.id}`}>
                      <i className="tick-box" data-on={on || undefined}>{on && <Check size={14} strokeWidth={3} />}</i>
                      <span><b>{sh.name}</b><small>{[sh.city, sh.address].filter(Boolean).join(", ") || "—"}</small></span>
                      {elsewhere && <em data-tone={on ? "warning" : undefined}>{on ? t(`уйдёт из «${elsewhere}»`, `«${elsewhere}» dan chiqadi`) : t(`сейчас: ${elsewhere}`, `hozir: ${elsewhere}`)}</em>}
                    </button>
                  );
                })}
              </div>
              <ShowMore win={shopsWin} testId="price-shops-show-more" />
            </div>
          )}
          {shopsDirty && (
            <PendingBar id="price-shops" busy={saveShops.isPending} onCancel={() => setShopSel(null)} onSave={onSaveShops} save={t("Сохранить магазины", "Do'konlarni saqlash")}>
              {t(`Отмечено магазинов: ${selected.size}`, `Belgilangan do'konlar: ${selected.size}`)}
              {moving > 0 && <b>{t(` · перейдут из других списков: ${moving}`, ` · boshqa ro'yxatlardan o'tadi: ${moving}`)}</b>}
            </PendingBar>
          )}
        </>
      )}
    </div>
  );
}

/** Липкая плашка «изменено — отменить / сохранить» под ценами и под магазинами. */
function PendingBar({ id, busy, onCancel, onSave, save, children }: {
  id: string; busy: boolean; onCancel: () => void; onSave: () => void; save: string; children: React.ReactNode;
}) {
  const { lang } = useLang();
  return (
    <div className="doc-bar" data-two="" data-testid={`${id}-pending`}>
      <p>{children}</p>
      <button type="button" className="neo-btn" onClick={onCancel} disabled={busy}>{lang === "uz" ? "Bekor qilish" : "Отменить"}</button>
      <button type="button" className="neo-btn-primary flex items-center gap-2" onClick={onSave} disabled={busy} data-testid={`${id}-save`}>
        {busy && <Loader2 size={16} className="animate-spin" />}{save}
      </button>
    </div>
  );
}
