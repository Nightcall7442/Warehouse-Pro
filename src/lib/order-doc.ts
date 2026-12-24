import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../api/router";
import { PAYMENT } from "@/components/orders/theme-tokens";
import { format } from "@/lib/business-time";
import type { CompanyInfo, OrderDocData } from "@/lib/documents";
import { labelled, ORDER_STATUS_LABEL } from "@/lib/entity-labels";
import { exportToExcel } from "@/lib/excel";
import { cleanNum } from "@/lib/invoice-templates";
import { unitShort } from "@/lib/units";

type Order = NonNullable<inferRouterOutputs<AppRouter>["order"]["getById"]>;

/** Заказ — в том виде, в каком его печатают накладная, счёт и ТОРГ-12. */
export function orderDocData(order: Order, { seller, footerNote, currency, lang }: {
  seller: CompanyInfo; footerNote: OrderDocData["footerNote"]; currency: OrderDocData["currency"]; lang: string;
}): OrderDocData {
  // ИНН/ПИНФЛ магазина печатается в реквизитах покупателя, если указан.
  const buyer: CompanyInfo = {
    name:    order.shop?.name ?? "",
    address: order.shop?.address ?? "",
    inn:     order.shop?.taxId ?? undefined,
  };
  const pm = PAYMENT[order.paymentMethod ?? "cash"];
  return {
    number:   order.orderNumber,
    date:     order.createdAt ? format(new Date(order.createdAt), "dd.MM.yyyy") : "",
    seller,
    buyer,
    items:    (order.items ?? []).map((i) => ({
      name:  i.productName ?? "",
      code:  i.productCode ?? "",
      unit:  unitShort(i.unit),
      qty:   Number(i.deliveredQuantity ?? i.quantity),
      price: Number(i.unitPrice),
      total: Number(i.subtotal),
      orderedQty: Number(i.quantity),
      deliveredQty: i.deliveredQuantity != null ? Number(i.deliveredQuantity) : undefined,
      returnReason: i.returnReason ?? undefined,
      vatRate: i.vatRate,
    })),
    subtotal: Number(order.subtotal),
    discount: Number(order.discount ?? 0),
    total:    Number(order.total),
    notes:    order.notes ?? "",
    currency,
    paymentMethodLabel: pm ? (lang === "uz" ? pm.uz : pm.ru) : undefined,
    paymentMethodColor: pm?.color,
    shopOwner:  order.shop?.ownerName ?? undefined,
    shopPhone:  order.shop?.phone ?? undefined,
    territoryName: order.shop?.territoryName ?? undefined,
    agentName:  order.agent?.name ?? undefined,
    agentPhone: order.agent?.phone ?? undefined,
    courierName: order.courier?.name ?? undefined,
    shopDebt:   order.shop?.debt != null ? Number(order.shop.debt) : undefined,
    footerNote,
  };
}

/**
 * Кнопка «Excel» в карточке заказа: строка на товар.
 *
 * Единица стояла в НАЗВАНИИ колонки («Кол-во (шт)»), а колонки берутся по
 * первой строке: у заказа, где рядом штуки и килограммы, количество всего, что
 * не в штуках, в файл не попадало. Числа уходили текстом — ни сложить, ни
 * отсортировать.
 */
export async function exportOrder(order: Order, lang: "ru" | "uz") {
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const items = order.items ?? [];
  const brought = items.some(i => i.deliveredQuantity != null);
  const sum = t("Сумма", "Summa");
  const rows = items.map(i => ({
    [t("Заказ", "Buyurtma")]:  order.orderNumber,
    [t("Магазин", "Do'kon")]:  order.shop?.name ?? "",
    [t("Агент", "Agent")]:     order.agent?.name ?? "",
    [t("Статус", "Holat")]:    labelled(ORDER_STATUS_LABEL, order.status, lang),
    [t("Товар", "Mahsulot")]:  i.productName ?? "",
    [t("Код", "Kod")]:         i.productCode ?? "",
    [t("Ед.", "Birlik")]:      unitShort(i.unit, lang),
    [t("Заказано", "Buyurtma qilingan")]: Number(i.quantity),
    ...(brought ? { [t("Доставлено", "Yetkazilgan")]: Number(i.deliveredQuantity ?? i.quantity) } : {}),
    [t("Цена", "Narx")]:       Number(i.unitPrice),
    [sum]:                     Number(i.subtotal),
  }));
  const discount = Number(order.discount ?? 0);
  const money = (n: number) => cleanNum(n);
  await exportToExcel(rows, `order-${order.orderNumber}`, t("Заказ", "Buyurtma"), [
    `${t("Заказ", "Buyurtma")} ${order.orderNumber}`,
    order.shop?.name,
    // Скидка — на весь заказ, в строках её нет: без этих слов «ИТОГО» не сходилось с накладной.
    discount > 0 && t(`скидка ${money(discount)}, к оплате ${money(Number(order.total))}`, `chegirma ${money(discount)}, to'lanadi ${money(Number(order.total))}`),
  ].filter(Boolean).join(" · "), { sum: [sum] });
}
