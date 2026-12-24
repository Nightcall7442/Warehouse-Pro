import { useRef, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router";
import {
  Package, Pencil, Trash2, TrendingUp, TrendingDown, ArrowUpDown, Loader2, Camera, Tag, Scale, Boxes, AlertCircle, Barcode, FileText, FileDown, CalendarClock, History,
} from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useCan } from "@/hooks/useCan";
import { useAuth } from "@/hooks/useAuth";
import { useCurrency } from "@/hooks/useCurrency";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTranslate, useLang } from "@/i18n";
import { ActionBar } from "@/components/ActionBar";
import { KpiIcon } from "@/components/KpiIcon";
import { PageHead } from "@/components/PageHead";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { useConfirm } from "@/components/ConfirmDialog";
import { deleteProductQuestion } from "@/lib/delete-product";
import { ProductEditForm } from "@/components/products/ProductEditForm";
import { ShopAvatar } from "@/components/shops/ShopAvatar";
import { productInitials } from "@/lib/shop-avatar";
import { canOperate } from "@/lib/permissions";
import { compressImage } from "@/lib/compress-image";
import { exportToExcel, formatMovementsForExport } from "@/lib/excel";
import { errorText } from "@/lib/error-text";
import { format } from "@/lib/business-time";
import { formatQty } from "@/lib/format";
import { isLowStock } from "@/lib/low-stock";
import { movementKind, movementDocument, movementNote } from "@/lib/stock-movement-text";
import { notify } from "@/lib/toast";
import { unitShort } from "@/lib/units";
import { VAT_RATE_LABEL } from "@contracts/tax-requisites";

/** Приход, расход, пересчёт: значок, цвет и знак перед числом. */
const MOVE = {
  in:         { icon: TrendingUp,   tone: "success", sign: "+" },
  out:        { icon: TrendingDown, tone: "danger",  sign: "−" },
  adjustment: { icon: ArrowUpDown,  tone: "warning", sign: "±" },
} as const;

