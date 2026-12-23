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

/** Кнопка «Excel» в карточке заказа: строка на товар. */
export async function exportOrder(order: Order, lang: "ru" | "uz") {
  const rows = (order.items ?? []).map((i) => {
    const ul = { ru: unitShort(i.unit, "ru"), uz: unitShort(i.unit, "uz") };
    return {
      [lang === "uz" ? "Buyurtma" : "Заказ"]:    order.orderNumber,
      [lang === "uz" ? "Do'kon" : "Магазин"]:     order.shop?.name ?? "",
      [lang === "uz" ? "Agent" : "Агент"]:         order.agent?.name ?? "",
      [lang === "uz" ? "Holat" : "Статус"]:        labelled(ORDER_STATUS_LABEL, order.status, lang),
      [lang === "uz" ? "Mahsulot" : "Товар"]:      i.productName ?? "",
      [lang === "uz" ? "Kod" : "Код"]:             i.productCode ?? "",
      [lang === "uz" ? `Miqdor (${ul.uz})` : `Кол-во (${ul.ru})`]: cleanNum(i.quantity),
      "Цена":   cleanNum(i.unitPrice),
      [lang === "uz" ? "Summa" : "Сумма"]:         cleanNum(i.subtotal),
    };
  });
  await exportToExcel(rows, `order-${order.orderNumber}`);
}
