import { useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { UNSAFE_NavigationContext, useBeforeUnload, useNavigate, useParams } from "react-router";
import { bizToday, format } from "@/lib/business-time";
import { Barcode, CheckCircle2, GitCompareArrows, ListChecks, Loader2, Package, PackageCheck, Plus, Printer, Save, ScanLine, ShoppingCart, Tags, Trash2, TrendingUp, Truck, Undo2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useCan } from "@/hooks/useCan";
import { useCurrency } from "@/hooks/useCurrency";
import { useSellerCompany } from "@/hooks/useSellerCompany";
import { notify } from "@/lib/toast";
import { formatPct, formatQty } from "@/lib/format";
import { labelled, ARRIVAL_STATUS_LABEL } from "@/lib/entity-labels";
import { printArrivalReceipt, printLabels } from "@/lib/documents";
import { focusCell } from "@/lib/grid-nav";
import {
  type SheetRow, addProducts, applyScan, fillFromExpected, markupPct, problems, rowsFromDetail, toPayload, totals,
} from "@/lib/arrival-sheet";
import { saveArrivalDraft, loadArrivalDraft, clearArrivalDraft, arrivalDraftHasWork, type ArrivalDraft } from "./Arrivals.draft";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { useConfirm } from "@/components/ConfirmDialog";
import { ArrivalHead } from "@/components/arrivals/ArrivalHead";
import { ArrivalSheet } from "@/components/arrivals/ArrivalSheet";
import { ProductMultiPicker, type PickerProduct } from "@/components/arrivals/ProductMultiPicker";
import { SupplierDebtSection } from "@/components/arrivals/SupplierDebtSection";
import { errorText } from "@/lib/error-text";
import { usePageTitle } from "@/lib/page-title";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { ActionBar } from "@/components/ActionBar";
import { Amount } from "@/components/Amount";
import { PageHead } from "@/components/PageHead";
import { StatTile } from "@/components/StatTile";

type Head = ArrivalDraft["form"];

const today = () => bizToday();
const emptyDraft = (): ArrivalDraft => ({
  form: { truckId: "", driverName: "", driverPhone: "", arrivalDate: today(), fuelCost: "0", tollCost: "0", otherCost: "0", notes: "" },
  supplierMode: "none", supplierId: 0, newSupplierName: "", supplyAmount: "", supplyCurrency: "UZS", supplyRate: "", supplyDueDate: "",
  rows: [],
});

/**
 * Приход — рабочее место, а не окно поверх списка.
 *
 * Новый: шапка документа, товары пачкой, количества столбцом. Сохранённый:
 * тот же лист — пока приход не завершён, в него вписывают «сколько
 * пришло» при разгрузке, добавляют забытое, правят цены; завершённый
 * читается как документ, с печатью накладной и этикеток.
 */
export default function ArrivalEditor() {
  const { id } = useParams();
  const arrivalId = id && id !== "new" ? Number(id) : null;
  const isNew = arrivalId == null;
  const navigate = useNavigate();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { fmt, symbol, currency } = useCurrency();
  const { user } = useAuth();
  const can = useCan();
  const { company: seller } = useSellerCompany();
  const { confirm, dialog } = useConfirm();
  const utils = trpc.useUtils();

  const productsQ = trpc.product.list.useQuery({ page: 1, pageSize: 10000, includeAll: true });
  const suppliersQ = trpc.supplier.list.useQuery(undefined, { enabled: isNew });
  const detailQ = trpc.arrival.getById.useQuery({ id: arrivalId ?? 0 }, { enabled: !isNew });
  const supplyQ = trpc.supplier.getSupplyByArrival.useQuery({ arrivalId: arrivalId ?? 0 }, { enabled: !isNew });
  const detail = detailQ.data ?? null;
  const phone = useIsMobile();
  const touch = [useIsTablet(), phone].some(Boolean);
  usePageTitle(isNew ? t("Новый приход", "Yangi kelish") : detail?.arrivalNumber);

  /* Новый — черновик у браузера; сохранённый — правки поверх документа, пока их не сохранили. */
  const [draft, setDraft] = useState<ArrivalDraft>(() => (isNew && user ? loadArrivalDraft(user.id) : null) ?? emptyDraft());
  // seen — версия документа, с которой начали правку: её сверяет setItems.
  const [edit, setEdit] = useState<{ head: Head; rows: SheetRow[]; seen: Date } | null>(null);
  // Документ изменил кто-то другой: сохранять поверх нельзя, пока человек не
  // отменит правки и не увидит новую версию. Кнопка, которая всегда откажет, хуже выключенной.
  const [stale, setStale] = useState(false);
  const base = useMemo(() => detail ? {
    seen: detail.updatedAt,
    head: {
      truckId: detail.truckId ?? "", driverName: detail.driverName ?? "", driverPhone: detail.driverPhone ?? "",
      arrivalDate: detail.arrivalDate ? format(new Date(detail.arrivalDate), "yyyy-MM-dd") : today(),
      fuelCost: String(Number(detail.fuelCost ?? 0)), tollCost: String(Number(detail.tollCost ?? 0)), otherCost: String(Number(detail.otherCost ?? 0)),
      notes: detail.notes ?? "",
    },
    rows: rowsFromDetail(detail.items),
  } : null, [detail]);

  useEffect(() => {
    if (!isNew || !user) return;
    if (arrivalDraftHasWork(draft)) saveArrivalDraft(user.id, draft); else clearArrivalDraft(user.id);
  }, [isNew, user, draft]);

  const catalog = useMemo(() => (productsQ.data?.data ?? []) as PickerProduct[], [productsQ.data]);
  const byId = useMemo(() => new Map(catalog.map(p => [p.id, p])), [catalog]);

  const head: Head = isNew ? draft.form : (edit?.head ?? base?.head ?? emptyDraft().form);
  const rawRows = useMemo(() => isNew ? draft.rows : (edit?.rows ?? base?.rows ?? []), [isNew, draft.rows, edit, base]);
  // Строки из черновика прежней формы приходят без названий — подставляются из каталога.
  const rows = useMemo(() => rawRows.map(r => {
    if (r.name) return r;
    const p = byId.get(r.productId);
    return p ? { ...r, name: p.name, code: p.code ?? "", packSize: Number(p.packSize ?? 0) || 0, packLabel: p.packLabel ?? "" } : r;
  }), [rawRows, byId]);

  const status = isNew ? "new" : detail?.status ?? "pending";
  const completed = status === "completed";
  const readOnly = completed || !can("suppliers.manage");
  const dirty = isNew ? arrivalDraftHasWork(draft) : edit != null;

  const setRows = (next: SheetRow[]) => isNew ? setDraft(d => ({ ...d, rows: next })) : setEdit(e => ({ ...(e ?? base!), rows: next }));
  const setHead = (patch: Partial<Head>) => isNew ? setDraft(d => ({ ...d, form: { ...d.form, ...patch } })) : setEdit(e => ({ ...(e ?? base!), head: { ...(e ?? base!).head, ...patch } }));

  /*
    Уход с несохранёнными правками — спросить. У нового прихода черновик в
    браузере, а правки сохранённого живут только здесь: сорок строк «пришло»,
    набранных при разгрузке, пропадали от «← Приходы», пункта меню или
    перезагрузки. useBlocker требует data router, а у нас BrowserRouter —
    поэтому перехвачен navigator.push: через него идут и ссылки, и navigate() меню.
  */
  const askLeave = useRef<(() => Promise<boolean>) | null>(null);
  useEffect(() => {
    askLeave.current = !isNew && edit != null ? () => confirm({
      title: t("Уйти без сохранения?", "Saqlamasdan chiqilsinmi?"),
      message: t("Несохранённые правки документа пропадут.", "Hujjatdagi saqlanmagan o'zgarishlar yo'qoladi."),
      confirmText: t("Уйти", "Chiqish"), danger: true,
    }) : null;
  });
  const { navigator } = useContext(UNSAFE_NavigationContext);
  /* eslint-disable react-hooks/immutability -- navigator это history роутера, а не состояние React */
  useEffect(() => {
    const push = navigator.push;
    navigator.push = (...a: Parameters<typeof push>) => {
      const ask = askLeave.current;
      if (!ask) return push(...a);
      void ask().then(ok => { if (ok) push(...a); });
    };
    return () => { navigator.push = push; };
  }, [navigator]);
  /* eslint-enable react-hooks/immutability */
  useBeforeUnload(useCallback((e: BeforeUnloadEvent) => { if (askLeave.current) e.preventDefault(); }, []));

  const sum = totals(rows);
  const markup = markupPct(sum.costSum, sum.saleSum);
  const expense = Number(head.fuelCost || 0) + Number(head.tollCost || 0) + Number(head.otherCost || 0);
  const issues = problems(rows, head.arrivalDate);

  /* ── Товары: пачкой, сканером, «как по накладной» ─────────────────────── */
  const [picking, setPicking] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [lastScanned, setLastScanned] = useState<string | null>(null);
  const [wedge, setWedge] = useState("");

  const onPick = (picked: PickerProduct[]) => {
    const r = addProducts(rows, picked);
    setRows(r.rows);
    setPicking(false);
    notify.success(t(`Добавлено: ${r.added}`, `Qo'shildi: ${r.added}`));
    // Сразу на «Пришло» первой новой строки: дальше — число, Enter, число.
    const first = rows.length;
    setTimeout(() => focusCell("arrival", { row: first, col: "quantity" }), 50);
  };
  const onScanned = (code: string) => {
    const norm = code.trim().toLowerCase();
    const p = catalog.find(x => (x.barcode ?? "").toLowerCase() === norm || (x.code ?? "").toLowerCase() === norm);
    if (!p) {
      setLastScanned(t(`Не найден: ${code}`, `Topilmadi: ${code}`));
      notify.error(t(`Товар со штрих-кодом ${code} не найден`, `${code} shtrix-kodli mahsulot topilmadi`));
      return;
    }
    setRows(applyScan(rows, p));
    setLastScanned(p.name);
  };
  const fillAll = () => {
    const r = fillFromExpected(rows);
    setRows(r.rows);
    notify.info(r.filled > 0 ? t(`Заполнено строк: ${r.filled}`, `To'ldirilgan qatorlar: ${r.filled}`) : t("Нечего заполнять: «пришло» уже вписано или нет накладной", "To'ldiradigan narsa yo'q"));
  };

  /* ── Поставщик (только у нового: у сохранённого — блок долга ниже) ────── */
  const d = draft;
  const supplierValid = !isNew || d.supplierMode === "none" ||
    ((d.supplierMode === "existing" ? d.supplierId > 0 : d.newSupplierName.trim().length > 0)
      && Number(d.supplyAmount) > 0 && (d.supplyCurrency === "UZS" || Number(d.supplyRate) > 0));

  /* ── Сохранение ─────────────────────────────────────────────────────── */
  const createMutation = trpc.arrival.create.useMutation();
  const updateStatus = trpc.arrival.update.useMutation();
  const setItems = trpc.arrival.setItems.useMutation();
  const deleteMutation = trpc.arrival.delete.useMutation();
  const busy = createMutation.isPending || updateStatus.isPending || setItems.isPending || deleteMutation.isPending;

  const refresh = async () => {
    await Promise.all([utils.arrival.list.invalidate(), arrivalId ? utils.arrival.getById.invalidate({ id: arrivalId }) : Promise.resolve()]);
  };
  const guard = (): boolean => {
    if (issues.length > 0) {
      const p = issues[0];
      notify.error(`${t("Строка", "Qator")} ${p.row + 1}: ${p.message[lang === "uz" ? "uz" : "ru"]}`);
      return false;
    }
    if (!head.arrivalDate) { notify.error(t("Укажите дату прихода", "Kelish sanasini kiriting")); return false; }
    if (!supplierValid) { notify.error(t("Поставщик: укажите сумму долга (и курс для долларов)", "Yetkazib beruvchi: qarz summasini kiriting")); return false; }
    return true;
  };

  /**
   * Новый: create, при «и завершить» — тот же update({status: completed}), что и «Завершить» в документе.
   * Создан — дальше его документ, даже если проведение отказало: пустая форма «Нового прихода»
   * читалась как «ничего не сохранилось», приход набирали заново — дубль и второй долг поставщику.
   */
  const saveNew = async (complete: boolean) => {
    if (!guard()) return;
    let r: { id: number };
    try {
      r = await createMutation.mutateAsync({
        ...head,
        items: toPayload(rows),
        supplier: d.supplierMode === "none" ? undefined : {
          supplierId: d.supplierMode === "existing" ? d.supplierId : undefined,
          newSupplierName: d.supplierMode === "new" ? d.newSupplierName.trim() : undefined,
          amount: d.supplyAmount, currency: d.supplyCurrency,
          rateToUzs: d.supplyCurrency === "USD" ? d.supplyRate : undefined,
          dueDate: d.supplyDueDate || undefined,
        },
      });
    } catch (e) {
      notify.error(errorText(e));
      return;
    }
    if (user) clearArrivalDraft(user.id);
    setDraft(emptyDraft());
    try {
      if (complete) await updateStatus.mutateAsync({ id: r.id, status: "completed" });
      notify.success(complete ? t("Приход сохранён и завершён", "Kelish saqlandi va yakunlandi") : t("Приход сохранён", "Kelish saqlandi"));
    } catch (e) {
      const why = errorText(e);
      notify.error(t(`Приход сохранён, но не проведён: ${why}`, `Kelish saqlandi, lekin yakunlanmadi: ${why}`));
    }
    await refresh();
    navigate(`/arrivals/${r.id}`, { replace: true });
  };

  /** Сохранённый: строки целиком через setItems, шапка — update. Только изменённое. */
  const saveDoc = async (): Promise<boolean> => {
    if (!arrivalId || !base) return false;
    if (!guard()) return false;
    try {
      if (edit) {
        if (JSON.stringify(edit.rows) !== JSON.stringify(base.rows)) {
          const r = await setItems.mutateAsync({ id: arrivalId, items: toPayload(edit.rows), updatedAt: edit.seen });
          // Строки легли, версия сдвинулась — запоминаем свою: упадёт шапка ниже,
          // и повторное «Сохранить» не должно принять себя за чужую правку.
          setEdit(e => e && { ...e, seen: r.updatedAt });
        }
        // Дата сохранённого не правится, а лишнее поле update отбросит его же схема.
        if (JSON.stringify(edit.head) !== JSON.stringify(base.head)) await updateStatus.mutateAsync({ id: arrivalId, ...edit.head });
      }
      await refresh();
      setEdit(null);
      return true;
    } catch (e) {
      notify.error(errorText(e));
      // Документ правили в другом месте: подтянуть свежий — набранное остаётся на экране, «Отменить правки» покажет чужое.
      if ((e as { data?: { code?: string } }).data?.code === "CONFLICT") { setStale(true); void refresh(); }
      return false;
    }
  };

  const complete = async () => {
    if (!arrivalId) return;
    // Ничего не посчитано — сервер откажет. Говорим сразу, а не после
    // подтверждения «на склад поступит 0 ед.».
    if (sum.units === 0) { notify.error(t("Ничего не посчитано: впишите «Пришло» хотя бы в одну строку", "Hech narsa sanalmagan: kamida bitta qatorga «Keldi» ni yozing")); return; }
    const warn: string[] = [];
    if (sum.notCounted > 0) warn.push(t(`${sum.notCounted} строк не посчитано — на склад не попадут.`, `${sum.notCounted} qator sanalmagan — omborga tushmaydi.`));
    if (sum.mismatches > 0) warn.push(t(`${sum.mismatches} расхождений с накладной.`, `Hujjat bilan ${sum.mismatches} ta farq.`));
    const ok = await confirm({
      title: t("Завершить приход?", "Kelish yakunlansinmi?"),
      message: [t(`На склад поступит ${formatQty(sum.units)} ед. по ${sum.positions - sum.notCounted} позициям. После завершения документ не правится.`, `Omborga ${formatQty(sum.units)} birlik tushadi. Yakunlangach hujjat o'zgartirilmaydi.`), ...warn].join(" "),
      confirmText: t("Завершить", "Yakunlash"),
    });
    if (!ok) return;
    if (dirty && !(await saveDoc())) return;
    try {
      await updateStatus.mutateAsync({ id: arrivalId, status: "completed" });
      await refresh();
      notify.success(t("Приход завершён — остаток обновлён", "Kelish yakunlandi — qoldiq yangilandi"));
    } catch (e) {
      notify.error(errorText(e));
    }
  };

  const startUnloading = async () => {
    if (!arrivalId) return;
    // Сначала правки: смена статуса двигает версию документа, и несохранённое потом не сохранилось бы.
    if (dirty && !(await saveDoc())) return;
    try { await updateStatus.mutateAsync({ id: arrivalId, status: "unloading" }); await refresh(); } catch (e) { notify.error(errorText(e)); }
  };

  const remove = async () => {
    if (!arrivalId) return;
    const ok = await confirm({ title: t("Удалить приход?", "Kelish o'chirilsinmi?"), message: t("Данные будут удалены безвозвратно.", "Ma'lumotlar qaytarib bo'lmaydigan tarzda o'chiriladi."), confirmText: t("Удалить", "O'chirish"), danger: true });
    if (!ok) return;
    try { await deleteMutation.mutateAsync({ id: arrivalId }); await utils.arrival.list.invalidate(); askLeave.current = null; navigate("/arrivals"); } catch (e) { notify.error(errorText(e)); }
  };

  const discard = async () => {
    const ok = await confirm({ title: t("Отменить набранное?", "Kiritilganlar bekor qilinsinmi?"), message: t("Черновик будет стёрт.", "Qoralama o'chiriladi."), confirmText: t("Стереть", "O'chirish"), danger: true });
    if (!ok) return;
    if (isNew) { if (user) clearArrivalDraft(user.id); setDraft(emptyDraft()); } else { setEdit(null); setStale(false); }
  };

  /* ── Печать ─────────────────────────────────────────────────────────── */
  const printInvoice = () => printArrivalReceipt({
    number: detail?.arrivalNumber ?? t("черновик", "qoralama"),
    date: head.arrivalDate.split("-").reverse().join("."),
    supplier: { name: supplyQ.data?.supplierName ?? (isNew && d.supplierMode === "existing" ? suppliersQ.data?.find(s => s.id === d.supplierId)?.name : d.newSupplierName) ?? "—" },
    receiver: seller,
    items: rows.map(r => {
      const qty = Number(r.quantity || 0), price = Number(r.costPrice || 0);
      return { name: r.name, code: r.code, unit: r.unit, qty, price, total: Math.round(qty * price * 100) / 100, expectedQty: r.expected === "" ? null : Number(r.expected) };
    }),
    totalQty: sum.units,
    expenses: { fuel: Number(head.fuelCost || 0), toll: Number(head.tollCost || 0), other: Number(head.otherCost || 0), total: expense },
    notes: head.notes || undefined,
    currency: symbol,
  });
  const printTags = () => printLabels(rows.filter(r => Number(r.quantity) > 0).map(r => ({
    name: r.name, code: r.code, barcode: byId.get(r.productId)?.barcode ?? null,
    price: r.sellingPrice || "0", currency, count: Number(r.quantity),
  })));

  if (!isNew && detailQ.isError) return <QueryErrorFallback onRetry={() => detailQ.refetch()} />;
  if (!isNew && (detailQ.isLoading || !base)) {
    return <div style={{ display: "flex", justifyContent: "center", padding: 64 }}><Loader2 className="animate-spin" style={{ color: "var(--color-primary-text)" }} /></div>;
  }
  if (!isNew && !detail) return <p style={{ padding: 32, color: "var(--color-text-secondary)" }}>{t("Приход не найден", "Kelish topilmadi")}</p>;

  const statusColor = completed ? "var(--color-success-text)" : status === "unloading" ? "var(--color-info-text)" : "var(--color-warning-text)";
  const editable = !readOnly && !isNew;
  const unsaved = editable && dirty;
  const staleHint = stale ? t("Документ изменили — отмените правки, чтобы увидеть новую версию", "Hujjat o'zgargan — yangi versiyani ko'rish uchun o'zgarishlarni bekor qiling") : undefined;
  const save = () => void saveDoc().then(ok => ok && notify.success(t("Сохранено", "Saqlandi")));
  const day = head.arrivalDate.split("-").reverse().join(".");

  return (
    <div className="page-stack" style={{ maxWidth: 1480 }}>
      <PageHead quiet={isNew} title={isNew ? t("Новый приход", "Yangi kelish") : detail!.arrivalNumber}
        back={{ label: t("Приходы", "Kelishlar"), onClick: () => navigate("/arrivals"), testId: "arrival-back" }}
        badge={!isNew && <span className="state-pill" style={{ "--pill": statusColor } as CSSProperties} data-testid="arrival-status">{labelled(ARRIVAL_STATUS_LABEL, status, lang)}</span>}
        subtitle={!isNew && <>
          {[day, supplyQ.data?.supplierName].filter(Boolean).join(" · ")}
          {unsaved && !phone && <span style={{ color: "var(--color-warning-text)", fontWeight: 600 }}> · {t("есть несохранённые правки", "saqlanmagan o'zgarishlar bor")}</span>}
        </>}
        actions={!isNew && <ActionBar actions={[
          { icon: Printer, label: t("Накладная", "Hujjat"), onClick: printInvoice, testId: "arrival-print-invoice" },
          // Сколько пришло — столько и наклеек: этикетки по приходу, а не по одной со страницы «Штрих-коды».
          { icon: Tags, label: t("Этикетки", "Yorliqlar"), onClick: printTags, testId: "arrival-print-labels" },
          editable && status === "pending" && { icon: Truck, label: t("Начать разгрузку", "Tushirishni boshlash"), short: t("Разгрузка", "Tushirish"), onClick: startUnloading, disabled: busy, testId: "arrival-start-unloading" },
          editable && { icon: Trash2, label: t("Удалить", "O'chirish"), onClick: remove, disabled: busy, danger: true, iconOnly: true, testId: "arrival-delete" },
          // На телефоне сохранение и завершение — внизу экрана, под пальцем: до верха сорока строк листать долго.
          !phone && unsaved && { icon: Undo2, label: t("Отменить правки", "Bekor qilish"), onClick: discard, disabled: busy },
          !phone && unsaved && { icon: Save, label: t("Сохранить", "Saqlash"), onClick: save, disabled: busy || stale, hint: staleHint, testId: "arrival-save" },
          !phone && editable && { icon: CheckCircle2, label: t("Завершить приход", "Kelishni yakunlash"), onClick: complete, busy, primary: true, testId: "arrival-complete" },
        ]} />} />

      {/* ── Сводка: то, ради чего открывают документ ───────────────────── */}
      {rows.length > 0 && <div className="kpi-strip doc-figures">
        <StatTile icon={Package} color="amber" label={t("Позиций", "Pozitsiyalar")} value={sum.positions} testId="arrival-stat-positions"
          note={sum.notCounted > 0 ? t(`не посчитано: ${sum.notCounted}`, `sanalmagan: ${sum.notCounted}`) : undefined} noteTone="warning" />
        <StatTile icon={PackageCheck} color="blue" label={t("Пришло, ед.", "Keldi, birlik")} value={formatQty(sum.units)}
          note={[sum.expectedUnits > 0 && t(`из ${formatQty(sum.expectedUnits)}`, `${formatQty(sum.expectedUnits)} dan`), sum.weightKg > 0 && `${formatQty(sum.weightKg)} ${t("кг", "kg")}`].filter(Boolean).join(" · ") || undefined} />
        <StatTile icon={GitCompareArrows} color={sum.mismatches > 0 ? "red" : "green"} label={t("Расхождений", "Farqlar")} testId="arrival-stat-mismatches"
          value={<span style={sum.mismatches > 0 ? { color: "var(--color-danger-text)" } : undefined}>{sum.mismatches}</span>} />
        <StatTile icon={ShoppingCart} color="orange" label={t("Закупка", "Xarid")} value={<Amount value={sum.costSum} />} testId="arrival-stat-cost"
          note={expense > 0 ? t(`+ доставка ${fmt(expense)}`, `+ yetkazish ${fmt(expense)}`) : undefined} />
        <StatTile icon={TrendingUp} color="green" label={t("В ценах продажи", "Sotuv narxida")} value={<Amount value={sum.saleSum} />}
          note={markup != null ? t(`наценка ${formatPct(markup)}`, `ustama ${formatPct(markup)}`) : undefined} />
      </div>}

      <ArrivalHead head={head} setHead={setHead} readOnly={readOnly} draft={isNew ? draft : undefined} setDraft={setDraft} suppliers={suppliersQ.data ?? []} costSum={sum.costSum} />

      {/* ── Товары ─────────────────────────────────────────────────────── */}
      {!readOnly && (
        <div className={phone ? "doc-tools" : "tool-row"}>
          <button type="button" className="tool-btn tool-btn-wide" data-tone="primary" onClick={() => setPicking(true)} data-testid="arrival-add-products">
            <Plus size={17} />{t("Добавить товары", "Mahsulot qo'shish")}
          </button>
          <button type="button" className="tool-btn tool-btn-wide" onClick={() => { setLastScanned(null); setScanning(true); }} data-testid="arrival-scan">
            <ScanLine size={16} />{t("Сканер", "Skaner")}
          </button>
          <div className="doc-wedge">
            <Barcode size={17} aria-hidden />
            <input className="tool-search" placeholder={touch ? t("Штрих-код", "Shtrix-kod") : t("Штрих-код + Enter", "Shtrix-kod + Enter")}
              value={wedge} onChange={e => setWedge(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && wedge.trim()) { e.preventDefault(); onScanned(wedge); setWedge(""); } }}
              data-testid="arrival-wedge" />
          </div>
          {rows.some(r => r.expected !== "" && r.quantity === "") && (
            <button type="button" className="tool-btn tool-btn-wide" onClick={fillAll} data-testid="arrival-fill-expected">
              <ListChecks size={16} />{t("Пришло = по накладной", "Keldi = hujjat bo'yicha")}
            </button>
          )}
        </div>
      )}

      <ArrivalSheet rows={rows} onChange={setRows} readOnly={readOnly} arrivalDate={head.arrivalDate} onAddClick={() => setPicking(true)} />

      {!isNew && arrivalId && <SupplierDebtSection arrivalId={arrivalId} />}

      {!phone && !readOnly && rows.length > 1 && (
        <p style={{ margin: "-8px 4px 0", fontSize: 12.5, color: "var(--color-text-tertiary)" }}>
          {t("Enter — вниз по столбцу; столбец из Excel вставляется целиком", "Enter — ustun bo'yicha pastga; Excel ustuni to'liq qo'yiladi")}
        </p>
      )}

      {/* ── Сохранение ─────────────────────────────────────────────────── */}
      {isNew ? (
        <div className="doc-bar">
          {/* «Сохранить» заводит приход ожидающим: остаток не трогается, пока его не завершат.
              Строки без «пришло» можно сохранить по накладной и досчитать при разгрузке. */}
          <p>{phone ? t("Остаток изменится после завершения", "Qoldiq yakunlangach o'zgaradi") : t("Остаток на складе изменится после завершения прихода.", "Ombordagi qoldiq kelish yakunlangandan keyin o'zgaradi.")}</p>
          <button type="button" className="neo-btn" onClick={discard} disabled={busy || !dirty} aria-label={t("Отмена", "Bekor qilish")}>{phone ? <Undo2 size={18} /> : t("Отмена", "Bekor qilish")}</button>
          <button type="button" className="neo-btn" onClick={() => void saveNew(false)} disabled={busy || !supplierValid} data-testid="arrival-save-new">{t("Сохранить", "Saqlash")}</button>
          <button type="button" className="neo-btn-primary" onClick={() => void saveNew(true)} disabled={busy || !supplierValid || sum.units === 0} aria-label={t("Сохранить и завершить", "Saqlash va yakunlash")} data-testid="arrival-save-complete">
            {busy && <Loader2 size={15} className="animate-spin" />}{phone ? t("Завершить", "Yakunlash") : t("Сохранить и завершить", "Saqlash va yakunlash")}
          </button>
        </div>
      ) : phone && editable && (
        <div className="doc-bar" data-clean={!unsaved || undefined}>
          {unsaved && <>
            <p data-tone="warning">{staleHint ?? t("Есть несохранённые правки", "Saqlanmagan o'zgarishlar bor")}</p>
            <button type="button" className="neo-btn" onClick={discard} disabled={busy} aria-label={t("Отменить правки", "Bekor qilish")}><Undo2 size={18} /></button>
            <button type="button" className="neo-btn" onClick={save} disabled={busy || stale} data-testid="arrival-save">{t("Сохранить", "Saqlash")}</button>
          </>}
          <button type="button" className="neo-btn-primary" onClick={complete} disabled={busy} data-testid="arrival-complete">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}{unsaved ? t("Завершить", "Yakunlash") : t("Завершить приход", "Kelishni yakunlash")}
          </button>
        </div>
      )}

      {picking && (
        <ProductMultiPicker onClose={() => setPicking(false)} products={catalog} already={new Set(rows.map(r => r.productId))} onPick={onPick} />
      )}
      {scanning && (
        <BarcodeScanner
          continuous
          lastResult={lastScanned}
          onScan={onScanned}
          onClose={() => setScanning(false)}
          label={t("Сканируйте товары — каждый код добавляет единицу", "Mahsulotlarni skanerlang — har bir kod bittadan qo'shadi")}
        />
      )}
      {dialog}
    </div>
  );
}
