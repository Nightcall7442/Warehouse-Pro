import { useState } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { PremiumSelect } from "@/components/PremiumSelect";
import { trpc } from "@/providers/trpc";
import { useLang } from "@/i18n";
import { notify } from "@/lib/toast";
import { FieldGroup, Field, FieldRow, SaveBar, SetWait, SwitchRow } from "./ui";
import { OneCShops } from "./OneCShops";
import { OneCJournal } from "./OneCJournal";
import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw, Search, Upload, XCircle } from "lucide-react";
import { errorText } from "@/lib/error-text";
import { QueryErrorFallback } from "@/components/QueryErrorFallback";
import { bizDateTimeText } from "@/lib/business-time";

/**
 * 1С — рабочее место директора, а не список ручек.
 *
 * ── Что было ────────────────────────────────────────────────────────────────
 *
 * Экран рассказывал про «Bridge-сервер» и переменные окружения ONEC_*, которых
 * никто не читал; мастер подключения был написан, но нигде не смонтирован;
 * магазины с контрагентами 1С не сопоставлял никто — обмен не мог заработать
 * ни у одного клиента.
 *
 * ── Что теперь ──────────────────────────────────────────────────────────────
 *
 * Порядок сверху вниз повторяет порядок подключения:
 *   1. Подключение: адрес публикации OData, логин, пароль, конфигурация.
 *      «Проверить связь» сверяет имена пресета со структурой базы клиента.
 *   2. Что выбрать в 1С: организация, склад, тип цен — списки из самой 1С.
 *   3. Магазины ↔ контрагенты: автоматически, потом руками что осталось.
 *   4. Обмен: загрузить номенклатуру, выгрузить очередь, журнал с «Повторить».
 */

type Preset = "bp_uz" | "ut" | "custom";

