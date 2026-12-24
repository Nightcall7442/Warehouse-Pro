import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createRouter, adminQuery, authedQuery, operatorQuery, can } from "./middleware";
import { getDb } from "./queries/connection";
import { recordedAtInput } from "./lib/event-time";
import { monthlyOrderRoom } from "./lib/plan-limits";
import { VanService, assertVanSelling, planAllowsVan, vanEnabled } from "./services/van";
import { VanSettlement } from "./services/van-settlement";

/*
  Ван-селлинг.

  Машины и тумблер — директор. Загрузка и сдача — склад, тем же правом, что
  перемещения. Вечерний расчёт — склад и касса сразу: нужны оба права.
  Продаёт водитель машины или офис за него; чья машина — решает сервис.
*/
const id = z.number().int().positive();
const quantity = z.number().positive().max(1e6);
const money = z.number().min(0).max(1e12);
const items = z.array(z.object({ productId: id, quantity })).min(1).max(300);
const actorOf = (ctx: { user: { id: number; name: string; role: string } }) => ({ id: ctx.user.id, name: ctx.user.name, role: ctx.user.role });

const stockQuery = operatorQuery.use(can("warehouse.adjust"));
const cashQuery = operatorQuery.use(can("payments.accept"));
const settleQuery = operatorQuery.use(can("warehouse.adjust")).use(can("payments.accept"));

export const vanRouter = createRouter({
  /** Тумблер и тариф: что показывать в настройках и в меню. */
  status: authedQuery.query(async ({ ctx }) => ({
    enabled: planAllowsVan(ctx.tenant.plan) && await vanEnabled(getDb(), ctx.tenant.id),
    planAllows: planAllowsVan(ctx.tenant.plan),
  })),

  setEnabled: adminQuery
    .input(z.object({ enabled: z.boolean() }))
    .mutation(({ input, ctx }) => VanService.setEnabled(getDb(), ctx.tenant.id, ctx.tenant.plan, actorOf(ctx), input.enabled)),

  list: authedQuery.query(({ ctx }) => VanService.list(getDb(), ctx.tenant.id, actorOf(ctx))),

  save: adminQuery
    .input(z.object({ id: id.optional(), name: z.string().min(1).max(100), plate: z.string().max(20).nullable().optional(), driverId: id.nullable(), status: z.enum(["active", "inactive"]).optional() }))
    .mutation(async ({ input, ctx }) => {
      await assertVanSelling(getDb(), ctx.tenant.id, ctx.tenant.plan);
      return VanService.save(getDb(), ctx.tenant.id, actorOf(ctx), input);
    }),

  /** Выезд с последнего расчёта: кузов, продажи, сколько сдать. */
  day: authedQuery
    .input(z.object({ vanId: id }))
    .query(({ input, ctx }) => VanSettlement.day(getDb(), ctx.tenant.id, actorOf(ctx), input.vanId)),

  move: stockQuery
    .input(z.object({ vanId: id, direction: z.enum(["load", "unload"]), items, note: z.string().max(300).optional(), idempotencyKey: z.string().min(8).max(64).optional() }))
    .mutation(async ({ input, ctx }) => {
      await assertVanSelling(getDb(), ctx.tenant.id, ctx.tenant.plan);
      return VanService.move(getDb(), ctx.tenant.id, actorOf(ctx), input);
    }),

  shops: authedQuery
    .input(z.object({
      search: z.string().max(100).optional(),
      /** Где стоит водитель: ближайшие магазины первыми. */
      near: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
    }).optional())
    .query(({ input, ctx }) => VanService.shops(getDb(), ctx.tenant.id, actorOf(ctx), input ?? {})),

  quote: authedQuery
    .input(z.object({ vanId: id, shopId: id, items }))
    .query(({ input, ctx }) => VanService.quote(getDb(), ctx.tenant.id, actorOf(ctx), input)),

  sale: authedQuery
    .input(z.object({
      vanId: id, shopId: id, items, paymentMethod: z.enum(["cash", "card", "transfer", "debt"]),
      paidAmount: money.optional(), expectedTotal: money, notes: z.string().max(500).optional(), idempotencyKey: z.string().min(8).max(100),
      recordedAt: recordedAtInput,
    }))
    .mutation(async ({ input, ctx }) => {
      await assertVanSelling(getDb(), ctx.tenant.id, ctx.tenant.plan);
      // Тот же предел заказов за месяц, что у обычного оформления.
      const room = await monthlyOrderRoom(getDb(), ctx.tenant.id, ctx.tenant.plan);
      if (!room.allowed) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Достигнут предел тарифа по заказам за месяц (${room.current} из ${room.limit}). Перейдите на старший тариф.` });
      }
      return VanService.sale(getDb(), ctx.tenant.id, actorOf(ctx), input);
    }),

  /** Вечерний расчёт. Тумблер не спрашивается: закрыть начатое можно всегда. */
  settle: settleQuery
    .input(z.object({
      vanId: id, lines: z.array(z.object({ productId: id, expected: quantity, returned: z.number().min(0).max(1e6) })).max(1000),
      cashExpected: money, cashReceived: money, note: z.string().max(300).optional(),
    }))
    .mutation(({ input, ctx }) => VanSettlement.settle(getDb(), ctx.tenant.id, actorOf(ctx), input)),

  settlements: operatorQuery
    .input(z.object({ vanId: id.optional() }).optional())
    .query(({ input, ctx }) => VanSettlement.history(getDb(), ctx.tenant.id, input?.vanId)),

  debts: authedQuery.query(({ ctx }) => VanSettlement.debts(getDb(), ctx.tenant.id, actorOf(ctx))),

  repay: cashQuery
    .input(z.object({ userId: id, amount: money, note: z.string().max(300).optional() }))
    .mutation(({ input, ctx }) => VanSettlement.repay(getDb(), ctx.tenant.id, actorOf(ctx), input)),
});
