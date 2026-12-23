import type { ReactNode } from "react";
import { Check, CheckCircle2, FileText, Loader2, PauseCircle, RotateCcw, Truck, XCircle } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";
import { useLang } from "@/i18n";
import { orderStatusWord } from "./tones";

/*
  Путь заказа — PipelineBanner мобилки v8 (Warehouse-Pro-Mobile,
  src/components/order/OrderInfo.tsx): где заказ сейчас на пути «новый → в
  работе → отгружен → доставлен». Ждущий офиса и отменённый — без пути: у них
  нет места на нём, и честнее сказать об этом прямо.

  Состояние, дата и способ оплаты стояли на телефоне тремя строками над
  кнопками, а плашка пути — ещё ниже, со словами в два ряда. Теперь это одна
  карточка, шаги — четыре равные доли.
*/
const STEP: Record<string, number> = { new: 0, processing: 1, shipped: 2, delivered: 3 };
const ICON: Record<string, [LucideIcon, KpiColor]> = {
  new: [FileText, "blue"], processing: [Loader2, "amber"], shipped: [Truck, "indigo"], delivered: [CheckCircle2, "green"],
  pending: [PauseCircle, "amber"], cancelled: [XCircle, "red"], returned: [RotateCcw, "red"],
};

/*
  Причину задержки карточка не пишет: её строкой ниже показывает блок
  order-hold-reason страницы заказа, с подсказкой директору.
*/
export function OrderPipeline({ status, control, note, side }: {
  status: string;
  /** Список состояний вместо слова — тому, кто может их менять. */
  control?: ReactNode;
  note?: ReactNode;
  /** Справа: способ оплаты. */
  side?: ReactNode;
}) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const [icon, color] = ICON[status] ?? ICON.new;
  const step = STEP[status];
  const steps = [t("Новый", "Yangi"), t("В работе", "Jarayonda"), t("Отгружен", "Yuklandi"), t("Доставлен", "Yetkazildi")];
  const about: Record<string, string> = {
    pending: t("Офис проверит заказ и подтвердит или отклонит. До этого срок доставки не обещайте.", "Ofis buyurtmani tekshirib tasdiqlaydi yoki rad etadi. Ungacha yetkazish muddatini va'da qilmang."),
    cancelled: t("Этот заказ отменён и не обрабатывается.", "Bu buyurtma bekor qilingan va bajarilmaydi."),
    returned: t("Товар вернулся на склад.", "Tovar omborga qaytdi."),
  };

  return (
    <section className="section-card order-path" data-testid="order-pipeline">
      <div className="order-path-head">
        <KpiIcon icon={icon} color={color} size={46} />
        <div>
          {control || <b>{orderStatusWord(status, lang)}</b>}
          {note && <small>{note}</small>}
        </div>
        {side}
      </div>
      {step === undefined ? about[status] && <p>{about[status]}</p> : (
        <ol>
          {steps.map((label, i) => (
            <li key={label} data-on={i <= step || undefined} aria-current={i === step ? "step" : undefined}>
              <i aria-hidden>{i < step && <Check size={12} strokeWidth={3} />}</i>{label}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
