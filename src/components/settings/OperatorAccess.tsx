import { useMemo, useState } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { OPERATOR_CAPABILITIES, type OperatorCapability } from "@contracts/constants";
import { errorText } from "@/lib/error-text";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { SaveBar, SetWait, SwitchRow } from "./ui";

/*
  ── Права оператора ─────────────────────────────────────────────────────────

  Роли зашиты в коде и одинаковы для всех организаций: оператор везде может
  удалить заказ, править товары и принимать деньги. Организации же устроены
  по-разному — где-то оператор правая рука директора, где-то наёмный человек
  на телефоне.

  Экран отбирает, а не выдаёт: включённый переключатель значит «как обычно»,
  выключенный — «этого оператор не делает». Ничего сверх роли отсюда получить
  нельзя, поэтому лишний клик не может открыть чужие деньги.

  Один и тот же список стоит в двух местах: у директора в настройках своей
  организации и у суперадмина в карточке арендатора — когда о том же просят в
  поддержке. Отличие ровно одно: суперадмин называет организацию (tenantId),
  директор не называет ничего, его организация берётся из ключа.
*/

const LABELS: Record<OperatorCapability, { ru: string; uz: string; hintRu: string; hintUz: string }> = {
  "orders.edit": {
    ru: "Править заказы", uz: "Buyurtmalarni tahrirlash",
    hintRu: "Менять состав и суммы уже оформленного заказа.",
    hintUz: "Rasmiylashtirilgan buyurtma tarkibi va summasini o'zgartirish.",
  },
  "orders.delete": {
    ru: "Удалять заказы", uz: "Buyurtmalarni o'chirish",
    hintRu: "Удалять заказы и возвращать удалённые.",
    hintUz: "Buyurtmalarni o'chirish va tiklash.",
  },
  "payments.accept": {
    ru: "Принимать оплату", uz: "To'lov qabul qilish",
    hintRu: "Проводить платежи магазинов и закрывать заказы деньгами.",
    hintUz: "Do'kon to'lovlarini o'tkazish va buyurtmalarni pul bilan yopish.",
  },
  "products.manage": {
    ru: "Вести номенклатуру", uz: "Nomenklaturani yuritish",
    hintRu: "Заводить, править и удалять товары и категории.",
    hintUz: "Tovar va turkumlarni yaratish, tahrirlash, o'chirish.",
  },
  "prices.manage": {
    ru: "Вести прайс-листы", uz: "Narx ro'yxatlari",
    hintRu: "Создавать прайс-листы и назначать их магазинам.",
    hintUz: "Narx ro'yxatlarini yaratish va do'konlarga biriktirish.",
  },
  "warehouse.adjust": {
    ru: "Править остатки и перемещать", uz: "Qoldiqlarni tuzatish va ko'chirish",
    hintRu: "Ручная корректировка количества на складе и перемещения между складами.",
    hintUz: "Ombordagi miqdorni qo'lda tuzatish va omborlar orasida ko'chirish.",
  },
  "suppliers.manage": {
    ru: "Вести поставщиков", uz: "Yetkazib beruvchilar",
    hintRu: "Заводить поставщиков и проводить оплаты им.",
    hintUz: "Yetkazib beruvchilarni yaratish va ularga to'lash.",
  },
  "shops.delete": {
    ru: "Убирать магазины", uz: "Do'konlarni olib tashlash",
    hintRu: "Архивировать, восстанавливать и удалять магазины.",
    hintUz: "Do'konlarni arxivlash, tiklash va o'chirish.",
  },
  "commission.manage": {
    ru: "Вести вознаграждение", uz: "Mukofotni boshqarish",
    hintRu: "Ставки процента агентам и статусы начислений.",
    hintUz: "Agentlar foizi va hisoblanmalar holati.",
  },
  "import.run": {
    ru: "Загружать из файла", uz: "Fayldan yuklash",
    hintRu: "Массовый импорт товаров и магазинов из Excel.",
    hintUz: "Excel'dan tovar va do'konlarni ommaviy import qilish.",
  },
};

