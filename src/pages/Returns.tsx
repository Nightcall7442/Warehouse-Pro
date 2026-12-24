import { Fragment, useState, type CSSProperties } from "react";
import { useSearchParams } from "react-router";
import { useLastPage } from "@/hooks/useLastPage";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsCompact, useIsTablet } from "@/hooks/use-width";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useConfirm } from "@/components/ConfirmDialog";
import { ActionBar } from "@/components/ActionBar";
import { KpiIcon } from "@/components/KpiIcon";
import { PageHead } from "@/components/PageHead";
import { Pager } from "@/components/Pager";
import { ReturnItems } from "@/components/returns/ReturnItems";
import { RowCard } from "@/components/RowCard";
import { SectionNotice } from "@/components/SectionNotice";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { exportToExcel } from "@/lib/export";
import { plural } from "@/lib/plural";
import { notify } from "@/lib/toast";
import { format } from "@/lib/business-time";
import { labelled, ROLE_LABEL } from "@/lib/entity-labels";
import { RotateCcw, Check, X, PackageCheck, FileDown, ChevronDown, ChevronRight } from "lucide-react";
import { errorText } from "@/lib/error-text";

/**
 * Возвраты: приём, рассмотрение, проведение.
 *
 * ── Зачем эта страница появилась ────────────────────────────────────────────
 *
 * Её не было вовсе, и это оказалось дырой в самом центре денег.
 *
 * Возврат заводит агент из мобильного приложения — он приходит в состоянии
 * «на рассмотрении». Дальше его должен посмотреть человек в офисе: одобрить
 * или отказать, а одобренный — провести, вернув товар на склад и уменьшив долг
 * магазина.
 *
 * Ручка, которая это делает (returns.updateStatus), была написана и НЕ
 * ВЫЗЫВАЛАСЬ НИОТКУДА: ни отсюда — страницы не существовало, — ни из мобилки.
 * То есть состояние «проведён» было недостижимо через продукт, а на него
 * опираются долг магазина, прибыль, комиссия агента, доля возвратов в KPI и
 * рейтинг магазина. Все эти расчёты считали правильно то, чего не бывает.
 *
 * ── Почему список, а не карточки ────────────────────────────────────────────
 *
 * Здесь работают, а не любуются: возвраты разбирают пачкой, по одному
 * состоянию за раз. Поэтому таблица, фильтр по состоянию, разворачиваемые
 * строки с составом и выгрузка — по возвратам спорят с магазинами, и спор
 * идёт по бумаге.
 */

type Status = "pending" | "approved" | "rejected" | "completed";
type Disposition = "restock" | "write_off";
/** Та же логика, что defaultDisposition на сервере: брак, просрочка, порча — списать. */
const defaultDisposition = (reason: string | null | undefined): Disposition =>
  reason === "defect" || reason === "expired" || reason === "damaged" ? "write_off" : "restock";

const STATUS_TONE: Record<Status, string> = {
  pending:   "var(--color-warning-text)",
  approved:  "var(--color-info-text, var(--color-info))",
  rejected:  "var(--color-danger-text)",
  completed: "var(--color-success-text)",
};

/**
 * Что можно сделать с возвратом в этом состоянии.
 *
 * Повторяет правило сервера (returns-router.ts): на рассмотрении — одобрить
 * или отказать, одобренный — провести, отказанный и проведённый терминальны.
 * Кнопка, которой сервер откажет, — это обещание, которого продукт не держит.
 */
const NEXT: Record<Status, Status[]> = {
  pending:   ["approved", "rejected"],
  approved:  ["completed"],
  rejected:  [],
  completed: [],
};

