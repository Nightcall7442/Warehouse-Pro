import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useAuth } from "@/hooks/useAuth";
import { useCan } from "@/hooks/useCan";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionCard } from "@/components/SectionCard";
import { SectionNotice } from "@/components/SectionNotice";
import { ShowMore } from "@/components/ShowMore";
import { KpiIcon, type KpiColor } from "@/components/KpiIcon";
import { useRenderWindow } from "@/hooks/useRenderWindow";
import { exportToExcel } from "@/lib/export";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { EXPIRY_RULES } from "@contracts/expiry";
import { CalendarClock, CheckCircle2, FileSpreadsheet, Flame, Tag, Trash2, type LucideIcon } from "lucide-react";
import { AdjustModal } from "./AdjustModal";
import { ExpiryRow } from "./ExpiryRow";
import { MarkdownDialog } from "./MarkdownDialog";
import { useMoney } from "./use-money";
import {
  sortRows, firstGroup, showDay, withUnit, excelRows, excelColumns, type ExpiryGroup, type ExpiryRowView,
} from "./expiry-view";

/**
 * Сроки годности — рабочее место, а не список.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Список партий с датой и суммой закупки и три плитки «просрочено / горит /
 * скоро». На вопрос «уйдёт ли это само» экран не отвечал: йогурт через 12
 * дней и соус через 12 дней стояли одинаковыми строками, хотя йогурт продаётся
 * по 40 штук в день, а соус — по бутылке в неделю.
 *
 * ── Что стало ───────────────────────────────────────────────────────────────
 *
 * У каждой партии — прогноз «продастся ~X из Y до срока» по темпу продаж и
 * FEFO (contracts/expiry.ts), деньги, которые сгорят, причина словами и
 * действие рядом со строкой:
 *
 *   не успеет / нет продаж — уценить (цена-потолок для всех магазинов, пока
 *                            партия жива; агенты видят «Продать первым»);
 *   не на основном складе  — переместить: продают только с основного;
 *   просрочено             — списать (окно движения, заполненное заранее);
 *   успеет                 — ничего не делать.
 *
 * Плитки — три группы по действию, сверху в группе — что дороже всего.
 *
 * ── Про деньги ──────────────────────────────────────────────────────────────
 *
 * Директору — по закупке: столько сгорит вместе с товаром; и маржа после
 * скидки. Остальным закупку сервер не отдаёт, деньги — по цене продажи, и
 * подпись говорит об этом прямо.
 */
