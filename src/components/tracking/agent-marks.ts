import { cssVar } from "@/lib/css-var";
import { format } from "@/lib/business-time";
import type { TrackedAgent } from "./agent-roster";

/**
 * Метки людей на карте: двигаются, а не рисуются заново.
 *
 * Каждый опрос — раз в полминуты — снимал все метки и ставил их снова. Открытая
 * подсказка закрывалась сама, пока её читали, а живые точки мигали всей картой.
 * Метка заводится один раз, дальше меняется то, что изменилось.
 */
export interface AgentMark { pm: YandexPlacemark; where: string; looks: string; says: string }

/**
 * Подписи карты собираются строкой и уходят в innerHTML самой карты. Имя
 * магазина и имя сотрудника вводит человек, и кавычка в названии («Магазин
 * "Меркурий"») ломала бы разметку подсказки, а угловая скобка — не только её.
 */
export function esc(value: string): string {
  return value.replace(/[&<>"]/g, c =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;");
}

type T = (ru: string, uz: string) => string;

const pin = (color: string, letter: string) => `data:image/svg+xml,${encodeURIComponent(`
  <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
    <circle cx="20" cy="20" r="18" fill="${color}" stroke="white" stroke-width="3"/>
    <circle cx="20" cy="20" r="18" fill="none" stroke="${color}" stroke-width="1" opacity="0.3">
      <animate attributeName="r" from="18" to="24" dur="2s" repeatCount="indefinite"/>
      <animate attributeName="opacity" from="0.3" to="0" dur="2s" repeatCount="indefinite"/>
    </circle>
    <text x="20" y="25" text-anchor="middle" fill="white" font-family="Inter,sans-serif" font-weight="700" font-size="15">${letter}</text>
  </svg>
`)}`;

function looksOf(agent: TrackedAgent, name: string): string {
  // Значением, а не переменной: метка рисуется в data:-адресе, где var(--…) не
  // работает и кружок выходит чёрным — в сети агент или нет, было не видно.
  const color = agent.state === "online" ? cssVar("--color-success-text", "#157a45") : cssVar("--color-text-tertiary", "#6b6760");
  return pin(color, esc(name[0].toUpperCase()));
}

function saysOf(agent: TrackedAgent, t: T): string {
  const line = (agent.state === "online" ? t("На связи", "Aloqada") : t("Был здесь", "Shu yerda edi"))
    + (agent.at ? ` — ${format(agent.at, "dd.MM HH:mm")}` : "");
  const more = [
    agent.batteryLevel != null && t(`Заряд телефона: ${agent.batteryLevel}%`, `Telefon quvvati: ${agent.batteryLevel}%`),
    agent.mocked && t("Точка подменена — телефон был не здесь", "Nuqta almashtirilgan — telefon bu yerda bo'lmagan"),
  ].filter(Boolean) as string[];
  return `<div style="font-family:Inter,sans-serif;font-size:12px;color:#666;padding:4px 0">${[line, ...more].map(esc).join("<br/>")}</div>`;
}

/** Подгоняет метки на карте под свежий список: новых ставит, ушедших снимает, прочих двигает. */
export function syncAgentMarks(ymaps: YandexMaps, map: YandexMap, marks: Map<number, AgentMark>, agents: readonly TrackedAgent[], t: T): void {
  const here = new Set(agents.map(a => a.id));
  for (const [id, mark] of marks) {
    if (here.has(id)) continue;
    map.geoObjects.remove(mark.pm);
    marks.delete(id);
  }
  for (const agent of agents) {
    const name = agent.name ?? t("Агент", "Agent");
    const coords = [agent.lat as number, agent.lng as number];
    const where = coords.join(), looks = looksOf(agent, name), says = saysOf(agent, t);
    const mark = marks.get(agent.id);
    if (!mark) {
      const pm = new ymaps.Placemark(coords, {
        balloonContentHeader: `<b style="font-family:Inter,sans-serif;font-size:14px">${esc(name)}</b>`,
        balloonContentBody: says,
        hintContent: esc(name),
      }, { iconLayout: "default#imageWithContent", iconImageHref: looks, iconImageSize: [40, 40], iconImageOffset: [-20, -20], balloonPanelMaxMapArea: 0 });
      map.geoObjects.add(pm);
      marks.set(agent.id, { pm, where, looks, says });
      continue;
    }
    if (mark.where !== where) { mark.pm.geometry.setCoordinates(coords); mark.where = where; }
    if (mark.looks !== looks) { mark.pm.options.set("iconImageHref", looks); mark.looks = looks; }
    if (mark.says !== says) { mark.pm.properties.set("balloonContentBody", says); mark.says = says; }
  }
}
