/**
 * Сканер — найти товар по штрих-коду, заказать его или поставить в печать этикеток.
 *
 * Вид — «Сканировать» мобилки v8 (Warehouse-Pro-Mobile, app/(tabs)/barcode.tsx):
 * на телефоне камера открывается сразу, найденный товар — карточкой с ценой,
 * остатком и «Заказать этот товар»; «Сканировать снова» — одной кнопкой.
 * Владелец, 25.09.2026: «все сделай абсолютно».
 *
 * «Заказать» кладёт товар в корзину каталога и открывает мастер заказа с ней
 * (lib/catalog-cart.ts). Раньше кнопка вела на /orders/new?productCode=…,
 * а мастер этот параметр не читал: заказ открывался пустым, товар терялся.
 */
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { AlertCircle, Barcode as BarcodeIcon, Camera, Keyboard, Loader2, Package, Plus, Printer, RefreshCw, ScanLine, Search, SearchX, ShoppingCart, X } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { useLang, useTranslate } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useIsMobile } from "@/hooks/use-mobile";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { notify } from "@/lib/toast";
import { addToCart, asLine } from "@/lib/catalog-cart";
import { printLabels as printLabelSheet } from "@/lib/documents";
import { formatQty } from "@/lib/format";
import { CAMERA_READS_CODES } from "@/lib/camera-codes";
import { isLowStock } from "@/lib/low-stock";
import { productInitials } from "@/lib/shop-avatar";
import { unitShort } from "@/lib/units";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { KpiIcon } from "@/components/KpiIcon";
import { PageHead } from "@/components/PageHead";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { SectionNotice } from "@/components/SectionNotice";
import { ShopAvatar } from "@/components/shops/ShopAvatar";

type Found = {
  id: number; name: string; code: string; barcode: string | null; category?: string | null; photoUrl?: string | null; unitPrice: string;
  unit: string | null; available: string | null; reorderPoint?: string | null; unitWeight?: string | number | null;
};
const PAGE = 10;

const Photo = ({ p, size }: { p: Found; size: number }) => (
  <span className="scan-photo" style={{ width: size, height: size }}>
    <PhotoOrIcon src={p.photoUrl} fallback={<ShopAvatar id={p.id} name={p.name} size={size} icon={Package} initials={productInitials(p.name)} />} />
  </span>
);

