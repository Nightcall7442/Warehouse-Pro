import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { Camera, ClipboardList, ImageOff, Loader2, Store } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { PremiumSelect } from "@/components/PremiumSelect";
import { SectionCard } from "@/components/SectionCard";
import { SectionNotice } from "@/components/SectionNotice";
import { AppModal } from "@/components/ui/AppModal";
import { errorText } from "@/lib/error-text";
import { plural } from "@/lib/plural";
import { monthEnd, monthLabel } from "./month";
import { format } from "@/lib/business-time";

/*
  ── Отчёты о визитах ────────────────────────────────────────────────────────

  Мерчандайзер снимает полку, отмечает по каждому товару «стоит / не стоит»,
  пишет цену, промо и что делают конкуренты. Всё это писалось в базу с самого
  начала — и не показывалось НИКОМУ: три ручки (по магазину, по промежутку дат,
  по одному отчёту) не вызывал ни один экран. Из браузера звали только запись.

  Причина, по которой витрину нельзя было просто нарисовать, лежала в хранении:
  photos — массив JSON с data-url внутри, по мегабайту с лишним каждый. Теперь
  список отдаёт их число, а снимок тянется по ссылке
  /api/photos/report/<id>/<номер> — лениво, по одному, и кэшируется браузером.

  Главное число на карточке — представленность: сколько позиций чек-листа
  стоит на полке из отмеченных. Ради него отчёт и заводят; фотография его
  подтверждает, а не заменяет.
*/

type Checklist = Array<{ productId: number; productName: string; present: boolean; price?: string; promoNote?: string }>;

type Report = {
  id: number;
  shopId: number;
  userId: number;
  planId: number;
  photoCount: number;
  checklist: Checklist | null;
  competitorNotes: string | null;
  createdAt: string | Date;
  userName: string | null;
  shopName: string | null;
};

/** Ссылка на снимок отчёта. Постоянная — иначе браузеру нечего кэшировать. */
const photoUrl = (reportId: number, n: number) => `/api/photos/report/${reportId}/${n}`;

/** Сколько позиций чек-листа стоит на полке. */
function presence(checklist: Checklist | null): { present: number; total: number; pct: number | null } {
  const items = checklist ?? [];
  const total = items.length;
  const present = items.filter(i => i.present).length;
  return { present, total, pct: total > 0 ? Math.round((present / total) * 100) : null };
}

const fmtWhen = (v: string | Date) => format(v, "dd.MM HH:mm");

/*
  Цвет доли — по смыслу, а не по красоте: ниже половины полка пустая, и это
  повод ехать в точку, а не оттенок в таблице.
*/
const presenceTone = (pct: number | null) => pct === null ? "var(--color-text-tertiary)"
  : pct >= 80 ? "var(--color-success-text)"
  : pct >= 50 ? "var(--color-warning-text)"
  : "var(--color-danger-text)";

const waiting = <div className="flex justify-center" style={{ padding: 32 }}><Loader2 size={22} className="animate-spin" style={{ color: "var(--color-primary-text)" }} /></div>;

