import { useState } from "react";
import { AtSign, KeyRound } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { AppModal } from "@/components/ui/AppModal";
import { ROLE_LABEL } from "@contracts/entity-labels";
import { errorText } from "@/lib/error-text";
import type { Detail } from "./detail";
import { ago } from "./format";
import { FieldLabel, Panel, Pill } from "./ui";

const input = { minHeight: 44, fontSize: 14 } as const;
const btn = { minHeight: 44 } as const;

/** Вкладка «Пользователи»: люди организации, смена логина и сброс пароля. */
export function UsersTab({ d, onChanged }: { d: Detail; onChanged: () => void }) {
  const tenantId = d.tenant.id;
  const [loginEdit, setLoginEdit] = useState<{ userId: number; name: string; email: string } | null>(null);
  const [newLogin, setNewLogin] = useState("");
  const [resetPwd, setResetPwd] = useState<{ userId: number; name: string } | null>(null);
  const [newPwd, setNewPwd] = useState("");

  const changeLogin = trpc.tenant.changeUserLogin.useMutation({
    onSuccess: r => { notify.success(r.unchanged ? "Логин не изменился" : `Новый логин: ${r.email}`); setLoginEdit(null); setNewLogin(""); onChanged(); },
    onError: e => notify.error(errorText(e)),
  });
  const resetPassword = trpc.tenant.resetOwnerPassword.useMutation({
    onSuccess: () => { notify.success("Пароль сброшен"); setResetPwd(null); setNewPwd(""); },
    onError: e => notify.error(errorText(e)),
  });

  return (
    <>
      <Panel title="Пользователи" count={d.users.length} flush testId="org-users">
        {d.users.map((u, i) => (
          <div key={u.id} className="flex items-center gap-3 flex-wrap" style={{ padding: "12px 20px", borderTop: i > 0 ? "1px solid var(--color-border-subtle)" : undefined }} data-testid="org-user">
            <span className="flex items-center justify-center flex-shrink-0" style={{ width: 38, height: 38, borderRadius: 12, background: "var(--color-surface-light)", fontWeight: 800, color: "var(--color-text-secondary)" }}>
              {u.name.trim()[0]?.toUpperCase()}
            </span>
            <div className="min-w-0" style={{ flex: "1 1 200px" }}>
              <div className="flex items-center gap-2 flex-wrap">
                <span style={{ fontSize: 14, fontWeight: 700, color: "var(--color-text-primary)" }}>{u.name}</span>
                <Pill>{ROLE_LABEL[u.role as keyof typeof ROLE_LABEL]?.ru ?? u.role}</Pill>
                {u.status !== "active" && <Pill tone="danger">отключён</Pill>}
              </div>
              <div style={{ fontSize: 12.5, color: "var(--color-text-secondary)", marginTop: 2, overflowWrap: "anywhere" }}>
                {u.email} · {u.lastSignInAt ? `вход ${ago(u.lastSignInAt)}` : "не входил"}
              </div>
            </div>
            <div className="flex gap-2 flex-shrink-0">
              <button type="button" className="neo-btn" style={{ minHeight: 44, padding: "0 14px", fontSize: 13 }} title="Сменить логин (почту входа)"
                onClick={() => { setLoginEdit({ userId: u.id, name: u.name, email: u.email }); setNewLogin(""); }} data-testid="user-change-login">
                <AtSign size={15} /> Логин
              </button>
              <button type="button" className="neo-btn" style={{ minHeight: 44, padding: "0 14px", fontSize: 13 }} title="Сбросить пароль"
                onClick={() => setResetPwd({ userId: u.id, name: u.name })} data-testid="user-reset-password">
                <KeyRound size={15} /> Пароль
              </button>
            </div>
          </div>
        ))}
      </Panel>

      <AppModal open={!!loginEdit} onClose={() => { setLoginEdit(null); setNewLogin(""); }} title="Сменить логин"
        subtitle={loginEdit ? `${loginEdit.name} · сейчас ${loginEdit.email}` : undefined} maxWidth={440}
        footer={<>
          <button type="button" className="neo-btn flex-1" style={btn} onClick={() => { setLoginEdit(null); setNewLogin(""); }}>Отмена</button>
          <button type="button" className="neo-btn-primary flex-1" style={btn}
            disabled={!loginEdit || !/^\S+@\S+\.\S+$/.test(newLogin.trim()) || changeLogin.isPending}
            onClick={() => loginEdit && changeLogin.mutate({ tenantId, userId: loginEdit.userId, email: newLogin.trim() })}>
            {changeLogin.isPending ? "…" : "Сменить"}
          </button>
        </>}>
        <div>
          <FieldLabel htmlFor="new-login">Новая почта для входа</FieldLabel>
          <input id="new-login" type="email" className="neo-input w-full" style={input} placeholder="name@company.uz" value={newLogin} onChange={e => setNewLogin(e.target.value)} />
          <p style={{ fontSize: 12.5, color: "var(--color-text-secondary)", margin: "8px 0 0" }}>Пароль остаётся прежним. Человек будет разлогинен и войдёт заново с новой почтой.</p>
        </div>
      </AppModal>

      <AppModal open={!!resetPwd} onClose={() => { setResetPwd(null); setNewPwd(""); }} title="Сбросить пароль" subtitle={resetPwd?.name} maxWidth={440}
        footer={<>
          <button type="button" className="neo-btn flex-1" style={btn} onClick={() => { setResetPwd(null); setNewPwd(""); }}>Отмена</button>
          <button type="button" className="neo-btn-primary flex-1" style={btn} disabled={newPwd.length < 8 || resetPassword.isPending}
            onClick={() => resetPwd && resetPassword.mutate({ tenantId, userId: resetPwd.userId, newPassword: newPwd })}>
            {resetPassword.isPending ? "…" : "Сохранить"}
          </button>
        </>}>
        <div>
          <FieldLabel htmlFor="new-pwd">Новый пароль</FieldLabel>
          <input id="new-pwd" type="password" className="neo-input w-full" style={input} placeholder="мин. 8 символов" autoComplete="new-password" value={newPwd} onChange={e => setNewPwd(e.target.value)} />
        </div>
      </AppModal>
    </>
  );
}
