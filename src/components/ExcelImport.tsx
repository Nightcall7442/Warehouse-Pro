import { useRef, useState } from "react";
import type { inferRouterOutputs } from "@trpc/server";
import { CheckCircle2, Download, FileSpreadsheet, FileUp, Info, Loader2, Upload } from "lucide-react";
import { IMPORT_MAX_FILE_MB } from "@contracts/import-limits";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { useInvalidateOrderCaches } from "@/hooks/useOrderCacheSync";
import { useIsMobile } from "@/hooks/use-mobile";
import { errorText } from "@/lib/error-text";
import { saveBase64 } from "@/lib/save-file";
import { notify } from "@/lib/toast";
import { plural } from "@/lib/plural";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { MiniStat } from "@/components/kpi/parts";
import { SectionNotice } from "@/components/SectionNotice";
import { KpiIcon } from "@/components/KpiIcon";
import { ImportColumns, ImportLines, ImportRows } from "@/components/import/ImportReport";
import type { AppRouter } from "../../api/router";

type Answers = inferRouterOutputs<AppRouter>["import"];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    // «data:…;base64,ДАННЫЕ»: у пустого файла после запятой ничего нет.
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error ?? new Error("read"));
    reader.readAsDataURL(file);
  });
}

/**
 * Загрузка товаров или магазинов из Excel.
 *
 * Файл сначала целиком проверяется, и только потом кнопка загружает. Раньше
 * предпросмотр показывал пять строк под английскими именами полей, а что не
 * так с остальными, выяснялось, когда половина файла уже в базе; файл из
 * одних повторов не говорил ничего вовсе.
 */
