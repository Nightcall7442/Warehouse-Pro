/**
 * Экраны мобильного приложения на /pitch: настоящее приложение, демо-данные,
 * интерфейс — на языке страницы.
 *
 * Пять кадров — те же, что на главной: их снимает CI (landing/shots.ts), и с
 * новым видом приложения они обновляются вместе с ней. Ещё два — заказ без
 * связи и «Почему без заказа?» — сняты отдельно и лежат в public/pitch/app.
 */
import { mobileShot, type Lang, type MobileShotKey } from "@/components/landing/shots";

const shot = (key: MobileShotKey) => (lang: Lang) => mobileShot(key, lang);
const own = (name: string) => (lang: Lang) => `/pitch/app/${lang}/${name}.webp`;

export const MOBILE_SCREENS: Array<{ src: (lang: Lang) => string; uz: string; ru: string; noteUz: string; noteRu: string }> = [
  { src: shot("catalog"), uz: "Buyurtma bir daqiqada", ru: "Заказ за минуту", noteUz: "Rasmli katalog, qoldiq va do'kon narxlari", noteRu: "Каталог с фото, остатками и ценами магазина" },
  { src: own("offline"), uz: "Aloqa bo'lmasa ham", ru: "Даже без связи", noteUz: "Buyurtma telefonda saqlanadi va o'zi jo'natiladi", noteRu: "Заказ сохранится и уйдёт сам, когда появится сеть" },
  { src: shot("orderStep2"), uz: "O'tgan safargidek", ru: "Как в прошлый раз", noteUz: "Do'konning oldingi buyurtmasi — bir bosishda", noteRu: "Прошлый заказ магазина — одним касанием" },
  { src: own("reason"), uz: "Nega sotilmadi", ru: "Почему не продали", noteUz: "Buyurtmasiz tashrif sabab bilan yopiladi", noteRu: "Визит без заказа закрывается с причиной" },
  { src: shot("plan"), uz: "Kunlik reja", ru: "План дня", noteUz: "Bugungi tashriflar: qaysi do'konlarga borildi, qaysilari qoldi", noteRu: "Визиты на сегодня: какие пройдены, какие остались" },
  { src: shot("debts"), uz: "Buyurtmalar bo'yicha qarz", ru: "Долги по заказам", noteUz: "Kim, qancha va qaysi kundan beri qarzdor", noteRu: "Кто, сколько и с какого дня должен" },
  { src: shot("supMap"), uz: "Jamoa xaritada", ru: "Команда на карте", noteUz: "Supervayzer: agentlar ish kunida qayerda — roziligi bilan", noteRu: "Супервайзер: где агенты в рабочий день — с их согласия" },
];
