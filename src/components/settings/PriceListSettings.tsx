import { useState } from "react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useConfirm } from "@/components/ConfirmDialog";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionNotice } from "@/components/SectionNotice";
import { DecimalInput } from "@/components/ui/DecimalInput";
import { notify } from "@/lib/toast";
import { Field, FieldGroup, FieldRow, SaveBar, SetWait } from "@/components/settings/ui";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { PercentField } from "@/components/price-lists/PercentField";
import { errorText } from "@/lib/error-text";
import { plural } from "@/lib/plural";
import { formatPct } from "@/lib/format";

/**
 * Прайс-листы: свои цены для магазина, категории или объёма.
 *
 * ── Зачем появилось ─────────────────────────────────────────────────────────
 *
 * Мобильное приложение прайс-листы ЧИТАЕТ — агент видит в заказе цену,
 * назначенную его магазину. А завести их было нечем: семь ручек управления
 * (создать, переименовать, удалить, положить товар, убрать товар, привязать
 * магазин, отвязать) написаны и не вызывались ниоткуда.
 *
 * То есть возможность продавать разным магазинам по разной цене существовала
 * ровно до первого вопроса «а где их создать».
 *
 * ── Почему приоритет виден человеку ─────────────────────────────────────────
 *
 * Магазину может подойти несколько списков сразу, и цену даёт тот, у кого
 * приоритет ВЫШЕ. Прятать это число — значит оставить человека гадать, почему
 * в заказе не та цена, которую он только что вписал.
 */

const TYPE_KEYS = ["shop", "tier", "volume"] as const;
type ListType = (typeof TYPE_KEYS)[number];

