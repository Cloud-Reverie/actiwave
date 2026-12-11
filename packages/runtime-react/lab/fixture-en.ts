/**
 * 试衣间示例作品的英文版(ADR-074,?content=en):按原文查表,盖成英文叠加层,看英文排版。
 * 译文刻意按真实长度写(英文通常是中文字数的三四倍),@ 引用写成 @{id}。
 */
import { applyBundleLocalization, localeOf, type PlayBundle } from "@actiwave/runtime-core";

export const LAB_EN: Record<string, string> = {
  // 作品
  灯下来信: "A Letter Beneath the Lanterns",
  "上元夜，一封没有署名的信把你引到宫门外。信里说，有人会在灯楼下等你。":
    "On the night of the Lantern Festival, an unsigned letter leads you to the palace gate. It says someone will be waiting for you beneath the lantern tower.",
  "这一夜，你是谁？": "Who are you tonight?",
  "金吾卫，奉命巡夜，却收到一封没有署名的信。": "A captain of the Imperial Guard, on night patrol, who receives an unsigned letter.",
  "写信的人。她知道灯楼上等着的是谁。": "The one who wrote the letter. She knows who is waiting at the top of the tower.",
  // 图鉴名称(每项最多约 8 个汉字宽 = 16 个字母)
  上元灯市风物图志: "Lantern Almanac",
  城中往来人物列传: "Who's Who",
  典故: "Lore",
  // 设定集
  宫门: "Palace Gate",
  灯市: "Lantern Market",
  林照: "Lin Zhao",
  苏绾: "Su Wan",
  金吾卫腰牌: "Guard's Token",
  上元: "Lantern Festival",
  金吾卫中郎将: "Guard Captain",
  "奉命巡夜，却收到一封没有署名的信。": "On night patrol, he receives an unsigned letter.",
  "林照出身将门，十七岁入金吾卫，掌皇城夜禁。\n三年前上元夜，他在灯楼下错过了一个人，从此每年这一夜都自请巡城。":
    "Born into a family of generals, Lin Zhao joined the Imperial Guard at seventeen and now keeps the curfew of the imperial city.\nThree Lantern Festivals ago he missed someone beneath the lantern tower, and every year since he has volunteered to patrol on this one night.",
  林大人: "Lord Lin",
  尚书府千金: "The Minister's Daughter",
  "苏绾自幼随父在宫中走动，认得每一道侧门。": "Su Wan grew up following her father through the palace and knows every side door.",
  "皇城正门，上元夜也不开。": "The main gate of the imperial city. It stays shut even on festival night.",
  "守卫每两个时辰换一次岗，换岗时侧门有半盏茶的空当。":
    "The guards change every four hours, and during the change the side door is unwatched for the time it takes to drink half a cup of tea.",
  "上元夜的灯市，从宫门一直铺到灯楼下。": "The festival market, stretching from the palace gate all the way to the foot of the lantern tower.",
  信物: "Keepsake",
  "金吾卫出入皇城的凭证。": "The pass that lets the Imperial Guard in and out of the imperial city.",
  "铜胎鎏金，背面刻着持有人的名字。": "Gilded bronze, with the holder's name engraved on the back.",
  "正月十五，一年里唯一不宵禁的夜晚。": "The fifteenth of the first month: the one night of the year without a curfew.",
  // 章节
  "上元夜，一封没有署名的信。": "Festival night. An unsigned letter.",
  收到来信: "You received the letter",
  "你肯来，说明你还记得三年前的事。": "If you came, you still remember what happened three years ago.",
  "宫门外站着的那个人，比信上写的更犹豫。": "The person outside the palace gate seemed more hesitant than the letter suggested.",
  "她来了。我还没想好第一句话。": "She's here. I still haven't decided what to say first.",
  灯楼: "Lantern Tower",
  "满城灯火在脚下。": "The whole city's lanterns lie beneath your feet.",
  灯楼重逢: "Reunion at the tower",
  "三年前我错过了一次，今夜不会了。": "I missed this once, three years ago. Not tonight.",
  "我把信交出去的时候，就知道你会上楼。": "The moment I handed over the letter, I knew you would climb the tower.",
  // 各幕
  灯楼之上: "Atop the Lantern Tower",
  宫门夜叩: "A Knock at the Palace Gate",
  "上元夜，你按信上说的来到宫门外。": "On festival night, you come to the palace gate as the letter asked.",
  "@palace 前灯火通明，上元夜守卫换岗的间隙，一道人影从侧门闪出。":
    "Lanterns blaze before @{palace}. As the guards change shift on festival night, a figure slips out through the side door.",
  "@palace 前灯火通明，守卫换岗的间隙，一道人影从侧门闪出。":
    "Lanterns blaze before @{palace}. As the guards change shift, a figure slips out through the side door.",
  "@palace @su @token 苏绾压低声音，把一块腰牌塞进你手里。": "@{su} lowers her voice and presses a @{token} into your hand.",
  "@palace @su 苏绾压低声音。": "@{su} lowers her voice.",
  "信是我写的。灯楼上有人在等你，可你得先想好，要不要跟我走。":
    "I wrote the letter. Someone is waiting for you at the top of the tower, but first you must decide whether to come with me.",
  "要跟她上灯楼吗？": "Will you follow her up the tower?",
  随她上楼: "Follow her up",
  转身离开: "Turn around and walk away, leaving her alone at the palace gate",
  "亮出信物，让她先说实话": "Show the keepsake and make her tell the truth first",
  需要先拿到金吾卫腰牌: "You need the Guard's Token first",
  "灯楼顶层，林照背对着你。": "At the top of the tower, Lin Zhao stands with his back to you.",
  "@street @lin 灯楼顶层，满城灯火在脚下。": "The top of the tower. The lanterns of the whole city lie beneath your feet.",
  "你终于来了。这封信，我等了三年才敢寄出去。": "You finally came. I waited three years before I dared to send that letter.",
  "金吾卫中郎将·等信人": "Guard Captain · Awaiting a Letter",
  灯火可亲: "Warm Lanterns",
  "你留在了灯楼上，和他一起看完了这一夜的灯。": "You stayed at the top of the tower and watched the lanterns with him until the night was over.",
  "@street 的灯一盏盏熄灭，只有灯楼还亮着。": "One by one the lanterns of @{street} go out. Only the tower still glows.",
  "若在宫门外转身离开，这封信会有另一种下文。": "Had you turned away at the palace gate, the letter would have had a different ending.",
  "那封信是我写的。我想看看，你会不会为一封没有署名的信走到灯楼下。":
    "I wrote that letter. I wanted to see whether you would walk all the way to the tower for a letter with no name on it.",
  宫门深似海: "Behind the Palace Walls",
  "你转身离开，那封信再也没有下文。": "You turned and left, and the letter never had an ending.",
  "@palace 在身后合上，灯火一层层暗下去。": "@{palace} closes behind you, and the lanterns dim one row after another.",
};

/** 给示例作品加上英文叠加层(原文中文) */
export function withLabEnglish(bundle: PlayBundle): PlayBundle {
  const en = applyBundleLocalization(bundle, (_key, source) => LAB_EN[source]);
  return { ...bundle, languages: { source: "zh", available: ["zh", "en"] }, locales: { en: localeOf(bundle, en) } };
}
