import { useState } from "react";
import { Loader2, MessageSquare, Reply, Send, X } from "lucide-react";
import { KpiIcon } from "@/components/KpiIcon";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { useLang } from "@/i18n";
import { errorText } from "@/lib/error-text";
import { format } from "@/lib/business-time";

interface CommentNode {
  id: number;
  content: string;
  createdAt: Date;
  userId: number;
  userName: string | null;
  parentId: number | null;
  replies?: CommentNode[];
}

const initials = (name: string | null) => (name ?? "?").split(/\s+/).map(w => w[0]).join("").toUpperCase().slice(0, 2);

function CommentItem({ comment, onReply }: { comment: CommentNode; onReply: (c: CommentNode) => void }) {
  const { lang } = useLang();
  return (
    <li>
      <div className="talk-row">
        <i aria-hidden>{initials(comment.userName)}</i>
        <div>
          <p><b>{comment.userName ?? "—"}</b><small>{format(new Date(comment.createdAt), "dd.MM.yyyy HH:mm")}</small></p>
          <p className="talk-text">{comment.content}</p>
          {/* Кнопка видна всегда: раньше она появлялась под мышкой, а на телефоне её не было вовсе. */}
          <button type="button" className="talk-reply" onClick={() => onReply(comment)}><Reply size={13} />{lang === "uz" ? "Javob berish" : "Ответить"}</button>
        </div>
      </div>
      {comment.replies && comment.replies.length > 0 && (
        <ul className="talk-replies">{comment.replies.map(r => <CommentItem key={r.id} comment={r} onReply={onReply} />)}</ul>
      )}
    </li>
  );
}

/** Переписка по заказу: офис и агент — в одном месте, с ответами. */
export function OrderComments({ orderId }: { orderId: number }) {
  const { lang } = useLang();
  const t = (ru: string, uz: string) => (lang === "uz" ? uz : ru);
  const [content, setContent] = useState("");
  const [replyTo, setReplyTo] = useState<CommentNode | null>(null);
  const utils = trpc.useUtils();

  const { data: comments } = trpc.order.listComments.useQuery({ orderId });
  const addComment = trpc.order.addComment.useMutation({
    onSuccess: () => {
      setContent("");
      setReplyTo(null);
      utils.order.listComments.invalidate({ orderId });
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const handleSubmit = () => {
    if (!content.trim() || addComment.isPending) return;
    addComment.mutate({ orderId, content: content.trim(), parentId: replyTo?.id ?? undefined });
  };
  const list = (comments ?? []) as CommentNode[];

  return (
    <section className="section-card" data-testid="order-comments">
      <div className="section-card-head">
        <div className="card-title"><KpiIcon icon={MessageSquare} color="blue" size={38} />
          <div><h2>{t("Комментарии", "Izohlar")}</h2>{comments && list.length === 0 && <p>{t("Пока никто не писал", "Hozircha hech kim yozmagan")}</p>}</div>
        </div>
      </div>
      {list.length > 0 && <ul className="talk">{list.map(c => <CommentItem key={c.id} comment={c} onReply={setReplyTo} />)}</ul>}
      <div className="talk-new">
        {replyTo && (
          <p>
            <Reply size={14} /><span>{t("Ответ", "Javob")}: {replyTo.userName ?? "—"} — «{replyTo.content}»</span>
            <button type="button" onClick={() => setReplyTo(null)} aria-label={t("Не отвечать", "Javobni bekor qilish")}><X size={16} /></button>
          </p>
        )}
        <div>
          <textarea className="neo-input" rows={1} value={content} onChange={e => setContent(e.target.value)}
            placeholder={t("Написать комментарий…", "Izoh yozish…")} aria-label={t("Комментарий", "Izoh")}
            onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSubmit(); } }} />
          <button type="button" className="tool-btn tool-btn-cta" data-tone="primary" onClick={handleSubmit} disabled={!content.trim() || addComment.isPending} aria-label={t("Отправить", "Yuborish")}>
            {addComment.isPending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
          </button>
        </div>
      </div>
    </section>
  );
}
