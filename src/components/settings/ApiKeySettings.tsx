import { useState } from "react";
import { ExportHealth } from "./ExportHealth";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { useConfirm } from "@/components/ConfirmDialog";
import { SectionNotice } from "@/components/SectionNotice";
import { notify } from "@/lib/toast";
import { FieldGroup, Field, FieldRow, SetRow, SetWait } from "./ui";
import { format } from "@/lib/business-time";
import { KeyRound, Trash2 } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";
import { errorText } from "@/lib/error-text";

/**
 * Ключи API: доступ к данным организации для чужой программы.
 *
 * ── Зачем появилось ─────────────────────────────────────────────────────────
 *
 * Четыре ручки — выпустить, посмотреть, приостановить, отозвать — написаны и
 * не вызывались ниоткуда. Ключ выпускается один раз и показывается один раз;
 * без экрана его нельзя было ни получить, ни отозвать. То есть публичное API
 * существовало, а войти в него было нечем.
 *
 * ── Что здесь важно человеку ────────────────────────────────────────────────
 *
 * Ключ виден ОДИН раз — на сервере лежит только его отпечаток. Об этом сказано
 * прямо и рядом с самим ключом, а не в подсказке снизу: иначе человек закроет
 * окно и вернётся с вопросом, который решается только выпуском нового.
 *
 * Отзыв необратим и мгновенен: программа, которая ходила с этим ключом,
 * перестанет работать сразу. Поэтому рядом есть «приостановить» — то же
 * действие, но обратимое.
 */

const SCOPES = ["read", "write", "orders", "products", "stock", "shops", "webhooks"] as const;
type Scope = (typeof SCOPES)[number];

