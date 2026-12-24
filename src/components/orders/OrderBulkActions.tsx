import { useState } from "react";
import { AlertTriangle, Banknote, CheckSquare, FileDown, HandCoins, MoreHorizontal, Package, Printer, X, type LucideIcon } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PremiumSelect } from "@/components/PremiumSelect";
import { useIsMobile } from "@/hooks/use-mobile";
import { useMedia } from "@/hooks/use-width";
import { useTranslate } from "@/i18n";
import { focusPanel } from "@/lib/focus-panel";
import { STATUS } from "./theme-tokens";

interface Props {
  selectedCount: number;
  maxSelection?: number;
  /** Пачка записывается или читается: второе нажатие послало бы её ещё раз. */
  busy?: boolean;
  onClearSelection: () => void;
  onPrintInvoices: () => void;
  onCreateLoadingList: () => void;
  onChangeStatus: (status: string) => void;
  onComplete: () => void;
  /** Нет права принимать оплату — кнопки нет: сервер всё равно откажет. */
  onCompleteWithPayment?: () => void;
  onAssignAgent: (agentId: number) => void;
  onAssignCourier: (courierId: number) => void;
  onExportExcel: () => void;
  /*
    Оставить в выделении первые `maxSelection` заказов.

    Без этого панель при переполнении показывала «Макс. 50 заказов» и убирала
    ВСЕ кнопки — оставался один крестик. Выделение живёт в sessionStorage и
    переживает переходы по страницам, так что набрать больше пятидесяти легко и
    незаметно; человек упирался в стену и мог только сбросить всё и начать
    заново. Предел настоящий — сервер принимает не больше пятидесяти за раз, —
    но предел должен предлагать выход, а не отнимать экран.
  */
  onTrimSelection?: () => void;
  /*
    «Принять по заявленному» — вечерняя сдача курьера пачкой
    (AcceptClaimedModal). Нет права принимать оплату — кнопки нет. В очереди
    «Ждут расчёта» это и есть главное действие, и она встаёт на место
    «Выполнить с оплатой»; в остальных списках — в «Ещё».
  */
  onAcceptClaimed?: () => void;
  acceptClaimedFirst?: boolean;
  agents?: Array<{ id: number; name: string }>;
  couriers?: Array<{ id: number; name: string }>;
  validStatusTransitions?: string[];
}

type Act = { icon: LucideIcon; label: string; run: () => void; testId?: string };

/**
 * Что сделать с отмеченными заказами — одна строка внизу экрана.
 *
 * Стоит посередине содержимого, а не окна: иначе на компьютере она закрывала
 * низ меню, а на планшете — узкую полосу значков. На телефоне это тоже одна
 * строка: снять отметки, сколько, главное действие и «ещё»; раньше кнопки
 * переносились, и панель занимала три ряда над списком.
 */
