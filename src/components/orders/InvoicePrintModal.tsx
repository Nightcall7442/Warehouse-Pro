import { useState, useMemo, useEffect } from "react";
import { AppModal, modalSectionLabel } from "@/components/ui/AppModal";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, Printer, ZoomIn, ZoomOut } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { SectionNotice } from "@/components/SectionNotice";
import { batchInvoicePreviewHtml, printBatchInvoices, type BatchOrderData, type BatchPrintOptions } from "@/lib/documents";
import { useSellerCompany } from "@/hooks/useSellerCompany";
import { useLang, useTranslate } from "@/i18n";
import { InvoicePaper } from "@/components/InvoicePaper";
import { resolveInvoiceOptions } from "@contracts/invoice-template";
import { errorText } from "@/lib/error-text";
import { StatusBadge } from "./theme";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderIds: number[];
  onDone: () => void;
}

// Fixed, non-configurable print options — no settings panel, always this
// compact default: A4, QR code, signature line, continuous sheet, sorted by
// order number. The debt block (buildDebtBlock in lib/documents) and notes
// print unconditionally whenever present, no toggle needed for either.
// `satisfies`, not a type annotation: order.batchPrintInvoices accepts a
// narrower sortBy than the print helper does, so sortBy has to stay the
// literal "orderNumber" to be sendable as mutation input.
const PRINT_OPTIONS = {
  includeQrCode: true,
  // Штрих-код номера заказа в шапке: по нему находят заказ сканером.
  includeBarcodes: true,
  includeCostPrice: false,
  includeSignature: true,
  includeNotes: true,
  pageBreakPerOrder: false,
  sortBy: "orderNumber",
} satisfies BatchPrintOptions;
const PRINT_FORMAT = "a4" as const;

