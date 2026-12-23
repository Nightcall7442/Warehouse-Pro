import { useState } from "react";
import { Loader2 } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { AppModal } from "@/components/ui/AppModal";

export function ResetPasswordModal({ userId, userName, onClose }: { userId: number; userName: string; onClose: () => void }) {
  const t = useTranslate();
  const [pw, setPw] = useState("");
  const reset = trpc.user.resetPassword.useMutation({
    onSuccess: () => {
      notify.success(t(`Пароль изменён для ${userName}`, `${userName} uchun parol o'zgartirildi`));
      onClose();
    },
    onError: (e) => notify.error(errorText(e)),
  });
  const ok = pw.length >= 8;

  return (
    <AppModal open onClose={onClose} dirty={pw !== ""} maxWidth={420}
      title={t("Сброс пароля", "Parolni tiklash")} subtitle={userName}
      footer={<>
        <button type="button" onClick={onClose} className="neo-btn flex-1">{t("Отмена", "Bekor")}</button>
        <button type="button" onClick={() => ok && reset.mutate({ id: userId, newPassword: pw })} disabled={reset.isPending || !ok}
          className="neo-btn-primary flex-1 flex items-center justify-center gap-2 disabled:opacity-40" data-testid="reset-password-submit">
          {reset.isPending && <Loader2 size={14} className="animate-spin" />}
          {t("Сохранить", "Saqlash")}
        </button>
      </>}
    >
      <div>
        <label htmlFor="reset-password" className="field-label">{t("Новый пароль (мин. 8 символов)", "Yangi parol (kamida 8 ta belgi)")}</label>
        <input id="reset-password" type="password" className="neo-input w-full" placeholder="••••••••" value={pw} autoComplete="new-password"
          onChange={e => setPw(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && ok) reset.mutate({ id: userId, newPassword: pw }); }} autoFocus />
      </div>
    </AppModal>
  );
}
