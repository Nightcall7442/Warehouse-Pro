import type { MouseEvent, ReactNode } from "react";
import { Minus, Package, Plus } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { PhotoOrIcon } from "@/components/PhotoOrIcon";
import { useTranslate } from "@/i18n";

/**
 * Карточка товара — одна на «Каталог» и на шаг «Товары» нового заказа.
 *
 * На снимке только кнопка: арендаторы жаловались, что надпись мешает
 * разглядеть товар. Наличие, остаток и «Продать первым» стоят под снимком.
 */
export function ProductTile({ testId, name, photoUrl, out, on, onOpen, onPick, corner, children, foot }: {
  testId: string;
  name: string;
  photoUrl?: string | null;
  /** Товара нет: снимок бледнее, кнопки на нём нет. */
  out: boolean;
  /** Уже в заказе — золотая рамка. */
  on: boolean;
  /** Каталог: снимок и слова открывают карточку товара. */
  onOpen?: () => void;
  /** Новый заказ: нажатие в любое место кладёт товар. */
  onPick?: () => void;
  /** Кнопка в углу снимка (QtyCorner). */
  corner?: ReactNode;
  /** Под именем: артикул, цена, остаток. */
  children: ReactNode;
  /** Ниже слов — кнопка упаковки. */
  foot?: ReactNode;
}) {
  const shot = <PhotoOrIcon src={photoUrl} fallback={<Package size={30} />} />;
  const text = <><b>{name}</b>{children}</>;
  return (
    <div className="goods-card" data-testid={testId} data-out={out || undefined} data-on={on || undefined}
      data-pick={(onPick && !out && !on) || undefined} onClick={onPick}>
      <div className="goods-photo">
        {onOpen
          ? <button type="button" className="goods-shot" onClick={onOpen} aria-label={name}>{shot}</button>
          : <span className="goods-shot">{shot}</span>}
        {corner}
      </div>
      {onOpen
        ? <button type="button" className="goods-text" onClick={onOpen}>{text}</button>
        : <div className="goods-text">{text}</div>}
      {foot}
    </div>
  );
}

/** Угол снимка: «положить», а у набранного — «− 3 +». Глазу — кружок 38 точек, пальцу — 48. */
export function QtyCorner({ count, icon: Icon, addLabel, onAdd, onLess, addTestId, stepperTestId, countTestId }: {
  /** Сколько уже в заказе; null — ещё не положен. */
  count: ReactNode | null;
  icon: LucideIcon;
  addLabel: string;
  onAdd: () => void;
  onLess: () => void;
  addTestId: string;
  stepperTestId?: string;
  countTestId?: string;
}) {
  const t = useTranslate();
  // На шаге «Товары» нажатие в карточку само кладёт товар: дальше кнопки оно не идёт.
  const own = (act?: () => void) => (e: MouseEvent) => { e.stopPropagation(); act?.(); };
  if (count == null) {
    return <button type="button" className="goods-add" aria-label={addLabel} onClick={own(onAdd)} data-testid={addTestId}><i><Icon size={17} /></i></button>;
  }
  return (
    <div className="goods-stepper" data-testid={stepperTestId} onClick={own()}>
      <button type="button" aria-label={t("Меньше", "Kamroq")} onClick={own(onLess)}><Minus size={17} /></button>
      <span data-testid={countTestId}>{count}</span>
      <button type="button" aria-label={t("Больше", "Ko'proq")} onClick={own(onAdd)}><Plus size={17} /></button>
    </div>
  );
}
