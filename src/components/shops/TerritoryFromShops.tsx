import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { useTranslate } from "@/i18n";
import { notify } from "@/lib/toast";
import { errorText } from "@/lib/error-text";
import { AppModal } from "@/components/ui/AppModal";
import { ModalFoot } from "@/components/ui/ModalFoot";
import { SectionNotice } from "@/components/SectionNotice";

/**
 * Собрать территории из магазинов.
 *
 * Территории заводили только руками — по одной, с названием, цветом и
 * координатами. У арендатора с двумя сотнями точек, где город и район уже
 * заполнены в карточке каждого магазина, это работа на вечер, и ровно та, где
 * машина вернее человека: данные для неё уже есть.
 *
 * Сначала показать, потом делать: предпросмотр считает и ничего не меняет,
 * человек видит города с числом точек и решает, тот ли это разрез.
 */
export function TerritoryFromShops({ onClose }: { onClose: () => void }) {
  const t = useTranslate();
  const utils = trpc.useUtils();
  const [byPlace, setByPlace] = useState<"city" | "district">("city");
  const preview = trpc.territory.previewFromShops.useQuery({ by: byPlace });

  const fromShops = trpc.territory.createFromShops.useMutation({
    onSuccess: (r) => {
      utils.territory.list.invalidate();
      utils.shop.list.invalidate();
      utils.shop.territories.invalidate();
      notify.success(t(
        `Создано территорий: ${r.created}, привязано магазинов: ${r.assigned}`,
        `Territoriyalar: ${r.created} ta, do'konlar: ${r.assigned} ta`,
      ));
      onClose();
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const p = preview.data;
  const empty = !!p && p.items.length === 0;
  const nothing = !p || (p.toCreate === 0 && p.toAssign === 0);
  /*
    Кнопка называется тем, что сделает.

    Было «Создать N» — и при N = 0 она сообщала «делать нечего», хотя привязать
    магазины ещё требовалось. Хуже другое: ноль получается по трём разным
    причинам — поле не заполнено ни у кого, территории на все города уже
    заведены, магазины и так разложены, — и в каждом случае делать надо разное.
  */
  const action = !p || nothing ? t("Делать нечего", "Bajariladigan ish yo'q")
    : p.toCreate > 0 && p.toAssign > 0
      ? t(`Создать ${p.toCreate} и привязать ${p.toAssign}`, `${p.toCreate} ta yaratib ${p.toAssign} ta bog'lash`)
      : p.toCreate > 0
        ? t(`Создать ${p.toCreate}`, `${p.toCreate} ta yaratish`)
        : t(`Привязать ${p.toAssign} магазинов`, `${p.toAssign} ta do'konni bog'lash`);

  // Почему ноль — по порядку убывания вероятности.
  const why = !p || !nothing ? null
    : p.withoutPlace === p.totalShops
      ? byPlace === "city"
        ? t("Ни у одного магазина не заполнен город. Заполните его в карточках — или соберите по районам.",
            "Hech bir do'konda shahar to'ldirilmagan. Kartochkalarda to'ldiring yoki tumanlar bo'yicha yig'ing.")
        : t("Ни у одного магазина не заполнен район. Заполните его в карточках — или соберите по городам.",
            "Hech bir do'konda tuman to'ldirilmagan. Kartochkalarda to'ldiring yoki shaharlar bo'yicha yig'ing.")
      : t(`Территории на все ${p.items.length} мест уже заведены, и магазины по ним разложены. Создавать и привязывать нечего.`,
          `Barcha ${p.items.length} ta joy uchun territoriyalar bor va do'konlar taqsimlangan.`);

  return (
    <AppModal open onClose={onClose} maxWidth={520} title={t("Собрать из магазинов", "Do'konlardan yig'ish")}
      subtitle={t("По городу или району из карточек магазинов", "Do'kon kartochkasidagi shahar yoki tuman bo'yicha")}
      footer={<ModalFoot onCancel={onClose} label={action} busy={fromShops.isPending} disabled={nothing || preview.isFetching} onSubmit={() => fromShops.mutate({ by: byPlace })} testId="territory-from-shops" />}
    >
      <div className="seg" data-fill="" role="group" aria-label={t("Собирать", "Yig'ish")}>
        {(["city", "district"] as const).map(k => (
          <button key={k} type="button" aria-pressed={byPlace === k} onClick={() => setByPlace(k)}>
            {k === "city" ? t("По городам", "Shaharlar") : t("По районам", "Tumanlar")}
          </button>
        ))}
      </div>

      {preview.isError ? <SectionNotice kind="error" message={errorText(preview.error)} onRetry={() => preview.refetch()} />
        : !p ? <p className="pick-empty">{t("Считаю…", "Hisoblanmoqda…")}</p>
        : empty ? <p className="pick-empty">{p.totalShops === 0
            ? t("Действующих магазинов нет — собирать не из чего.", "Faol do'konlar yo'q.")
            : byPlace === "city"
              ? t(`Ни у одного из ${p.totalShops} магазинов не заполнен город. Заполните его в карточках — или соберите по районам.`,
                  `${p.totalShops} ta do'konning hech birida shahar to'ldirilmagan. Kartochkalarda to'ldiring yoki tumanlar bo'yicha yig'ing.`)
              : t(`Ни у одного из ${p.totalShops} магазинов не заполнен район. Заполните его в карточках — или соберите по городам.`,
                  `${p.totalShops} ta do'konning hech birida tuman to'ldirilmagan. Kartochkalarda to'ldiring yoki shaharlar bo'yicha yig'ing.`)}</p>
        : (
          <>
            {/* Что именно получится — списком, а не одним числом: разнобой в
                написании города виден только глазами. */}
            <div className="chips">
              {p.items.map(i => (
                <span key={i.name} data-old={i.exists ? "" : undefined} title={i.exists ? t("территория уже есть", "territoriya bor") : undefined}>
                  {i.name}<b>{i.shops}</b>
                </span>
              ))}
            </div>
            {why && <div className="notice"><p>{why}</p></div>}
            {/* Магазины без города видны всегда, а не только когда получился
                ноль: иначе человек создаст территории, недосчитается половины
                точек и не поймёт, где они. */}
            {p.withoutPlace > 0 && p.withoutPlace < p.totalShops && (
              <div className="notice" data-tone="warning"><p>
                {byPlace === "city"
                  ? t(`У ${p.withoutPlace} из ${p.totalShops} магазинов город не заполнен — они останутся без территории.`,
                      `${p.totalShops} tadan ${p.withoutPlace} tasida shahar yo'q — ular territoriyasiz qoladi.`)
                  : t(`У ${p.withoutPlace} из ${p.totalShops} магазинов район не заполнен — они останутся без территории.`,
                      `${p.totalShops} tadan ${p.withoutPlace} tasida tuman yo'q — ular territoriyasiz qoladi.`)}
              </p></div>
            )}
            {!nothing && <p className="modal-note" style={{ marginTop: 10 }}>{t("Магазины, уже стоящие в территориях, не тронутся.", "Territoriyada turgan do'konlarga tegilmaydi.")}</p>}
          </>
        )}
    </AppModal>
  );
}
