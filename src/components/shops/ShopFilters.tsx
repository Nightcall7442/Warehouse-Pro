import { Search, X, AlertCircle } from "lucide-react";
import { PremiumSelect } from "@/components/PremiumSelect";

interface AgentOption { id: number; name: string; }
type SortBy = "newest" | "debtDesc" | "debtAsc";
type Archived = "hide" | "only" | "all";

/**
 * Живые точки, архив или всё вместе — над самим списком, рядом с «Выбрать все».
 *
 * Раньше выбора не было: убранная точка стояла в списке рядом с живой и
 * отличалась только словом в столбце статуса. Число рядом с «Архивом»
 * стоит намеренно — без него неоткуда узнать, что там вообще что-то есть.
 */
export function ArchiveSwitch({ lang, archived, onChange, archivedCount }: {
  lang: string; archived: Archived; onChange: (v: Archived) => void;
  /** Сколько точек лежит в архиве — чтобы вход туда не был вслепую. */
  archivedCount: number;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  return (
    <div className="seg">
      {([
        { key: "hide" as const, label: t("Активные", "Faol") },
        { key: "only" as const, label: t("Архив", "Arxiv") + (archivedCount > 0 ? ` ${archivedCount}` : "") },
        { key: "all"  as const, label: t("Все", "Hammasi") },
      ]).map(v => <button key={v.key} type="button" aria-pressed={archived === v.key} onClick={() => onChange(v.key)}>{v.label}</button>)}
    </div>
  );
}

export function ShopFilters({ lang, search, setSearch, viewMode, setViewMode, agentFilter, setAgentFilter, city, district, setDistrict, districts, agents, onlyDebtors, setOnlyDebtors, sortBy, setSortBy, setPage, resetFilters }: {
  /** Районы этой организации — для выпадающего списка. */
  districts: string[];
  lang: string; search: string; setSearch: (v: string) => void;
  viewMode: "territories" | "list"; setViewMode: (v: "territories" | "list") => void;
  agentFilter: string | undefined; setAgentFilter: (v: string | undefined) => void;
  city: string | undefined;
  district: string | undefined; setDistrict: (v: string | undefined) => void;
  agents: AgentOption[];
  onlyDebtors: boolean; setOnlyDebtors: (v: boolean) => void;
  sortBy: SortBy; setSortBy: (v: SortBy) => void;
  setPage: (v: number | ((p: number) => number)) => void;
  resetFilters: () => void;
}) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  return (
    <div className="tool-row">
      <div className="seg">
        <button type="button" aria-pressed={viewMode === "territories"} onClick={() => { setViewMode("territories"); resetFilters(); }}>{t("Территории", "Hududlar")}</button>
        <button type="button" aria-pressed={viewMode === "list"} onClick={() => setViewMode("list")}>{t("Все магазины", "Barcha do'konlar")}</button>
      </div>

      <div style={{ position: "relative", flex: "1 1 180px", minWidth: 0 }}>
        <Search size={17} style={{ position: "absolute", left: "14px", top: "50%", transform: "translateY(-50%)", color: "var(--color-text-tertiary)", pointerEvents: "none" }} />
        <input className="tool-search" placeholder={t("Название, владелец, телефон…", "Nomi, egasi, telefon…")} data-hotkey-search="" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
      </div>
      {viewMode === "list" && agents.length > 0 && (
        <PremiumSelect value={agentFilter ?? ""} onChange={v => { setAgentFilter(v || undefined); setPage(1); }}
                    options={[{ value: "", label: t("Все агенты", "Barcha agentlar") }, ...(agents ?? []).map((a: { id: number; name: string }) => ({ value: String(a.id), label: a.name }))]}
          width="155px" />
      )}

      {/*
        Район выбирается списком, а не набирается в адресе.

        Фильтр по району работал давно — список магазинов принимает `district`,
        и ссылка из карточки его переносила, — но ВЫБРАТЬ район было нечем:
        попасть в него можно было, только зная название и вписав его в адрес
        руками. Ручка со списком районов при этом была написана и не
        вызывалась ниоткуда.
      */}
      {viewMode === "list" && districts.length > 0 && (
        <PremiumSelect value={district ?? ""} onChange={v => { setDistrict(v || undefined); setPage(1); }}
          options={[{ value: "", label: t("Все районы", "Barcha tumanlar") }, ...districts.map(d => ({ value: d, label: d }))]}
          width="155px" />
      )}

      {/* Это переключатель, а не действие. Без aria-pressed читалка объявляет
          его одинаково во включённом и выключенном виде, и на слух фильтр
          неотличим от обычной кнопки. */}
      <button type="button" className="tool-btn tool-btn-wide" onClick={() => { setOnlyDebtors(!onlyDebtors); setPage(1); }} aria-pressed={onlyDebtors}>
        <AlertCircle size={16} />{t("Только с долгом", "Faqat qarzdorlar")}
      </button>

      <PremiumSelect value={sortBy} onChange={v => setSortBy((v || "newest") as SortBy)}
        options={[
          { value: "newest", label: t("Сначала новые", "Yangilari birinchi") },
          { value: "debtDesc", label: t("Долг: по убыванию", "Qarz: kamayish bo'yicha") },
          { value: "debtAsc", label: t("Долг: по возрастанию", "Qarz: o'sish bo'yicha") },
        ]}
        width="185px" />

      {(city || district || agentFilter || onlyDebtors || sortBy !== "newest") && (
        <button type="button" onClick={() => { setAgentFilter(undefined); setPage(1); resetFilters(); }} className="tool-btn tool-btn-wide">
          <X size={16} />{t("Сбросить", "Tozalash")}
        </button>
      )}
    </div>
  );
}
