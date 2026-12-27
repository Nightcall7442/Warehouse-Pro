import { useState } from "react";
import { ChevronUp, ChevronDown, FileDown } from "lucide-react";
import { useLang } from "@/i18n";
import { format } from "@/lib/business-time";
import { trpc } from "@/providers/trpc";
import { exportToExcel, formatMovementsForExport } from "@/lib/excel";
import { MOVE_TYPE } from "./warehouse-utils";
import { movementDocument, movementNote } from "@/lib/stock-movement-text";
import { unitShort } from "@/lib/units";
import { formatQty } from "@/lib/format";
import { colorMix } from "@/lib/color-mix";
import { errorText } from "@/lib/error-text";
import { SectionNotice } from "@/components/SectionNotice";

export function MovementHistory({ productId, productName }: { productId: number; productName: string }) {
  const [open, setOpen] = useState(false);
  const { lang } = useLang();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const q = trpc.warehouse.movements.useQuery({ productId }, { enabled: open });
  const movements = q.data;

  return (
    <div>
      <button onClick={() => setOpen(v => !v)}
        className="w-full flex items-center justify-between px-5 py-3 text-xs transition-colors rounded-lg"
        style={{ color: "var(--color-text-tertiary, #6b6760)" }}>
        <span>{open ? t("Скрыть историю", "Tarixni yashirish") : t("История движений", "Harakat tarixi")}</span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>

      {open && (
        <div className="px-5 pb-4">
          {!!movements?.length && (
            <div className="flex justify-end mb-3">
              <button onClick={() => exportToExcel(
                  formatMovementsForExport(movements, lang),
                  `movements-${productName}`,
                  undefined,
                  t(`История движений: ${productName}`, `Harakatlar tarixi: ${productName}`),
                  // Приход и расход в одной колонке: их сумма — не остаток и не оборот.
                  { sum: [] },
                )}
                className="text-xs flex items-center gap-1.5 py-1.5 px-3 rounded-lg transition-colors"
                style={{ color: "var(--color-text-tertiary, #6b6760)" }}>
                <FileDown size={12} /> Excel
              </button>
            </div>
          )}
          {q.isLoadingError ? (
            <SectionNotice kind="error" message={errorText(q.error)} onRetry={() => void q.refetch()} />
          ) : !movements ? (
            <div className="animate-pulse rounded-xl" style={{ height: 64, background: "var(--color-surface-light)" }} />
          ) : movements.length === 0 ? (
            <p className="text-xs py-3" style={{ color: "var(--color-text-tertiary, #6b6760)" }}>
              {t("Движений нет", "Harakatlar yo'q")}
            </p>
          ) : (
            <div className="space-y-2">
              {movements.map(m => {
                const mt = MOVE_TYPE[m.type] ?? MOVE_TYPE.adjustment;
                const Icon = mt.icon;
                const doc = movementDocument(m.referenceType, m.referenceNumber, lang);
                const note = movementNote(m.notes, lang);
                return (
                  <div key={m.id} className="flex items-start gap-3 py-3 px-4 rounded-xl"
                    style={{ background: "var(--color-surface-light, #f6f4f0)", boxShadow: "0 1px 2px rgba(0,0,0,.04)" }}>
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                      style={{ background: colorMix(mt.color, 8) }}>
                      <Icon size={14} style={{ color: mt.color }} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium" style={{ color: "var(--color-text-primary, #2b2a28)" }}>
                          {lang === "uz" ? mt.labelUz : mt.labelRu}
                        </span>
                        <span className="text-xs" style={{ color: "var(--color-text-tertiary, #6b6760)", fontFamily: "'Manrope', sans-serif" }}>
                          {m.createdAt ? format(new Date(m.createdAt), "dd.MM.yy HH:mm") : "—"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-1">
                        {/*
                          Единица берётся у товара, а не подписывается
                          килограммами. Здесь стояло «кг» прямо в разметке — и
                          движение на пять ящиков читалось как «5 кг». Соседние
                          места на этой же странице (карточка остатка,
                          корректировка) при этом честно переводят в килограммы
                          через вес единицы, так что экран противоречил сам
                          себе.
                        */}
                        <span className="text-base font-bold" style={{ color: mt.color, fontFamily: "'Manrope', sans-serif" }}>
                          {mt.sign}{formatQty(m.quantity)} {unitShort(m.unit, lang)}
                        </span>
                        {note && <span className="text-xs truncate" style={{ color: "var(--color-text-tertiary, #6b6760)" }}>{note}</span>}
                      </div>
                      {/*
                        Документ называется словами. Здесь тип ссылки и её
                        номер подставлялись как есть, и человек видел
                        «manual_adjustment #null» — внутреннее слово и номер,
                        которого у ручной правки нет вовсе.

                        Разбор общий (lib/stock-movement-text): им уже пользуются
                        карточка товара, выгрузка в Excel и реестр отчётов. Эта
                        страница осталась ПЯТОЙ копией того же места и одна
                        продолжала показывать код.
                      */}
                      {doc && (
                        <span className="text-[10px] mt-0.5 inline-block px-2 py-0.5 rounded"
                          style={{ background: "var(--color-surface, #efedea)", color: "var(--color-text-tertiary, #6b6760)" }}>
                          {doc}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
