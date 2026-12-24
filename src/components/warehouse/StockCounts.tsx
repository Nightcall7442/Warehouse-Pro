import { useState } from "react";
import { useSearchParams } from "react-router";
import { ClipboardList, Plus } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useIsMobile } from "@/hooks/use-mobile";
import { PremiumSelect } from "@/components/PremiumSelect";
import { RowCard } from "@/components/RowCard";
import { SectionCard } from "@/components/SectionCard";
import { SectionNotice } from "@/components/SectionNotice";
import { format } from "@/lib/business-time";
import { errorText } from "@/lib/error-text";
import { notify } from "@/lib/toast";
import { CountStatus, StockCountSheet } from "./StockCountSheet";

type Warehouse = { id: number; name: string; isDefault?: boolean | null };

const LAST = 50;

/**
 * Инвентаризация — документ, а не кнопка по одному товару.
 *
 * Пересчёт был «Скорректировать» на строке: без «ожидалось / посчитано»,
 * без итога недостачи, без одного действия «применить». Здесь: черновик со
 * снимком остатков склада; по каждому товару — что насчитали (поле, сканер
 * или клавиатура-сканер: код + Enter → +1); сверху итог излишков и недостач в
 * штуках и деньгах по себестоимости; «Применить» проводит всё разом через
 * дверь остатка. Непосчитанные строки не трогаются: «не считали» — не «ноль».
 *
 * Открытый документ живёт в адресе (?count=): считают с телефона, и кнопка
 * «Назад» должна вернуть к списку, а не увести со склада посреди счёта.
 */
export function StockCounts({ warehouses }: { warehouses: Warehouse[] }) {
  const t = useTranslate();
  const isMobile = useIsMobile();
  const utils = trpc.useUtils();
  const [params, setParams] = useSearchParams();
  const openId = Number(params.get("count")) || null;
  const [warehouseId, setWarehouseId] = useState<string>(String(warehouses.find(w => w.isDefault)?.id ?? warehouses[0]?.id ?? ""));

  const show = (id: number | null) => setParams(p => {
    const next = new URLSearchParams(p);
    if (id == null) next.delete("count"); else next.set("count", String(id));
    return next;
  });

  const listQ = trpc.stockCount.list.useQuery({ limit: LAST });
  const create = trpc.stockCount.create.useMutation({
    onSuccess: r => { utils.stockCount.list.invalidate(); show(r.id); notify.success(t(`Черновик ${r.number} создан`, `${r.number} qoralamasi yaratildi`)); },
    onError: e => notify.error(errorText(e)),
  });

  if (openId != null) {
    return <StockCountSheet key={openId} id={openId} warehouses={warehouses} onBack={() => { show(null); utils.stockCount.list.invalidate(); }} />;
  }

  const rows = listQ.data ?? [];
  type Row = (typeof rows)[number];
  const when = (c: Row) => format(new Date(c.createdAt), "dd.MM.yyyy HH:mm");
  const counted = (c: Row) => t(`${c.counted} из ${c.lines}`, `${c.lines} dan ${c.counted}`);
  const openLabel = (c: Row) => c.status === "draft" ? t("Продолжить", "Davom etish") : t("Открыть", "Ochish");

  return (
    <SectionCard icon={ClipboardList} color="indigo"
      title={t("Инвентаризация", "Inventarizatsiya")}
      note={t("Черновик снимает остатки склада на этот момент, считать можно несколько дней", "Qoralama shu paytdagi qoldiqlarni oladi, hisoblash bir necha kun davom etishi mumkin")}
      actions={
        <div className="count-new">
          {/* Выбор склада — только когда есть из чего выбирать. */}
          {warehouses.length > 1 && (
            <div className="card-pick">
              <span>{t("Склад", "Ombor")}</span>
              <PremiumSelect value={warehouseId} onChange={setWarehouseId} aria-label={t("Склад для счёта", "Hisoblash ombori")}
                options={warehouses.map(w => ({ value: String(w.id), label: w.name }))} />
            </div>
          )}
          <button type="button" className="neo-btn-primary card-main" disabled={!warehouseId || create.isPending}
            onClick={() => create.mutate({ warehouseId: Number(warehouseId) })} data-testid="stock-count-new">
            <Plus size={17} /> {t("Новая инвентаризация", "Yangi inventarizatsiya")}
          </button>
        </div>
      }>
      {listQ.isLoadingError ? (
        <SectionNotice kind="error" message={t("Не удалось загрузить инвентаризации", "Inventarizatsiyalarni yuklab bo'lmadi")} onRetry={() => listQ.refetch()} />
      ) : listQ.isLoading ? (
        <div className="rows-wait" aria-busy><i /><i /><i /></div>
      ) : rows.length === 0 ? (
        <SectionNotice kind="empty" message={t("Инвентаризаций ещё не было", "Inventarizatsiya hali bo'lmagan")} />
      ) : isMobile ? (
        <div className="list-flat">
          {rows.map(c => (
            <RowCard key={c.id} testId={`stock-count-${c.id}`} title={c.number} value={<CountStatus status={c.status} />} onClick={() => show(c.id)}
              note={<>{c.warehouseName ?? "—"} · {when(c)}</>}>
              <span>{t("посчитано", "hisoblandi")} {counted(c)}</span>
              {c.createdByName && <span>{c.createdByName}</span>}
            </RowCard>
          ))}
        </div>
      ) : (
        <table className="report-table">
          <thead>
            <tr>
              <th>{t("Документ", "Hujjat")}</th>
              <th>{t("Где считали", "Qayerda hisoblandi")}</th>
              <th className="num">{t("Посчитано", "Hisoblandi")}</th>
              <th>{t("Состояние", "Holat")}</th>
              <th aria-label={t("Действие", "Amal")} />
            </tr>
          </thead>
          <tbody>
            {rows.map(c => (
              <tr key={c.id} data-testid={`stock-count-${c.id}`}>
                <td><b>{c.number}</b><small>{when(c)}{c.createdByName ? ` · ${c.createdByName}` : ""}</small></td>
                <td>{c.warehouseName ?? "—"}</td>
                <td className="num">{counted(c)}</td>
                <td><CountStatus status={c.status} /></td>
                <td className="num"><button type="button" className={`row-btn${c.status === "draft" ? " row-btn-main" : ""}`} onClick={() => show(c.id)}>{openLabel(c)}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows.length >= LAST && <p className="how-counted">{t(`Показаны последние ${LAST}`, `Oxirgi ${LAST} tasi ko'rsatilgan`)}</p>}
    </SectionCard>
  );
}