export function OneCSettings() {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const { confirm, dialog } = useConfirm();
  const utils = trpc.useUtils();

  const presetsQ = trpc.onec.presets.useQuery();
  const configQ = trpc.onec.wizard.getConfig.useQuery();
  const statusQ = trpc.onec.status.useQuery();
  const saved = configQ.data ?? null;

  // ── 1. Подключение ────────────────────────────────────────────────────────
  const EMPTY = {
    url: "", username: "", password: "", preset: "bp_uz" as Preset, nameOverrides: "",
    organizationKey: "", warehouseKey: "", priceTypeKey: "",
    enabled: false, syncProducts: true, syncOrders: true, syncCounterparties: true, syncPayments: false, intervalMinutes: "60",
  };
  const [form, setForm] = useState(EMPTY);
  // Форма заполняется сохранённым один раз, когда оно пришло — тем же приёмом, что CompanySettings.
  const [hydratedFrom, setHydratedFrom] = useState<unknown>(null);
  if (saved && hydratedFrom !== saved) {
    setHydratedFrom(saved);
    setForm(f => ({
      ...f,
      url: saved.url, username: saved.username, preset: (saved.preset as Preset) ?? "bp_uz",
      nameOverrides: saved.nameOverrides ? JSON.stringify(saved.nameOverrides, null, 2) : "",
      organizationKey: saved.organizationKey ?? "", warehouseKey: saved.warehouseKey ?? "", priceTypeKey: saved.priceTypeKey ?? "",
      enabled: saved.enabled, syncProducts: saved.syncProducts ?? true, syncOrders: saved.syncOrders ?? true,
      syncCounterparties: saved.syncCounterparties, syncPayments: saved.syncPayments, intervalMinutes: String(saved.intervalMinutes ?? 60),
    }));
  }
  const set = <K extends keyof typeof form>(k: K) => (v: (typeof form)[K]) => setForm(f => ({ ...f, [k]: v }));

  const parseOverrides = (): Record<string, unknown> | null | "bad" => {
    if (!form.nameOverrides.trim()) return null;
    try { return JSON.parse(form.nameOverrides) as Record<string, unknown>; } catch { return "bad"; }
  };

  const test = trpc.onec.wizard.testConnection.useMutation({
    onError: (e) => notify.error(errorText(e)),
  });
  const runTest = () => {
    const overrides = parseOverrides();
    if (overrides === "bad") { notify.error(t("Переопределения имён — не JSON", "Nom almashtirishlar JSON emas")); return; }
    test.mutate({ url: form.url, username: form.username, password: form.password || undefined, preset: form.preset, nameOverrides: overrides ?? undefined });
  };

  const save = trpc.onec.wizard.saveConfig.useMutation({
    onSuccess: () => {
      notify.success(t("Настройки 1С сохранены", "1C sozlamalari saqlandi"));
      setForm(f => ({ ...f, password: "" }));
      utils.onec.wizard.getConfig.invalidate(); utils.onec.status.invalidate(); utils.onec.wizard.lists.invalidate();
    },
    onError: (e) => notify.error(errorText(e)),
  });
  const runSave = () => {
    const overrides = parseOverrides();
    if (overrides === "bad") { notify.error(t("Переопределения имён — не JSON", "Nom almashtirishlar JSON emas")); return; }
    save.mutate({
      url: form.url, username: form.username, password: form.password || undefined, preset: form.preset, nameOverrides: overrides,
      organizationKey: form.organizationKey || null, warehouseKey: form.warehouseKey || null, priceTypeKey: form.priceTypeKey || null,
      enabled: form.enabled, syncProducts: form.syncProducts, syncOrders: form.syncOrders, syncCounterparties: form.syncCounterparties, syncPayments: form.syncPayments,
      intervalMinutes: Math.min(1440, Math.max(5, Number(form.intervalMinutes) || 60)),
    });
  };

  // ── 2. Списки из 1С ───────────────────────────────────────────────────────
  const listsQ = trpc.onec.wizard.lists.useQuery(undefined, { enabled: Boolean(saved), retry: false });
  const structure = trpc.onec.wizard.checkStructure.useMutation({ onError: (e) => notify.error(errorText(e)) });

  // ── 3. Обмен ─────────────────────────────────────────────────────
  const refreshExchange = () => { utils.onec.journal.list.invalidate(); utils.onec.status.invalidate(); };
  const syncProducts = trpc.onec.syncProducts.useMutation({
    onSuccess: (r) => { notify.success(t(`Номенклатура: ${r.synced} позиций, ошибок ${r.errors}${r.blockedByPlan ? `, не поместилось в тариф ${r.blockedByPlan}` : ""}`, `Nomenklatura: ${r.synced} ta, xato ${r.errors}`)); refreshExchange(); },
    onError: (e) => notify.error(errorText(e)),
  });
  const runQueue = trpc.onec.runQueue.useMutation({
    onSuccess: (r) => {
      notify.success(t(`Очередь: выгружено ${r.done}, отказов ${r.failed}, ждут решения ${r.skipped}`, `Navbat: yuklandi ${r.done}, xato ${r.failed}, qaror kutmoqda ${r.skipped}`));
      if ("error" in r.bank) notify.error(t(`Сверка безнала: ${r.bank.error}`, `Naqdsiz solishtirish: ${r.bank.error}`));
      else if (r.bank.matched > 0 || r.bank.pending > 0) notify.success(t(`Безнал: по выписке 1С подтверждено ${r.bank.matched}, ждут ${r.bank.pending}`, `Naqdsiz: 1C ko'chirmasi bo'yicha tasdiqlandi ${r.bank.matched}, kutmoqda ${r.bank.pending}`));
      refreshExchange();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const [issued, setIssued] = useState<{ secret: string; header: string } | null>(null);
  const issueSecret = trpc.onec.wizard.issueWebhookSecret.useMutation({
    onSuccess: (r) => setIssued({ secret: r.secret, header: r.header }),
    onError: (e) => notify.error(errorText(e)),
  });

  const status = statusQ.data;
  const presetOptions = Object.entries(presetsQ.data ?? {}).map(([value, l]) => ({ value, label: lang === "uz" ? l.uz : l.ru }));
  const toOptions = (rows?: Array<{ key: string; name: string }>) => (rows ?? []).map(r => ({ value: r.key, label: r.name }));
  const fmt = (iso: string | null | undefined) => (iso ? bizDateTimeText(iso, "ru") : t("ещё не было", "hali bo'lmagan"));
  const toggle = (k: "enabled" | "syncProducts" | "syncOrders" | "syncCounterparties" | "syncPayments", label: string) =>
    <SwitchRow key={k} label={label} checked={form[k]} onChange={set(k)} />;

  // Пустая форма при заведённом подключении — не «не настроено»: «Сохранить» сняло бы выбор организации, склада и цен.
  if (configQ.isLoadingError) return <QueryErrorFallback onRetry={() => void configQ.refetch()} />;
  if (configQ.data === undefined) return <SetWait rows={6} />;

  return (
    <div>
      {dialog}

      {/* Состояние — одной полосой: подключено ли, идёт ли обмен, что в очереди. */}
      {status?.configured && (
        <FieldGroup first>
          <div className="wells" data-text="">
            {[
              [t("Связь", "Aloqa"), status.lastTestOk === null ? t("не проверяли", "tekshirilmagan") : status.lastTestOk ? t("есть", "bor") : t("нет", "yo'q")],
              [t("Обмен по расписанию", "Jadval bo'yicha"), status.enabled ? t(`каждые ${status.schedule?.intervalMinutes} мин`, `har ${status.schedule?.intervalMinutes} daqiqa`) : t("выключен", "o'chiq")],
              [t("Последний обмен", "Oxirgi almashinuv"), fmt(status.lastSyncAt)],
              [t("Очередь", "Navbat"), `${status.queue.pending ?? 0} · ${t("отказов", "xato")} ${status.queue.failed ?? 0}`],
            ].map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}
          </div>
          {status.lastError && (
            <div className="notice" data-tone="danger" role="alert">
              <AlertTriangle size={17} />
              <div><b>{t("Последний отказ", "Oxirgi xatolik")}</b><p style={{ overflowWrap: "anywhere" }}>{status.lastError}</p></div>
            </div>
          )}
        </FieldGroup>
      )}

      {/* 1. Подключение */}
      <FieldGroup first={!status?.configured} title={t("Подключение к 1С", "1C ga ulanish")}
        note={t(
          "Нужна публикация базы 1С на веб-сервере с включённым стандартным интерфейсом OData и пользователь 1С с правами на справочники и документы реализации. Как это сделать — в docs/onec.md; дописывать что-либо в 1С не требуется.",
          "1C bazasi veb-serverda standart OData interfeysi bilan nashr etilgan bo'lishi va ma'lumotnomalar hamda sotuv hujjatlariga huquqli 1C foydalanuvchisi kerak. Qanday qilish — docs/onec.md da; 1C ga hech narsa yozish shart emas.",
        )}>
        <FieldRow>
          <Field label={t("Адрес публикации", "Nashr manzili")} hint={t("Например, https://1c.company.uz/buh — /odata/standard.odata допишется само", "Masalan, https://1c.company.uz/buh — /odata/standard.odata o'zi qo'shiladi")}>
            <input className="neo-input font-data" value={form.url} onChange={e => set("url")(e.target.value)} placeholder="https://1c.company.uz/buh" />
          </Field>
          <Field label={t("Конфигурация", "Konfiguratsiya")}>
            <PremiumSelect value={form.preset} options={presetOptions.length ? presetOptions : [{ value: "bp_uz", label: "1С:Бухгалтерия 8 для Узбекистана" }]} onChange={v => set("preset")(v as Preset)} width="100%" />
          </Field>
          <Field label={t("Пользователь 1С", "1C foydalanuvchisi")}>
            <input className="neo-input" value={form.username} onChange={e => set("username")(e.target.value)} autoComplete="off" />
          </Field>
          <Field label={t("Пароль", "Parol")} hint={saved ? t("Пусто — оставить сохранённый", "Bo'sh — saqlanganini qoldirish") : undefined}>
            <input className="neo-input" type="password" value={form.password} onChange={e => set("password")(e.target.value)} autoComplete="new-password" placeholder={saved ? "••••••••" : ""} />
          </Field>
          {form.preset === "custom" && (
            <Field wide label={t("Переопределения имён (JSON)", "Nom almashtirishlar (JSON)")}
              hint={t("Поверх пресета Бухгалтерии: например {\"sale\":{\"set\":\"Document_РеализацияТоваровУслуг\"}}. Что именно назвать — подскажет проверка связи.", "Buxgalteriya preseti ustidan; nimani nomlashni aloqa tekshiruvi aytadi.")}>
              <textarea className="neo-input font-data" rows={5} value={form.nameOverrides} onChange={e => set("nameOverrides")(e.target.value)} />
            </Field>
          )}
        </FieldRow>
        <div className="set-acts">
          <button type="button" className="neo-btn" onClick={runTest} disabled={test.isPending || !form.url || !form.username}>
            {test.isPending ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
            {t("Проверить связь", "Aloqani tekshirish")}
          </button>
          {saved && (
            <button type="button" className="neo-btn" onClick={() => structure.mutate()} disabled={structure.isPending}>
              {structure.isPending ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
              {t("Проверить структуру сохранённого", "Saqlangan tuzilmani tekshirish")}
            </button>
          )}
        </div>
        {test.data && (
          <div className="notice" data-tone={test.data.ok ? "success" : "danger"}>
            {test.data.ok ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
            <div>
              <p>
                {test.data.ok
                  ? t(`Связь есть: ${test.data.structure.sets} наборов, проверено имён ${test.data.structure.checked}, расхождений ${test.data.structure.problems.length}`, `Aloqa bor: ${test.data.structure.sets} to'plam, tekshirildi ${test.data.structure.checked}, farq ${test.data.structure.problems.length}`)
                  : test.data.error}
              </p>
              <p className="set-hint font-data">{test.data.url}</p>
              {test.data.ok && test.data.structure.problems.length > 0 && <Problems rows={test.data.structure.problems} t={t} />}
            </div>
          </div>
        )}
        {structure.data && (
          <div className="notice" data-tone={structure.data.problems.length ? "warning" : "success"}>
            {structure.data.problems.length ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
            <div>
              <p>{t(`Проверено имён ${structure.data.checked}, расхождений ${structure.data.problems.length}`, `Tekshirildi ${structure.data.checked}, farq ${structure.data.problems.length}`)}</p>
              {structure.data.problems.length > 0 && <Problems rows={structure.data.problems} t={t} />}
            </div>
          </div>
        )}
      </FieldGroup>

      {/* 2. Что выбрать в 1С */}
      <FieldGroup title={t("Что выбрать в 1С", "1C da nimani tanlash")}
        note={saved ? undefined : t("Сначала сохраните подключение — списки читаются из самой 1С.", "Avval ulanishni saqlang — ro'yxatlar 1C ning o'zidan o'qiladi.")}>
        {saved && (listsQ.isError ? (
          <div className="notice" data-tone="danger" role="alert"><AlertTriangle size={17} /><p>{errorText(listsQ.error)}</p></div>
        ) : (
          <FieldRow>
            <Field label={t("Организация", "Tashkilot")} hint={t("От чьего имени проводится реализация", "Sotuv kimning nomidan o'tkaziladi")}>
              <PremiumSelect value={form.organizationKey} options={toOptions(listsQ.data?.organizations)} onChange={set("organizationKey")} width="100%" disabled={listsQ.isLoading} />
            </Field>
            <Field label={t("Склад", "Ombor")} hint={t("Откуда списывается товар в 1С", "1C da tovar qaysi ombordan chiqadi")}>
              <PremiumSelect value={form.warehouseKey} options={toOptions(listsQ.data?.warehouses)} onChange={set("warehouseKey")} width="100%" disabled={listsQ.isLoading} />
            </Field>
            <Field label={t("Тип цен", "Narx turi")} hint={t("Откуда брать цену номенклатуры при загрузке", "Yuklashda narx qayerdan olinadi")}>
              <PremiumSelect value={form.priceTypeKey} options={toOptions(listsQ.data?.priceTypes)} onChange={set("priceTypeKey")} width="100%" disabled={listsQ.isLoading} />
            </Field>
            <Field label={t("Интервал обмена, мин", "Almashinuv oralig'i, daq")} hint={t("От 5 минут до суток", "5 daqiqadan bir kungacha")}>
              <input className="neo-input font-data" inputMode="numeric" value={form.intervalMinutes} onChange={e => set("intervalMinutes")(e.target.value.replace(/[^0-9]/g, ""))} />
            </Field>
          </FieldRow>
        ))}
        <div className="set-switches">
          {toggle("enabled", t("Обмен по расписанию включён", "Jadval bo'yicha almashinuv yoqilgan"))}
          {toggle("syncProducts", t("Номенклатура из 1С", "1C dan nomenklatura"))}
          {toggle("syncCounterparties", t("Контрагенты из 1С", "1C dan kontragentlar"))}
          {toggle("syncOrders", t("Доставленные заказы → реализация", "Yetkazilgan buyurtmalar → sotuv"))}
          {toggle("syncPayments", t("Оплаты: наличные → ПКО, безнал ← поступления на счёт", "To'lovlar: naqd → KKO, naqdsiz ← hisobga tushumlar"))}
        </div>
        <SaveBar onSave={runSave} isPending={save.isPending} disabled={!form.url || !form.username || (!saved && !form.password)}
          label={t("Сохранить", "Saqlash")}
          hint={t("Пароль хранится зашифрованным; в журнал попадают адрес и логин.", "Parol shifrlangan saqlanadi; jurnalga manzil va login tushadi.")} />
      </FieldGroup>

      {saved && <OneCShops />}

      {/* 3. Обмен и журнал */}
      {saved && (
        <FieldGroup title={t("Обмен", "Almashinuv")}>
          <div className="wells" data-text="">
            {[
              [t("Номенклатура получена", "Nomenklatura olindi"), fmt(status?.lastProductSync)],
              [t("Заказы выгружены", "Buyurtmalar yuborildi"), fmt(status?.lastOrderSync)],
              [t("Отказов обмена", "Almashinuv xatolari"), String(status?.errors ?? 0)],
            ].map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}
          </div>
          <div className="set-acts">
            <button type="button" className="neo-btn" onClick={() => syncProducts.mutate()} disabled={syncProducts.isPending}>
              {syncProducts.isPending ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
              {t("Загрузить номенклатуру из 1С", "1C dan nomenklaturani yuklash")}
            </button>
            <button type="button" className="neo-btn" onClick={() => runQueue.mutate()} disabled={runQueue.isPending || !status?.ready}
              title={status?.ready ? undefined : t("Выберите организацию, склад и тип цен", "Tashkilot, ombor va narx turini tanlang")}>
              {runQueue.isPending ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />}
              {t("Выгрузить очередь сейчас", "Navbatni hozir yuklash")}
            </button>
          </div>
          <OneCJournal onChanged={refreshExchange} />
        </FieldGroup>
      )}

      {/* Вебхуки из 1С в Warehouse Pro: остатки и оплаты, если их шлёт сама 1С. */}
      {saved && (
        <FieldGroup title={t("Секрет для вебхуков из 1С", "1C vebhuklari uchun maxfiy kalit")}
          note={t("Нужен только если 1С сама шлёт оплаты и остатки на /api/webhooks/1c/payment и /api/webhooks/1c/stock. Показывается один раз: на сервере хранится отпечаток.", "Faqat 1C o'zi to'lov va qoldiqlarni /api/webhooks/1c/… ga yuborsa kerak. Bir marta ko'rsatiladi: serverda izi saqlanadi.")}>
          {issued ? (
            <>
              <p className="set-secret" data-left="">{issued.header}: {issued.secret}</p>
              <div className="set-acts"><button type="button" className="neo-btn" onClick={() => setIssued(null)}>{t("Я скопировал", "Nusxaladim")}</button></div>
            </>
          ) : (
            <button type="button" className="neo-btn" disabled={issueSecret.isPending}
              onClick={async () => {
                const ok = await confirm({
                  title: t("Выпустить новый секрет?", "Yangi maxfiy kalit chiqarilsinmi?"),
                  message: t("Прежний перестанет работать сразу — вебхуки 1С будут отклоняться, пока новый не вписан на стороне 1С.", "Eskisi darhol ishlamay qoladi — yangisi 1C tomonda kiritilmaguncha vebhuklar rad etiladi."),
                  confirmText: t("Выпустить", "Chiqarish"), danger: true,
                });
                if (ok) issueSecret.mutate();
              }}>
              {saved.webhookSecretIssued ? t("Выпустить заново", "Qayta chiqarish") : t("Выпустить секрет", "Maxfiy kalit chiqarish")}
            </button>
          )}
        </FieldGroup>
      )}
    </div>
  );
}

/** Расхождения пресета с базой клиента: что и где называется иначе. */
function Problems({ rows, t }: { rows: Array<{ set: string; field: string; about: string; setExists: boolean }>; t: (ru: string, uz: string) => string }) {
  return (
    <ul className="set-problems">
      {rows.map(p => (
        <li key={`${p.set}.${p.field}`}>
          <b>{p.about}</b> — <span className="font-data">{p.set}.{p.field}</span>: {p.setExists ? t("поля нет", "maydon yo'q") : t("набора нет — OData для него не включён или имя иное", "to'plam yo'q — OData yoqilmagan yoki nomi boshqa")}
        </li>
      ))}
    </ul>
  );
}
