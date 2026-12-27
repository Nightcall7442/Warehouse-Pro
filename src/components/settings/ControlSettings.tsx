import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { KpiIcon } from "@/components/KpiIcon";
import { FieldGroup, SetRow, SwitchRow } from "./ui";
import { QrCode, Gauge } from "lucide-react";
import { errorText } from "@/lib/error-text";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";

/*
  Контроль — один тумблер.

  Что включается: слово магазина под чеком (по QR — «получил» / «не сходится»)
  и рабочее место «Контроль» с индексом риска по сотруднику. Нет только на
  прежнем «Базовом» (planHasProTools) — там виден тумблер и подсказка.
*/
export function ControlSettings() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const utils = trpc.useUtils();
  const status = trpc.control.status.useQuery();
  const setEnabled = trpc.control.setEnabled.useMutation({ onSuccess: (_, v) => { utils.control.status.invalidate(); notify.success(v.enabled ? t("Контроль включён", "Nazorat yoqildi") : t("Контроль выключен", "Nazorat o'chirildi")); }, onError: e => notify.error(errorText(e)) });
  const enabled = status.data?.enabled ?? false;
  const planAllows = status.data?.planAllows ?? true;
  const rows = [
    { Icon: QrCode, color: "teal" as const, title: t("Слово магазина", "Do'kon so'zi"), text: t("Под чеком по QR магазин сам говорит «получил» или «не сходится» — и пишет, что именно. Кнопки есть только на странице по ссылке, не в приложении сотрудника. Спор уходит директору в Telegram сразу.", "Chekdagi QR orqali do'kon o'zi «oldim» yoki «to'g'ri kelmaydi» deydi — va nimaligini yozadi. Tugmalar faqat havola sahifasida, xodim ilovasida emas. Nizo darhol direktorga Telegramga ketadi.") },
    { Icon: Gauge, color: "coral" as const, title: t("Индекс риска", "Xavf indeksi"), text: t("По каждому полевому сотруднику — баллы за то, что уже лежит в учёте: недостачи и долг, наличные дольше суток и сверх лимита, безнал без выписки, спорные и неподтверждённые доставки, возвраты, заказы, переигранные после доставки, скидки, подозрительные визиты. Каждый балл объясним одной строкой.", "Har bir dala xodimi bo'yicha — hisobda allaqachon yotgan narsalar uchun ballar: kamomad va qarz, bir sutkadan ko'p va limitdan ortiq naqd, ko'chirmasiz naqdsiz, nizoli va tasdiqlanmagan yetkazishlar, qaytarishlar, yetkazishdan keyin o'zgartirilgan buyurtmalar, chegirmalar, shubhali tashriflar. Har bir ball bir qator bilan tushuntiriladi.") },
  ];
  // «Выключено» при сбое — неправда: контроль мог быть включён.
  if (status.isLoadingError) return <QueryErrorFallback onRetry={() => void status.refetch()} />;
  return (
    <div>
      <FieldGroup first note={t("Всё, что знает система о доставке, записал сотрудник. Контроль добавляет вторую сторону — магазин — и складывает сигналы в один индекс: куда смотреть сначала.",
                                "Yetkazish haqida tizim bilgan hamma narsani xodim yozgan. Nazorat ikkinchi tomonni — do'konni — qo'shadi va signallarni bitta indeksga yig'adi: avval qayerga qarash.")}>
        <SwitchRow data-testid="control-enabled" label={t("Включить контроль", "Nazoratni yoqish")} checked={enabled}
          disabled={!planAllows || !status.data || setEnabled.isPending} onChange={on => setEnabled.mutate({ enabled: on })}
          note={planAllows ? undefined : t("Доступно на тарифах Стандарт, Pro и Exclusive", "Standart, Pro va Exclusive tariflarida")} />
      </FieldGroup>
      <FieldGroup title={t("Что включается", "Nima yoqiladi")}>
        {rows.map(r => <SetRow key={r.title} lead={<KpiIcon icon={r.Icon} color={r.color} size={42} iconSize={19} />} title={r.title} note={r.text} />)}
        <p className="set-hint">{t("Индекс — не приговор, а порядок, в котором смотреть документы.", "Indeks — hukm emas, hujjatlarni ko'rish tartibi.")}</p>
      </FieldGroup>
    </div>
  );
}
