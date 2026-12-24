/** Сколько знаков помещается в карточку товара (db/schema.ts, products). Описание база держит с запасом. */
export const PRODUCT_TEXT_MAX = { code: 50, barcode: 100, name: 255, category: 100, packLabel: 30, description: 10_000 } as const;
