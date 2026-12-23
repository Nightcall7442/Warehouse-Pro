import { memo, type CSSProperties } from "react";
import { useLang } from "@/i18n";
import { useCurrency } from "@/hooks/useCurrency";
import { Award, CalendarCheck, Flame, Gem, Medal, Package, Rocket, Trophy } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Amount } from "@/components/Amount";
import { SectionCard } from "@/components/SectionCard";
import { MiniStat } from "@/components/kpi/parts";
import { plural } from "@/lib/plural";

interface LeaderboardEntry {
  rank: number;
  agentId: number;
  agentName: string;
  orderCount: number;
  revenue: number;
  visitCount: number;
}

interface Achievement {
  id: string;
  title: string;
  titleUz?: string;
  icon: string;
  unlocked: boolean;
}

interface GamificationData {
  leaderboard: LeaderboardEntry[];
  myStats: {
    weeklyOrders: number;
    weeklyRevenue: number;
    monthlyOrders: number;
    streak: number;
  };
  achievements: Achievement[];
  topAgent?: { name: string; revenue: number } | null;
}

/**
 * Цвет места — из палитры, а не числом.
 *
 * Здесь стояли «#9ca3af» и «#cd7f32» — серебро и бронза, вписанные числом. На
 * тёмной теме они остаются прежними, потому что число темы не знает: серое
 * пятно и рыжее пятно на угольном холсте. Ровно тот признак, по которому
 * владелец узнаёт «дёшево»: цвет, записанный числом, в этом приложении не
 * встречается больше нигде.
 *
 * Замена не выдумана: бронза в палитре уже есть — это `--kpi-orange`
 * (#c07040), а серебро в тёмном интерфейсе честнее всего читается нейтральным
 * текстовым тоном, а не выдуманным серым.
 */
const RANK_COLORS = ["var(--kpi-amber)", "var(--color-text-secondary)", "var(--kpi-orange)"];

/**
 * Значок достижения — по его имени, из общего набора.
 *
 * Сервер присылает к каждому картинку-эмодзи; рядом с рисованными значками
 * программы она выглядела вставкой с клавиатуры телефона, и на каждом
 * устройстве — своей.
 */
const ACHIEVEMENT_ICON: Record<string, LucideIcon> = {
  first_order: Package, orders_10: Medal, orders_50: Rocket, orders_100: Gem, streak_3: Flame, streak_7: CalendarCheck,
};

/**
 * Как я на фоне остальных.
 *
 * ── Зачем это подключено ────────────────────────────────────────────────────
 *
 * Карточка была написана целиком и не показывалась нигде, а ручка под ней
 * (agent.gamification) не вызывалась ниоткуда: серия рабочих дней, достижения,
 * недельный список и лучший агент месяца считались на сервере в никуда.
 *
 * Вопрос, на который она отвечает, не отвечает ни один живой экран. Свой балл
 * и свою выручку агент видит рядом, но «много это или мало» из них не следует:
 * 4 000 000 за неделю — это первое место в одной организации и последнее в
 * другой. Список рядом стоящих отвечает на это одним взглядом.
 */
export const GamificationCard = memo(function GamificationCard({ data }: { data: GamificationData }) {
  const { lang } = useLang();
  const { fmt } = useCurrency();
  const t = (ru: string, uz: string) => lang === "uz" ? uz : ru;

  return (
    <SectionCard icon={Trophy} title={t("Достижения", "Yutuqlar")} note={t("Ваша неделя и место в команде", "Haftangiz va jamoadagi o'rningiz")}>
      <div className="mini-stats">
        <MiniStat label={t("Серия", "Seriya")} value={data.myStats.streak} note={t(`${plural(data.myStats.streak, "день", "дня", "дней")} подряд`, "kun ketma-ket")} />
        <MiniStat label={t("Заказы", "Buyurtmalar")} value={data.myStats.weeklyOrders} note={t("за неделю", "haftada")} />
        <MiniStat label={t("Выручка", "Tushum")} value={<Amount value={data.myStats.weeklyRevenue} short />} note={t("за неделю", "haftada")} />
      </div>

      {data.achievements.length > 0 && (
        <div className="badge-row">
          {data.achievements.map(a => {
            const Icon = ACHIEVEMENT_ICON[a.id] ?? Award;
            return <span key={a.id} className="state-pill" data-plain="" style={{ "--pill": "var(--color-warning-text)" } as CSSProperties}><Icon size={14} />{lang === "uz" && a.titleUz ? a.titleUz : a.title}</span>;
          })}
        </div>
      )}

      {data.leaderboard.length > 0 && (
        <>
          <p className="group-label">{t("Топ агентов за неделю", "Haftalik top agentlar")}</p>
          {data.leaderboard.slice(0, 5).map((entry, i) => (
            /* Место — числом у всех, включая тройку: цвет числа говорит про место ровно то же, что медаль. */
            <div key={entry.agentId} className="person-row">
              <span className="row-place" style={{ color: i < 3 ? RANK_COLORS[i] : undefined }} data-quiet="">{entry.rank}</span>
              <span className="person-row-name">{entry.agentName}</span>
              <b>{entry.orderCount} <small>{t(plural(entry.orderCount, "заказ", "заказа", "заказов"), "buyurtma")}</small></b>
            </div>
          ))}
        </>
      )}

      {data.topAgent && (
        <div className="person-row" data-best="">
          <Award size={20} style={{ color: "var(--kpi-amber)", flexShrink: 0 }} />
          <span className="person-row-name">{data.topAgent.name}<small>{t("Лучший агент месяца", "Oyning eng yaxshi agenti")}</small></span>
          <b>{fmt(data.topAgent.revenue, true)}</b>
        </div>
      )}
    </SectionCard>
  );
});
