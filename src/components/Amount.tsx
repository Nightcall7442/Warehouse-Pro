import { useCurrency } from "@/hooks/useCurrency";
import { fitEm } from "@/lib/fit-em";

/*
  Крупная сумма: цифры — крупно, «млн сум» — мелко рядом.

  «36.6M сум» одним кеглем не помещалось в плитку: «сум» уезжало на вторую
  строку, а на планшете число торчало за край карточки. Единица — подпись к
  числу, ей не нужен тот же размер. Полная сумма — в подсказке.
*/
export function Amount({ value, short, unitSize = "max(12px, 0.5em)", className }: {
  value: number | string | null | undefined; short?: boolean; unitSize?: string; className?: string;
}) {
  const { fmt } = useCurrency();
  const text = fmt(value, short ? true : undefined);
  // «18,4 млн сум» → «18,4» и «млн сум»; знак валюты спереди («$ 120») — тоже подпись.
  const m = /^(\D*?)([-−]?\d[\d\s\u00a0.,]*\d|\d)(.*)$/u.exec(text);
  if (!m) return <span className={className}>{text}</span>;
  const unit = (s: string) => s.trim() && <span style={{ fontSize: unitSize, fontWeight: 600, letterSpacing: 0, color: "var(--color-text-tertiary)" }}>{s.trim()}</span>;
  return (
    <span className={className} title={short ? fmt(value) : undefined} style={{ whiteSpace: "nowrap", fontSize: fitEm(m[2], `${m[1]}${m[3]}`) }}>
      {unit(m[1])}{m[1].trim() && " "}{m[2]}{m[3].trim() && <>{"\u00a0"}{unit(m[3])}</>}
    </span>
  );
}
