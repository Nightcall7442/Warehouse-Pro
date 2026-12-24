import { z } from "zod";
import { TRPCError } from "@trpc/server";

/*
  Координата приходит строкой и строкой же ложится в DECIMAL. Проверка границ
  жила в двух местах из четырёх: карточка магазина в вебе принимала широту 910,
  и магазин уезжал с карты вместе с проверкой визитов.
*/
const within = (limit: number) => (v: string) => v.trim() !== "" && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= limit;

export const latitude = z.string().refine(within(90), "Широта должна быть от -90 до 90");
export const longitude = z.string().refine(within(180), "Долгота должна быть от -180 до 180");

/** Поля формы: пустая строка — «не менять», null — стереть. */
export const latitudeField = z.preprocess(v => (v === "" ? undefined : v), latitude.nullable().optional());
export const longitudeField = z.preprocess(v => (v === "" ? undefined : v), longitude.nullable().optional());

/** Половина точки — не точка: магазин с одной широтой не на карте и не в проверке визита. */
export function assertWholePoint(p: { gpsLat?: string | null; gpsLng?: string | null }): void {
  if ((p.gpsLat === undefined) !== (p.gpsLng === undefined) || (p.gpsLat === null) !== (p.gpsLng === null)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Координаты магазина — широта и долгота вместе" });
  }
}
