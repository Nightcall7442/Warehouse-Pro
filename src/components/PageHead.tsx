import type { ReactNode } from "react";

/**
 * Заголовок страницы — один на всё приложение: имя, подпись, действия справа.
 *
 * До него у каждой страницы был свой: 24 или 26 точек, с отступом и без, а на
 * телефоне «Товары» стояли дважды — в шапке приложения и ещё раз под ней, и
 * список начинался с середины экрана. Имя раздела на телефоне пишет шапка
 * (Layout), здесь остаются только действия.
 */
export function PageHead({ title, subtitle, actions, quiet, badge }: {
  title: ReactNode; subtitle?: ReactNode; actions?: ReactNode;
  /** На телефоне подпись не нужна: «Управление каталогом» там ничего не сообщает. */
  quiet?: boolean;
  /** Рядом с именем: состояние документа. */
  badge?: ReactNode;
}) {
  return (
    <div className="page-head" data-quiet={quiet || undefined} data-bare={!actions || undefined}>
      <div className="min-w-0">
        <div className="page-head-name">
          <h1>{title}</h1>
          {badge}
        </div>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-head-actions">{actions}</div>}
    </div>
  );
}
