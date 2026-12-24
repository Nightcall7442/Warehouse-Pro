import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { tt } from "@/i18n";
import { notify } from "@/lib/toast";

/** Скопировать значение: галочка — только когда буфер его принял. */
export function CopyButton({ text, label = "Скопировать" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(text)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })
      .catch(() => notify.error(tt("Скопируйте вручную", "Qo'lda nusxalang")));
  };
  return (
    <button type="button" onClick={copy} aria-label={label} title={label} className="mon-copy">
      {copied ? <Check size={15} data-done="" /> : <Copy size={15} />}
    </button>
  );
}
