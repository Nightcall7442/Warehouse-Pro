import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { createPortal } from "react-dom"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { useTheme } from "@/hooks/useTheme"

/*
  Сообщения живут в body, а не в #root.

  У #root свой слой (z-index: 1 в index.css), и любое окно ложилось поверх:
  «Сохранить» нажали, сервер отказал, а красная плашка осталась под
  затемнением. На телефоне её закрывало и само окно — человек видел, что
  «кнопка не работает». Здесь её собственный z-index сильнее любого окна.

  Тема — та, что выбрана на сайте. Раньше её спрашивали у next-themes, а он без
  своей обёртки отвечает «как в системе»: на тёмном сайте при светлой Windows
  сообщения были светлыми.
*/
const Toaster = ({ ...props }: ToasterProps) => {
  const { theme } = useTheme()

  return createPortal(
    <Sonner
      theme={theme}
      className="toaster group"
      // Сайт, установленный на iPhone, рисуется и под часами: без этого отступа
      // сообщение ложилось под них. В браузере и на компьютере он прежний.
      offset={{ top: "calc(env(safe-area-inset-top, 0px) + 24px)" }}
      mobileOffset={{ top: "calc(env(safe-area-inset-top, 0px) + 16px)" }}
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          fontFamily: "inherit",
        } as React.CSSProperties
      }
      {...props}
    />,
    document.body,
  )
}

export { Toaster }
