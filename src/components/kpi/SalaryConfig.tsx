import { startOfMonth } from "date-fns";
import { Loader2, Percent, Truck, Utensils } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { bizNow, bizToday, format } from "@/lib/business-time";
import { errorText } from "@/lib/error-text";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { notify } from "@/lib/toast";
import { CommissionLedger } from "./CommissionLedger";
import { ProductRates } from "./ProductRates";
import { RateList } from "./RateList";
import type { Tr } from "./kpi-types";

/**
 * Наибольшая допустимая ставка.
 *
 * Сервер принимает до 100 (commission-router, setRate), но сто процентов
 * выручки агенту — это не ставка, а ошибка ввода. Экран держит разумную
 * границу и НАЗЫВАЕТ её: прежде он молча отбрасывал всё выше пятидесяти, и
 * человек уходил уверенным, что поставил шестьдесят.
 */
const MAX_RATE = 50;
/*
  Потолок суммы за доставку.

  Процентом курьера мерить нельзя: сумму заказа он не назначает и на неё не
  влияет, а везёт одинаково — что коробку на сто тысяч, что на миллион. Платят
  фиксированную сумму за довезённую заявку, и потолок здесь только затем, чтобы
  промах на клавиатуре («50000» вместо «5000») не ушёл на сервер молча.
*/
const MAX_DELIVERY = 1_000_000;