export function PriceListSettings() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { confirm, dialog } = useConfirm();
  const utils = trpc.useUtils();

  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<{ name: string; type: ListType; priority: string; description: string; markupPct: string }>(
    { name: "", type: "shop", priority: "0", description: "", markupPct: "" },
  );

  const TYPE_LABEL: Record<ListType, string> = {
    shop:   t("для магазина", "do'kon uchun"),
    tier:   t("по категории", "toifa bo'yicha"),
    volume: t("за объём", "hajm uchun"),
  };

  const listQ = trpc.priceList.list.useQuery();

  const create = trpc.priceList.create.useMutation({
    // Созданный список — сразу в его страницу: следующий шаг всегда «цены и магазины».
    onSuccess: (r) => {
      notify.success(t("Прайс-лист создан", "Narx ro'yxati yaratildi"));
      utils.priceList.list.invalidate();
      setCreating(false);
      setForm({ name: "", type: "shop", priority: "0", description: "", markupPct: "" });
      navigate(`/price-lists/${r.id}`);
    },
    onError: e => notify.error(errorText(e)),
  });

  const update = trpc.priceList.update.useMutation({
    onSuccess: () => { utils.priceList.list.invalidate(); },
    onError: e => notify.error(errorText(e)),
  });

  const remove = trpc.priceList.delete.useMutation({
    onSuccess: () => {
      notify.success(t("Прайс-лист удалён", "Narx ro'yxati o'chirildi"));
      utils.priceList.list.invalidate();
    },
    onError: e => notify.error(errorText(e)),
  });

  const onDelete = async (id: number, name: string) => {
    const ok = await confirm({
      title: t("Удалить прайс-лист?", "Narx ro'yxati o'chirilsinmi?"),
      message: t(
        `«${name}»: магазины, которым он назначен, вернутся к обычной цене товара.`,
        `«${name}»: unga bog'langan do'konlar oddiy narxga qaytadi.`,
      ),
      confirmText: t("Удалить", "O'chirish"),
      danger: true,
    });
    if (ok) remove.mutate({ id });
  };

  const lists = listQ.data ?? [];

  const submit = () => {
    if (!form.name.trim()) return notify.error(t("Укажите название", "Nomini kiriting"));
    create.mutate({
      name: form.name.trim(),
      type: form.type,
      priority: Number(form.priority) || 0,
      description: form.description || undefined,
      markupPct: form.markupPct.trim() === "" || !Number.isFinite(Number(form.markupPct)) ? null : Number(form.markupPct),
    });
  };

  return (
    <div>
      {dialog}

      {creating ? (
        <FieldGroup first title={t("Новый прайс-лист", "Yangi narx ro'yxati")}>
          <FieldRow>
            <Field label={t("Название", "Nomi")}>
              <input className="neo-input" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
            </Field>
            <div className="field">
              <span>{t("Вид", "Turi")}</span>
              <PremiumSelect value={form.type} width="100%" aria-label={t("Вид", "Turi")}
                onChange={v => setForm(f => ({ ...f, type: v as ListType }))}
                options={TYPE_KEYS.map(k => ({ value: k, label: TYPE_LABEL[k] }))} />
            </div>
            <Field label={t("Приоритет", "Ustuvorlik")} hint={t("Чем больше, тем важнее", "Qancha katta, shuncha muhim")}>
              <DecimalInput className="neo-input" value={form.priority} onValueChange={v => setForm(f => ({ ...f, priority: v }))} />
            </Field>
            {/* Правило «к карточке»: −7 — все товары на 7 % дешевле карточки; строки списка — исключения поверх. */}
            <Field label={t("К цене карточки, %", "Karta narxiga, %")} hint={t("−7 — скидка, 5 — наценка; пусто — только строки", "−7 — chegirma, 5 — ustama; bo'sh — faqat qatorlar")}>
              <PercentField label={t("К цене карточки, %", "Karta narxiga, %")} value={form.markupPct} data-testid="price-list-markup"
                onValueChange={v => setForm(f => ({ ...f, markupPct: v }))} />
            </Field>
            <Field wide label={t("Описание", "Tavsif")}>
              <input className="neo-input" value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} />
            </Field>
          </FieldRow>
          <SaveBar onSave={submit} isPending={create.isPending} label={t("Создать", "Yaratish")} onCancel={() => setCreating(false)} cancelLabel={t("Отмена", "Bekor")} />
        </FieldGroup>
      ) : (
        <button type="button" className="neo-btn-primary set-btn" data-full="" onClick={() => setCreating(true)}>
          <Plus size={17} />{t("Новый прайс-лист", "Yangi narx ro'yxati")}
        </button>
      )}

      <FieldGroup title={t("Списки", "Ro'yxatlar")}>
        {listQ.isLoadingError ? (
          <SectionNotice kind="error" message={t("Не удалось загрузить прайс-листы", "Narx ro'yxatlarini yuklab bo'lmadi")} onRetry={() => listQ.refetch()} />
        ) : listQ.isLoading ? <SetWait rows={2} /> : lists.length === 0 ? (
          <SectionNotice kind="empty" message={t(
            "Прайс-листов нет — все магазины покупают по обычной цене товара",
            "Narx ro'yxatlari yo'q — barcha do'konlar oddiy narxda oladi",
          )} />
        ) : lists.map(l => (
          <div key={l.id} className="set-row" data-wide="">
            <button type="button" className="set-row-text" onClick={() => navigate(`/price-lists/${l.id}`)} data-testid={`price-list-open-${l.id}`}>
              <p><b>{l.name}</b>{!l.isActive && <span className="state-pill">{t("выключен", "o'chirilgan")}</span>}<ChevronRight size={16} /></p>
              <small>
                {TYPE_LABEL[l.type as ListType] ?? l.type}
                {l.markupPct != null && <>{" · "}<b>{formatPct(l.markupPct, { digits: 2, signed: true })}</b> {t("к карточке", "kartaga")}</>}
                {" · "}{t("приоритет", "ustuvorlik")} {l.priority}
                {" · "}{Number(l.itemCount)} {t(plural(Number(l.itemCount), "товар", "товара", "товаров"), "mahsulot")}
                {" · "}{Number(l.shopCount)} {t(plural(Number(l.shopCount), "магазин", "магазина", "магазинов"), "do'kon")}
              </small>
            </button>
            <div className="set-row-acts">
              <button type="button" className="row-btn" onClick={() => update.mutate({ id: l.id, isActive: !l.isActive })}>
                {l.isActive ? t("Выключить", "O'chirish") : t("Включить", "Yoqish")}
              </button>
              <button type="button" className="row-btn row-btn-danger" aria-label={t("Удалить", "O'chirish")} onClick={() => onDelete(l.id, l.name)}>
                <Trash2 size={17} />
              </button>
            </div>
          </div>
        ))}
      </FieldGroup>
    </div>
  );
}