export default function Returns() {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { confirm, dialog } = useConfirm();
  const phone = useIsMobile(), tablet = useIsTablet(), compact = useIsCompact();
  const utils = trpc.useUtils();

  // ?open=<id> — ссылка из карточки заказа («Возврат №… — ждёт проведения»):
  // возврат раскрыт, а фильтр — «все», чтобы одобренный тоже был виден.
  const [params] = useSearchParams();
  const linked = Number(params.get("open")) || null;
  const [status, setStatus] = useState<Status | "all">(linked ? "all" : "pending");
  const [page, setPage] = useState(1);
  useScrollTopOnChange(page);
  const [openId, setOpenId] = useState<number | null>(linked);

  /* Кто завёл: агент с телефона или офис из веба — источник у возврата не
     хранится, а человек с ролью говорит то же самое. */
  const author = (r: { createdByName?: string | null; createdByRole?: string | null }) =>
    r.createdByName ? `${r.createdByName} · ${labelled(ROLE_LABEL, r.createdByRole, lang)}` : null;

  const STATUS_LABEL: Record<Status, string> = {
    pending:   t("На рассмотрении", "Ko'rib chiqilmoqda"),
    approved:  t("Одобрен", "Tasdiqlangan"),
    rejected:  t("Отклонён", "Rad etilgan"),
    completed: t("Проведён", "O'tkazilgan"),
  };

  const REASON_LABEL: Record<string, string> = {
    defect:     t("Брак", "Brak"),
    wrong_item: t("Не тот товар", "Noto'g'ri mahsulot"),
    expired:    t("Истёк срок", "Muddati o'tgan"),
    damaged:    t("Повреждён", "Shikastlangan"),
    other:      t("Другое", "Boshqa"),
  };

  const listQ = trpc.returns.list.useQuery({
    ...(status === "all" ? {} : { status }),
    page, pageSize: 25,
  });
  // Последний возврат страницы одобрили — он ушёл из «На рассмотрении», а с ним и страница.
  useLastPage(page, 25, listQ.data?.total, setPage);
  const summaryQ = trpc.returns.summary.useQuery();
  const detailQ = trpc.returns.getById.useQuery(
    { id: openId ?? 0 },
    { enabled: openId != null },
  );

  const move = trpc.returns.updateStatus.useMutation({
    onSuccess: (_res, vars) => {
      notify.success(
        vars.status === "completed" ? t("Возврат проведён", "Qaytarish o'tkazildi")
          : vars.status === "approved" ? t("Возврат одобрен", "Qaytarish tasdiqlandi")
          : t("Возврат отклонён", "Qaytarish rad etildi"),
      );
      utils.returns.list.invalidate();
      utils.returns.summary.invalidate();
      utils.returns.getById.invalidate();
    },
    onError: e => notify.error(errorText(e)),
  });

  /*
    Проведение спрашивает подтверждение, одобрение — нет.

    «Одобрен» ещё ничего не двигает: это решение человека, и передумать можно.
    «Проведён» возвращает товар на склад и уменьшает долг магазина, и обратной
    дороги у него нет — состояние терминальное.
  */
  const act = async (id: number, to: Status, number: string, disposition?: Disposition) => {
    if (to === "completed") {
      const restock = disposition !== "write_off";
      const ok = await confirm({
        title: restock ? t("Провести возврат на склад?", "Omborga qaytarish o'tkazilsinmi?") : t("Провести возврат списанием?", "Hisobdan chiqarib o'tkazilsinmi?"),
        message: restock
          ? t(`${number}: товар вернётся на склад, долг магазина уменьшится. Отменить проведение нельзя.`,
              `${number}: mahsulot omborga qaytadi, do'kon qarzi kamayadi. Bekor qilib bo'lmaydi.`)
          : t(`${number}: товар списывается и на склад не попадёт, долг магазина уменьшится. Отменить проведение нельзя.`,
              `${number}: mahsulot hisobdan chiqariladi va omborga tushmaydi, do'kon qarzi kamayadi. Bekor qilib bo'lmaydi.`),
        confirmText: restock ? t("На склад", "Omborga") : t("Списать", "Hisobdan chiqarish"),
        danger: !restock,
      });
      if (!ok) return;
    }
    move.mutate({ id, status: to, disposition });
  };

  const rows = listQ.data?.data ?? [];
  const total = listQ.data?.total ?? 0;

  /* Выгрузка по-русски всегда: это бумага, а не экран. */
  const [exporting, setExporting] = useState(false);
  const handleExport = async () => {
    setExporting(true);
    try { await exportAll(); } finally { setExporting(false); }
  };
  const exportAll = async () => {
    // Весь список под фильтром, а не лист в 25 строк, который сейчас на экране.
    const all: typeof rows = [];
    try {
      for (let p = 1; ; p++) {
        const r = await utils.returns.list.fetch({ ...(status === "all" ? {} : { status }), page: p, pageSize: 5000 });
        all.push(...r.data);
        if (r.data.length === 0 || all.length >= r.total) break;
      }
    } catch (e) {
      notify.error(errorText(e));
      return;
    }
    if (all.length === 0) {
      notify.info(t("Нечего выгружать", "Yuklab olish uchun hech narsa yo'q"));
      return;
    }
    const RU: Record<Status, string> = {
      pending: "На рассмотрении", approved: "Одобрен",
      rejected: "Отклонён", completed: "Проведён",
    };
    const REASON_RU: Record<string, string> = {
      defect: "Брак", wrong_item: "Не тот товар", expired: "Истёк срок",
      damaged: "Повреждён", other: "Другое",
    };
    await exportToExcel([{
      name: "Возвраты",
      data: all.map(r => ({
        number: r.returnNumber,
        date: r.createdAt ? format(new Date(r.createdAt), "dd.MM.yyyy") : "",
        shop: r.shopName ?? "",
        order: r.orderId ?? "",
        reason: REASON_RU[r.reason ?? ""] ?? r.reason ?? "",
        amount: Number(r.totalAmount ?? 0),
        status: RU[r.status as Status],
        author: r.createdByName ? `${r.createdByName} (${labelled(ROLE_LABEL, r.createdByRole)})` : "",
        notes: r.notes ?? "",
      })),
      columns: [
        { key: "number", header: "Номер", width: 18 },
        { key: "date", header: "Дата", width: 12 },
        { key: "shop", header: "Магазин", width: 28 },
        { key: "order", header: "Заказ", width: 10 },
        { key: "reason", header: "Причина", width: 16 },
        { key: "amount", header: "Сумма", width: 14 },
        { key: "status", header: "Состояние", width: 18 },
        { key: "author", header: "Завёл", width: 24 },
        { key: "notes", header: "Примечание", width: 30 },
      ],
      // Во «Всех» рядом с проведёнными стоят отклонённые: их общая сумма не говорит ничего.
      sum: status === "all" ? [] : ["Сумма"],
    }], "vozvraty");
  };

  if (listQ.isLoadingError) return <QueryErrorFallback onRetry={() => listQ.refetch()} />;

  type Row = (typeof rows)[number];
  const toggle = (id: number) => setOpenId(openId === id ? null : id);
  const reasonOf = (r: { reason?: string | null }) => REASON_LABEL[r.reason ?? ""] ?? r.reason ?? t("Без причины", "Sababsiz");
  const dayOf = (r: Row) => [r.createdAt && format(new Date(r.createdAt), "dd.MM.yyyy"), r.orderId && `${t("заказ", "buyurtma")} №${r.orderId}`].filter(Boolean).join(" · ");
  const pill = (st: Status) => <span className="state-pill" style={{ "--pill": STATUS_TONE[st] } as CSSProperties}>{STATUS_LABEL[st]}</span>;
  const wroteBy = (r: Row) => author(r) && <span data-testid={`return-author-${r.id}`}>{t("завёл", "kiritdi")}: {author(r)}</span>;
  const actions = (r: Row) => (
    <Actions status={r.status as Status} pending={move.isPending} reason={r.reason} t={t}
      onAct={(to, d) => act(r.id, to, r.returnNumber, d)} />
  );
  const contents = (
    <ReturnItems items={detailQ.data?.items ?? []} notes={detailQ.data?.notes ?? null}
      loading={detailQ.isLoading} failed={detailQ.isLoadingError} onRetry={() => detailQ.refetch()} t={t} fmt={fmt} />
  );
  const excel = { icon: FileDown, label: "Excel", onClick: () => { void handleExport(); }, busy: exporting };

  return (
    <div className="page-stack">
      {dialog}
      <PageHead quiet title={t("Возвраты", "Qaytarishlar")} subtitle={t("Агент заводит — офис проводит", "Agent yaratadi — ofis o'tkazadi")}
        actions={!phone && <ActionBar actions={[excel]} />} />

      {/*
        Свод — по причинам, а не по состояниям: состояние видно в фильтре, а
        вопрос, на который отвечает офис, другой — ПОЧЕМУ возвращают. Сумма
        считается только по проведённым: отклонённый возврат денег не двигал.
      */}
      {(summaryQ.data?.length ?? 0) > 0 && (
        <section className="section-card">
          <div className="section-card-head">
            <div className="card-title">
              <KpiIcon icon={RotateCcw} color="orange" size={38} iconSize={18} />
              <div><h2>{t("Почему возвращают", "Nega qaytarishadi")}</h2><p>{t("Проведено за месяц — по причинам", "Oy davomida — sabablar bo'yicha")}</p></div>
            </div>
          </div>
          <div className="wells">
            {summaryQ.data!.map(s => (
              <div key={s.reason ?? "none"}>
                <span>{reasonOf(s)}</span>
                <b>{fmt(Number(s.totalAmount ?? 0))}</b>
                <small>{t(`${Number(s.count ?? 0)} ${plural(Number(s.count ?? 0), "возврат", "возврата", "возвратов")}`, `${Number(s.count ?? 0)} ta qaytarish`)}</small>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="status-strip status-strip-scroll">
        {([
          ["pending", STATUS_LABEL.pending], ["approved", t("Одобренные", "Tasdiqlanganlar")], ["completed", t("Проведённые", "O'tkazilganlar")],
          ["rejected", t("Отклонённые", "Rad etilganlar")], ["all", t("Все", "Hammasi")],
        ] as [Status | "all", string][]).map(([key, label]) => (
          <button key={key} type="button" className="status-chip" aria-pressed={status === key} onClick={() => { setStatus(key); setPage(1); }}>{label}</button>
        ))}
      </div>

      {phone && (
        <div className="list-line" style={{ margin: "-4px 0 -6px" }}>
          <span>{listQ.data && t(`${total} ${plural(total, "возврат", "возврата", "возвратов")}`, `${total} ta qaytarish`)}</span>
          <button type="button" className="row-btn" onClick={excel.onClick} disabled={exporting}><FileDown size={15} />Excel</button>
        </div>
      )}

      {listQ.isLoading ? (
        <div className="list-stack animate-pulse">{[0, 1, 2, 3].map(i => <div key={i} style={{ height: phone ? 128 : 66, borderRadius: 18, background: "var(--color-surface-light)" }} />)}</div>
      ) : rows.length === 0 ? (
        <div className="table-card">
          <SectionNotice kind="empty" message={status === "pending"
            ? t("Нерассмотренных возвратов нет", "Ko'rib chiqilmagan qaytarishlar yo'q")
            : t("Возвратов в этом состоянии нет", "Bu holatda qaytarishlar yo'q")} />
        </div>
      ) : phone || tablet ? (
        /* На планшете таблице не хватает места: кнопки уходили за край. */
        <div className="list-stack">
          {rows.map(r => {
            const st = r.status as Status, open = openId === r.id;
            return (
              <RowCard key={r.id} strip={STATUS_TONE[st]} title={r.shopName ?? "—"} value={fmt(Number(r.totalAmount ?? 0))}
                note={<>{r.returnNumber} · {dayOf(r)}<br />{reasonOf(r)}{author(r) && <> · {wroteBy(r)}</>}</>}>
                {pill(st)}
                <button type="button" className="row-btn return-fold" onClick={() => toggle(r.id)} aria-expanded={open}>
                  {t("Состав", "Tarkibi")}{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                </button>
                {open && <div className="return-open">{contents}</div>}
                {NEXT[st].length > 0 && <div className="return-duo">{actions(r)}</div>}
              </RowCard>
            );
          })}
        </div>
      ) : (
        /* Широкий экран — таблица: возвраты разбирают пачкой. */
        <div className="table-card">
          <table className="orders-table" data-snug={compact || undefined}>
            <thead>
              <tr>
                <th aria-label={t("Состав возврата", "Qaytarish tarkibi")} />
                <th>{t("Номер", "Raqam")}</th>
                <th>{t("Магазин", "Do'kon")}</th>
                {!compact && <th>{t("Причина", "Sabab")}</th>}
                <th className="cell-num">{t("Сумма", "Summa")}</th>
                <th>{t("Состояние", "Holat")}</th>
                <th className="cell-num">{t("Действие", "Amal")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => {
                const st = r.status as Status, open = openId === r.id;
                return (
                  <Fragment key={r.id}>
                    <tr onClick={() => toggle(r.id)} data-open={open || undefined}>
                      <td>
                        <button type="button" className="row-btn row-fold" aria-expanded={open} aria-label={t("Состав возврата", "Qaytarish tarkibi")} onClick={e => { e.stopPropagation(); toggle(r.id); }}>
                          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                        </button>
                      </td>
                      <td style={{ whiteSpace: "nowrap", fontWeight: 600, color: "var(--color-text-primary)" }}>{r.returnNumber}<span className="cell-sub">{dayOf(r)}</span></td>
                      <td style={{ width: "100%" }}>
                        <span style={{ fontWeight: 600, color: "var(--color-text-primary)" }}>{r.shopName ?? "—"}</span>
                        {compact && <span className="cell-sub">{reasonOf(r)}</span>}
                        {author(r) && <span className="cell-sub">{wroteBy(r)}</span>}
                      </td>
                      {!compact && <td style={{ whiteSpace: "nowrap" }}>{reasonOf(r)}</td>}
                      <td className="cell-num" style={{ fontWeight: 700, color: "var(--color-text-primary)" }}>{fmt(Number(r.totalAmount ?? 0))}</td>
                      <td>{pill(st)}</td>
                      <td onClick={e => e.stopPropagation()}><span className="cell-actions">{actions(r)}</span></td>
                    </tr>
                    {open && <tr className="return-open-row"><td colSpan={compact ? 6 : 7}>{contents}</td></tr>}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Pager page={page} pageSize={25} total={total} onPage={setPage} />
    </div>
  );
}

/** Кнопки перехода — ровно те, что примет сервер. */
function Actions({ status, pending, onAct, reason, t }: {
  status: Status; pending: boolean;
  onAct: (to: Status, disposition?: Disposition) => void;
  reason?: string | null;
  t: (ru: string, uz: string) => string;
}) {
  const next = NEXT[status];
  if (next.length === 0) return <span style={{ color: "var(--color-text-tertiary)" }}>—</span>;
  // Две кнопки вместо одной: куда девать товар — решение оператора.
  // Главная — та, что подсказана причиной возврата.
  const suggested = defaultDisposition(reason);
  const put = (d: Disposition, label: string, testId: string) => (
    <button type="button" className={suggested === d ? "row-btn row-btn-main" : "row-btn"} disabled={pending} onClick={() => onAct("completed", d)} data-testid={testId}>
      <PackageCheck size={15} />{label}
    </button>
  );
  return (
    <>
      {next.includes("approved") && (
        <button type="button" className="row-btn row-btn-main" disabled={pending} onClick={() => onAct("approved")}><Check size={15} />{t("Одобрить", "Tasdiqlash")}</button>
      )}
      {next.includes("rejected") && (
        <button type="button" className="row-btn row-btn-no" disabled={pending} onClick={() => onAct("rejected")}><X size={15} />{t("Отклонить", "Rad etish")}</button>
      )}
      {next.includes("completed") && <>
        {put("restock", t("На склад", "Omborga"), "return-restock")}
        {put("write_off", t("Списать", "Hisobdan chiqarish"), "return-write-off")}
      </>}
    </>
  );
}
