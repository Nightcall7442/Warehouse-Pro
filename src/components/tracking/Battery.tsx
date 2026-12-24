/** Ниже этого телефон живёт под GPS меньше часа. */
const LOW = 20;

/**
 * Заряд телефона значком, а не эмодзи.
 *
 * «🔋» на Android отрисовывается зелёной картинкой независимо от заряда: у
 * агента оставалось семь процентов, а строка выглядела бодро. Здесь заливка
 * равна заряду, и красным она становится там, где телефон живёт меньше часа
 * под GPS.
 */
export function Battery({ level, t }: { level: number; t: (ru: string, uz: string) => string }) {
  const low = level < LOW;
  return (
    <span className="battery" data-low={low || undefined}
      title={low
        ? t("Телефон скоро сядет — точки и фотоотчёты прекратятся",
             "Telefon tez orada o'chadi — nuqtalar va foto hisobotlar to'xtaydi")
        : t("Заряд телефона", "Telefon quvvati")}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
        <rect x="2" y="7" width="17" height="10" rx="2.5" stroke="currentColor" strokeWidth="2" />
        <rect x="4" y="9" width={Math.max(1, Math.round(13 * (level / 100)))} height="6" rx="1" fill="currentColor" />
        <path d="M21 10.5v3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      {level}%
    </span>
  );
}
