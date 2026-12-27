/**
 * Разбор x-client-version: «web/1.4.2» или «mobile/2.0.1». Всё, что не
 * похоже на это, — unknown: метка из произвольной строки раздула бы метрику.
 */
export function clientVersionOf(header: string | undefined): { client: string; version: string } {
  const m = /^(web|mobile)\/([0-9A-Za-z.+-]{1,32})$/.exec((header ?? "").trim());
  return m ? { client: m[1], version: m[2] } : { client: "unknown", version: "unknown" };
}

/**
 * «mobile/1.1.5» — для журнала запросов; своего заголовка нет — нет и поля.
 *
 * Счётчик client_requests_total говорит, сколько запросов пришло от версии, но
 * не какие: по журналу было не понять, у кого вылетает экран — у тех, кто ещё
 * на прежней программе, или у обновившихся.
 */
export function clientLabel(header: string | undefined): string | undefined {
  const { client, version } = clientVersionOf(header);
  return client === "unknown" ? undefined : `${client}/${version}`;
}
