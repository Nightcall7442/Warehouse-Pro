import { useState } from "react";
import { Loader2, Minus, PackagePlus, PhoneCall, Plus } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { LEGACY_EXTRA_PRICES_UZS as EXTRA_PRICES_UZS } from "@contracts/pricing";
import { errorText } from "@/lib/error-text";

/**
 * Докупить места или позиции сверх тарифа.
 *
 * ── С 05.10.2026 — только прежним тарифам ───────────────────────────────────
 *
 * У «Стандарта» и пробного пределов нет, докупать нечего: экран показывает
 * карточку только Basic / Pro / Exclusive, пока они действуют
 * (GRANDFATHER_UNTIL), и сервер отвечает отказом остальным.
 *
 * ── Чего не хватало ─────────────────────────────────────────────────────────
 *
 * Возможность была со всех сторон, кроме той, где стоит человек: лендинг
 * называл цену надбавки, отказ при упоре в предел советовал «докупите
 * позиции», подписка показывала уже докупленное и брала за него деньги, а
 * суперадмин умел надбавку выставить. И только сам директор попросить не мог
 * ничем: он упирался в предел, читал «докупите», открывал «Подписку» — и не
 * находил там ничего.
 *
 * ── Почему заявка, а не кнопка «оплатить» ───────────────────────────────────
 *
 * Оплата к продукту не подключена: переход на старший тариф здесь тоже
 * оформляется заявкой и звонком. Выдать места сразу значило бы отдать их
 * бесплатно.
 *
 * ── Почему цена показана, но не отправляется ────────────────────────────────
 *
 * Показать её обязательно — иначе человек нажимает, не зная суммы. А считает
 * её заново сервер, из того же источника: иначе в заявке стояла бы сумма,
 * которую назвал браузер, а не та, по которой выставят счёт.
 */
export function ExtraLimitsCard({ t }: { t: (ru: string, uz: string) => string }) {
  const utils = trpc.useUtils();
  const [users, setUsers] = useState(0);
  const [products, setProducts] = useState(0);

  const request = trpc.billing.requestExtra.useMutation({
    onSuccess: (r) => {
      notify.success(r.message);
      setUsers(0);
      setProducts(0);
      // Надбавку выставляет человек, и сразу она не появится. Но состояние
      // подписки обновить стоит: вдруг оператор уже отработал прошлую заявку.
      utils.billing.status.invalidate();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const priceMonthly = users * EXTRA_PRICES_UZS.user + products * EXTRA_PRICES_UZS.product;
  const nothingAsked = users === 0 && products === 0;

  const stepper = (label: string, unitPrice: number, value: number, set: (v: number) => void) => (
    <div className="bill-step">
      <p><b>{label}</b><small>{unitPrice.toLocaleString("ru")} {t("сум в месяц за каждое", "so'm oyiga, har biri")}</small></p>
      <div className="stepper">
        <button type="button" aria-label={t(`Убавить: ${label}`, `Kamaytirish: ${label}`)} disabled={value === 0 || request.isPending} onClick={() => set(Math.max(0, value - 5))}><Minus size={16} /></button>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={1000}
          value={value}
          aria-label={label}
          onChange={e => {
            // Потолок тот же, что на сервере: тысяча. Он не про щедрость, а
            // про промах по клавиатуре.
            const n = Math.floor(Number(e.target.value));
            set(Number.isFinite(n) ? Math.min(1000, Math.max(0, n)) : 0);
          }}
        />
        <button type="button" aria-label={t(`Прибавить: ${label}`, `Qo'shish: ${label}`)} disabled={value >= 1000 || request.isPending} onClick={() => set(Math.min(1000, value + 5))}><Plus size={16} /></button>
      </div>
    </div>
  );

  return (
    <section className="section-card bill-half">
      <div className="section-card-head">
        <div className="card-title">
          <KpiIcon icon={PackagePlus} color="orange" size={42} iconSize={20} />
          <div>
            <h2>{t("Докупить сверх тарифа", "Tarifdan ortiq sotib olish")}</h2>
            <p>{t("Не хватает мест или позиций — добавьте, не меняя тариф", "Joy yoki mahsulot yetmayapti — tarifni o'zgartirmasdan qo'shing")}</p>
          </div>
        </div>
      </div>
      <div className="section-card-body">
        {stepper(t("Места сотрудников", "Xodim joylari"), EXTRA_PRICES_UZS.user, users, setUsers)}
        {stepper(t("Позиции каталога", "Katalog mahsulotlari"), EXTRA_PRICES_UZS.product, products, setProducts)}
        <div className="bill-ask">
          <p><small>{t("Доплата к тарифу", "Tarifga qo'shimcha")}</small><b>{priceMonthly.toLocaleString("ru")} {t("сум в месяц", "so'm oyiga")}</b></p>
          <button type="button" className="neo-btn" disabled={nothingAsked || request.isPending} onClick={() => request.mutate({ users, products })}>
            {request.isPending ? <Loader2 size={16} className="animate-spin" /> : <PhoneCall size={16} />}
            {t("Отправить заявку", "Ariza yuborish")}
          </button>
        </div>
        <p className="bill-hint">
          {t(
            "Оплата пока принимается вручную: оператор перезвонит и включит надбавку. Она действует, пока вы на прежнем тарифе: на «Стандарте» пределов нет, и докупать ничего не нужно.",
            "To'lov hozircha qo'lda qabul qilinadi: operator qo'ng'iroq qilib qo'shimchani yoqadi. U avvalgi tarifda qolar ekansiz amal qiladi: «Standart»da cheklov yo'q va qo'shimcha hech narsa sotib olish shart emas.",
          )}
        </p>
      </div>
    </section>
  );
}