export default function ProductDetail() {
  const { id } = useParams<{ id: string }>();
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const tr = useTranslate();
  const { lang } = useLang();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Назад — к той же странице списка с тем же поиском, а не к его началу.
  const backToList = () => {
    const search = searchParams.get("search") || "", category = searchParams.get("category") || "";
    navigate(`/products?page=${searchParams.get("fromPage") || "1"}${search ? `&search=${encodeURIComponent(search)}` : ""}${category ? `&category=${encodeURIComponent(category)}` : ""}`);
  };
  const { confirm, dialog } = useConfirm();
  /*
    Правка, удаление и фото — operatorQuery. Страницу открывают и агент с
    мерчендайзером: для них это карточка товара — цена, остаток, вес, — и
    три кнопки, которые сервер им не даст, здесь только мешают.
  */
  const { user } = useAuth();
  const can = useCan();
  const canEdit = canOperate(user?.role) && can("products.manage");

  const [editing, setEditing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const utils = trpc.useUtils();

  const { data: product, isLoading, isLoadingError, refetch } = trpc.product.getById.useQuery({ id: Number(id) }, { enabled: !!id });
  // Список уже заведённых категорий — для подсказки в правке.
  const { data: categories } = trpc.product.categories.useQuery();

  /*
    Разрез остатка по партиям.

    Отдельным запросом, а не полем товара: он нужен только на этой карточке, а
    product.getById зовут ещё из списка и из окна заказа — тянуть туда партии
    значило бы платить за них там, где их не показывают.
  */
  const batchesQ = trpc.warehouseReports.productBatches.useQuery(
    { productId: Number(id) },
    { enabled: !!id },
  );

  const deleteProduct = trpc.product.delete.useMutation({
    onSuccess: () => {
      // Списки — устаревшими, но не перезапрашивать сейчас: открытая карточка
      // спросила бы товар, которого уже нет.
      void utils.product.invalidate(undefined, { refetchType: "none" });
      void utils.warehouse.invalidate(undefined, { refetchType: "none" });
      backToList();
      notify.success(tr("Товар удалён", "Mahsulot o'chirildi"));
    },
    onError:   (e) => notify.error(errorText(e)),
  });

  const uploadPhoto = trpc.product.uploadPhoto.useMutation({
    onSuccess: () => { void utils.product.invalidate(); notify.success(tr("Фото обновлено", "Rasm yangilandi")); },
    onError:   (e) => notify.error(errorText(e)),
  });

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { notify.error(tr("Файл слишком большой (макс. 10 МБ)", "Fayl juda katta (maks. 10 MB)")); return; }
    try {
      const compressed = await compressImage(file);
      uploadPhoto.mutate({ productId: Number(id), dataUrl: compressed });
    } catch { notify.error(tr("Ошибка обработки изображения", "Rasmni qayta ishlashda xatolik")); }
    e.target.value = "";
  };

  const handleDelete = async () => {
    const ok = await confirm(deleteProductQuestion(tr, product?.name));
    if (ok) deleteProduct.mutate({ id: Number(id) });
  };

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;
  if (isLoading) return (
    <div className="page-stack animate-pulse">
      <div style={{ height: phone ? 0 : 46 }} />
      <div className="section-card" style={{ height: 330 }} />
      <div className="section-card" style={{ height: 260 }} />
    </div>
  );
  if (!product) return <div className="text-center py-20 text-secondary">{tr("Товар не найден","Mahsulot topilmadi")}</div>;

  const stock     = product.stock;
  const movements = product.movements ?? [];
  const low       = stock && isLowStock(stock.available, product.reorderPoint);
  const batches   = batchesQ.data?.batches ?? [];
  const untracked = batchesQ.data?.untracked ?? 0;
  // Короткая подпись рядом с числом: «12 шт», а не «12 штук».
  const unit = unitShort(product.unit, lang);
  const qty = (n: number | string | null | undefined, digits?: number) => `${formatQty(n, digits)} ${unit}`;
  const tax = [product.ikpu && `${tr("ИКПУ","MXIK")} ${product.ikpu}`, product.vatRate && VAT_RATE_LABEL[product.vatRate][lang === "uz" ? "uz" : "ru"]].filter(Boolean).join(" · ");
  const move = (type: string) => MOVE[type as keyof typeof MOVE] ?? MOVE.adjustment;
  const when = (d: string | Date | null) => (d ? format(new Date(d), "dd.MM.yyyy HH:mm") : "");

  return (
    <div className="page-stack">
      {dialog}
      <PageHead quiet title={product.name} subtitle={product.code} back={{ label: tr("Товары","Mahsulotlar"), onClick: backToList }}
        actions={canEdit && <ActionBar actions={[
          { icon: Pencil, label: tr("Изменить","Tahrirlash"), onClick: () => setEditing(v => !v), pressed: editing },
          { icon: Trash2, label: tr("Удалить","O'chirish"), onClick: handleDelete, danger: true, busy: deleteProduct.isPending },
        ]} />} />

      {editing && canEdit && <ProductEditForm product={product} categories={(categories ?? []).map(c => String(c))} onDone={() => setEditing(false)} />}

      <section className="section-card product-hero">
        {/* Фотография — крупно: 288 точек на большом экране, во всю ширину
            карточки на телефоне. Здесь её и разглядывают — по ней оператор
            сверяет, что завёл тот товар, а не соседний с похожим названием;
            плашка в 96, как в списке, для этого слишком мала (владелец:
            «очень маленький, сделай очень большой»). Без фото — та же
            цветная заглушка по номеру, с инициалами. */}
        <div className="product-hero-photo w-full sm:w-72" data-edit={canEdit || undefined} onClick={canEdit ? () => fileRef.current?.click() : undefined}>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onClick={e => e.stopPropagation()} onChange={handlePhotoUpload} />
          <div className="w-full aspect-square overflow-hidden flex items-center justify-center"
            style={{ borderRadius: "26px", boxShadow: "var(--shadow-sm)", background: "var(--color-surface-light)" }}>
            {uploadPhoto.isPending
              ? <Loader2 size={40} className="animate-spin" style={{ color: "var(--color-primary-text)" }} />
              : <PhotoOrIcon src={product.photoUrl} alt={product.name} className="w-full h-full object-cover"
                  fallback={<ShopAvatar id={product.id} name={product.name} size={288} icon={Package} initials={productInitials(product.name)} />} />}
          </div>
          {/* Кнопка, а не подсказка при наведении: на телефоне наводить нечем. */}
          {canEdit && <button type="button" className="photo-change"><Camera size={15} />{product.photoUrl ? tr("Заменить фото","Rasmni almashtirish") : tr("Добавить фото","Rasm qo'shish")}</button>}
        </div>

        <div className="product-hero-main">
          {/* Имя раздела на телефоне пишет шапка приложения, а длинное имя товара в неё не помещается. */}
          {phone && <h1>{product.name}</h1>}
          {phone && product.code && <p>{product.code}</p>}
          <b>{fmt(product.unitPrice, { decimals: 2 })}<small>/ {unit}</small></b>
          {Number(product.costPrice) > 0 && <p>{tr("Себестоимость","Tannarx")} {fmt(product.costPrice, { decimals: 2 })}</p>}
        </div>

        {/* Сведения строчкой со значками, как адрес и телефон у точки — не плашками: плашка обещает статус, а это справка. */}
        <ul className="shop-hero-facts product-hero-facts">
          {product.category && <li><Tag size={15} />{product.category}</li>}
          {product.barcode && <li><Barcode size={15} /><span>{product.barcode}</span></li>}
          {product.packSize != null && Number(product.packSize) > 0 && (
            <li data-testid="product-pack"><Boxes size={15} />1 {product.packLabel || tr("упаковка","qadoq")} = {qty(product.packSize)}</li>
          )}
          {Number(product.unitWeight) > 0 && <li><Scale size={15} />1 {unit} = {formatQty(product.unitWeight)} {tr("кг","kg")}</li>}
          {tax && <li data-testid="product-tax"><FileText size={15} />{tax}</li>}
          {product.description && <li data-text="">{product.description}</li>}
        </ul>

        {/* Остаток — своим блоком, как «Текущий долг» у магазина: это то, ради
            чего карточку открывают, и тонуть среди сведений ему незачем. */}
        {stock && (
          <div className="shop-hero-debt product-hero-stock">
            <p style={low ? { color: "var(--color-danger-text)" } : undefined}>{tr("Свободный остаток","Bo'sh qoldiq")}</p>
            <b data-tone={low ? "danger" : undefined}>{formatQty(stock.available)}<small>{unit}</small></b>
            {low && (
              <p className="stock-low"><AlertCircle size={15} />
                {Number(stock.available) < Number(product.reorderPoint) ? tr("Ниже точки дозаказа","Qayta buyurtma nuqtasidan past") : tr("Пора дозаказывать","Qayta buyurtma vaqti")} ({qty(product.reorderPoint, 0)})
              </p>
            )}
            <div className="sums">
              <p><span>{tr("Резерв","Zaxira")}</span><b>{qty(stock.reserved)}</b></p>
              <p><span>{tr("Всего","Jami")}</span><b>{qty(stock.currentStock)}</b></p>
              {Number(product.unitWeight) > 0 && (
                <p><span>{tr("Вес на складе","Ombordagi vazn")}</span><b>{formatQty(Number(stock.currentStock) * Number(product.unitWeight))} {tr("кг","kg")}</b></p>
              )}
            </div>
          </div>
        )}
      </section>

      <div className="product-columns">
        {/*
          Из чего сложился остаток.

          Общее число не говорит о риске ничего: «на складе 240» может значить
          и «лежит полгода», и «90 сгорает через неделю». Разрез по партиям
          показывается ровно в том порядке, в котором списывает FEFO, — человек
          видит, что уйдёт первым, так же, как это решит система.

          Строк нет — блока нет: у бытовой химии и посуды срока не бывает
          вовсе, и пустая таблица «партий нет» на её карточке — шум.
        */}
        {batches.length > 0 && (
          <section className="section-card" data-side="">
            <div className="section-card-head">
              <div className="card-title"><KpiIcon icon={CalendarClock} color="orange" size={38} iconSize={18} />
                <div><h2>{tr("Партии и сроки","Partiya va muddat")}</h2>
                  {/* Остаток без партии показывается, а не прячется: спрятать разницу значило бы показать меньше, чем лежит на полке. */}
                  <p>{untracked > 0 ? `${tr("Без партии","Partiyasiz")}: ${qty(untracked)}` : tr("Верхняя уйдёт первой","Yuqoridagisi birinchi ketadi")}</p>
                </div>
              </div>
            </div>
            <div className="line-list">
              {batches.map(b => {
                const days = b.daysLeft;
                const left = days == null ? tr("бессрочно","muddatsiz")
                  : days < 0 ? tr(`просрочено ${-days} дн.`, `${-days} kun o'tgan`)
                  : tr(`${days} дн.`, `${days} kun`);
                return (
                  <div key={b.batchId} className="line-row">
                    <span>
                      <b>{b.batchNumber ?? tr("Без номера","Raqamsiz")}</b>
                      <small data-tone={days == null || days > 7 ? undefined : days < 0 ? "danger" : "warning"}>
                        {/* Срок приходит датой, а не строкой: обрезка до десяти знаков печатала «до Mon Dec 28». */}
                        {[b.expiresAt && `${tr("до","gacha")} ${format(new Date(b.expiresAt), "dd.MM.yyyy")}`, left].filter(Boolean).join(" · ")}
                      </small>
                    </span>
                    <strong>{qty(b.quantity)}</strong>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section className="section-card">
          <div className="section-card-head">
            <div className="card-title"><KpiIcon icon={History} color="blue" size={38} iconSize={18} /><h2>{tr("История движений","Harakatlar tarixi")}</h2></div>
            {movements.length > 0 && (
              // Имя товара уходит ЗАГОЛОВКОМ файла, а не колонкой: история одного
              // товара, и повторять его название в каждой строке незачем.
              <button type="button" className="tool-btn tool-btn-wide"
                onClick={() => exportToExcel(formatMovementsForExport(movements, lang), `movements-${product.name}`, undefined, tr(`История движений: ${product.name}`, `Harakatlar tarixi: ${product.name}`), { sum: [] })}>
                <FileDown size={16} />Excel
              </button>
            )}
          </div>
          {movements.length === 0 ? (
            <p className="line-empty">{tr("Движений пока нет","Hozircha harakatlar yo'q")}</p>
          ) : phone ? (
            /* Телефон: пять колонок в 390 точек не влезают — движение строкой, число справа. */
            <div className="line-list">
              {movements.map(m => {
                const { icon: Icon, tone, sign } = move(m.type), kind = movementKind(m.type, lang);
                // Прочерк нужен таблице, чтобы клетка не зияла; строке он ни к чему.
                const [doc, note] = [movementDocument(m.referenceType, m.referenceNumber, lang), movementNote(m.notes, lang)].map(x => (x === "—" ? "" : x));
                return (
                  <div key={m.id} className="line-row">
                    <Icon size={17} style={{ color: `var(--color-${tone}-text)` }} />
                    <span>
                      <b>{doc || kind}</b>
                      <small>{[doc && kind, when(m.createdAt)].filter(Boolean).join(" · ")}</small>
                      {note && <small>{note}</small>}
                    </span>
                    <strong style={{ color: `var(--color-${tone}-text)` }}>{sign}{qty(m.quantity)}</strong>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="product-moves">
              <table className="orders-table" data-static="">
                <thead><tr>
                  <th>{tr("Дата","Sana")}</th><th>{tr("Тип","Turi")}</th><th className="cell-num">{tr("Кол-во","Miqdor")}</th><th>{tr("Документ","Hujjat")}</th><th>{tr("Заметки","Izoh")}</th>
                </tr></thead>
                <tbody>
                  {movements.map(m => {
                    const { icon: Icon, tone, sign } = move(m.type);
                    return (
                      <tr key={m.id}>
                        <td className="cell-day">{when(m.createdAt)}</td>
                        <td><span className="move-kind" style={{ color: `var(--color-${tone}-text)` }}><Icon size={15} />{movementKind(m.type, lang)}</span></td>
                        <td className="cell-num"><b style={{ color: `var(--color-${tone}-text)` }}>{sign}{qty(m.quantity)}</b></td>
                        <td>{movementDocument(m.referenceType, m.referenceNumber, lang)}</td>
                        <td>{movementNote(m.notes, lang)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
