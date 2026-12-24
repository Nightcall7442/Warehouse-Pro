import { useState } from "react";
import { notify } from "@/lib/toast";
import { Database, Download, Loader2 } from "lucide-react";
import { Section } from "./ui";
import { errorText } from "@/lib/error-text";

/**
 * Резервная копия по требованию.
 *
 * Снимки диска, которые делает платформа, остаются первой линией, но защищают
 * только от смерти диска: чтобы отменить одно ошибочное удаление, снимок
 * предлагает откатить базу целиком на сутки назад. Здесь — копия, из которой
 * можно достать одну таблицу, и которую можно развернуть у себя и проверить.
 */
export function BackupSection() {
  const [busy, setBusy] = useState(false);
  // Код второго фактора: выгрузка всей базы требует подтверждения здесь и
  // сейчас, а не только живой сессии.
  const [code, setCode] = useState("");

  async function download() {
    if (code.trim().length < 6) { notify.error("Введите код из приложения-аутентификатора"); return; }
    setBusy(true);
    try {
      // Скачивание идёт запросом, а не обычной ссылкой, ради внятной ошибки.
      // По ссылке отказ сервера открылся бы новой вкладкой с техническим
      // текстом; здесь он превращается в понятное сообщение, а браузер не
      // уходит со страницы.
      const res = await fetch("/api/admin/backup/download", { credentials: "include", headers: { "x-totp-code": code.trim() } });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ error: `Ошибка ${res.status}` })) as { error?: string };
        notify.error(body.error ?? `Ошибка ${res.status}`);
        return;
      }

      // Имя файла задаёт сервер — в нём дата и время выгрузки, чтобы копии не
      // затирали друг друга в папке загрузок.
      const disposition = res.headers.get("content-disposition") ?? "";
      const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "warehouse-pro-backup.sql.gz";

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      // Без отзыва ссылки файл остаётся в памяти вкладки до её закрытия.
      URL.revokeObjectURL(url);
      notify.success("Резервная копия скачана");
    } catch (e) {
      notify.error(errorText(e, "Не удалось скачать копию"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Резервная копия" icon={Database} color="blue">
      <p className="set-note">
        Полный SQL-дамп базы одним файлом. Разворачивается где угодно, и из него
        можно достать отдельную таблицу или отдельные записи — не откатывая всю
        базу назад, как это делают снимки диска.
      </p>
      <p className="set-note">
        Файл содержит данные всех организаций. Храните его так же бережно, как
        доступ к самой базе, и держите копию вне этого сервера — в этом весь
        смысл.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="field w-full sm:w-[190px]">
          <span>Код из приложения</span>
          <input
            className="neo-input"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={e => setCode(e.target.value)}
            data-testid="backup-totp"
          />
        </label>
        <button type="button" className="neo-btn-primary w-full sm:w-auto" style={{ minHeight: 46 }} onClick={download} disabled={busy}>
          {busy
            ? <><Loader2 size={16} className="animate-spin" /> Готовится…</>
            : <><Download size={16} /> Скачать копию</>}
        </button>
      </div>
      <p className="set-hint">Второй фактор обязателен: без него выгрузка закрыта (включается в профиле).</p>
    </Section>
  );
}