export function OperatorAccess({ tenantId }: { tenantId?: number }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const utils = trpc.useUtils();

  /*
    Свой арендатор или чужой — разные ручки, а не одна с необязательным id.
    Директор не может назвать чужую организацию просто потому, что ему нечего
    туда подставить.
  */
  const own = trpc.access.operatorAccess.useQuery(undefined, { enabled: !tenantId });
  const foreign = trpc.access.operatorAccessFor.useQuery(
    { tenantId: tenantId ?? 0 },
    { enabled: !!tenantId },
  );
  const query = tenantId ? foreign : own;

  const [draft, setDraft] = useState<Partial<Record<OperatorCapability, boolean>>>({});

  const saved = query.data?.capabilities;
  const value = useMemo(
    () => (cap: OperatorCapability) => draft[cap] ?? saved?.[cap] ?? true,
    [draft, saved],
  );
  const dirty = Object.keys(draft).length > 0;

  const done = (now: NonNullable<typeof query.data>, label: string) => {
    // Ответ сервера и есть новое состояние: до повторного чтения переключатели вставали по-старому.
    if (tenantId) utils.access.operatorAccessFor.setData({ tenantId }, now);
    else utils.access.operatorAccess.setData(undefined, now);
    utils.access.operatorAccess.invalidate();
    utils.access.operatorAccessFor.invalidate();
    // Кнопки у самого оператора берутся из auth.me — иначе он увидел бы
    // изменение только после перезахода.
    utils.auth.me.invalidate();
    setDraft({});
    notify.success(label);
  };
  const failed = (e: { message: string }) => notify.error(errorText(e));

  const saveOwn = trpc.access.setOperatorAccess.useMutation({
    onSuccess: now => done(now, t("Права оператора сохранены", "Operator huquqlari saqlandi")),
    onError: failed,
  });
  const saveForeign = trpc.access.setOperatorAccessFor.useMutation({
    onSuccess: now => done(now, t("Права оператора сохранены", "Operator huquqlari saqlandi")),
    onError: failed,
  });
  const pending = saveOwn.isPending || saveForeign.isPending;

  const save = () => {
    const capabilities = Object.fromEntries(
      OPERATOR_CAPABILITIES.map(cap => [cap, value(cap)]),
    ) as Record<OperatorCapability, boolean>;
    if (tenantId) saveForeign.mutate({ tenantId, capabilities });
    else saveOwn.mutate({ capabilities });
  };

  const deniedCount = OPERATOR_CAPABILITIES.filter(cap => !value(cap)).length;

  // Уходит всё состояние целиком: с незагруженным каждый переключатель стоял «можно»,
  // и «Сохранить» возвращало оператору всё, что директор у него забрал.
  if (query.isLoadingError) return <QueryErrorFallback onRetry={() => void query.refetch()} />;
  if (!saved) return <SetWait rows={6} />;

  return (
    <div>
      <div className="notice" data-tone={deniedCount > 0 ? "warning" : undefined}>
        {deniedCount > 0 ? <ShieldOff size={18} /> : <ShieldCheck size={18} />}
        <p>
          {deniedCount > 0
            ? t(`Оператору закрыто действий: ${deniedCount}. Остальное — как обычно.`,
                 `Operatorga ${deniedCount} ta amal yopilgan. Qolgani odatdagidek.`)
            : t("Оператор может всё, что положено роли. Выключите то, чего он делать не должен.",
                 "Operator rolga tegishli hamma narsani qila oladi. Kerak bo'lmaganini o'chiring.")}
        </p>
      </div>

      <div className="set-switches">
        {OPERATOR_CAPABILITIES.map(cap => (
          <SwitchRow key={cap} checked={value(cap)} disabled={pending} onChange={v => setDraft(prev => ({ ...prev, [cap]: v }))}
            label={lang === "uz" ? LABELS[cap].uz : LABELS[cap].ru} hint={lang === "uz" ? LABELS[cap].hintUz : LABELS[cap].hintRu} />
        ))}
      </div>

      <SaveBar onSave={save} isPending={pending} disabled={!dirty} label={t("Сохранить", "Saqlash")}
        hint={t("Запрет действует и на сервере: скрытая кнопка — не единственная защита.",
                "Taqiq serverda ham amal qiladi: yashirilgan tugma yagona himoya emas.")} />
    </div>
  );
}