// ── Карточка одного отчёта ────────────────────────────────────────────────────
function ReportCard({ report, onOpen, lang }: { report: Report; onOpen: () => void; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const p = presence(report.checklist);

  return (
    <button type="button" onClick={onOpen} className="report-card">
      <span className="report-card-top">
        <span className="min-w-0">
          <b>{report.shopName ?? t("Магазин удалён", "Do'kon o'chirilgan")}</b>
          <small>{report.userName ?? "—"} · {fmtWhen(report.createdAt)}</small>
        </span>
        {p.pct !== null && <span className="report-card-pct" style={{ color: presenceTone(p.pct) }}>{p.pct}%</span>}
      </span>

      {/* Снимки — превью в ряд. Больше трёх не показываем: остальное в карточке. */}
      {report.photoCount > 0 && (
        <span className="shot-row">
          {Array.from({ length: Math.min(report.photoCount, 3) }, (_, i) => (
            <span key={i} className="shot">
              <PhotoOrIcon
                src={photoUrl(report.id, i)}
                alt={t("Снимок полки", "Javon surati")}
                fallback={<ImageOff size={18} />}
              />
            </span>
          ))}
          {report.photoCount > 3 && <span className="shot">+{report.photoCount - 3}</span>}
        </span>
      )}

      <span className="report-card-facts">
        <span>
          <ClipboardList size={14} />
          {p.total > 0
            ? t(`${p.present} из ${p.total} на полке`, `${p.total} tadan ${p.present} tasi javonda`)
            : t("чек-лист пуст", "ro'yxat bo'sh")}
        </span>
        <span>
          <Camera size={14} />
          {report.photoCount || t("без фото", "fotosiz")}
        </span>
        {report.competitorNotes && (
          <span style={{ color: "var(--color-primary-text)" }}>
            {t("есть заметка о конкурентах", "raqobatchilar haqida izoh bor")}
          </span>
        )}
      </span>
    </button>
  );
}

// ── Развёрнутый отчёт ─────────────────────────────────────────────────────────
function ReportModal({ reportId, onClose, lang }: { reportId: number; onClose: () => void; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const { data, isLoading, error, refetch } = trpc.merchandiser.getReportById.useQuery({ id: reportId });
  const p = presence((data?.checklist ?? null) as Checklist | null);

  return (
    <AppModal open onClose={onClose} maxWidth={720}
      title={data?.shopName ?? t("Отчёт о визите", "Tashrif hisoboti")}
      subtitle={data ? `${data.userName ?? "—"} · ${fmtWhen(data.createdAt)}${data.shopAddress ? ` · ${data.shopAddress}` : ""}` : undefined}>
      {isLoading ? waiting : !data ? (
        <SectionNotice kind="error" message={error ? errorText(error) : t("Отчёт не найден", "Hisobot topilmadi")} onRetry={() => void refetch()} />
      ) : (
        <div className="flex flex-col" style={{ gap: 20 }}>
          {/* Снимки во всю ширину — ради них отчёт и открывают. */}
          {data.photoCount > 0 && (
            <div className="shot-grid">
              {Array.from({ length: data.photoCount }, (_, i) => (
                <a key={i} href={photoUrl(data.id, i)} target="_blank" rel="noreferrer" className="shot">
                  <PhotoOrIcon
                    src={photoUrl(data.id, i)}
                    alt={t(`Снимок ${i + 1}`, `${i + 1}-surat`)}
                    fallback={<ImageOff size={24} />}
                  />
                </a>
              ))}
            </div>
          )}

          <div>
            <div className="list-line" style={{ marginBottom: 6 }}>
              <span className="detail-title" data-small="">{t("Чек-лист выкладки", "Javon ro'yxati")}</span>
              {p.pct !== null && (
                <span>{t(`на полке ${p.present} из ${p.total}`, `${p.total} tadan ${p.present} tasi`)} · <b style={{ color: presenceTone(p.pct) }}>{p.pct}%</b></span>
              )}
            </div>
            {p.total === 0 ? (
              <p className="quiet-line">{t("Чек-лист не заполняли", "Ro'yxat to'ldirilmagan")}</p>
            ) : (
              <div className="shelf-list">
                {((data.checklist ?? []) as Checklist).map(item => (
                  <div key={item.productId}>
                    <span className="min-w-0">
                      <b>{item.productName}</b>
                      {(item.price || item.promoNote) && (
                        <small>
                          {[item.price && `${t("цена", "narx")} ${item.price}`, item.promoNote && `${t("промо", "promo")}: ${item.promoNote}`].filter(Boolean).join(" · ")}
                        </small>
                      )}
                    </span>
                    <span className="state-pill" style={{ "--pill": item.present ? "var(--color-success-text)" : "var(--color-danger-text)" } as CSSProperties}>
                      {item.present ? t("на полке", "javonda") : t("нет", "yo'q")}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {data.competitorNotes && (
            <div>
              <span className="detail-title" data-small="">{t("Конкуренты", "Raqobatchilar")}</span>
              <p style={{ fontSize: 14, color: "var(--color-text-primary)", margin: "6px 0 0", whiteSpace: "pre-wrap", lineHeight: 1.5 }}>
                {data.competitorNotes}
              </p>
            </div>
          )}
        </div>
      )}
    </AppModal>
  );
}

// ── Вкладка «Отчёты» ──────────────────────────────────────────────────────────
export function VisitReports({ month, lang }: { month: string; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const [openId, setOpenId] = useState<number | null>(null);
  const [picked, setPicked] = useState(0);

  const { data, isLoading, error, refetch } = trpc.merchandiser.getReportsByDateRange.useQuery({
    dateFrom: `${month}-01`,
    dateTo: monthEnd(month),
    page: 1,
    pageSize: 200,
  });

  /*
    В отборе — те, кто сдавал отчёты в этом месяце.

    Список брали из агентов, а отчёты сдают мерчандайзеры: выбрать того, чьи
    отчёты на экране, было нельзя, а любой выбранный давал «отчётов нет».
  */
  const people = useMemo(() => {
    const names = new Map(((data?.data ?? []) as Report[]).map(r => [r.userId, r.userName ?? `#${r.userId}`]));
    return [...names].map(([id, name]) => ({ value: String(id), label: name })).sort((a, b) => a.label.localeCompare(b.label));
  }, [data]);
  // Перелистнули на месяц, где выбранный ничего не сдавал, — показываем всех, а не «отчётов нет» под его невидимым именем.
  const agentId = people.some(p => p.value === String(picked)) ? picked : 0;

  /*
    Отбор по сотруднику — на экране, а не запросом.

    Ручка отбирать по сотруднику не умеет, а месяц отчётов у организации — это
    десятки строк, не тысячи. Городить ради этого новый вход в API значит
    менять контракт, которым уже пользуется мобильное приложение.
  */
  const rows = useMemo(() => {
    const all = (data?.data ?? []) as Report[];
    return agentId > 0 ? all.filter(r => r.userId === agentId) : all;
  }, [data, agentId]);
  const cut = data && data.total > data.data.length ? data.total : null;

  const totals = useMemo(() => {
    const withList = rows.filter(r => (r.checklist ?? []).length > 0);
    const present = withList.reduce((s, r) => s + presence(r.checklist).present, 0);
    const total = withList.reduce((s, r) => s + presence(r.checklist).total, 0);
    return {
      reports: rows.length,
      photos: rows.reduce((s, r) => s + r.photoCount, 0),
      pct: total > 0 ? Math.round((present / total) * 100) : null,
    };
  }, [rows]);

  const reportsLine = t(
    `${totals.reports} ${plural(totals.reports, "отчёт", "отчёта", "отчётов")} · ${totals.photos} ${plural(totals.photos, "снимок", "снимка", "снимков")}${totals.pct !== null ? ` · представленность ${totals.pct}%` : ""}`,
    `${totals.reports} hisobot · ${totals.photos} surat${totals.pct !== null ? ` · javonda ${totals.pct}%` : ""}`,
  );

  return (
    <SectionCard icon={ClipboardList} color="teal"
      title={t(`Отчёты о визитах за ${monthLabel(month, lang).toLowerCase()}`, `Tashrif hisobotlari: ${monthLabel(month, lang).toLowerCase()}`)}
      note={totals.reports > 0 ? reportsLine
        : t("Фото полки, чек-лист выкладки и заметки о конкурентах.", "Javon surati, ro'yxat va raqobatchilar haqida izoh.")}
      actions={
        <div className="head-select">
          <PremiumSelect
            value={String(agentId)}
            onChange={v => setPicked(Number(v))}
            width="100%"
            aria-label={t("Сотрудник", "Xodim")}
            options={[
              { value: "0", label: t("Все сотрудники", "Barcha xodimlar") },
              ...people,
            ]}
          />
        </div>
      }>
      {openId !== null && <ReportModal reportId={openId} onClose={() => setOpenId(null)} lang={lang} />}

      {isLoading ? waiting : error && !data ? (
        <SectionNotice kind="error" message={errorText(error)} onRetry={() => void refetch()} />
      ) : rows.length === 0 ? (
        <div className="empty-inline">
          <Store size={30} strokeWidth={1.6} />
          <p>{t("За этот месяц отчётов нет", "Bu oyda hisobot yo'q")}</p>
          <small>
            {t("Отчёт сдаёт мерчандайзер с экрана визита в мобильном приложении.",
               "Hisobotni merchandayzer mobil ilovadagi tashrif ekranidan yuboradi.")}
          </small>
        </div>
      ) : (
        <div className="report-grid">
          {rows.map(r => (
            <ReportCard key={r.id} report={r} lang={lang} onOpen={() => setOpenId(r.id)} />
          ))}
        </div>
      )}
      {cut && (
        <p className="quiet-line" style={{ marginTop: 14, textAlign: "center" }}>
          {t(`Показаны последние ${data!.data.length} отчётов из ${cut}`, `${cut} ta hisobotdan oxirgi ${data!.data.length} tasi ko'rsatildi`)}
        </p>
      )}
    </SectionCard>
  );
}

// ── Отчёты одной точки — для карточки магазина ────────────────────────────────
/**
 * Что привозили с визитов В ЭТУ точку.
 *
 * Отдельно от витрины за месяц, потому что вопрос другой: не «как поработали
 * в сентябре», а «что у этого магазина на полке». Ручка getReportsByShop под
 * это и написана — и до сих пор её не звал никто.
 */
export function ShopVisitReports({ shopId, lang }: { shopId: number; lang: string }) {
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;
  const [openId, setOpenId] = useState<number | null>(null);
  const { data, isLoading, error, refetch } = trpc.merchandiser.getReportsByShop.useQuery({ shopId, page: 1, pageSize: 10 });
  const rows = (data?.data ?? []) as Report[];

  if (isLoading) return waiting;
  if (error && !data) return <SectionNotice kind="error" message={errorText(error)} onRetry={() => void refetch()} />;
  if (rows.length === 0) {
    return <p className="quiet-line">{t("По этой точке отчётов о визитах ещё нет.", "Bu do'kon bo'yicha tashrif hisobotlari yo'q.")}</p>;
  }

  return (
    <div className="flex flex-col" style={{ gap: 8 }}>
      {openId !== null && <ReportModal reportId={openId} onClose={() => setOpenId(null)} lang={lang} />}
      {rows.map(r => {
        const p = presence(r.checklist);
        return (
          <button key={r.id} type="button" onClick={() => setOpenId(r.id)} className="report-line">
            <span className="shot">
              {r.photoCount > 0
                ? <PhotoOrIcon src={photoUrl(r.id, 0)} alt={t("Снимок полки", "Javon surati")} fallback={<ImageOff size={16} />} />
                : <Camera size={16} />}
            </span>
            <span className="min-w-0" style={{ flex: 1 }}>
              <b>{fmtWhen(r.createdAt)} · {r.userName ?? "—"}</b>
              <small>
                {p.total > 0
                  ? t(`на полке ${p.present} из ${p.total}`, `${p.total} tadan ${p.present} tasi`)
                  : t("без чек-листа", "ro'yxatsiz")}
                {r.photoCount > 0 ? ` · ${r.photoCount} ${t("фото", "surat")}` : ""}
              </small>
            </span>
            {p.pct !== null && <span className="report-card-pct" style={{ color: presenceTone(p.pct) }}>{p.pct}%</span>}
          </button>
        );
      })}
    </div>
  );
}