export function ExcelImport({ type, onDone, onCancel }: { type: "products" | "shops"; onDone: () => void; onCancel: () => void }) {
  const t = useTranslate();
  const phone = useIsMobile();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [refused, setRefused] = useState("");
  const [over, setOver] = useState(false);
  const goods = type === "products";

  const utils = trpc.useUtils();
  const invalidateOrderCaches = useInvalidateOrderCaches();
  const check = trpc.import.previewImport.useMutation();
  const load = trpc.import.executeImport.useMutation({
    // Магазины приходят с долгами, товары — с остатками: устарело всё, где они посчитаны.
    onSuccess: () => { invalidateOrderCaches(); void utils.territory.invalidate(); },
  });
  const result = load.data, seen = check.data;

  const take = async (picked: File | undefined) => {
    if (!picked || load.isPending) return;
    load.reset(); check.reset(); setFile(null); setRefused("");
    if (picked.size > IMPORT_MAX_FILE_MB * 1024 * 1024) {
      setRefused(t(`Файл больше ${IMPORT_MAX_FILE_MB} МБ. Уберите из него картинки или разбейте на части`, `Fayl ${IMPORT_MAX_FILE_MB} MB dan katta. Rasmlarni olib tashlang yoki qismlarga bo'ling`));
      return;
    }
    try {
      const next = { name: picked.name, base64: await fileToBase64(picked) };
      setFile(next);
      check.mutate({ type, base64: next.base64, filename: next.name });
    } catch {
      setRefused(t("Файл не читается. Закройте его в Excel и выберите ещё раз", "Fayl o'qilmayapti. Uni Excelda yoping va qaytadan tanlang"));
    }
  };
  const pick = () => input.current?.click();
  const start = () => file && load.mutate({ type, base64: file.base64, filename: file.name });
  // Загруженное должно появиться в списке, чем бы ни закрыли окно.
  const close = () => { if (!load.isPending) (result ? onDone : onCancel)(); };

  const getTemplate = trpc.import.downloadTemplate.useQuery({ type }, { enabled: false });
  const template = async () => {
    const { data, error } = await getTemplate.refetch();
    if (data) saveBase64(data.base64, data.filename);
    else notify.error(errorText(error, t("Шаблон не скачался. Попробуйте ещё раз", "Shablon yuklanmadi. Qaytadan urinib ko'ring")));
  };

  const many = (n: number) => goods
    ? t(`${n} ${plural(n, "товар", "товара", "товаров")}`, `${n} ta mahsulot`)
    : t(`${n} ${plural(n, "магазин", "магазина", "магазинов")}`, `${n} ta do'kon`);
  const failure = refused || (check.isError ? errorText(check.error, t("Файл не проверился", "Fayl tekshirilmadi")) : "");

  const foot = result
    ? <ModalFoot onCancel={pick} cancelLabel={t("Другой файл", "Boshqa fayl")} icon={CheckCircle2} label={t("Готово", "Tayyor")} onSubmit={onDone} testId="import-done" />
    : seen
      ? <ModalFoot onCancel={close} icon={Upload} note={load.isPending && t("Загружаем. Не закрывайте страницу, пока не увидите итог", "Yuklanmoqda. Natija chiqquncha sahifani yopmang")} label={seen.ready > 0 ? t(`Загрузить ${many(seen.ready)}`, `${seen.ready} tasini yuklash`) : t("Загружать нечего", "Yuklaydigan narsa yo'q")}
          onSubmit={start} busy={load.isPending} disabled={seen.ready === 0} testId="import-start" />
      : <ModalFoot onCancel={onCancel} icon={FileUp} label={check.isPending ? t("Проверяем файл…", "Fayl tekshirilmoqda…") : t("Выбрать файл", "Fayl tanlash")} onSubmit={pick} busy={check.isPending} testId="import-pick" />;

  return (
    <AppModal open onClose={close} dirty={!!file && !result} maxWidth={760} footer={foot}
      title={goods ? t("Загрузка товаров", "Mahsulotlarni yuklash") : t("Загрузка магазинов", "Do'konlarni yuklash")}
      subtitle={file ? file.name : t("Из файла Excel или CSV", "Excel yoki CSV faylidan")}>
      {result ? <Loaded result={result} many={many} />
        : seen ? <Checked seen={seen} busy={load.isPending} onOther={pick} error={load.isError ? `${errorText(load.error, t("Не загрузилось.", "Yuklanmadi."))} ${t("Уже заведённое второй раз не запишется.", "Kiritilganlari ikkinchi marta yozilmaydi.")}` : ""} onRetry={start} />
        : (
          <div className="import-first">
            {failure && <SectionNotice kind="error" message={failure} onRetry={file ? () => check.mutate({ type, base64: file.base64, filename: file.name }) : pick} retryLabel={file ? undefined : t("Выбрать", "Tanlash")} />}
            <button type="button" className="import-drop" data-over={over || undefined} disabled={check.isPending} onClick={pick} data-testid="import-drop"
              onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
              onDrop={e => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); }}>
              <KpiIcon icon={check.isPending ? Loader2 : FileSpreadsheet} color="green" size={52} iconSize={26} />
              <b>{check.isPending
                ? t("Проверяем каждую строку", "Har bir qatorni tekshiryapmiz")
                : phone ? t("Выберите файл с телефона", "Telefondan fayl tanlang") : t("Перетащите файл сюда или нажмите, чтобы выбрать", "Faylni shu yerga tashlang yoki tanlash uchun bosing")}</b>
              <small>{t(`.xlsx или .csv, до ${IMPORT_MAX_FILE_MB} МБ и 20 000 строк`, `.xlsx yoki .csv, ${IMPORT_MAX_FILE_MB} MB va 20 000 qatorgacha`)}</small>
            </button>
            <div className="pick-box" data-h="free">
              <div className="line-row">
                <KpiIcon icon={Download} color="amber" size={40} iconSize={18} />
                <span>
                  <b>{t("Шаблон с примером", "Namunali shablon")}</b>
                  <small>{t("Столбцы уже подписаны, на втором листе — что в них писать", "Ustunlar nomlangan, ikkinchi varaqda — ularga nima yoziladi")}</small>
                </span>
                <button type="button" className="row-btn" onClick={() => void template()} disabled={getTemplate.isFetching} data-testid="import-template">
                  {getTemplate.isFetching ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} {t("Скачать", "Yuklab olish")}
                </button>
              </div>
            </div>
            <p className="quiet-line"><Info size={15} aria-hidden /> {t("Сначала файл проверится целиком. До кнопки «Загрузить» ничего не записывается.", "Avval fayl to'liq tekshiriladi. «Yuklash» tugmasigacha hech narsa yozilmaydi.")}</p>
          </div>
        )}
      {/* Значение сбрасывается: иначе исправленный файл с тем же именем второй раз не выбрать. */}
      <input ref={input} type="file" accept=".xlsx,.csv" className="hidden" data-testid="import-file"
        onChange={e => { void take(e.target.files?.[0]); e.target.value = ""; }} />
    </AppModal>
  );
}

