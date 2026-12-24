import { useState, useMemo } from "react";
import { useScrollTopOnChange } from "@/hooks/useScrollTopOnChange";
import { keepPreviousData } from "@tanstack/react-query";
import { FileDown, Search, UserCheck, UserPlus, Users as UsersIcon, UserX } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { plural } from "@/lib/plural";
import { exportToExcel, formatUsersForExport } from "@/lib/excel";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { useIsMobile } from "@/hooks/use-mobile";
import { useConfirm } from "@/components/ConfirmDialog";
import { ActionBar } from "@/components/ActionBar";
import { FiltersPanel, FilterGroup } from "@/components/FiltersPanel";
import { PageHead } from "@/components/PageHead";
import { Pager } from "@/components/Pager";
import { PremiumSelect } from "@/components/PremiumSelect";
import { StatTile } from "@/components/StatTile";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { WorkZoneSelector } from "@/components/agents/WorkZoneSelector";
import { AgentTerritoriesSection } from "@/components/users/AgentTerritoriesSection";
import { InviteForm } from "@/components/users/InviteForm";
import { PendingInvites } from "@/components/users/PendingInvites";
import { ResetPasswordModal } from "@/components/users/ResetPasswordModal";
import { TransferCredentialsModal } from "@/components/users/TransferCredentialsModal";
import { UserTable } from "@/components/users/UserTable";
import { ROLE_LABELS } from "@/components/users/types";
import { ROLES, type Role } from "@contracts/types";

const PAGE_SIZE = 25;
// The filter select carries "" for "all roles"; the list query wants no role at all.
const isRole = (value: string): value is Role => ROLES.some(r => r === value);

