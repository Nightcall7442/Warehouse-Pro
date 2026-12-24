import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useTranslate } from "@/i18n";

/** Поле нового пароля с глазом: в создании сотрудника и в передаче доступа оно одно и то же. */
export function PasswordField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
  const t = useTranslate();
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={shown ? "text" : "password"}
        className="neo-input w-full"
        style={{ paddingRight: 48 }}
        placeholder={t("Минимум 8 символов", "Kamida 8 ta belgi")}
        value={value}
        onChange={e => onChange(e.target.value)}
        minLength={8}
        autoComplete="new-password"
      />
      <button
        type="button"
        onClick={() => setShown(v => !v)}
        className="field-eye"
        aria-label={shown ? t("Скрыть пароль", "Parolni yashirish") : t("Показать пароль", "Parolni ko'rsatish")}
      >
        {shown ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </div>
  );
}
