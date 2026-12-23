import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { notify } from "@/lib/toast";
import { FlaskConical, Copy, Loader2, Check } from "lucide-react";
import { Section, Input, BtnPrimary } from "./ui";
import { errorText } from "@/lib/error-text";

/**
 * Песочница для интеграторов.
 *
 * ── Зачем это здесь ─────────────────────────────────────────────────────────
 *
 * Чужая сторона, которая подключается к выгрузке заказов, обязана где-то
 * проверить листание, снимок и отказы. Без песочницы она проверяет это на
 * боевых данных настоящего арендатора — с его суммами и телефонами его
 * магазинов на чужом экране. ТЗ BEKDRINKS это прямо запрещает.
 *
 * ── Почему ключ показывается один раз ───────────────────────────────────────
 *
 * Потому что хранится только его отпечаток. Показать повторно нечего, и
 * поэтому здесь он выделен, а не спрятан в уведомление: уведомление исчезнет
 * через секунды, а этот ключ придётся передавать человеку.
 */
export function SandboxSection() {
  const utils = trpc.useUtils();
  const [partner, setPartner] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  /* Для показа жюри (/demo, Pitch Day): остатки, себестоимость, супервайзер. */
  const [forPitch, setForPitch] = useState(false);
  const [issued, setIssued] = useState<{ key: string; name: string; orders: number; tenantId: number; forPitch: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const create = trpc.tenant.createSandbox.useMutation({
    onSuccess: (r) => {
      setIssued({ key: r.key, name: r.name, orders: r.contents.orders, tenantId: r.tenantId, forPitch: r.pitch !== null });
      setPartner(""); setEmail(""); setPassword(""); setForPitch(false);
      utils.tenant.list.invalidate();
      notify.success("Песочница готова");
    },
    onError: (e) => notify.error(errorText(e)),
  });

  const submit = () => {
    if (partner.trim().length < 2) { notify.error("Назовите интегратора"); return; }
    if (!email.includes("@")) { notify.error("Нужен адрес почты"); return; }
    if (password.length < 8) { notify.error("Пароль минимум 8 символов"); return; }
    create.mutate({ partnerName: partner.trim(), ownerEmail: email.trim(), ownerPassword: password, forPitch });
  };

  return (
    <Section title="Песочница для интеграторов" icon={FlaskConical} color="purple">
      <p className="set-note">
        Отдельная организация с выдуманными данными: {" "}
        <b>320 заказов</b> за три месяца, магазины,
        товары, агенты и курьеры. Партнёр проверяет на ней выгрузку и отказы, не касаясь боевых
        данных. Ключ выдаётся с приметой <code>wp_test_</code>, и каждый ответ помечен средой.
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px" }}>
        <Input label="Интегратор" value={partner} onChange={e => setPartner(e.target.value)} placeholder="BEKDRINKS / ASTRA" />
        <Input label="Почта для входа" value={email} onChange={e => setEmail(e.target.value)} placeholder="integrator@example.com" />
        <Input label="Пароль" type="password" value={password} onChange={e => setPassword(e.target.value)} placeholder="минимум 8 символов" />
      </div>

      <label className="set-text flex items-start gap-3 cursor-pointer" style={{ padding: "14px 0" }}>
        <input type="checkbox" checked={forPitch} onChange={e => setForPitch(e.target.checked)} data-testid="sandbox-for-pitch" className="flex-shrink-0" style={{ width: 20, height: 20, accentColor: "var(--color-primary)" }} />
        <span>
          <b style={{ color: "var(--color-text-primary)" }}>Для показа жюри (/demo)</b> — положить остатки на склад,
          проставить себестоимость и добавить супервайзера, чтобы заказ можно было оформить руками.
        </span>
      </label>

      <BtnPrimary onClick={submit} disabled={create.isPending}>
        {create.isPending
          ? <><Loader2 size={16} className="animate-spin" /> Заполняем данными…</>
          : <><FlaskConical size={16} /> Создать песочницу</>}
      </BtnPrimary>

      {issued && (
        <div className="set-group">
          <p className="set-note"><b>{issued.name}</b> · № {issued.tenantId} · {issued.orders} заказов</p>
          <p className="set-secret">{issued.key}</p>
          <button type="button" className="neo-btn" style={{ minHeight: 44, marginTop: 12 }}
            onClick={() => {
              navigator.clipboard.writeText(issued.key)
                .then(() => { setCopied(true); notify.success("Ключ скопирован"); })
                .catch(() => notify.error("Скопируйте вручную"));
            }}>
            {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Скопирован" : "Скопировать"}
          </button>
          <p className="set-hint">
            Ключ показывается один раз — храним только его отпечаток. Передайте его партнёру
            защищённым каналом, не письмом и не в переписке.
          </p>
          {issued.forPitch && (
            <p data-testid="sandbox-pitch-env" className="set-hint">
              Для страницы /demo впишите в Railway (сервис warehouse-pro → Variables):{" "}
              <code>PITCH_DEMO_TENANT_ID={issued.tenantId}</code> и <code>PITCH_DEMO_API_KEY</code> = ключ выше.
              Ключ только на чтение и только к этой песочнице — его покажут жюри на /pitch.
            </p>
          )}
        </div>
      )}
    </Section>
  );
}
