import { useState } from "react";
import { Loader2, UserPlus, X } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionCard } from "@/components/SectionCard";
import { PasswordField } from "./PasswordField";
import { ROLE_LABELS, type Lang } from "./types";

/** Новый сотрудник: имя, логин, пароль и должность. */
export function InviteForm({ onDone, onClose, lang }: { onDone: () => void; onClose: () => void; lang: Lang }) {
  const t = useTranslate();
  const [d, setD] = useState({ name: "", email: "", password: "", role: "agent" });

  const createUser = trpc.tenant.inviteUser.useMutation({
    onSuccess: () => {
      notify.success(t("Пользователь создан", "Foydalanuvchi yaratildi"));
      onDone();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const handleSubmit = () => {
    if (!d.name || !d.email || !d.password) {
      notify.error(t("Заполните все поля", "Barcha maydonlarni to'ldiring"));
      return;
    }
    if (d.password.length < 8) {
      notify.error(t("Пароль минимум 8 символов", "Parol kamida 8 ta belgi"));
      return;
    }
    createUser.mutate({
      name: d.name,
      email: d.email,
      password: d.password,
      role: d.role as "operator" | "agent" | "supervisor" | "merchandiser",
    });
  };

  return (
    <SectionCard icon={UserPlus} title={t("Новый пользователь", "Yangi foydalanuvchi")}
      note={t("Пользователь сможет войти сразу с указанным паролем", "Foydalanuvchi darhol kiritilgan parol bilan kirishi mumkin")}
      actions={<button type="button" onClick={onClose} className="tool-btn" aria-label={t("Закрыть", "Yopish")}><X size={18} /></button>}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="invite-name" className="field-label">{t("Имя", "Ism")} *</label>
          <input id="invite-name" type="text" className="neo-input w-full" placeholder={t("Иван Иванов", "Ism Familiya")}
            value={d.name} onChange={e => setD(p => ({ ...p, name: e.target.value }))} autoFocus />
        </div>
        <div>
          <label htmlFor="invite-email" className="field-label">Email *</label>
          <input id="invite-email" type="email" className="neo-input w-full" placeholder="agent@company.com"
            value={d.email} onChange={e => setD(p => ({ ...p, email: e.target.value }))} />
        </div>
        <div>
          <label htmlFor="invite-password" className="field-label">{t("Пароль", "Parol")} *</label>
          <PasswordField id="invite-password" value={d.password} onChange={password => setD(p => ({ ...p, password }))} />
        </div>
        <div>
          <span className="field-label">{t("Должность", "Lavozim")} *</span>
          <PremiumSelect value={d.role}
            onChange={v => setD(p => ({ ...p, role: v }))}
            aria-label={t("Должность", "Lavozim")}
            // Сервер (tenant.inviteUser) отвергает superadmin; ceo второго не
            // бывает. Прежде оба стояли в списке, и приглашение падало отказом.
            options={Object.entries(ROLE_LABELS).filter(([k]) => k !== "ceo" && k !== "superadmin").map(([k, v]) => ({ value: k, label: lang === "uz" ? v.uz : v.ru }))}
            width="100%" />
        </div>
      </div>
      <button type="button" onClick={handleSubmit} disabled={createUser.isPending || !d.email || !d.name || !d.password}
        className="neo-btn-primary form-submit">
        {createUser.isPending && <Loader2 size={16} className="animate-spin" />}
        {t("Создать пользователя", "Foydalanuvchi yaratish")}
      </button>
    </SectionCard>
  );
}
