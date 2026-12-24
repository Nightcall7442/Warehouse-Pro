/** Сколько знаков помещается в карточку магазина (db/schema.ts, shops). Заметки база держит с запасом. */
export const SHOP_TEXT_MAX = { name: 255, ownerName: 255, phone: 20, address: 500, city: 100, district: 100, notes: 10_000 } as const;