export default function BarcodePage() {
  const phone = useIsMobile();
  // На телефоне камера — сразу, как в мобилке: за этим экран и открывают. Не умеет браузер — не закрываем страницу окном.
  const [scanning, setScanning] = useState(phone && CAMERA_READS_CODES);
  const [text, setText] = useState("");
  const [scanned, setScanned] = useState<string | null>(null);
  // На телефоне строка списка — сама кнопка: нажали — товар встал карточкой наверх.
  const [picked, setPicked] = useState<Found | null>(null);
  const [labels, setLabels] = useState<Found[]>([]);
  const { fmt, currency } = useCurrency();
  const { lang } = useLang();
  const t = useTranslate();
  const { user } = useAuth();
  const navigate = useNavigate();
  const sells = user?.role !== "merchandiser";

  const typed = useDebouncedValue(text.trim());
  const search = scanned ?? typed;
  const q = trpc.product.list.useQuery({ search, pageSize: PAGE }, { enabled: search.length > 1 });
  const list = (q.data?.data ?? []) as Found[];
  // Отсканированный код — точным совпадением: поиск по подстроке нашёл бы и соседей.
  const found = picked ?? (scanned ? list.find(p => p.barcode === scanned || p.code === scanned) ?? (list.length === 1 ? list[0] : undefined) : undefined);

  const take = (code: string) => { setScanning(false); setPicked(null); setScanned(code); setText(code); };
  const pick = (p: Found) => { setPicked(p); window.scrollTo({ top: 0 }); };
  // Сканер-клавиатура печатает код и жмёт Enter; текст выделен — следующий код встанет вместо него.
  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    const code = e.currentTarget.value.trim();
    if (e.key !== "Enter" || code.length < 2) return;
    take(code); e.currentTarget.select();
  };

  const put = (p: Found) => {
    if (!user) return false;
    addToCart(user.id, asLine(p), 1);
    return true;
  };
  const order = (p: Found) => { if (put(p)) navigate("/orders/new?fromCart=1"); };
  const label = (p: Found) => setLabels(all => all.some(x => x.id === p.id) ? all : [...all, p]);
  // Тот же шаблон этикетки, что и у прихода (lib/documents.printLabels).
  const printLabels = () => printLabelSheet(labels.map(p => ({ name: p.name, code: p.code ?? "", barcode: p.barcode ?? null, price: p.unitPrice ?? "0", currency })));

  const unit = (p: Found) => unitShort(p.unit ?? undefined, lang);
  const stock = (p: Found) => {
    const left = Number(p.available ?? 0);
    if (!(left > 0)) return <em data-tone="danger">{t("нет на складе", "omborda yo'q")}</em>;
    return <em data-tone={isLowStock(left, p.reorderPoint) ? "warning" : undefined}>{t("остаток", "qoldiq")} {formatQty(left)} {unit(p)}</em>;
  };
  const queued = (p: Found) => labels.some(x => x.id === p.id);
  const labelBtn = (p: Found, wide?: boolean) => (
    <button type="button" className={wide ? "neo-btn" : "row-btn"} onClick={() => label(p)} disabled={queued(p)} title={t("Добавить этикетку", "Yorliq qo'shish")} aria-label={t("Добавить этикетку", "Yorliq qo'shish")}>
      <Printer size={wide ? 17 : 15} />{wide && <span>{queued(p) ? t("В печати", "Navbatda") : t("Этикетка", "Yorliq")}</span>}
    </button>
  );

  const hint = (icon: ReactNode, title: string, note: string) => <div className="scan-way">{icon}<p><b>{title}</b><small>{note}</small></p></div>;

  return (
    <div className="page-stack" data-testid="barcode-page">
      {scanning && <BarcodeScanner onScan={take} onClose={() => setScanning(false)} label={t("Наведите камеру на штрих-код", "Kamerani shtrix-kodga qarating")} />}

      <PageHead quiet title={t("Штрих-коды", "Shtrix-kodlar")} subtitle={t("Найти товар по коду, заказать его или напечатать этикетку", "Kod bo'yicha mahsulotni topish, buyurtma qilish yoki yorliq chop etish")} />

      <div className="scan-columns" data-labels={labels.length > 0 || undefined}>
        <div className="page-stack">
          <div className="tool-row scan-tools">
            <button type="button" onClick={() => setScanning(true)} className={scanned ? "neo-btn" : "neo-btn-primary"}>
              {scanned ? <RefreshCw size={17} /> : <ScanLine size={19} />}
              {scanned ? t("Сканировать снова", "Qayta skanerlash") : t("Сканировать камерой", "Kamera bilan skanerlash")}
            </button>
            {/* Поиск руками — когда код не читается */}
            <label className="scan-field">
              <Search size={16} />
              <input className="tool-search" value={text} data-hotkey-search="" data-testid="barcode-search" autoComplete="off" onKeyDown={onEnter}
                onChange={e => { setText(e.target.value); setScanned(null); setPicked(null); }} placeholder={t("Поиск по коду или названию…", "Kod bo'yicha qidirish…")} />
            </label>
          </div>

          {/* ── Найденный товар — как нижняя плашка сканера в мобилке ── */}
          {found && (
            <div className="section-card scan-found" data-testid="barcode-found">
              <Photo p={found} size={phone ? 84 : 104} />
              <div className="scan-found-about">
                <h2>{found.name}</h2>
                <p>{[found.code, found.barcode !== found.code && found.barcode, found.category].filter(Boolean).join(" · ")}</p>
                <strong>{fmt(found.unitPrice)}<small>/{unit(found)}</small></strong>
                {stock(found)}
              </div>
              <div className="scan-found-do">
                {sells && <button type="button" onClick={() => order(found)} data-testid="barcode-order" className="neo-btn-primary"><ShoppingCart size={17} />{t("Заказать этот товар", "Shu mahsulotni buyurtma qilish")}</button>}
                {sells && <button type="button" className="neo-btn" onClick={() => { if (put(found)) notify.success(t("Добавлено в заказ", "Buyurtmaga qo'shildi")); }}><Plus size={17} />{t("В заказ", "Buyurtmaga")}</button>}
                {labelBtn(found, true)}
              </div>
            </div>
          )}

          {search.length > 1 && (!found || picked) && (
            <div className="section-card">
              {q.isLoading ? <p className="pick-empty"><Loader2 size={16} className="animate-spin" />{t("Поиск товара…", "Mahsulot qidirilmoqda…")}</p>
                : q.isError && !q.data ? <SectionNotice kind="error" message={t("Не удалось найти товар", "Mahsulotni topib bo'lmadi")} onRetry={() => void q.refetch()} />
                : list.length === 0 || scanned ? (
                  <p className="pick-empty" data-tall><SearchX size={26} /><b>{t("Товар не найден", "Mahsulot topilmadi")}</b>{t("Проверьте код или найдите по названию", "Kodni tekshiring yoki nomi bo'yicha qidiring")}: {search}</p>
                ) : <>
                  <div className="line-list">
                    {list.map(p => {
                      const about = <>
                        <Photo p={p} size={48} />
                        <span><b>{p.name}</b><small>{[p.code, p.category].filter(Boolean).join(" · ")}</small></span>
                        <strong>{fmt(p.unitPrice)}<small>{stock(p)}</small></strong>
                      </>;
                      return phone ? <button key={p.id} type="button" className="line-row scan-row" onClick={() => pick(p)}>{about}</button> : (
                        <div key={p.id} className="line-row scan-row">
                          {about}
                          <div className="row-card-actions">
                            {sells && <button type="button" onClick={() => order(p)} className="row-btn row-btn-main" title={t("Добавить в заказ", "Buyurtma qo'shish")}><Plus size={14} />{t("Заказ", "Buyurtma")}</button>}
                            {labelBtn(p)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {(q.data?.total ?? 0) > PAGE && <p className="pick-empty" data-more>{t(`Показаны первые ${PAGE} — уточните запрос`, `Birinchi ${PAGE} tasi — so'rovni aniqlashtiring`)}</p>}
                </>}
            </div>
          )}

          {search.length < 2 && (
            <div className="section-card scan-ways">
              {hint(<KpiIcon icon={Camera} color="teal" size={40} />, t("Камерой", "Kamera bilan"), CAMERA_READS_CODES
                ? t("EAN-13, EAN-8, Code 128, Code 39, QR, UPC-A, UPC-E", "EAN-13, EAN-8, Code 128, Code 39, QR, UPC-A, UPC-E")
                : t("Работает в Chrome на телефоне Android, этот браузер так не умеет", "Android telefonidagi Chrome'da ishlaydi, bu brauzer bunday qila olmaydi"))}
              {hint(<KpiIcon icon={BarcodeIcon} color="blue" size={40} />, t("Сканером", "Skaner bilan"), t("Поставьте курсор в поиск — сканер впишет код сам", "Kursorni qidiruvga qo'ying — skaner kodni o'zi yozadi"))}
              {hint(<KpiIcon icon={Keyboard} color="purple" size={40} />, t("Руками", "Qo'lda"), t("Код, штрих-код или часть названия", "Kod, shtrix-kod yoki nomining bir qismi"))}
            </div>
          )}
        </div>

        {/* Очередь этикеток */}
        {(labels.length > 0 || !phone) && (
          <div className="section-card scan-labels" data-testid="barcode-labels">
            <div className="section-card-head">
              <div className="card-title"><KpiIcon icon={Printer} color="amber" size={40} /><div><h2>{t("Этикетки на печать", "Yorliqlar navbati")}</h2><p>{t("Наклейки 50×30 мм со штрих-кодом", "50×30 mm yorliqlar, shtrix-kod bilan")}</p></div></div>
              {labels.length > 0 && <span className="filter-badge">{labels.length}</span>}
            </div>
            {labels.length === 0
              ? <p className="pick-empty" data-tall><AlertCircle size={22} />{t("Нажмите значок принтера у товара — он встанет сюда", "Mahsulot yonidagi printer belgisini bosing — u shu yerga tushadi")}</p>
              : <>
                <div className="line-list">
                  {labels.map(p => (
                    <div key={p.id} className="line-row">
                      <span><b>{p.name}</b><small>{p.barcode || p.code}</small></span>
                      <button type="button" className="row-btn row-btn-danger" onClick={() => setLabels(all => all.filter(x => x.id !== p.id))} aria-label={`${t("Убрать", "Olib tashlash")}: ${p.name}`}><X size={16} /></button>
                    </div>
                  ))}
                </div>
                <div className="section-card-body scan-print"><button type="button" onClick={printLabels} className="neo-btn"><Printer size={16} />{t("Печать этикеток", "Yorliqlarni chop etish")}</button></div>
              </>}
          </div>
        )}
      </div>
    </div>
  );
}
