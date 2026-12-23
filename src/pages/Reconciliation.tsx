import { useState } from "react";
import { useSearchParams } from "react-router";
import { keepPreviousData } from "@tanstack/react-query";
import { Search, Store, ArrowLeftRight, ScrollText } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { PageHead } from "@/components/PageHead";
import { SectionNotice } from "@/components/SectionNotice";
import { ShopStatement } from "@/components/shops/ShopStatement";
import { ALL_TIME, isStatementPreset, type StatementPeriod } from "@contracts/statement-period";

/* ═══════════════════════════════════════════════════════════════════════════
   Акт сверки — отдельной страницей.

   ── Что было ────────────────────────────────────────────────────────────────

   Акт жил только в карточке магазина, внизу, под заказами и визитами. Чтобы
   сделать его, бухгалтер искал магазин в справочнике, открывал карточку и
   листал её до конца — и так на каждого клиента. Арендатор (09.10.2026)
   назвал это «не полно функциональным» и просил ровно три вещи: выбрать
   клиента отдельно, выбрать период и получить привычный бланк.

   ── Что теперь ──────────────────────────────────────────────────────────────

   Слева — клиенты поиском на сервере (название, владелец, телефон), должники
   сверху: акт чаще всего нужен тем, кто должен. Архивные точки тоже в списке:
   магазин закрылся, а долг остался — и сверяться с ним нужнее всего.
   Справа — тот же блок акта, что в карточке, с периодами бухгалтера и
   печатью по образцу 1С.

   Магазин и период — в адресе страницы: акт можно открыть ссылкой, а при
   смене клиента период не сбрасывается — бухгалтер обычно сверяет многих
   клиентов за один и тот же квартал.

   Права — как у ручки акта (shop.statement — managementQuery): директор,
   оператор, супервайзер.
   ═══════════════════════════════════════════════════════════════════════════ */

const PICK_LIMIT = 30;

export default function Reconciliation() {
  const t = useTranslate();
  const { fmt } = useCurrency();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const term = useDebouncedValue(search.trim());

  const shopId = Number(params.get("shop")) || 0;
  const preset = params.get("p");
  const period: StatementPeriod = isStatementPreset(preset)
    ? { preset, from: params.get("from") ?? "", to: params.get("to") ?? "" }
    : ALL_TIME;

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v); else next.delete(k);
    }
    setParams(next, { replace: true });
  };
  const setPeriod = (p: StatementPeriod) => update({ p: p.preset === "all" ? null : p.preset, from: p.from || null, to: p.to || null });
  const pickShop = (id: number | null) => update({ shop: id ? String(id) : null });

  const list = trpc.shop.list.useQuery(
    { search: term || undefined, pageSize: PICK_LIMIT, archived: "all", sortBy: "debtDesc" },
    { placeholderData: keepPreviousData },
  );
  // Магазин из ссылки может не попасть в выдачу поиска — имя берём из карточки.
  const picked = trpc.shop.getById.useQuery({ id: shopId }, { enabled: shopId > 0 });

  const rows = list.data?.data ?? [];

  const pickedName = picked.data?.name ?? rows.find(r => r.id === shopId)?.name ?? "";

  const picker = (
    <div className="section-card recon-pick">
      <div className="tool-find">
        <Search size={17} />
        <input className="tool-search" placeholder={t("Клиент: название, владелец, телефон", "Mijoz: nomi, egasi, telefon")} value={search}
          onChange={e => setSearch(e.target.value)} aria-label={t("Поиск клиента", "Mijozni qidirish")} data-hotkey-search="" />
      </div>
      <p className="report-hint">
        {(list.data?.total ?? 0) > PICK_LIMIT
          ? t(`Показаны ${PICK_LIMIT} — должники сверху. Уточните поиск.`, `${PICK_LIMIT} tasi ko'rsatildi — qarzdorlar yuqorida. Qidiruvni aniqlashtiring.`)
          : t("Должники сверху", "Qarzdorlar yuqorida")}
      </p>

      {list.isLoadingError ? (
        <SectionNotice kind="error" message={t("Не удалось загрузить клиентов.", "Mijozlarni yuklab bo'lmadi.")} onRetry={() => list.refetch()} />
      ) : list.isLoading ? (
        <div className="list-stack">
          {Array.from({ length: 5 }).map((_, i) => <div key={i} className="animate-pulse bg-surface-light" style={{ height: 56, borderRadius: 14 }} />)}
        </div>
      ) : rows.length === 0 ? (
        <p className="recon-none">{t("Ничего не найдено", "Hech narsa topilmadi")}</p>
      ) : (
        <div role="listbox" aria-label={t("Клиенты", "Mijozlar")} className="recon-list">
          {rows.map(s => {
            const debt = Number(s.debt ?? 0);
            return (
              <button key={s.id} type="button" role="option" aria-selected={s.id === shopId} data-testid={`recon-shop-${s.id}`} onClick={() => pickShop(s.id)} className="tap">
                <span>
                  <b>{s.name}</b>
                  {s.status === "inactive" && <span className="state-pill" data-plain="">{t("архив", "arxiv")}</span>}
                  <small>{[s.ownerName, s.phone, s.agentName].filter(Boolean).join(" · ") || "—"}</small>
                </span>
                <strong data-debt={debt > 0 || undefined}>{debt > 0 ? fmt(debt) : t("нет долга", "qarz yo'q")}</strong>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="page-stack">
      <PageHead quiet title={t("Акт сверки", "Solishtirma dalolatnoma")}
        subtitle={t("Выберите клиента и период — акт можно распечатать по форме 1С или выгрузить в Excel",
                    "Mijoz va davrni tanlang — dalolatnomani 1C shaklida chop etish yoki Excelga yuklash mumkin")} />

      {/* На телефоне и планшете выбранный клиент сворачивает список: акт и так длинный. */}
      <div className="recon" data-picked={shopId > 0 || undefined}>
        {picker}

        <div className="recon-act">
          {shopId > 0 ? (
            <>
              <div className="section-card recon-picked">
                <Store size={18} />
                <span data-testid="recon-picked">{pickedName || "…"}</span>
                <button type="button" className="row-btn tap" onClick={() => pickShop(null)}>
                  <ArrowLeftRight size={15} />
                  {t("Другой клиент", "Boshqa mijoz")}
                </button>
              </div>
              <ShopStatement shopId={shopId} period={period} onPeriodChange={setPeriod} />
            </>
          ) : (
            <div className="section-card recon-empty">
              <ScrollText size={30} />
              <p>{t("Выберите клиента слева — акт появится здесь", "Chapdan mijozni tanlang — dalolatnoma shu yerda paydo bo'ladi")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
