import { useState } from "react";
import { AppModal, modalSectionLabel } from "@/components/ui/AppModal";
import { ClipboardList, Info, Loader2, Printer } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { printLoadingList, type LoadingListData } from "@/lib/documents";
import { useTranslate, useLang } from "@/i18n";
import { formatQty } from "@/lib/format";
import { unitShort } from "@/lib/units";
import { useSellerCompany } from "@/hooks/useSellerCompany";
import { errorText } from "@/lib/error-text";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderIds: number[];
  onDone: () => void;
}

// Fixed, non-configurable defaults — no settings panel: grouped by product,
// with barcodes and weight included, the combination operators reach for
// almost every time.
const LIST_OPTIONS = { includeBarcodes: true, includeWeight: true, includeTotalWeight: true, includeRouteMap: false };

export function LoadingListModal({ open, onOpenChange, orderIds, onDone }: Props) {
  const t = useTranslate();
  // Погрузочный лист читает кладовщик: единица должна быть словом, а не
  // кодом из базы. Здесь печаталось «12 pcs».
  const { lang } = useLang();
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<LoadingListData | null>(null);
  const [listFormat, setListFormat] = useState<"aggregated" | "byRoute">("aggregated");

  const createMutation = trpc.order.createLoadingList.useMutation();
  const { company: seller, currency } = useSellerCompany();

  const handleGenerate = async () => {
    setLoading(true);
    try {
      const res = await createMutation.mutateAsync({
        orderIds,
        format: listFormat,
        options: LIST_OPTIONS,
      });
      setResult(res as LoadingListData);
    } catch (e) {
      notify.error(errorText(e, t("Ошибка", "Xatolik")));
    } finally {
      setLoading(false);
    }
  };

  /*
    Лист создаётся по кнопке, а не при открытии окна.

    Запрос уходил сразу при открытии: оператор выделял заказы, нажимал
    «Загруз. лист», смотрел — и передумывал, а лист уже был записан и держал
    заказы. Следующая попытка собрать их отвечала «закройте прежний лист».
    Ровно так у арендатора одиннадцать заказов застряли в ZL-20260908-JPXE.
    Теперь до «Сформировать» в базе ничего нет, и «Отмена» — просто отмена.
  */
  const close = () => { setResult(null); onOpenChange(false); };

  const handlePrint = () => {
    if (!result) return;
    printLoadingList({ ...result, companyName: seller.name || undefined }, listFormat, currency);
    onDone();
    close();
  };

  return (
    <AppModal
      open={open}
      onClose={close}
      title={t("Загрузочный лист", "Yuklash varaqi")}
      subtitle={`${t("Выбрано заказов", "Tanlangan buyurtmalar")}: ${orderIds.length}`}
      maxWidth={760}
      footer={result ? (
        <>
          <button type="button" onClick={handlePrint} className="neo-btn-primary flex-1">
            <Printer size={16} />{t("Печать", "Chop etish")}
          </button>
          {/* Лист уже записан: закрыть без печати — не «отмена», он в «Погрузочных листах». */}
          <button type="button" onClick={() => { onDone(); close(); }} className="neo-btn flex-1">
            {t("Готово, без печати", "Tayyor, chop etmasdan")}
          </button>
        </>
      ) : (
        <>
          <button type="button" onClick={handleGenerate} disabled={loading || orderIds.length === 0} className="neo-btn-primary flex-1">
            {loading ? <Loader2 size={16} className="animate-spin" /> : <ClipboardList size={16} />}
            {t("Сформировать лист", "Varaqa tuzish")}
          </button>
          <button type="button" onClick={close} disabled={loading} className="neo-btn flex-1">
            {t("Отмена", "Bekor qilish")}
          </button>
        </>
      )}
    >
      <div>
        <p className={modalSectionLabel}>{t("Формат", "Format")}</p>
        <div className="seg" data-fill="">
          {(["aggregated", "byRoute"] as const).map(fmt => (
            <button key={fmt} type="button" aria-pressed={listFormat === fmt} onClick={() => setListFormat(fmt)}>
              {fmt === "aggregated" ? t("Сводный", "Yig'ma") : t("По маршруту", "Marshrut bo'yicha")}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="modal-line">
          <p className={modalSectionLabel}>{t("Предпросмотр", "Oldindan ko'rish")}</p>
          {result && <small><b>{result.listNumber}</b></small>}
        </div>

        {loading && !result ? (
          <p className="pick-empty"><Loader2 size={15} className="animate-spin" /> {t("Формируется…", "Tayyorlanmoqda…")}</p>
        ) : !result ? (
          <div className="notice">
            <Info size={17} aria-hidden />
            <p>
              {t("Лист ещё не создан: нажмите «Сформировать лист». Пока не нажали — заказы свободны.",
                 "Varaqa hali tuzilmagan: «Varaqa tuzish» tugmasini bosing. Bosmaguningizcha buyurtmalar bo'sh.")}
            </p>
          </div>
        ) : (
          <div className="pick-box" data-h="free">
            <div className="wells">
              <div><span>{t("Заказов", "Buyurtma")}</span><b>{result.totalOrders}</b></div>
              <div><span>{t("Позиций", "Pozitsiya")}</span><b>{result.totalItems}</b></div>
              <div><span>{t("Вес", "Og'irlik")}</span><b>{formatQty(result.totalWeight)} кг</b></div>
            </div>
            {result.items.map((item, i) => (
              <div key={i} className="line-row">
                <span><b>{item.productName}</b></span>
                <strong>{formatQty(item.totalQty)} {unitShort(item.unit, lang)}</strong>
              </div>
            ))}
          </div>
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
    </AppModal>
  );
}
