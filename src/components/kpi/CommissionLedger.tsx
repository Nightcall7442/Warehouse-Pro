import { useState, type CSSProperties } from "react";
import { trpc } from "@/providers/trpc";
import { useCurrency } from "@/hooks/useCurrency";
import { useConfirm } from "@/components/ConfirmDialog";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionNotice } from "@/components/SectionNotice";
import { notify } from "@/lib/toast";
import { Amount } from "@/components/Amount";
import { RowCard } from "@/components/RowCard";
import { SectionCard } from "@/components/SectionCard";
import { pct } from "./kpi-types";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { format } from "@/lib/business-time";
import { Check, Wallet, Undo2 } from "lucide-react";
import { errorText } from "@/lib/error-text";

/**
 * Ведомость комиссий: утвердить и выплатить.
 *
 * ── Зачем появилось ─────────────────────────────────────────────────────────
 *
 * Комиссию считает кнопка «Рассчитать» рядом. Ручка, которая переводит строку
 * из «посчитана» в «утверждена» и «выплачена» (commission.updateStatus),
 * написана и не вызывалась ниоткуда.
 *
 * Это не косметика. Пересчёт нарочно трогает ТОЛЬКО строки в состоянии
 * «посчитана»: утверждённая и выплаченная комиссия — принятое финансовое
 * решение, и поздний возврат не должен менять её задним числом (см.
 * commission-router.calculate).
 *
 * А раз утвердить было нечем, все строки навсегда оставались «посчитанными» —
 * и каждый следующий пересчёт молча переписывал сумму, которую директор уже
 * выплатил. Защита была написана и не работала, потому что состояния, ради
 * которого она существует, никто не мог поставить.
 *
 * ── Почему выплата спрашивает, а утверждение нет ────────────────────────────
 *
 * «Утверждена» ещё можно вернуть назад — это решение человека. «Выплачена»
 * значит, что деньги отданы; вернуть строку из неё можно, но это уже разбор
 * ошибки, а не обычный ход.
 */

type Status = "pending" | "approved" | "paid";

const PILL: Record<Status, string> = {
  pending:  "var(--color-warning-text)",
  approved: "var(--kpi-indigo)",
  paid:     "var(--color-success-text)",
};

