import { useState, type FormEvent } from "react";
import { Loader2, Pencil, Tag, Trash2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { plural } from "@/lib/plural";
import { useConfirm } from "@/components/ConfirmDialog";
import { KpiIcon } from "@/components/KpiIcon";
import { SectionNotice } from "@/components/SectionNotice";
import { AppModal } from "@/components/ui/AppModal";
import { normalizeCategory, sameCategory } from "@contracts/category";
import { PRODUCT_TEXT_MAX } from "@contracts/product-text";

/**
 * Категории: переименовать, объединить, убрать.
 *
 * Рядом с именем — сколько в ней товаров: когда стоят «Напитки» и «Напитки
 * б/а», первый вопрос — какая настоящая, и без числа на него не ответить.
 *
 * После переименования окно показывало старое имя: обновлялись список товаров
 * и список для выбора, а сам этот список — нет. Имя сохранялось только по
 * Enter, и про это нигде не было сказано; Escape в поле закрывал всё окно.
 */
export function CategoryManager({ onClose, onChanged }: {
  onClose: () => void;
  /** Категория сменила имя (или её больше нет — null): отбор по ней на странице устарел. */
  onChanged?: (from: string, to: string | null) => void;
}) {
  const t = useTranslate();
  const utils = trpc.useUtils();
  const { confirm, dialog } = useConfirm();
  const list = trpc.product.categoryStats.useQuery();
  const categories = list.data ?? [];
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const typed = normalizeCategory(name);

  const count = (n: number) => t(`${n} ${plural(n, "товар", "товара", "товаров")}`, `${n} ta mahsulot`);
  const refresh = () => { void utils.product.invalidate(); };
  const onError = (e: unknown) => { notify.error(errorText(e)); };

  const rename = trpc.product.renameCategory.useMutation({
    onSuccess: (r, { from }) => {
      refresh();
      setEditing(null);
      onChanged?.(from, r.category);
      notify.success(t(`Категория «${r.category}»: ${count(r.products)}`, `«${r.category}» kategoriyasi: ${count(r.products)}`));
    },
    onError,
  });
  const remove = trpc.product.deleteCategory.useMutation({
    onSuccess: (r, { category }) => {
      refresh();
      onChanged?.(category, null);
      notify.success(t(`Категория «${category}» удалена. Без категории: ${count(r.products)}`, `«${category}» kategoriyasi o'chirildi. Kategoriyasiz: ${count(r.products)}`));
    },
    onError,
  });
  const busy = rename.isPending || remove.isPending;

  const save = async (e: FormEvent, from: { name: string; productCount: number }) => {
    e.preventDefault();
    if (!typed || typed === from.name) { setEditing(null); return; }
    /*
      Имя другой категории — это объединение. За ним сюда и приходят, но молча
      его делать нельзя: товары уйдут в чужую категорию, и разделить их обратно
      можно только по одному.
    */
    const into = categories.find(c => c.name !== from.name && sameCategory(c.name, typed));
    if (into && !await confirm({
      title: t("Объединить категории?", "Kategoriyalar birlashtirilsinmi?"),
      message: t(
        `«${into.name}» уже есть, в ней ${count(into.productCount)}. Туда же перейдёт всё из «${from.name}»: ${count(from.productCount)}. Разделить их обратно можно только по одному товару.`,
        `«${into.name}» allaqachon bor, unda ${count(into.productCount)}. «${from.name}» dagi hammasi ham o'sha yerga o'tadi: ${count(from.productCount)}. Qayta ajratish faqat bittalab mumkin.`,
      ),
      confirmText: t("Объединить", "Birlashtirish"),
    })) return;
    rename.mutate({ from: from.name, to: typed });
  };

  const askRemove = async (c: { name: string; productCount: number }) => {
    if (await confirm({
      title: t(`Удалить категорию «${c.name}»?`, `«${c.name}» kategoriyasi o'chirilsinmi?`),
      message: t(`Товары останутся в каталоге, но без категории: ${count(c.productCount)}.`, `Mahsulotlar katalogda qoladi, lekin kategoriyasiz: ${count(c.productCount)}.`),
      confirmText: t("Удалить", "O'chirish"), danger: true,
    })) remove.mutate({ category: c.name });
  };

  return (
    <AppModal open onClose={onClose} maxWidth={560} dirty={editing !== null && typed !== editing} title={t("Категории", "Kategoriyalar")}
      subtitle={t("Новая появляется сама, когда её пишут в карточке товара", "Yangisi mahsulot kartasida yozilganda o'zi paydo bo'ladi")}>
      {list.isLoadingError ? <SectionNotice kind="error" message={errorText(list.error)} onRetry={() => void list.refetch()} />
        : list.isLoading ? <div className="rows-wait" aria-busy><i /><i /><i /><i /></div>
        : categories.length === 0 ? (
          <p className="pick-empty" data-tall="">
            <Tag size={26} aria-hidden />
            <b>{t("Категорий пока нет", "Hozircha kategoriya yo'q")}</b>
            {t("Впишите категорию в карточку товара — она появится здесь.", "Mahsulot kartasiga kategoriya yozing — u shu yerda paydo bo'ladi.")}
          </p>
        ) : (
          <div className="count-list" data-testid="category-list">
            {categories.map(c => editing === c.name ? (
              <form key={c.name} className="line-row cat-edit" onSubmit={e => void save(e, c)}>
                <input className="neo-input" autoFocus value={name} maxLength={PRODUCT_TEXT_MAX.category} onChange={e => setName(e.target.value)}
                  onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setEditing(null); } }}
                  aria-label={t(`Новое название для «${c.name}»`, `«${c.name}» uchun yangi nom`)} />
                <button type="button" className="row-btn" onClick={() => setEditing(null)}>{t("Отмена", "Bekor qilish")}</button>
                <button type="submit" className="row-btn row-btn-main" disabled={busy || !typed}>{rename.isPending && <Loader2 size={15} className="animate-spin" />}{t("Сохранить", "Saqlash")}</button>
              </form>
            ) : (
              <div key={c.name} className="line-row terr-row">
                <KpiIcon icon={Tag} color="amber" size={34} iconSize={16} />
                <span><b>{c.name}</b><small>{count(c.productCount)}</small></span>
                <button type="button" className="sheet-remove" disabled={busy} onClick={() => { setEditing(c.name); setName(c.name); }} aria-label={t(`Переименовать «${c.name}»`, `«${c.name}» nomini o'zgartirish`)}><Pencil size={17} /></button>
                <button type="button" className="sheet-remove" disabled={busy} onClick={() => void askRemove(c)} aria-label={t(`Удалить «${c.name}»`, `«${c.name}» ni o'chirish`)}><Trash2 size={17} /></button>
              </div>
            ))}
          </div>
        )}
      {dialog}
    </AppModal>
  );
}
