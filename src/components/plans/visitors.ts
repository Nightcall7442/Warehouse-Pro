import { ROLE_LABEL } from "@/lib/entity-labels";

/*
  Кому назначают визиты — agent.listVisitors: агенты и мерчендайзеры.

  Списки «кому» спрашивали agent.listAgents, а он знает только агентов:
  мерчендайзеру назначить визит было негде вовсе, хотя «План», отчёт с полки и
  норма визитов у него есть.

  Роль подписана только у мерчендайзера: агентов большинство, и слово «агент»
  у каждого ничего бы не говорило.
*/
export type Visitor = { id: number; name: string | null; role?: string };

export function visitorOptions(people: Visitor[] | undefined, lang: string): Array<{ value: string; label: string }> {
  const role = ROLE_LABEL.merchandiser[lang === "uz" ? "uz" : "ru"].toLowerCase();
  return (people ?? []).map(p => ({
    value: String(p.id),
    label: (p.name ?? `#${p.id}`) + (p.role === "merchandiser" ? ` · ${role}` : ""),
  }));
}