export function InvoicePrintModal({ open, onOpenChange, orderIds, onDone }: Props) {
  const t = useTranslate();
  const { lang } = useLang();

  const [docType, setDocType] = useState<"simple" | "ttn">("simple");
  const [previewIdx, setPreviewIdx] = useState(0);
  /** Проценты от листа, вписанного в ширину окна. */
  const [zoom, setZoom] = useState(100);

  const batchMutation = trpc.order.batchPrintInvoices.useMutation();

  const { company, currency, footerNote, invoice, whyNot, isLoading: companyLoading, retry: retryCompany } = useSellerCompany();
  const template = invoice.template ?? "detailed";

  const [result, setResult] = useState<{ orders: BatchOrderData[] } | null>(null);
  // Отказ — в самом окне: раньше сообщение гасло через пару секунд, а в окне
  // так и крутилось «Формируется…».
  const [failed, setFailed] = useState<string | null>(null);

  const handleGenerate = async () => {
    setFailed(null);
    try {
      const res = await batchMutation.mutateAsync({
        orderIds,
        format: PRINT_FORMAT,
        options: PRINT_OPTIONS,
      });
      setResult(res as { orders: BatchOrderData[] });
    } catch (e) {
      setFailed(errorText(e, t("Не удалось подготовить накладные", "Yuk xatlarini tayyorlab bo'lmadi")));
    }
  };

  // Запрос уходит сразу при открытии окна, с настройками по умолчанию.
  //
  // Сброс прошлого результата и сам запрос выполняются внутри асинхронной
  // функции, а не в теле эффекта: синхронный setState в эффекте заставляет
  // React сделать лишний проход отрисовки сразу после открытия. Порядок
  // действий тот же, что и раньше.
  useEffect(() => {
    if (!open || orderIds.length === 0) return;
    void (async () => {
      setResult(null);
      await handleGenerate();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, orderIds.join(",")]);

  const handlePrint = () => {
    if (!result) return;
    printBatchInvoices(result.orders, { ...PRINT_OPTIONS, footerNote }, company, currency, docType, invoice.template ?? "detailed", invoice.options);
    onDone();
    onOpenChange(false);
  };

  // Problem detection
  const getProblems = (order: BatchOrderData): string[] => {
    const problems: string[] = [];
    // «Отменён» и «Новый» здесь не повторяются: их говорит метка статуса рядом.
    if (order.invoicePrintedAt) problems.push(t("Уже печатался", "Allaqachon chop etilgan"));
    if ((order.items ?? []).length === 0) problems.push(t("Пустой заказ", "Bo'sh buyurtma"));
    return problems;
  };

  const totalSum = useMemo(() => {
    if (!result) return 0;
    return result.orders.reduce((s, o) => s + Number(o.total), 0);
  }, [result]);

  const totalItems = useMemo(() => {
    if (!result) return 0;
    return result.orders.reduce((s, o) => s + (o.items ?? []).length, 0);
  }, [result]);

  /*
    Предпросмотр — сама накладная, а не пересказ заказа.

    Здесь стоял белый прямоугольник с номером, магазином и итогом. А окно
    печати Windows для программ, которые не из магазина Microsoft, пишет
    «Предварительный просмотр недоступен» (снимок владельца 23.12.2026) — и
    увидеть бумагу до печати было негде. Собирает лист та же печать, что и
    бумагу, поэтому расходиться им не с чем.
  */
  const shown = result?.orders[previewIdx];
  const paper = useMemo(
    () => (shown && !whyNot ? batchInvoicePreviewHtml(shown, footerNote, company, currency, docType, template, invoice.options) : null),
    [shown, whyNot, footerNote, company, currency, docType, template, invoice.options],
  );
  const opts = resolveInvoiceOptions(template, invoice.options);
  const side = docType === "simple" && opts.copies === 2 && opts.copiesLayout === "side";

  return (
    <AppModal
      open={open}
      onClose={() => onOpenChange(false)}
      title={t("Печать накладных", "Nakladlarni chop etish")}
      subtitle={`${t("Выбрано заказов", "Tanlangan buyurtmalar")}: ${orderIds.length}`}
      maxWidth={860}
      footer={
        <>
          {/* Пока реквизиты не прочитаны, печатать нельзя: в шапке накладной
              стояло бы «Warehouse Pro» — имя поставщика системы на бумаге,
              которую арендатор отдаёт своему покупателю. */}
          <button type="button" onClick={handlePrint} disabled={!result || !!whyNot} className="neo-btn-primary flex-1" data-testid="invoices-print">
            <Printer size={16} />{t("Печать", "Chop etish")}
          </button>
          <button type="button" onClick={() => onOpenChange(false)} className="neo-btn flex-1">
            {t("Отмена", "Bekor qilish")}
          </button>
        </>
      }
    >
      {whyNot && !companyLoading && <SectionNotice kind="error" message={t(whyNot.ru, whyNot.uz)} onRetry={retryCompany} />}
      {failed ? <SectionNotice kind="error" message={failed} onRetry={() => { void handleGenerate(); }} /> : <>
      <div>
        <p className={modalSectionLabel}>{t("Тип документа", "Hujjat turi")}</p>
        <div className="seg" data-fill="">
          {(["simple", "ttn"] as const).map(dt => (
            <button key={dt} type="button" aria-pressed={docType === dt} onClick={() => setDocType(dt)}>
              {dt === "simple" ? t("Простая", "Oddiy") : t("ТТН", "TTN")}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="modal-line">
          <p className={modalSectionLabel}>{t("Выбранные заказы", "Tanlangan buyurtmalar")}</p>
          {result && (
            <small>
              {result.orders.length} · {t("позиций", "pozitsiya")}: {totalItems} · <b>{totalSum.toLocaleString("ru")} {currency}</b>
            </small>
          )}
        </div>
        <div className="pick-box" data-h="short">
          {result ? result.orders.map(o => {
            const problems = getProblems(o);
            return (
              <div key={o.id} className="line-row bill-row">
                <span>
                  <b>{o.shopName ?? "—"}</b>
                  <small>{o.orderNumber} · {o.agentName ?? "—"}</small>
                  {problems.length > 0 && <small data-tone="warning"><AlertTriangle size={13} />{problems.join(", ")}</small>}
                </span>
                <StatusBadge status={o.status} lang={lang} />
                <strong>
                  {Number(o.total).toLocaleString("ru")} {currency}
                  {o.shopDebtAmount > 0 && <small data-tone="danger">{t("долг", "qarz")} {o.shopDebtAmount.toLocaleString("ru")}</small>}
                </strong>
              </div>
            );
          }) : <p className="pick-empty"><Loader2 size={15} className="animate-spin" /> {t("Формируется…", "Tayyorlanmoqda…")}</p>}
        </div>
      </div>

      <div>
        <div className="modal-line">
          <p className={modalSectionLabel}>
            {t("Предпросмотр", "Oldindan ko'rish")}{result ? ` (${previewIdx + 1}/${result.orders.length})` : ""}
          </p>
          {result && (
            <span className="paper-tools">
              {result.orders.length > 1 && (
                <>
                  <button type="button" className="row-btn" aria-label={t("Предыдущий", "Oldingi")} disabled={previewIdx === 0} onClick={() => setPreviewIdx(previewIdx - 1)}><ChevronLeft size={17} /></button>
                  <button type="button" className="row-btn" aria-label={t("Следующий", "Keyingi")} disabled={previewIdx >= result.orders.length - 1} onClick={() => setPreviewIdx(previewIdx + 1)}><ChevronRight size={17} /></button>
                </>
              )}
              <button type="button" className="row-btn" aria-label={t("Уменьшить", "Kichraytirish")} disabled={zoom <= 50} onClick={() => setZoom(zoom - 25)}><ZoomOut size={16} /></button>
              <small>{zoom}%</small>
              <button type="button" className="row-btn" aria-label={t("Увеличить", "Kattalashtirish")} disabled={zoom >= 250} onClick={() => setZoom(zoom + 25)}><ZoomIn size={16} /></button>
            </span>
          )}
        </div>

        {paper ? (
          <div className="paper-box">
            <InvoicePaper title={t("Предпросмотр накладной", "Yuk xatini oldindan ko'rish")} html={paper} docWidth={side ? 1000 : 760} docHeight={320} zoom={zoom / 100} grow />
          </div>
        ) : (!whyNot || companyLoading) && (
          <p className="pick-empty"><Loader2 size={15} className="animate-spin" /> {t("Формируется…", "Tayyorlanmoqda…")}</p>
        )}

        {/*
          Здесь стояла вторая кнопка, «Сохранить PDF», и делала ровно то же, что
          первая: открывала диалог печати. Человек жал её и решал, что
          скачивание сломано.
        
          Файл из этого окна берётся — в списке принтеров есть «Сохранить как
          PDF», и он даёт настоящий PDF с текстом, который ищется и
          выделяется. Об этом нигде не было сказано, поэтому сказано здесь.
        */}
        <p className="modal-note">
          {t("Чтобы получить файл, выберите в окне печати принтер «Сохранить как PDF».",
             "Fayl olish uchun chop etish oynasida «PDF sifatida saqlash» printerini tanlang.")}
        </p>
      </div>
      </>}
    </AppModal>
  );
}
