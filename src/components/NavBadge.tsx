/** Счётчик непрочитанного у пункта меню. Нуля не показывает. */
export function NavBadge({ n }: { n: number }) {
  return n > 0 ? <span className="nav-badge">{n > 99 ? "99+" : n}</span> : null;
}
