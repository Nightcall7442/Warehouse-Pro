import { vi } from "vitest";

/**
 * Подделка сервера по одной ручке: готовый ответ, «ждём» или «сбой».
 *
 * Чего в ответах нет, то не пришло — так и бывает при обрыве связи. Проверкам
 * «не загрузилось — это не пусто» нужны ровно эти три состояния, и собирать
 * их заново в каждом файле значило бы каждый раз ошибаться по-своему.
 *
 *     const h = await vi.hoisted(async () => (await import("./helpers/fake-trpc")).fakeServer());
 *     vi.mock("@/providers/trpc", async () => (await import("./helpers/fake-trpc")).fakeTrpc(h));
 */
export const WAIT = "ждём", FAIL = "сбой";

type Mutation = { onSuccess?: (result: unknown) => void } | undefined;

export function fakeServer() {
  return {
    answers: {} as Record<string, unknown>,
    role: "agent",
    /** Что спрашивали: «ручка вход». */
    asked: [] as string[],
    /** Что отправили: ручка и вход. */
    mutate: vi.fn(),
    /** Что спросили заново. */
    refetch: vi.fn(),
    /** Что экран делает с ответом на отправленное: h.after[ручка].onSuccess(ответ). */
    after: {} as Record<string, Mutation>,
    clear() {
      Object.assign(this, { answers: {}, role: "agent", asked: [], after: {} });
      this.mutate.mockClear();
      this.refetch.mockClear();
    },
  };
}

export function fakeTrpc(h: ReturnType<typeof fakeServer>) {
  const ask = (path: string, input: unknown, opts?: { enabled?: boolean }) => {
    const off = opts?.enabled === false;
    if (!off) h.asked.push(`${path} ${JSON.stringify(input ?? null)}`);
    const a = path in h.answers ? h.answers[path] : FAIL;
    const failed = !off && a === FAIL, waiting = !off && a === WAIT;
    return {
      data: off || failed || waiting ? undefined : a, isLoading: waiting, isPending: waiting, isError: failed, isLoadingError: failed, isPaused: false, isRefetching: false,
      error: failed ? new Error("Failed to fetch") : null, refetch: () => h.refetch(path), dataUpdatedAt: 0, fetchNextPage: vi.fn(), hasNextPage: false, isFetchingNextPage: false,
    };
  };
  const at = (path: string[]): unknown => new Proxy(() => undefined, {
    get: (_t, key: string) =>
      key === "useQuery" || key === "useInfiniteQuery" ? (input: unknown, opts?: { enabled?: boolean }) => ask(path.join("."), input, opts)
        : key === "useMutation" ? (opts: Mutation) => {
          h.after[path.join(".")] = opts;
          return { mutate: (v: unknown) => h.mutate(path.join("."), v), isPending: false };
        }
          : key === "useUtils" || key === "useContext" ? () => at(["utils"])
            : at([...path, key]),
    // setData кладёт ответ туда же, откуда читает useQuery: иначе «сохранили — видно» не проверить.
    apply: (_t, _self, [, value]: unknown[]) => {
      if (path[0] === "utils" && path.at(-1) === "setData") h.answers[path.slice(1, -1).join(".")] = value;
    },
  });
  return { trpc: at([]) };
}