export function ExpiringBatches({ onOpenTransfers }: {
  /** «Переместить на основной» — раздел перемещений той же страницы склада. */
  onOpenTransfers?: () => void;
} = {}) {
  const { lang } = useLang();
  const fmt = useMoney();
  const { user } = useAuth();
  const can = useCan();
  const navigate = useNavigate();
  const utils = trpc.useUtils();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  const [withinDays, setWithinDays] = useState(30);
  const [picked, setPicked] = useState<ExpiryGroup | null>(null);
  const [markdownFor, setMarkdownFor] = useState<ExpiryRowView | null>(null);
  const [writeOff, setWriteOff] = useState<{ row: ExpiryRowView; onHand: number } | null>(null);
  const [opening, setOpening] = useState<number | null>(null);

  const listQ = trpc.warehouseReports.expiring.useQuery({ withinDays });
  const sumQ = trpc.warehouseReports.expiringSummary.useQuery({ withinDays });

  const seesCost = user?.role === "ceo";
  const canPrice = can("prices.manage");
  const canAdjust = can("warehouse.adjust");

  // Пустой список берётся из useMemo, а не из `?? []` по месту: новый массив
  // на каждом отрисовывании сбрасывал бы память порядка ниже.
  const rows = useMemo(() => (listQ.data ?? []).map(r => withUnit(r, lang)), [listQ.data, lang]);
  const group = picked ?? firstGroup(rows);
  const shown = useMemo(() => sortRows(rows, group), [rows, group]);
  // За полгода партий набирается несколько сотен — рисуем сотнями, выгружаем все.
  const win = useRenderWindow(shown, `${group}:${withinDays}`);

  const clear = trpc.priceList.clearMarkdown.useMutation({
    onSuccess: () => {
      utils.warehouseReports.expiring.invalidate();
      utils.warehouseReports.expiringSummary.invalidate();
      utils.product.listAll.invalidate();
      notify.success(t("Уценка снята — цена снова обычная", "Arzonlashtirish bekor — narx yana odatiy"));
    },
    onError: (e) => notify.error(errorText(e)),
  });
  const adjust = trpc.warehouse.adjustStock.useMutation({
    onSuccess: () => {
      setWriteOff(null);
      utils.warehouseReports.expiring.invalidate();
      utils.warehouseReports.expiringSummary.invalidate();
      notify.success(t("Списано", "Hisobdan chiqarildi"));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  /* Списание: окно движения нужно с настоящим остатком склада — берём его у карточки партий. */
  const openWriteOff = async (r: ExpiryRowView) => {
    setOpening(r.batchId);
    try {
      const b = await utils.warehouseReports.productBatches.fetch({ productId: r.productId, warehouseId: r.warehouseId });
      setWriteOff({ row: r, onHand: b.onHand });
    } catch (e) {
      notify.error(errorText(e));
    } finally {
      setOpening(null);
    }
  };

  const s = sumQ.data;
  const tiles: Array<{ key: ExpiryGroup; icon: LucideIcon; color: KpiColor; label: string; count: number; money: string | null }> = [
    {
      key: "risk", icon: Flame, color: "orange",
      label: t("Не успеют до срока", "Muddatgacha ulgurmaydi"),
      count: s?.riskCount ?? 0,
      money: s ? (s.riskCost != null
        ? t(`сгорит ${fmt(s.riskCost)} по закупке`, `xarid bo'yicha ${fmt(s.riskCost)} yonadi`)
        : t(`на ${fmt(s.riskSale)} по цене продажи`, `sotuv narxida ${fmt(s.riskSale)}`)) : null,
    },
    {
      key: "expired", icon: Trash2, color: "red",
      label: t("Просрочено", "Muddati o'tgan"),
      count: s?.expiredCount ?? 0,
      money: s ? (s.expiredCost != null
        ? t(`потеряно ${fmt(s.expiredCost)} по закупке`, `xarid bo'yicha ${fmt(s.expiredCost)} yo'qotildi`)
        : t(`на ${fmt(s.expiredSale)} по цене продажи`, `sotuv narxida ${fmt(s.expiredSale)}`)) : null,
    },
    {
      key: "sells", icon: CheckCircle2, color: "green",
      label: t("Успевают сами", "O'zi ulguradi"),
      count: s?.sellsCount ?? 0,
      money: t("делать ничего не нужно", "hech narsa qilish shart emas"),
    },
  ];

  /* Выгрузка — по-русски всегда: это бумага, а не экран. Вся группа, что на экране. */
  const handleExport = async () => {
    if (shown.length === 0) {
      notify.info(t("Нечего выгружать", "Yuklab olish uchun hech narsa yo'q"));
      return;
    }
    await exportToExcel([{ name: "Сроки годности", data: excelRows(shown), columns: excelColumns(seesCost) }], "sroki-godnosti");
  };

  return (
    <div className="expiry">
      <SectionCard icon={CalendarClock} title={t("Сроки годности", "Yaroqlilik muddati")}
        note={t("Что не успеет продаться до срока и что с этим сделать", "Muddatgacha nima sotilmay qoladi va nima qilish kerak")}
        actions={
          <div className="expiry-tools">
            <PremiumSelect
              aria-label={t("За какой срок", "Qaysi muddat uchun")}
              value={String(withinDays)}
              onChange={v => setWithinDays(Number(v))}
              options={[
                { value: "7", label: t("7 дней", "7 kun") },
                { value: "30", label: t("30 дней", "30 kun") },
                { value: "90", label: t("90 дней", "90 kun") },
                { value: "180", label: t("180 дней", "180 kun") },
              ]}
            />
            <button type="button" className="neo-btn" onClick={handleExport}><FileSpreadsheet size={16} />Excel</button>
          </div>
        }>
        {/* Три группы — три плитки: по ним делают разное. На телефоне — строками, чтобы первая партия была видна сразу. */}
        <div className="expiry-tiles">
          {tiles.map(tile => (
            <button key={tile.key} type="button" onClick={() => setPicked(tile.key)} aria-pressed={group === tile.key} data-testid={`expiry-tile-${tile.key}`}>
              <KpiIcon icon={tile.icon} color={tile.color} size={40} iconSize={19} />
              <span><b>{tile.label}</b>{tile.money && <small>{tile.money}</small>}</span>
              <strong>{tile.count}</strong>
            </button>
          ))}
        </div>
        {s && s.markedDown > 0 && (
          <p className="expiry-marked"><Tag size={15} />
            {t(`Уценено ${s.markedDown} из ${s.riskCount} — агенты видят их первыми`, `${s.riskCount} tadan ${s.markedDown} tasi arzonlashtirilgan — agentlar ularni birinchi ko'radi`)}
          </p>
        )}
      </SectionCard>

      {listQ.isLoadingError ? (
        <SectionNotice kind="error" message={t("Не удалось загрузить сроки", "Muddatlarni yuklab bo'lmadi")} onRetry={() => listQ.refetch()} />
      ) : listQ.isLoading ? (
        <div className="expiry-list" aria-busy>
          {[1, 2, 3].map(i => <div key={i} className="h-28 bg-surface-light animate-pulse rounded-2xl" />)}
        </div>
      ) : shown.length === 0 ? (
        <SectionNotice
          kind="empty"
          message={rows.length === 0
            ? t("Ничего не сгорает в этот срок", "Bu muddatda hech narsa yonmaydi")
            : t("В этой группе ничего нет", "Bu guruhda hech narsa yo'q")}
        />
      ) : (
        <div>
          <div className="expiry-list" data-testid="expiry-rows">
            {win.shown.map(r => (
              <ExpiryRow
                key={r.batchId}
                r={r}
                seesCost={seesCost}
                canPrice={canPrice}
                canAdjust={canAdjust}
                opening={opening === r.batchId}
                clearing={clear.isPending && clear.variables?.productId === r.productId}
                onMarkdown={() => setMarkdownFor(r)}
                onClear={() => clear.mutate({ productId: r.productId })}
                onWriteOff={() => openWriteOff(r)}
                onMove={() => (onOpenTransfers ? onOpenTransfers() : navigate("/warehouse?tab=transfers"))}
              />
            ))}
          </div>
          <ShowMore win={win} testId="expiry-show-more" />
        </div>
      )}

      {/* Правило — словами, чтобы прогнозу можно было не верить на слово. */}
      <p className="how-counted">
        {t(`Темп — доставленные заказы за ${EXPIRY_RULES.PACE_WINDOW_DAYS} дней минус возвраты. Первой уходит партия, которая раньше сгорит. Скидка: до 7 дней — 30 %, до 14 — 20 %, дальше — 10 %.`,
           `Sur'at — ${EXPIRY_RULES.PACE_WINDOW_DAYS} kunlik yetkazilgan buyurtmalar minus qaytarishlar. Birinchi bo'lib muddati oldin tugaydigan partiya ketadi. Chegirma: 7 kungacha — 30 %, 14 kungacha — 20 %, undan keyin — 10 %.`)}
      </p>

      {markdownFor && <MarkdownDialog row={markdownFor} seesCost={seesCost} onClose={() => setMarkdownFor(null)} />}
      {writeOff && (
        <AdjustModal
          productId={writeOff.row.productId}
          productName={writeOff.row.productName ?? ""}
          currentStock={writeOff.onHand}
          unitWeight={0}
          warehouseId={writeOff.row.warehouseId}
          initial={{
            type: "out",
            qty: String(writeOff.row.quantity),
            notes: t(`Просрочка: партия ${writeOff.row.batchNumber ?? "—"}, годен до ${showDay(writeOff.row.expiresAt)}`, `Muddati o'tgan: ${writeOff.row.batchNumber ?? "—"} partiya, ${showDay(writeOff.row.expiresAt)} gacha`),
          }}
          onSave={d => adjust.mutate(d as Parameters<typeof adjust.mutate>[0])}
          onClose={() => setWriteOff(null)}
          isPending={adjust.isPending}
        />
      )}
    </div>
  );
}