export default function Users() {
  const [page, setPage] = useState(1);
  useScrollTopOnChange(page);
  const [search, setSearch] = useState("");
  // Поле ввода остаётся мгновенным, а в запрос уходит придержанное
  // значение: иначе каждая буква — это новый ключ запроса, у которого
  // ещё нет данных, и страница успевает смениться скелетоном.
  const debouncedSearch = useDebouncedValue(search);
  const [role, setRole] = useState("");
  const [showInvite, setShowInvite] = useState(false);
  const [resetUser, setResetUser] = useState<{ id: number; name: string } | null>(null);
  const [workZoneAgent, setWorkZoneAgent] = useState<{ id: number; name: string } | null>(null);
  const [transferUser, setTransferUser] = useState<{ id: number; name: string; email: string } | null>(null);
  const phone = useIsMobile();
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);

  const { data, isLoading, isLoadingError, refetch } = trpc.user.list.useQuery({
    page, pageSize: PAGE_SIZE,
    search: debouncedSearch || undefined,
    role: isRole(role) ? role : undefined,
  }, {
    // Прошлый список остаётся на экране, пока грузится новый: без этого
    // смена запроса обнуляет data, и страница падает в скелетон на каждый
    // ввод — именно это и выглядело как перезагрузка.
    placeholderData: keepPreviousData,
  });
  /*
    Запрос для выгрузки — отдельный, с большой страницей и выключенный до
    нажатия.

    Кнопка отдавала data.data, то есть ровно ту страницу, что на экране:
    двадцать пять строк из скольких угодно, без единого признака обрезки в
    файле. Тот же приём уже стоит на «Заказах» и «Товарах».

    Поиск и роль передаются те же, что на экране: это не обрезка, а ответ на
    вопрос, который человек задал отбором.
  */
  const { refetch: refetchAllUsers, isFetching: exporting } = trpc.user.list.useQuery({
    page: 1, pageSize: 5000,
    search: debouncedSearch || undefined,
    role: isRole(role) ? role : undefined,
  }, { enabled: false });

  const utils = trpc.useUtils();
  const { confirm, dialog } = useConfirm();

  const updateUser = trpc.user.update.useMutation({
    onSuccess: () => { utils.user.list.invalidate(); notify.success(t("Пользователь обновлён", "Foydalanuvchi yangilandi")); },
    onError: (e) => notify.error(errorText(e)),
  });

  const deactivate = trpc.user.deactivate.useMutation({
    onSuccess: r => {
      utils.user.list.invalidate();
      notify.success(t("Пользователь деактивирован", "Foydalanuvchi deaktiv qilindi")
        + (r.visits > 0 ? t(`. Снято визитов: ${r.visits}`, `. Olib tashlangan tashriflar: ${r.visits}`) : ""));
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const handleDeactivate = async (id: number, name: string) => {
    const role = data?.data.find(u => u.id === id)?.role;
    const visits = role === "agent" || role === "merchandiser"
      ? t(" Его визиты впереди будут сняты. Чтобы к магазинам поехал другой, сначала передайте их: «Планы визитов» → «Месяц» → «Передать визиты».",
          " Oldindagi tashriflari olib tashlanadi. Do'konlarga boshqa xodim borishi uchun avval ularni bering: «Tashrif rejalari» → «Oy» → «Tashriflarni berish».")
      : "";
    const ok = await confirm({
      title: t(`Деактивировать ${name}?`, `${name}ni o'chirish?`),
      message: t(
        "Пользователь потеряет доступ к системе. Можно восстановить позже.",
        "Foydalanuvchi tizimga kirishdan mahrum bo'ladi. Keyinroq tiklash mumkin."
      ) + visits,
      confirmText: t("Деактивировать", "O'chirish"),
      danger: true,
    });
    if (ok) deactivate.mutate({ id });
  };

  /* ── Derived stats ─────────────────────────────────────────────────────── */
  // По всему отбору, с сервера: по странице в 25 строк «активных» было
  // столько, сколько поместилось на экран.
  const stats = useMemo(() => ({
    total: data?.total ?? 0,
    active: data?.active ?? 0,
    inactive: (data?.total ?? 0) - (data?.active ?? 0),
  }), [data]);

  if (isLoadingError) return <QueryErrorFallback onRetry={refetch} />;

  // Новый поиск или должность — всегда с первой страницы: иначе запрос уходил
  // за третью страницу списка, в котором осталась одна, и экран был пуст.
  const changeSearch = (value: string) => { setSearch(value); setPage(1); };
  const changeRole = (value: string) => { setRole(value); setPage(1); };

  const exportAll = async () => {
    const { data: all } = await refetchAllUsers();
    // Пустой набор уходит в выгрузку, а не отсекается здесь: она
    // называет его отказом словами.
    await exportToExcel(formatUsersForExport(all?.data ?? []), "users-export", "Пользователи", t("Список пользователей", "Foydalanuvchilar ro'yxati"));
  };

  const roles = [{ value: "", label: t("Все должности", "Barcha lavozimlar") }, ...Object.entries(ROLE_LABELS).map(([k, v]) => ({ value: k, label: lang === "uz" ? v.uz : v.ru }))];
  const searchField = (
    <div className="relative" style={{ flex: "1 1 180px", minWidth: 0 }}>
      <Search size={17} style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", color: "var(--color-text-tertiary)", pointerEvents: "none" }} />
      <input className="tool-search" data-hotkey-search="" value={search} onChange={e => changeSearch(e.target.value)}
        placeholder={t("Имя или почта", "Ism yoki pochta")} aria-label={t("Поиск пользователей", "Foydalanuvchi qidirish")} />
    </div>
  );

  return (
    <div className="page-stack">
      <div key="confirm-dialog">{dialog}</div>
      <div key="reset-password-modal">
        {resetUser && <ResetPasswordModal userId={resetUser.id} userName={resetUser.name} onClose={() => setResetUser(null)} />}
      </div>
      <div key="transfer-modal">
        {transferUser && (
          <TransferCredentialsModal
            userId={transferUser.id}
            userName={transferUser.name}
            userEmail={transferUser.email}
            onClose={() => setTransferUser(null)}
            onDone={() => { setTransferUser(null); utils.user.list.invalidate(); }}
          />
        )}
      </div>

      <PageHead quiet title={t("Пользователи", "Foydalanuvchilar")}
        subtitle={data && t(`${data.total} ${plural(data.total, "сотрудник", "сотрудника", "сотрудников")}`, `${data.total} ta xodim`)}
        actions={!phone && (
          <ActionBar actions={[
            { icon: FileDown, label: "Excel", onClick: exportAll, busy: exporting },
            { icon: UserPlus, label: t("Создать", "Yaratish"), onClick: () => setShowInvite(v => !v), primary: true, pressed: showInvite },
          ]} />
        )} />

      <div className="kpi-strip" data-fit="">
        <StatTile icon={UsersIcon} color="amber" label={t("Всего", "Jami")} value={stats.total} loading={isLoading} />
        <StatTile icon={UserCheck} color="green" label={t("Активные", "Faollar")} value={stats.active} loading={isLoading} />
        <StatTile icon={UserX} color={stats.inactive > 0 ? "red" : "gray"} label={t("Неактивные", "Nofaollar")} value={stats.inactive} loading={isLoading} />
      </div>

      {phone && (
        <div className="flex items-center" style={{ gap: 10 }}>
          {searchField}
          <FiltersPanel phone count={role ? 1 : 0} label={t("Фильтры", "Filtrlar")} title={t("Фильтры", "Filtrlar")} done={t("Готово", "Tayyor")}
            onReset={() => changeRole("")} resetLabel={t("Сбросить", "Tozalash")} testId="users-filters">
            <FilterGroup label={t("Должность", "Lavozim")}>
              {roles.map(r => (
                <button key={r.value} type="button" className="pick-chip" aria-pressed={role === r.value} onClick={() => changeRole(r.value)}>{r.label}</button>
              ))}
            </FilterGroup>
            <FilterGroup label={t("Выгрузка", "Yuklab olish")}>
              <button type="button" className="tool-btn tool-btn-wide" onClick={exportAll} disabled={exporting}><FileDown size={16} />Excel</button>
            </FilterGroup>
          </FiltersPanel>
          <button type="button" className="neo-btn-primary tool-btn-cta" onClick={() => setShowInvite(v => !v)} aria-pressed={showInvite} aria-label={t("Создать пользователя", "Foydalanuvchi yaratish")}>
            <UserPlus size={20} />
          </button>
        </div>
      )}

      {showInvite && (
        <InviteForm lang={lang} onClose={() => setShowInvite(false)} onDone={() => { setShowInvite(false); utils.user.list.invalidate(); }} />
      )}

      {/*
        Приглашения — между формой и списком: они про тех же людей, только
        ещё не дошедших. Ручка списка была написана и не звалась ниоткуда, и
        вопрос «я звал троих, пришёл один — где остальные» оставался без
        ответа.
      */}
      <PendingInvites />

      {!phone && (
        <div className="tool-row">
          {searchField}
          <PremiumSelect value={role} onChange={changeRole} options={roles} aria-label={t("Должность", "Lavozim")} width="200px" />
        </div>
      )}

      <UserTable
        users={data?.data ?? []}
        isLoading={isLoading}
        lang={lang}
        onResetPassword={(id, name) => setResetUser({ id, name })}
        onDeactivate={handleDeactivate}
        onReactivate={(id) => updateUser.mutate({ id, status: "active" })}
        onWorkZone={(id, name) => setWorkZoneAgent({ id, name })}
        onTransferCredentials={(id, name, email) => setTransferUser({ id, name, email })}
      />
      <Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} />

      <AgentTerritoriesSection lang={lang} />

      <div key="work-zone-modal">
        {workZoneAgent && (
          <WorkZoneSelector
            agentId={workZoneAgent.id}
            agentName={workZoneAgent.name}
            lang={lang}
            onClose={() => setWorkZoneAgent(null)}
            onSaved={() => setWorkZoneAgent(null)}
          />
        )}
      </div>
    </div>
  );
}
