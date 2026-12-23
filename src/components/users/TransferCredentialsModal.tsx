import { useState } from "react";
import { Loader2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { AppModal } from "@/components/ui/AppModal";
import { PasswordField } from "./PasswordField";

interface Props {
  userId: number;
  userName: string;
  userEmail: string;
  onClose: () => void;
  onDone: () => void;
}

export function TransferCredentialsModal({ userId, userName, userEmail, onClose, onDone }: Props) {
  const t = useTranslate();
  const utils = trpc.useUtils();

  const [newEmail, setNewEmail] = useState(userEmail);
  const [newPassword, setNewPassword] = useState("");
  const [deactivateAfter, setDeactivateAfter] = useState(true);

  const transfer = trpc.user.transferCredentials.useMutation({
    onSuccess: () => {
      notify.success(t(`Учётные данные ${userName} обновлены`, `${userName} hisob ma'lumotlari yangilandi`));
      utils.user.list.invalidate();
      onDone();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const handleSubmit = () => {
    if (!newEmail || !newPassword) {
      notify.error(t("Заполните все поля", "Barcha maydonlarni to'ldiring"));
      return;
    }
    if (newPassword.length < 8) {
      notify.error(t("Пароль минимум 8 символов", "Parol kamida 8 ta belgi"));
      return;
    }
    transfer.mutate({ id: userId, email: newEmail, password: newPassword, deactivate: deactivateAfter });
  };

  return (
    <AppModal open onClose={onClose} dirty={newPassword !== "" || newEmail !== userEmail} maxWidth={440}
      title={t("Передача доступа", "Kirish huquqini o'tkazish")} subtitle={userName}
      footer={<>
        <button type="button" onClick={onClose} className="neo-btn flex-1">{t("Отмена", "Bekor")}</button>
        <button type="button" onClick={handleSubmit} disabled={transfer.isPending || !newEmail || newPassword.length < 8}
          className="neo-btn-primary flex-1 flex items-center justify-center gap-2 disabled:opacity-40">
          {transfer.isPending && <Loader2 size={14} className="animate-spin" />}
          {t("Передать доступ", "Kirish huquqini o'tkazish")}
        </button>
      </>}
    >
      <div className="form-stack">
        <p className="form-hint">
          {t(
            "При увольнении сотрудника можно изменить логин и пароль, чтобы новый сотрудник унаследовал его клиентов и долги. История и данные сохраняются.",
            "Xodim ishdan ketganda login va parolni o'zgartirish mumkin, shunda yangi xodim uning mijozlari va qarzlarini meros qilib oladi. Tarix va ma'lumotlar saqlanadi.",
          )}
        </p>
        <div>
          <label htmlFor="transfer-email" className="field-label">{t("Новый логин (email)", "Yangi login (email)")}</label>
          <input id="transfer-email" type="email" className="neo-input w-full" placeholder="new-agent@company.com" value={newEmail} onChange={e => setNewEmail(e.target.value)} />
        </div>
        <div>
          <label htmlFor="transfer-password" className="field-label">{t("Новый пароль", "Yangi parol")}</label>
          <PasswordField id="transfer-password" value={newPassword} onChange={setNewPassword} />
        </div>
        <label className="check-line" data-on={deactivateAfter || undefined}>
          <input type="checkbox" checked={deactivateAfter} onChange={e => setDeactivateAfter(e.target.checked)} />
          <span>
            {t("Деактивировать после смены", "O'zgartirishdan keyin deaktiv qilish")}
            <small>{t("Старый сотрудник потеряет доступ", "Eski xodim kirish huquqini yo'qotadi")}</small>
          </span>
        </label>
      </div>
    </AppModal>
  );
}
