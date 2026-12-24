import type { CSSProperties } from "react";
import { KeyRound, MapPin, Power, ShieldCheck, UserSearch } from "lucide-react";
import { format } from "@/lib/business-time";
import { RowCard } from "@/components/RowCard";
import { useIsMobile } from "@/hooks/use-mobile";
import { useIsTablet } from "@/hooks/use-width";
import { RoleBadge } from "./RoleBadge";
import type { Lang, User } from "./types";

interface UserTableProps {
  users: User[];
  isLoading: boolean;
  lang: Lang;
  onResetPassword: (id: number, name: string) => void;
  onDeactivate: (id: number, name: string) => void;
  onReactivate: (id: number) => void;
  onWorkZone: (id: number, name: string) => void;
  onTransferCredentials: (id: number, name: string, email: string) => void;
  /** Снять отбор; нет отбора — нет и кнопки. */
  onReset?: () => void;
}

/** Длинная почта переносится перед «@», а не посреди слова. */
function Mail({ email }: { email: string }) {
  const at = email.lastIndexOf("@");
  return at < 0 ? <>{email}</> : <>{email.slice(0, at)}<wbr />{email.slice(at)}</>;
}

/** Сотрудники: телефон — карточками, планшет — почта под именем и вход под состоянием, компьютер — все колонки. */
export function UserTable({ users, isLoading, lang, onResetPassword, onDeactivate, onReactivate, onWorkZone, onTransferCredentials, onReset }: UserTableProps) {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const phone = useIsMobile();
  const tablet = useIsTablet();

  const lastSeen = (u: User) => u.lastSignInAt ? format(new Date(u.lastSignInAt), "dd.MM.yyyy HH:mm") : t("Не входил", "Kirmagan");
  const letter = (u: User) => <span className="row-letter" data-quiet={u.status !== "active" || undefined} aria-hidden>{u.name?.[0]?.toUpperCase()}</span>;
  const state = (u: User) => (
    <span className="state-pill" style={{ "--pill": u.status === "active" ? "var(--color-success-text)" : "var(--color-danger-text)" } as CSSProperties}>
      {u.status === "active" ? t("Активен", "Faol") : t("Неактивен", "Faol emas")}
    </span>
  );
  const cls = `row-btn${tablet ? " row-btn-tall" : ""}`;
  const action = (label: string, icon: React.ReactNode, onClick: () => void, extra = "", style?: CSSProperties) => (
    <button type="button" className={`${cls}${extra}`} data-icon="" title={label} aria-label={label} onClick={onClick} style={style}>{icon}</button>
  );
  const actions = (u: User) => (
    <>
      {u.role === "agent" && action(t("Рабочая зона", "Ish zonasi"), <MapPin size={16} />, () => onWorkZone(u.id, u.name))}
      {action(t("Сбросить пароль", "Parolni tiklash"), <KeyRound size={16} />, () => onResetPassword(u.id, u.name))}
      {action(t("Передать доступ", "Kirish huquqini o'tkazish"), <ShieldCheck size={16} />, () => onTransferCredentials(u.id, u.name, u.email))}
      {u.status === "active"
        ? action(t("Деактивировать", "O'chirish"), <Power size={16} />, () => onDeactivate(u.id, u.name), " row-btn-danger")
        : action(t("Активировать", "Faollashtirish"), <Power size={16} />, () => onReactivate(u.id), "", { color: "var(--color-success-text)" })}
    </>
  );

  if (!isLoading && users.length === 0) return (
    <div className="empty-card" data-testid="users-empty">
      <UserSearch size={28} aria-hidden />
      <p>{t("Никого не нашлось", "Hech kim topilmadi")}</p>
      {onReset && <button type="button" className="row-btn" style={{ marginTop: 10 }} onClick={onReset}>{t("Показать всех", "Hammasini ko'rsatish")}</button>}
    </div>
  );

  if (phone) return (
    <div className="list-stack">
      {isLoading ? [1, 2, 3, 4].map(i => <div key={i} className="row-card animate-pulse" style={{ height: 128 }} />) : users.map(u => (
        <RowCard key={u.id} testId="user-card" lead={letter(u)} dim={u.status !== "active"} title={u.name} value={state(u)}
          note={<><span style={{ overflowWrap: "anywhere" }}><Mail email={u.email} /></span><br />{t("Вход", "Kirish")}: {lastSeen(u).toLowerCase()}</>}>
          <RoleBadge role={u.role} lang={lang} /><span className="row-card-actions">{actions(u)}</span>
        </RowCard>
      ))}
    </div>
  );

  return (
    <div className="table-card">
      <table className="orders-table" data-tight={tablet || undefined} data-testid="users-table">
        <thead>
          <tr style={{ textAlign: "left" }}>
            <th>{t("Сотрудник", "Xodim")}</th>
            {!tablet && <th>{t("Почта", "Pochta")}</th>}
            <th>{t("Должность", "Lavozim")}</th>
            <th>{t("Состояние", "Holat")}</th>
            {!tablet && <th>{t("Последний вход", "So'nggi kirish")}</th>}
            <th style={{ textAlign: "right" }}>{t("Действия", "Amallar")}</th>
          </tr>
        </thead>
        <tbody>
          {isLoading ? [1, 2, 3, 4, 5].map(i => (
            <tr key={i}><td colSpan={tablet ? 4 : 6}><div className="animate-pulse rounded-lg" style={{ height: 28, background: "var(--color-surface-light)" }} /></td></tr>
          )) : users.map(u => (
            <tr key={u.id} style={{ cursor: "default" }}>
              <td data-col={tablet ? "shopName" : undefined}>
                <div className="cell-who">
                  {letter(u)}
                  <span className="min-w-0">
                    <b className="cell-name">{u.name}</b>
                    {tablet && <span className="cell-sub" style={{ overflowWrap: "anywhere" }}><Mail email={u.email} /></span>}
                  </span>
                </div>
              </td>
              {!tablet && <td><Mail email={u.email} /></td>}
              <td><RoleBadge role={u.role} lang={lang} /></td>
              <td>{state(u)}{tablet && <span className="cell-sub" style={{ whiteSpace: "nowrap" }}>{lastSeen(u)}</span>}</td>
              {!tablet && <td className="tabular-nums" style={{ whiteSpace: "nowrap" }}>{lastSeen(u)}</td>}
              <td><div className="cell-actions">{actions(u)}</div></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