export function OrderBulkActions({
  selectedCount, maxSelection = 50, busy = false, onClearSelection,
  onPrintInvoices, onCreateLoadingList, onChangeStatus, onComplete, onCompleteWithPayment, onAssignAgent, onAssignCourier, onExportExcel, onTrimSelection,
  onAcceptClaimed, acceptClaimedFirst = false,
  agents = [], couriers = [], validStatusTransitions = ["processing", "shipped", "delivered", "cancelled", "returned"],
}: Props) {
  const t = useTranslate();
  const phone = useIsMobile();
  const tight = useMedia("(max-width: 1439.98px)");
  const [more, setMore] = useState(false);

  if (selectedCount === 0) return null;

  // «Выполнить с оплатой» закрывает и товар, и деньги, поэтому главная — она.
  // «Выполнить» оставляет заказ неоплаченным: обычное действие, не отказ.
  const pay: Act | null = onCompleteWithPayment ? { icon: Banknote, label: t("Выполнить с оплатой", "To'lov bilan bajarish"), run: onCompleteWithPayment } : null;
  const accept: Act | null = onAcceptClaimed ? { icon: HandCoins, label: t("Принять по заявленному", "E'lon qilingani bo'yicha qabul qilish"), run: onAcceptClaimed, testId: "bulk-accept-claimed" } : null;
  const complete: Act = { icon: CheckSquare, label: t("Выполнить", "Bajarish"), run: onComplete };
  const invoices: Act = { icon: Printer, label: t("Накладные", "Nakladlar"), run: onPrintInvoices };
  const loading: Act = { icon: Package, label: t("Загруз. лист", "Yuklash varaqi"), run: onCreateLoadingList };
  const excel: Act = { icon: FileDown, label: "Excel", run: onExportExcel };

  const byWeight = (acceptClaimedFirst ? [accept, pay, complete] : [pay, complete, accept]).filter((a): a is Act => a !== null);
  const [main, ...rest] = byWeight;
  // Сколько встаёт в ряд: на телефоне — только главное, на планшете — ещё бумаги.
  const wide = !phone && !tight;
  const inRow = phone ? [] : wide ? [...rest.filter(a => a === complete), invoices, loading] : [invoices, loading];
  const inMenu = [...rest, invoices, loading].filter(a => !inRow.includes(a));

  const statusPick = (width: string) => (
    <PremiumSelect
      value=""
      onChange={v => { if (!v) return; setMore(false); onChangeStatus(v); }}
      aria-label={t("Изменить статус", "Holatni o'zgartirish")}
      options={[
        { value: "", label: t("Изменить статус", "Holatni o'zgartirish") },
        ...validStatusTransitions.map(s => ({ value: s, label: t(STATUS[s]?.ru ?? s, STATUS[s]?.uz ?? s) })),
      ]}
      width={width}
    />
  );
  const personPick = (label: string, people: Array<{ id: number; name: string }>, onPick: (id: number) => void) => people.length > 0 && (
    <PremiumSelect
      value=""
      onChange={v => { if (!v) return; setMore(false); onPick(Number(v)); }}
      aria-label={label}
      options={[{ value: "", label }, ...people.map(p => ({ value: String(p.id), label: p.name }))]}
      width="100%"
    />
  );

  return (
    <div className="bulk-bar" role="region" aria-label={t("Отмеченные заказы", "Belgilangan buyurtmalar")}>
      <div className="bulk-box animate-in slide-in-from-bottom-4">
        <button type="button" className="bulk-clear" onClick={onClearSelection} aria-label={t("Снять выделение", "Tanlovni bekor qilish")}><X size={18} /></button>
        <p className="bulk-count" aria-live="polite"><b>{selectedCount}</b><span>{t("выбрано", "tanlangan")}</span></p>

        {selectedCount > maxSelection ? (
          <>
            <p className="bulk-over">
              <AlertTriangle size={16} aria-hidden />
              {t(`За раз обрабатываем ${maxSelection} заказов — выбрано ${selectedCount}`, `Bir vaqtda ${maxSelection} ta buyurtma — ${selectedCount} ta tanlangan`)}
            </p>
            {onTrimSelection && (
              <button type="button" className="neo-btn" onClick={onTrimSelection}>{t(`Оставить первые ${maxSelection}`, `Birinchi ${maxSelection} tasini qoldirish`)}</button>
            )}
          </>
        ) : (
          <>
            <button type="button" className="neo-btn-primary bulk-main" onClick={main.run} disabled={busy} data-testid={main.testId}>
              <main.icon size={16} aria-hidden />{main.label}
            </button>
            {inRow.map(a => (
              <button key={a.label} type="button" className="neo-btn" onClick={a.run} disabled={busy} data-testid={a.testId}><a.icon size={16} aria-hidden />{a.label}</button>
            ))}
            {wide && statusPick("176px")}
            <Popover open={more} onOpenChange={setMore}>
              <PopoverTrigger asChild>
                <button type="button" className="bulk-more" aria-label={t("Ещё действия", "Yana amallar")} disabled={busy}><MoreHorizontal size={19} /></button>
              </PopoverTrigger>
              <PopoverContent side="top" align="end" sideOffset={14} collisionPadding={12} className="menu-pop menu-pop-wide" onOpenAutoFocus={focusPanel}>
                <p className="menu-pop-title">{t(`Отмечено заказов: ${selectedCount}`, `Belgilangan buyurtmalar: ${selectedCount}`)}</p>
                {[...inMenu, excel].map(a => (
                  <button key={a.label} type="button" className="menu-pop-item" data-testid={a.testId} onClick={() => { setMore(false); a.run(); }}>
                    <a.icon size={17} aria-hidden />{a.label}
                  </button>
                ))}
                <div className="bulk-picks">
                  {!wide && statusPick("100%")}
                  {personPick(t("Назначить курьера", "Kuryer tayinlash"), couriers, onAssignCourier)}
                  {personPick(t("Передать агенту", "Agentga o'tkazish"), agents, onAssignAgent)}
                </div>
              </PopoverContent>
            </Popover>
          </>
        )}
      </div>
    </div>
  );
}