/** Сколько кому платить: проценты агентов, доставки и суточные курьеров, исключения по товарам, ведомость. */
export function SalaryConfig({ t }: { t: Tr }) {
  const usersQ = trpc.user.list.useQuery({ page: 1, pageSize: 100 });
  const ratesQ = trpc.commission.list.useQuery();
  const usersData = usersQ.data, commissionData = ratesQ.data;
  const utils = trpc.useContext();

  const staff = (usersData?.data ?? []) as { id: number; name: string; role: string; status: string }[];
  const active = (role: string) => staff.filter(u => u.role === role && u.status === "active");

  const setRateMutation = trpc.commission.setRate.useMutation({
    onSuccess: () => { utils.commission.list.invalidate(); notify.success(t("Ставка сохранена", "Stavka saqlandi")); },
    onError: (e) => notify.error(errorText(e)),
  });

  const calcMutation = trpc.commission.calculate.useMutation({
    onSuccess: () => { utils.commission.list.invalidate(); notify.success(t("Комиссия рассчитана", "Komissiya hisoblandi")); },
    onError: (e) => notify.error(errorText(e)),
  });

  /** Что лежит на сервере для этого человека. */
  const rowOf = (userId: number) =>
    (commissionData ?? []).find((c: { userId: number }) => c.userId === userId);

  const savedCommission = (id: number) => Math.round(Number(rowOf(id)?.commissionRate ?? 0) * 10) / 10;
  const savedDelivery = (id: number) => Math.round(Number(rowOf(id)?.deliveryRate ?? 0));
  /*
    Чем платят курьеру. Строки может не быть вовсе — тогда «за штуку», как
    считалось до появления выбора: то же умолчание, что и на сервере.
  */
  const savedMode = (id: number) => rowOf(id)?.courierPayMode === "percent" ? "percent" : "per_delivery";
  const savedMeal = (id: number) => Math.round(Number(rowOf(id)?.mealAllowance ?? 0));
  const savedTravel = (id: number) => Math.round(Number(rowOf(id)?.travelAllowance ?? 0));

  /*
    Уходит только то, что поменяли, — остального ручка не трогает.

    Раньше рядом с новым числом уезжали соседние — такими, какими их знал экран.
    Поправили ставку за доставку и сразу обед — второе сохранение уходило раньше,
    чем возвращался свежий список, и клало прежнюю ставку поверх новой; а не
    загрузись список вовсе, обед обнулил бы курьеру оплату за доставку.
  */
  const saveCommission = (id: number, value: number) =>
    setRateMutation.mutate({ userId: id, commissionRate: value });
  const saveDelivery = (id: number, value: number) =>
    setRateMutation.mutate({ userId: id, deliveryRate: value });

  /*
    Процент курьеру лежит в том же поле, что и агентский: это тот же процент,
    только от другой суммы — у агента от оформленного, у курьера от довезённого.
    Ставку за штуку при этом не трогаем: человека могут вернуть обратно, и
    прежнее число не должно пропасть.
  */
  const saveCourierPercent = (id: number, value: number) =>
    setRateMutation.mutate({ userId: id, commissionRate: value });
  const saveMeal = (id: number, value: number) =>
    setRateMutation.mutate({ userId: id, mealAllowance: value });
  const saveTravel = (id: number, value: number) =>
    setRateMutation.mutate({ userId: id, travelAllowance: value });

  const saveCourierMode = (id: number, mode: string) =>
    setRateMutation.mutate({ userId: id, courierPayMode: mode === "percent" ? "percent" : "per_delivery" });

  const handleCalc = () => {
    // Месяц по Ташкенту. Здесь стояла местная полночь первого числа через
    // toISOString — в Ташкенте это 19:00 последнего дня прошлого месяца, и
    // расчёт за октябрь начинался тридцатым сентября.
    const periodStart = format(startOfMonth(bizNow()), "yyyy-MM-dd");
    const periodEnd = bizToday();
    calcMutation.mutate({ periodType: "monthly", periodStart, periodEnd });
  };

  // Ставки не пришли — поля стояли бы с нулями: ноль у человека, которому платят, — неправда.
  const failed = [usersQ, ratesQ].filter(q => q.isLoadingError);
  if (failed.length > 0) return <QueryErrorFallback onRetry={() => failed.forEach(q => void q.refetch())} />;
  if (!usersData || !commissionData) return <Loader2 size={22} className="animate-spin" style={{ margin: "32px auto", color: "var(--color-primary-text)" }} />;

  const savingId = setRateMutation.isPending ? setRateMutation.variables?.userId ?? null : null;

  return (
    <div className="page-stack">
      <RateList
        t={t}
        icon={Percent} color="amber"
        people={active("agent")}
        savingId={savingId}
        title={t("Комиссия агентов", "Agentlar komissiyasi")}
        /*
          Сказано, ОТ ЧЕГО процент. Стояло «Настройте комиссию (%) для каждого
          агента» — и человек не знал, от выручки это, от прибыли или от суммы
          заказов; а решение «сколько ставить» принимается именно из этого.
        */
        hint={t(
          `Процент от выручки доставленных заказов агента за месяц. От 0 до ${MAX_RATE}%.`,
          `Agentning oy davomida yetkazilgan buyurtmalari tushumidan foiz. 0 dan ${MAX_RATE}% gacha.`,
        )}
        empty={t("Активных агентов нет", "Faol agentlar yo'q")}
        kinds={[{ id: "percent", label: "%", max: MAX_RATE, saved: savedCommission, onSave: saveCommission }]}
      />

      {/*
        Ставка курьера.

        Её негде было задать вовсе: экран знал только процент и только у
        агентов, а курьер в расчёте зарплаты получал «оклад и три нуля».
      */}
      <RateList
        t={t}
        icon={Truck} color="teal"
        people={active("courier")}
        savingId={savingId}
        title={t("Оплата курьеров за доставку", "Kuryerlarga yetkazish uchun to'lov")}
        hint={t(
          "Сумма за каждую довезённую заявку или процент от суммы довезённого — переключателем у каждого. Сорванные доставки выплату не уменьшают: они видны в показателях, но платят за факт.",
          "Har bir yetkazilgan ariza uchun summa yoki yetkazilgan summadan foiz — har birida almashtirgich bilan. Bajarilmagan yetkazishlar to'lovni kamaytirmaydi.",
        )}
        empty={t("Активных курьеров нет", "Faol kuryerlar yo'q")}
        kinds={[
          { id: "per_delivery", label: t("сум", "so'm"), max: MAX_DELIVERY, saved: savedDelivery, onSave: saveDelivery },
          { id: "percent",      label: "%",              max: MAX_RATE,     saved: savedCommission, onSave: saveCourierPercent },
        ]}
        modeOf={savedMode}
        onMode={saveCourierMode}
      />

      {/*
        Обед и дорожные.

        Жалоба арендатора: «доставщики берут деньги на обед и дорожные, они
        тоже должны считаться». Эти деньги выдавались наличными в течение
        месяца и не попадали никуда — ни в зарплату курьера, ни в расходы
        организации: в конце месяца ему платили полный расчёт сверх уже
        выданного, а прибыль показывалась завышенной ровно на эту сумму.

        Суммы задаются ЗА ДЕНЬ: курьер, отработавший половину месяца, обедает
        половину месяца. Рабочим днём считается день, в который он что-то
        довёз, — другого следа выхода на работу в системе нет.
      */}
      <RateList
        t={t}
        icon={Utensils} color="orange"
        people={active("courier")}
        savingId={savingId}
        title={t("Обед и дорожные", "Tushlik va yo'l puli")}
        hint={t(
          "Суммы за ОДИН рабочий день. Рабочим считается день, в который курьер что-то довёз: пять доставок за день — это один обед, а не пять. Считаются сверх оплаты за доставку и входят в расходы организации.",
          "BIR ish kuni uchun summalar. Kuryer biror narsa yetkazgan kun ish kuni hisoblanadi. Yetkazish to'lovidan tashqari hisoblanadi.",
        )}
        empty={t("Активных курьеров нет", "Faol kuryerlar yo'q")}
        kinds={[
          { id: "meal",   label: t("обед/день", "tushlik/kun"), max: MAX_DELIVERY, saved: savedMeal,   onSave: saveMeal },
          { id: "travel", label: t("дорога/день", "yo'l/kun"),  max: MAX_DELIVERY, saved: savedTravel, onSave: saveTravel },
        ]}
      />

      {/*
        Проценты по товарам — под ставками людей, потому что это их уточнение:
        сперва «сколько платим человеку», потом «а вот с этих товаров иначе».
      */}
      <ProductRates t={t} />

      {/*
        Здесь стояло «Комиссии рассчитываются автоматически при просмотре
        зарплаты» — и тут же кнопка «Пересчитать». Два утверждения спорили друг
        с другом: если само, зачем кнопка. Сказано то, что есть на самом деле.
      */}
      <div className="recalc">
        <p>
          {t(
            "Ставка применяется к следующему расчёту. Уже посчитанные за этот месяц суммы пересчитываются этой кнопкой.",
            "Stavka keyingi hisobga qo'llanadi. Shu oy uchun hisoblangan summalar shu tugma bilan qayta hisoblanadi.",
          )}
        </p>
        <button type="button" onClick={handleCalc} disabled={calcMutation.isPending} className="neo-btn-primary">
          {calcMutation.isPending && <Loader2 size={15} className="animate-spin" />}
          {t("Пересчитать комиссии за месяц", "Oylik komissiyalarni qayta hisoblash")}
        </button>
      </div>

      {/*
        Ведомость — под кнопкой пересчёта, потому что это её продолжение:
        посчитали, посмотрели, утвердили, выплатили. Утверждение и было тем
        звеном, которого не хватало: пересчёт нарочно не трогает утверждённые
        строки, а поставить это состояние было нечем — и защита не работала.
      */}
      <CommissionLedger t={t} />
    </div>
  );
}
