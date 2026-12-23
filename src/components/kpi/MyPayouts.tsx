import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { notify } from "@/lib/toast";
import { SectionCard } from "@/components/SectionCard";
import { format } from "@/lib/business-time";
import { BadgeCheck, HandCoins, Loader2 } from "lucide-react";
import { errorText } from "@/lib/error-text";

/**
 * Мои выплаты — и подтверждение получения.
 *
 * ── Зачем появилось ─────────────────────────────────────────────────────────
 *
 * Просьба арендатора: «сотрудник получает уведомление и подтверждение о
 * получении зарплаты». Выплата была событием в одну сторону — руководитель
 * записал, что выдал, а другой стороны у этой записи не было: спор «мне не
 * платили» упирался в слово против слова, а подпись в тетради к системе
 * отношения не имела.
 *
 * ── Что подтверждение НЕ делает ─────────────────────────────────────────────
 *
 * Оно ничего не меняет в деньгах: ни суммы, ни остатка к выплате, ни расходов
 * организации. Деньги ушли из кассы в момент выдачи, и ставить это в
 * зависимость от того, открыл ли человек телефон, нельзя.
 *
 * Поэтому «не подтверждено» — это не «не получил», а «ещё не подтвердил»: у
 * строки нет тревожного вида, и висеть неподтверждённой она может сколько
 * угодно.
 *
 * ── Почему блока нет, пока не платили ───────────────────────────────────────
 *
 * У человека, которому в этом месяце ещё не выдавали, пустая таблица занимала
 * бы экран и сообщала бы ровно ничего. Начисление он и так видит выше.
 */
export function MyPayouts({ t }: { t: (ru: string, uz: string) => string }) {
  const { fmt } = useCurrency();
  const utils = trpc.useUtils();

  const q = trpc.kpi.myPayouts.useQuery({ period: "month", offset: 0 });

  const confirmMutation = trpc.kpi.confirmPayout.useMutation({
    onSuccess: () => {
      utils.kpi.myPayouts.invalidate();
      notify.success(t("Получение подтверждено", "Olinganligi tasdiqlandi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const rows = q.data ?? [];
  if (q.isLoading || rows.length === 0) return null;

  // Выданное в этом месяце за прошлый видно и подтверждается здесь, но в сумму месяца не входит.
  const total = rows.filter(r => r.inPeriod).reduce((s, r) => s + Number(r.amount ?? 0), 0);

  return (
    <SectionCard icon={HandCoins} color="green" title={t("Выдано на руки", "Qo'lga berilgan")} note={t(`За месяц ${fmt(total)}`, `Oy uchun ${fmt(total)}`)}>
      {rows.map(p => (
        <div key={p.id} className="split-row">
          <span className="min-w-0">
            <b>{fmt(Number(p.amount ?? 0))}</b>
            <small>
              {p.paidAt ? format(new Date(p.paidAt), "dd.MM.yyyy") : "—"}
              {!p.inPeriod && p.forDay ? ` · ${t("за период по", "davr oxiri")} ${p.forDay.split("-").reverse().join(".")}` : ""}
              {/* Аванс и выплата различаются только тем, что первый выдан до конца месяца: показать их одинаково — выдать аванс за полный расчёт. */}
              {p.kind === "advance" ? ` · ${t("аванс", "avans")}` : ""}
              {p.note && !(p.kind === "advance" && p.note.trim().toLowerCase() === "аванс") ? ` · ${p.note}` : ""}
            </small>
          </span>
          {p.confirmedAt ? (
            <span className="split-row-note" data-tone="success"><BadgeCheck size={15} />{t("подтверждено", "tasdiqlandi")} {format(new Date(p.confirmedAt), "dd.MM.yyyy")}</span>
          ) : (
            <button type="button" onClick={() => confirmMutation.mutate({ id: p.id })} disabled={confirmMutation.isPending} className="row-btn row-btn-main row-btn-tall">
              {confirmMutation.isPending && confirmMutation.variables?.id === p.id ? <Loader2 size={15} className="animate-spin" /> : <BadgeCheck size={15} />}
              {t("Деньги получил", "Pulni oldim")}
            </button>
          )}
        </div>
      ))}
    </SectionCard>
  );
}
