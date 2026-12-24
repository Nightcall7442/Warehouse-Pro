import { Check } from "lucide-react";
import { useLang } from "@/i18n";
import { ProgressBar } from "@/components/phone/kit";

interface StepsProps {
  current: number;
  labels: string[];
  /** Для кого заказ: на телефоне имени страницы над шагами нет, и магазин стоит здесь. */
  note?: string;
}

/*
  На телефоне — StepIndicator мобилки v8 (Warehouse-Pro-Mobile,
  app/order/new.tsx): полоса пройденного, номер шага в круге, «Шаг 1 из 3»,
  название шага и точки. Кружки с подписями — для большого экрана: на
  телефоне они съедали высоту и дублировали то, что и так видно.
*/
export function Steps({ current, labels, note }: StepsProps) {
  const { lang } = useLang();
  const total = labels.length;
  return (
    <>
      <div className="order-steps-phone" data-testid="phone-steps">
        <ProgressBar value={(current / total) * 100} height={5} />
        <div>
          <i>{current}</i>
          <p>
            <small>{lang === "uz" ? `Qadam ${current} / ${total}` : `Шаг ${current} из ${total}`}{note && <> · {note}</>}</small>
            <b>{labels[current - 1]}</b>
          </p>
          <span aria-hidden>{labels.map((label, i) => <em key={label} data-state={i + 1 < current ? "done" : i + 1 === current ? "now" : undefined} />)}</span>
        </div>
      </div>

      <ol className="order-steps">
        {labels.map((label, i) => {
          const step = i + 1;
          const state = step < current ? "done" : step === current ? "now" : undefined;
          return (
            <li key={label} data-state={state} aria-current={state === "now" ? "step" : undefined}>
              <i>{state === "done" ? <Check size={16} /> : step}</i>{label}
            </li>
          );
        })}
      </ol>
    </>
  );
}
