import { z } from "zod";
import { SHOP_TEXT_MAX } from "@contracts/shop-text";

/*
  Тексты карточки магазина — не длиннее, чем держит таблица.

  Предела не было, и телефон с двумя номерами и припиской отвергала сама база:
  человек читал «внутренняя ошибка» и не знал, что сократить, а магазин из
  очереди телефона не уходил никогда.
*/
const text = (max: number) => z.string().max(max).optional();

export const shopName = z.string().min(1).max(SHOP_TEXT_MAX.name);
export const shopTexts = {
  ownerName: text(SHOP_TEXT_MAX.ownerName),
  phone: text(SHOP_TEXT_MAX.phone),
  address: text(SHOP_TEXT_MAX.address),
  city: text(SHOP_TEXT_MAX.city),
  district: text(SHOP_TEXT_MAX.district),
  notes: text(SHOP_TEXT_MAX.notes),
};