export function CommissionLedger({ t }: { t: (ru: string, uz: string) => string }) {
  const { fmt } = useCurrency();
  const phone = useIsMobile();
  const tablet = useIsTablet();
  const { confirm, dialog } = useConfirm();
  const utils = trpc.useUtils();
  const [status, setStatus] = useState<Status | "all">("pending");

  const LABEL: Record<Status, string> = {
    pending:  t("посчитана", "hisoblangan"),
    approved: t("утверждена", "tasdiqlangan"),
    paid:     t("выплачена", "to'langan"),
  };

  const listQ = trpc.commission.list.useQuery(status === "all" ? undefined : { status });

  const move = trpc.commission.updateStatus.useMutation({
    onSuccess: (_r, vars) => {
      notify.success(
        vars.status === "paid" ? t("Отмечено как выплаченное", "To'langan deb belgilandi")
          : vars.status === "approved" ? t("Комиссия утверждена", "Komissiya tasdiqlandi")
          : t("Возвращено в расчёт", "Hisobga qaytarildi"),
      );
      utils.commission.list.invalidate();
    },
    onError: e => notify.error(errorText(e)),
  });

  const pay = async (id: number, name: string, amount: string) => {
    const ok = await confirm({
      title: t("Отметить выплату?", "To'lov belgilansinmi?"),
      message: t(
        `${name}, ${fmt(Number(amount))}. После этого пересчёт больше не будет менять эту сумму.`,
        `${name}, ${fmt(Number(amount))}. Bundan keyin qayta hisoblash bu summani o'zgartirmaydi.`,
      ),
      confirmText: t("Отметить", "Belgilash"),
    });
    if (ok) move.mutate({ id, status: "paid" });
  };

  /*
    Возврат в расчёт — тоже с вопросом.

    Он снимает защиту: строка снова начнёт пересчитываться, и сумма, которую
    видел человек, может измениться. Это разбор ошибки, а не обычный ход.
  */
  const reopen = async (id: number, name: string) => {
    const ok = await confirm({
      title: t("Вернуть в расчёт?", "Hisobga qaytarilsinmi?"),
      message: t(
        `${name}: сумма снова начнёт пересчитываться и может измениться.`,
        `${name}: summa qayta hisoblanadi va o'zgarishi mumkin.`,
      ),
      confirmText: t("Вернуть", "Qaytarish"),
      danger: true,
    });
    if (ok) move.mutate({ id, status: "pending" });
  };

  const rows = listQ.data ?? [];
  type Row = (typeof rows)[number];
  const statusOf = (c: Row) => (c.status ?? "pending") as Status;
  const nameOf = (c: Row) => c.userName ?? `№${c.userId}`;
  const periodOf = (c: Row) => `${format(new Date(c.periodStart), "dd.MM")} — ${format(new Date(c.periodEnd), "dd.MM.yyyy")}`;
  const pill = (c: Row) => <span className="state-pill" style={{ "--pill": PILL[statusOf(c)] } as CSSProperties}>{LABEL[statusOf(c)]}</span>;
  const actions = (c: Row) => {
    const st = statusOf(c);
    const cls = "row-btn row-btn-tall";
    return (
      <>
        {st === "pending" && (
          <button type="button" className={`${cls} row-btn-main`} disabled={move.isPending} onClick={() => move.mutate({ id: c.id, status: "approved" })}>
            <Check size={16} />{t("Утвердить", "Tasdiqlash")}
          </button>
        )}
        {st === "approved" && (
          <button type="button" className={`${cls} row-btn-main`} disabled={move.isPending} onClick={() => pay(c.id, nameOf(c), String(c.commissionAmount ?? "0"))}>
            <Wallet size={16} />{t("Выплачено", "To'landi")}
          </button>
        )}
        {st !== "pending" && (
          <button type="button" className={cls} data-icon="" disabled={move.isPending} aria-label={t("Вернуть в расчёт", "Hisobga qaytarish")} title={t("Вернуть в расчёт", "Hisobga qaytarish")} onClick={() => reopen(c.id, nameOf(c))}>
            <Undo2 size={16} />
          </button>
        )}
      </>
    );
  };

  return (
    <SectionCard icon={Wallet} color="green" title={t("Ведомость комиссий", "Komissiya qaydnomasi")}
      note={t(
        "Пересчёт трогает только посчитанные. Утверждённая сумма больше не меняется задним числом.",
        "Qayta hisoblash faqat hisoblanganlarga tegadi. Tasdiqlangan summa o'zgarmaydi.",
      )}
      actions={
        <PremiumSelect
          value={status}
          onChange={v => setStatus(v as Status | "all")}
          aria-label={t("Состояние", "Holat")}
          options={[
            { value: "pending", label: LABEL.pending },
            { value: "approved", label: LABEL.approved },
            { value: "paid", label: LABEL.paid },
            { value: "all", label: t("все", "hammasi") },
          ]}
        />
      }>
      {dialog}

      {listQ.isLoadingError ? (
        <SectionNotice kind="error" message={t("Не удалось загрузить ведомость", "Qaydnomani yuklab bo'lmadi")} onRetry={() => listQ.refetch()} />
      ) : listQ.isLoading ? (
        <div className="space-y-2">{[1, 2].map(i => <div key={i} className="h-10 bg-surface-light animate-pulse rounded-xl" />)}</div>
      ) : rows.length === 0 ? (
        <SectionNotice kind="empty" message={
          status === "pending"
            ? t("Посчитанных комиссий нет — нажмите «Пересчитать комиссии за месяц»", "Hisoblangan komissiya yo'q — «Oylik komissiyalarni qayta hisoblash» ni bosing")
            : t("В этом состоянии ничего нет", "Bu holatda hech narsa yo'q")
        } />
      ) : phone ? (
        <div className="list-stack">
          {rows.map(c => (
            <RowCard key={c.id} title={nameOf(c)} value={<Amount value={Number(c.commissionAmount ?? 0)} />}
              note={`${periodOf(c)} · ${fmt(Number(c.salesAmount ?? 0), true)} × ${pct(Number(c.commissionRate ?? 0))}`}>
              {pill(c)}<span className="flex-1" />{actions(c)}
            </RowCard>
          ))}
        </div>
      ) : (
        <div className="inner-table">
          <table className="orders-table" data-tight={tablet || undefined}>
            <thead>
              <tr>
                <th style={{ textAlign: "left" }}>{t("Сотрудник", "Xodim")}</th>
                {!tablet && <th style={{ textAlign: "left" }}>{t("Период", "Davr")}</th>}
                {!tablet && <th style={{ textAlign: "right" }}>{t("Продажи", "Sotuv")}</th>}
                <th style={{ textAlign: "right" }}>{t("Комиссия", "Komissiya")}</th>
                <th style={{ textAlign: "left" }}>{t("Состояние", "Holat")}</th>
                <th style={{ textAlign: "right" }}>{t("Действие", "Amal")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(c => (
                <tr key={c.id} style={{ cursor: "default" }}>
                  <td data-col="shopName">
                    <b className="cell-name">{nameOf(c)}</b>
                    {tablet && <span className="cell-sub">{periodOf(c)} · {fmt(Number(c.salesAmount ?? 0), true)}</span>}
                  </td>
                  {!tablet && <td className="tabular-nums">{periodOf(c)}</td>}
                  {!tablet && <td className="tabular-nums" style={{ textAlign: "right" }}>{fmt(Number(c.salesAmount ?? 0))}</td>}
                  <td className="cell-sum" style={{ textAlign: "right" }}>
                    {fmt(Number(c.commissionAmount ?? 0))}<span className="cell-sub">{pct(Number(c.commissionRate ?? 0))}</span>
                  </td>
                  <td>{pill(c)}</td>
                  <td><div className="flex items-center justify-end gap-2">{actions(c)}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}