/** Что показала проверка: итоги, что исправить, как поняты столбцы, первые строки. */
function Checked({ seen, busy, onOther, error, onRetry }: { seen: Answers["previewImport"]; busy: boolean; onOther: () => void; error: string; onRetry: () => void }) {
  const t = useTranslate();
  return (
    <div className="import-report" aria-busy={busy}>
      {error && <SectionNotice kind="error" message={error} onRetry={onRetry} />}
      <div className="mini-stats" data-testid="import-totals">
        <MiniStat label={t("Новых", "Yangi")} value={seen.ready} tone={seen.ready > 0 ? "success" : undefined} />
        <MiniStat label={t("Уже есть", "Allaqachon bor")} value={seen.skippedCount} />
        <MiniStat label={t("С ошибкой", "Xatoli")} value={seen.errorCount} tone={seen.errorCount > 0 ? "danger" : undefined} />
      </div>
      {seen.totalRows === 0 && <p className="quiet-line">{t("Под заголовками нет ни одной строки.", "Sarlavhalar ostida birorta ham qator yo'q.")}</p>}
      <ImportLines tone="danger" lines={seen.errors} count={seen.errorCount} title={t("Исправьте в файле", "Faylda tuzating")}
        hint={seen.ready > 0 ? t("Остальное можно загрузить сейчас, а исправленный файл — потом: уже заведённое не повторится.", "Qolganini hozir yuklash mumkin, tuzatilgan faylni esa keyin: kiritilganlari takrorlanmaydi.") : undefined} />
      <ImportLines tone="warning" lines={seen.notes} count={seen.notes.length} title={t("Обратите внимание", "E'tibor bering")} />
      <ImportLines lines={seen.skipped} count={seen.skippedCount} title={t("Уже есть — пропустим", "Allaqachon bor — o'tkazib yuboramiz")} folded />
      <ImportColumns columns={seen.columns} ignored={seen.ignored} />
      <ImportRows columns={seen.columns} rows={seen.preview} total={seen.totalRows} />
      {!busy && <button type="button" className="row-btn import-other" onClick={onOther} data-testid="import-other"><FileUp size={15} /> {t("Выбрать другой файл", "Boshqa fayl tanlash")}</button>}
    </div>
  );
}

function Loaded({ result, many }: { result: Answers["executeImport"]; many: (n: number) => string }) {
  const t = useTranslate();
  const some = result.success > 0;
  return (
    <div className="import-report">
      <div className="done-word" data-testid="import-result">
        <KpiIcon icon={some ? CheckCircle2 : Info} color={some ? "green" : "gray"} size={52} iconSize={26} />
        <p>{some
          ? <>{t("Загружено:", "Yuklandi:")} <b>{many(result.success)}</b></>
          : result.errorCount > 0 ? <b>{t("Ничего не загрузилось", "Hech narsa yuklanmadi")}</b> : <b>{t("Нового в файле нет — всё уже заведено", "Faylda yangi narsa yo'q — hammasi kiritilgan")}</b>}</p>
      </div>
      <ImportLines tone="danger" lines={result.errors} count={result.errorCount} title={t("Не загружено", "Yuklanmadi")}
        hint={t("Исправьте эти строки и загрузите файл ещё раз: уже заведённое не повторится.", "Shu qatorlarni tuzatib, faylni yana yuklang: kiritilganlari takrorlanmaydi.")} />
      <ImportLines tone="warning" lines={result.notes} count={result.notes.length} title={t("Обратите внимание", "E'tibor bering")} />
      <ImportLines lines={result.skipped} count={result.skippedCount} title={t("Уже было — пропущено", "Allaqachon bor edi — o'tkazib yuborildi")} folded />
    </div>
  );
}