export function ApiKeySettings() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { confirm, dialog } = useConfirm();
  const utils = trpc.useUtils();

  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Scope[]>(["read"]);
  const [expiresInDays, setExpiresInDays] = useState("");
  const [issued, setIssued] = useState<{ key: string; name: string } | null>(null);

  const SCOPE_LABEL: Record<Scope, string> = {
    read:     t("чтение", "o'qish"),
    write:    t("запись", "yozish"),
    orders:   t("заказы", "buyurtmalar"),
    products: t("товары", "mahsulotlar"),
    stock:    t("остатки", "qoldiqlar"),
    shops:    t("магазины", "do'konlar"),
    webhooks: t("вебхуки", "vebhuklar"),
  };

  const listQ = trpc.apiKey.list.useQuery();

  const create = trpc.apiKey.create.useMutation({
    onSuccess: (r) => {
      setIssued({ key: r.key, name: r.name });
      utils.apiKey.list.invalidate();
      setName(""); setScopes(["read"]); setExpiresInDays("");
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const revoke = trpc.apiKey.revoke.useMutation({
    onSuccess: () => { notify.success(t("Ключ отозван", "Kalit bekor qilindi")); utils.apiKey.list.invalidate(); },
    onError: (e) => notify.error(errorText(e)),
  });

  const setStatus = trpc.apiKey.setStatus.useMutation({
    onSuccess: () => { utils.apiKey.list.invalidate(); },
    onError: (e) => notify.error(errorText(e)),
  });

  const onRevoke = async (id: number, keyName: string) => {
    const ok = await confirm({
      title: t("Отозвать ключ?", "Kalit bekor qilinsinmi?"),
      message: t(
        `«${keyName}»: программа, которая им пользуется, перестанет работать сразу. Вернуть ключ нельзя — только выпустить новый.`,
        `«${keyName}»: undan foydalanadigan dastur darhol ishlamay qoladi. Kalitni qaytarib bo'lmaydi.`,
      ),
      confirmText: t("Отозвать", "Bekor qilish"),
      danger: true,
    });
    if (ok) revoke.mutate({ id });
  };

  const toggleScope = (s: Scope) =>
    setScopes(cur => (cur.includes(s) ? cur.filter(x => x !== s) : [...cur, s]));

  const keys = listQ.data ?? [];

  return (
    <div>
      {dialog}

      {issued && (
        /*
          Выданный ключ — сразу под формой и до списка: это единственный момент,
          когда его можно скопировать.
        */
        <FieldGroup first title={t("Ключ выпущен", "Kalit chiqarildi")}>
          <p className="set-secret" data-left="">{issued.key}</p>
          <p className="set-hint" data-tone="danger">
            {t(
              "Скопируйте сейчас — второй раз он не покажется: на сервере хранится только отпечаток.",
              "Hozir nusxalang — ikkinchi marta ko'rsatilmaydi: serverda faqat izi saqlanadi.",
            )}
          </p>
          <div className="set-acts">
            <button type="button" className="neo-btn set-btn" data-full="" onClick={() => setIssued(null)}>{t("Я скопировал", "Nusxaladim")}</button>
          </div>
        </FieldGroup>
      )}

      <FieldGroup first={!issued} title={t("Новый ключ", "Yangi kalit")}>
        <FieldRow>
          <Field label={t("Название", "Nomi")}
            hint={t("Кому выдан — чтобы потом знать, что отзывать", "Kimga berilgan — keyin nimani bekor qilishni bilish uchun")}>
            <input className="neo-input" value={name} onChange={e => setName(e.target.value)} maxLength={100} />
          </Field>
          <Field label={t("Срок, дней", "Muddat, kun")}
            hint={t("Пусто — бессрочно", "Bo'sh — muddatsiz")}>
            <input className="neo-input" inputMode="numeric" value={expiresInDays}
              onChange={e => setExpiresInDays(e.target.value.replace(/[^0-9]/g, ""))} />
          </Field>
        </FieldRow>

        <div className="set-chips" role="group" aria-label={t("Что разрешено", "Nimaga ruxsat")}>
          <span>{t("Что разрешено", "Nimaga ruxsat")}</span>
          {SCOPES.map(s => (
            <button key={s} type="button" onClick={() => toggleScope(s)} aria-pressed={scopes.includes(s)} className="pick-chip">{SCOPE_LABEL[s]}</button>
          ))}
        </div>

        <div className="set-acts"><button type="button" className="neo-btn-primary set-btn" data-full="" disabled={create.isPending}
          onClick={() => {
            if (!name.trim()) return notify.error(t("Укажите название", "Nomini kiriting"));
            if (scopes.length === 0) return notify.error(t("Выберите хотя бы одно разрешение", "Kamida bitta ruxsat tanlang"));
            create.mutate({
              name: name.trim(),
              scopes,
              // Ключ без ограничения частоты положил бы базу первым же циклом
              // чужой программы. Умолчание сервера — сто запросов в минуту.
              rateLimit: 100,
              expiresInDays: expiresInDays ? Number(expiresInDays) : undefined,
            });
          }}>
          {t("Выпустить ключ", "Kalit chiqarish")}
        </button></div>
      </FieldGroup>

      {/*
        Состояние обмена — над списком ключей.

        Про интеграцию спрашивают одно: «она работает?». Ответ на это должен
        стоять выше, чем список ключей: ключи смотрят, когда что-то делают, а
        состояние — когда что-то случилось.
      */}
      <ExportHealth />

      <FieldGroup title={t("Выданные ключи", "Berilgan kalitlar")}>
        {listQ.isLoadingError ? (
          <SectionNotice kind="error" message={t("Не удалось загрузить ключи", "Kalitlarni yuklab bo'lmadi")} onRetry={() => listQ.refetch()} />
        ) : listQ.isLoading ? (
          <SetWait rows={2} />
        ) : keys.length === 0 ? (
          <SectionNotice kind="empty" message={t("Ключей нет", "Kalitlar yo'q")} />
        ) : (
          keys.map(k => (
            <SetRow key={k.id} wide dim={k.status !== "active"} lead={<KpiIcon icon={KeyRound} color={k.status === "active" ? "amber" : "gray"} size={42} iconSize={19} />}
              title={k.name} badge={k.status !== "active" && <span className="state-pill">{t("приостановлен", "to'xtatilgan")}</span>}
              note={<>
                <span className="font-data">{k.keyPrefix}</span>
                {" · "}{String(k.scopes ?? "").split(",").filter(Boolean).map(s => SCOPE_LABEL[s as Scope] ?? s).join(", ")}
                {k.expiresAt && ` · ${t("до", "gacha")} ${format(new Date(k.expiresAt), "dd.MM.yyyy")}`}
              </>}>
              <button type="button" className="row-btn" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ id: k.id, status: k.status === "active" ? "inactive" : "active" })}>
                {k.status === "active" ? t("Приостановить", "To'xtatish") : t("Включить", "Yoqish")}
              </button>
              <button type="button" className="row-btn row-btn-danger" aria-label={t("Отозвать", "Bekor qilish")} onClick={() => onRevoke(k.id, k.name)}>
                <Trash2 size={17} />
              </button>
            </SetRow>
          ))
        )}
      </FieldGroup>
    </div>
  );
}
