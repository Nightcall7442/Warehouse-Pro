import { useParams, useNavigate, useSearchParams } from "react-router";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useState, useEffect } from "react";
import { Camera, CheckCircle2, Circle, ClipboardList, Eye, Loader2, Save, Store, Trash2 } from "lucide-react";
import { PageHead } from "@/components/PageHead";
import { SectionCard } from "@/components/SectionCard";
import { pingNow } from "@/hooks/useLocationPing";
import { compressImage } from "@/lib/compress-image";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";

interface ChecklistItem {
  productId: number;
  productName: string;
  present: boolean;
  price?: string;
  promoNote?: string;
}

/** Снимков в отчёте не больше двадцати, и все они уходят одним запросом до 10 МБ — отсюда предел одного снимка. */
const MAX_PHOTOS = 20;
const PHOTO_CHARS = 440_000;

export default function MerchandiserVisit() {
  const { id: planId } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const shopId = Number(searchParams.get("shopId") ?? 0);
  const shopName = searchParams.get("shopName") ?? "";
  const navigate = useNavigate();
  const t = useTranslate();
  const utils = trpc.useUtils();

  const [photos, setPhotos] = useState<string[]>([]);
  const [checklist, setChecklist] = useState<ChecklistItem[]>([]);
  const [competitorNotes, setCompetitorNotes] = useState("");

  const { data: products } = trpc.product.list.useQuery(
    { page: 1, pageSize: 100 },
    { enabled: !!shopId }
  );

  const submitReport = trpc.merchandiser.submitReport.useMutation({
    onSuccess: () => {
      pingNow();
      utils.agent.getPlans.invalidate();
      notify.success(t("Отчёт отправлен!", "Hisobot yuborildi!"));
      navigate("/agent/plans");
    },
    onError: (e) => notify.error(errorText(e)),
  });

  useEffect(() => {
    const productList = (products as unknown as { data?: Array<{ id: number; name: string }> })?.data;
    if (productList && checklist.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setChecklist(productList.map(p => ({
        productId: p.id,
        productName: p.name,
        present: false,
      })));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products]);

  /*
    Снимок сжимается, как у агента: сервер берёт не больше двух мегабайт, а
    камера телефона отдаёт четыре–пять, и отчёт с фото не уходил вовсе. Сторона
    1280, а не 800: по снимку полки читают ценники. Крупнее уже хуже — подробный
    снимок не влезает в предел, и сжатие режет его сразу вдвое.
  */
  const addPhoto = async (file: File | undefined) => {
    if (!file) return;
    try {
      const shot = await compressImage(file, { maxDimension: 1280, maxChars: PHOTO_CHARS });
      setPhotos(prev => [...prev, shot]);
    } catch {
      notify.error(t("Не удалось обработать снимок", "Rasmni qayta ishlab bo'lmadi"));
    }
  };

  const toggleChecklist = (productId: number) => {
    setChecklist(prev => prev.map(item =>
      item.productId === productId ? { ...item, present: !item.present } : item
    ));
  };

  const updateChecklistPrice = (productId: number, price: string) => {
    setChecklist(prev => prev.map(item =>
      item.productId === productId ? { ...item, price } : item
    ));
  };

  const updateChecklistPromo = (productId: number, promoNote: string) => {
    setChecklist(prev => prev.map(item =>
      item.productId === productId ? { ...item, promoNote } : item
    ));
  };

  const handleSubmit = () => {
    if (!planId || !shopId) return;
    submitReport.mutate({
      planId: Number(planId),
      shopId,
      photos,
      checklist,
      competitorNotes: competitorNotes || undefined,
    });
  };

  const presentCount = checklist.filter(i => i.present).length;
  const totalItems = checklist.length;
  const completionPct = totalItems > 0 ? Math.round((presentCount / totalItems) * 100) : 0;

  const back = { label: t("Визиты", "Tashriflar"), onClick: () => navigate(-1) };

  if (!shopId) {
    return (
      <div className="empty-card">
        <Store size={36} />
        <p>{t("Магазин не выбран", "Do'kon tanlanmagan")}</p>
        <button type="button" onClick={() => navigate(-1)} className="neo-btn-primary mt-3" style={{ minHeight: 44 }}>{t("Назад", "Orqaga")}</button>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <PageHead quiet title={t("Отчёт о визите", "Tashrif hisoboti")} subtitle={shopName || undefined} back={back} />
      {shopName && <p className="detail-title md:hidden" style={{ margin: 0 }}>{shopName}</p>}

      <SectionCard icon={Camera} color="blue" title={t("Фотографии", "Rasmlar")} note={t("Полка, витрина, ценники", "Javon, vitrina, narx yorliqlari")}>
        <div className="snap-grid">
          {photos.map((photo, i) => (
            <div key={i} className="snap">
              <img src={photo} alt={t(`Снимок ${i + 1}`, `${i + 1}-rasm`)} />
              <button type="button" onClick={() => setPhotos(prev => prev.filter((_, j) => j !== i))} aria-label={t(`Удалить снимок ${i + 1}`, `${i + 1}-rasmni o'chirish`)}>
                <Trash2 size={17} />
              </button>
            </div>
          ))}
          {photos.length < MAX_PHOTOS && (
            <label className="snap snap-add">
              <input type="file" accept="image/*" capture="environment" className="hidden"
                onChange={e => { void addPhoto(e.target.files?.[0]); e.target.value = ""; }} />
              <Camera size={22} />
              {t("Снять", "Suratga olish")}
            </label>
          )}
        </div>
      </SectionCard>

      <SectionCard icon={ClipboardList} color="amber" title={t("Чек-лист товаров", "Mahsulotlar ro'yxati")}
        note={t(`На полке ${presentCount} из ${totalItems} · ${completionPct}%`, `Javonda ${presentCount}/${totalItems} · ${completionPct}%`)}>
        <div className="meter mb-2"><span style={{ width: `${completionPct}%`, background: "var(--color-primary)" }} /></div>
        {/* Без своей прокрутки: страница и так прокручивается, а вложенная
            область на телефоне ловит палец и не пускает дальше по экрану. */}
        <div>
          {checklist.map(item => (
            <div key={item.productId} className="check-row">
              <button type="button" aria-pressed={item.present} onClick={() => toggleChecklist(item.productId)}>
                {item.present ? <CheckCircle2 size={22} /> : <Circle size={22} />}
                <span>{item.productName}</span>
              </button>
              <input
                type="text"
                inputMode="decimal"
                placeholder={t("Цена", "Narxi")}
                aria-label={t(`Цена: ${item.productName}`, `Narxi: ${item.productName}`)}
                value={item.price ?? ""}
                onChange={(e) => updateChecklistPrice(item.productId, e.target.value)}
                className="neo-input"
              />
              <input
                type="text"
                placeholder={t("Акция", "Aksiya")}
                aria-label={t(`Акция: ${item.productName}`, `Aksiya: ${item.productName}`)}
                value={item.promoNote ?? ""}
                onChange={(e) => updateChecklistPromo(item.productId, e.target.value)}
                className="neo-input"
              />
            </div>
          ))}
        </div>
      </SectionCard>

      <SectionCard icon={Eye} color="teal" title={t("Конкуренты", "Raqobatchilar")}>
        <label className="field">
          <span>{t("Заметки о конкурентах", "Raqobatchilar haqida eslatmalar")}</span>
          <textarea
            value={competitorNotes}
            onChange={(e) => setCompetitorNotes(e.target.value)}
            rows={4}
            placeholder={t("Что видно на полках конкурентов...", "Raqobatchilar polkalarida nima bor...")}
            className="neo-input resize-none"
            style={{ height: "auto", minHeight: 96, paddingTop: 11 }}
          />
        </label>
      </SectionCard>

      <div className="form-end" style={{ marginTop: 0 }}>
        <button type="button" onClick={handleSubmit} disabled={submitReport.isPending} className="neo-btn-primary form-submit inline-flex items-center">
          {submitReport.isPending ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}
          {submitReport.isPending
            ? t("Отправка...", "Yuborilmoqda...")
            : t("Завершить визит", "Tashrifni yakunlash")}
        </button>
      </div>
    </div>
  );
}
