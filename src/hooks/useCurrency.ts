import { trpc } from "@/providers/trpc";
import { useMemo } from "react";
import { useLang } from "@/i18n";
import { compactNumber } from "@/lib/compact-number";
import { currencySymbolFor } from "@contracts/currency-word";

interface SettingsData {
  currencySymbol?: string;
  currency?: string;
  symbolPosition?: "before" | "after";
}

export function useCurrency() {
  const { lang } = useLang();
  const { data: settings } = trpc.settings.get.useQuery(undefined, {
    staleTime: 1000 * 60 * 10,
  }) as { data: SettingsData | null };

  const symbol   = currencySymbolFor(settings?.currencySymbol, lang);
  const currency = settings?.currency       ?? "UZS";
  const position = settings?.symbolPosition ?? "after";

  const fmt = useMemo(() => {
    return (amount: string | number | null | undefined, opts?: { decimals?: number } | boolean) => {
      const num     = Number(amount ?? 0);
      const compact = opts === true;
      const decimals = (typeof opts === "object" ? opts?.decimals : undefined) ?? 0;

      let formatted: string;
      if (compact) {
        formatted = compactNumber(num, lang);
      } else {
        formatted = num.toLocaleString("ru-RU", {
          minimumFractionDigits: decimals,
          maximumFractionDigits: decimals,
        });
      }
      return position === "before"
        ? `${symbol} ${formatted}`
        : `${formatted} ${symbol}`;
    };
  }, [symbol, position, lang]);

  /*
    Слово валюты для бумаги: печатные формы русские при любом языке экрана
    (акт сверки, накладные), и узбекское «so'm» в русском документе было бы
    той же ошибкой, что русское «сум» на узбекском экране.
  */
  const symbolRu = currencySymbolFor(settings?.currencySymbol, "ru");

  return { fmt, symbol, symbolRu, currency };
}
