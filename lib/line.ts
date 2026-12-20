import { createHmac, timingSafeEqual } from "crypto";

export type LineCommand =
  | { type: "link"; code: string }
  | { type: "expense"; amount: number; note: string; byPartner: boolean }
  | { type: "help" };

export type LineMessage = {
  type: "text";
  text: string;
  quickReply?: {
    items: {
      type: "action";
      action: { type: "postback"; label: string; data: string; displayText: string };
    }[];
  };
};

const MAX_AMOUNT = 10_000_000;
const AMOUNT = String.raw`(\d{1,3}(?:,\d{3})+|\d+)`;
// 「1200」「1,200円」「¥1200」
const AMOUNT_TOKEN = new RegExp(`^¥?${AMOUNT}円?$`);
// 「1200円ランチ」
const AMOUNT_HEAD = new RegExp(String.raw`^¥?${AMOUNT}円?([^\d.,円].*)$`);
// 「ランチ1200円」
const AMOUNT_TAIL = new RegExp(String.raw`^(.*[^\d.,¥])¥?${AMOUNT}円?$`);

type AmountHit = { amount: number; rest: string };

function toInt(s: string) {
  return parseInt(s.replace(/,/g, ""), 10);
}

function exactAmount(token: string): AmountHit | null {
  const m = token.match(AMOUNT_TOKEN);
  return m ? { amount: toInt(m[1]), rest: "" } : null;
}

function markedAmount(token: string): AmountHit | null {
  return /[¥円]/.test(token) ? exactAmount(token) : null;
}

function attachedAmount(token: string): AmountHit | null {
  const head = token.match(AMOUNT_HEAD);
  if (head) return { amount: toInt(head[1]), rest: head[2] };
  const tail = token.match(AMOUNT_TAIL);
  if (tail) return { amount: toInt(tail[2]), rest: tail[1] };
  return null;
}

// 金額らしい語を探し、残りをメモにする。¥/円 付き → 数字だけの語 → メモにくっついた数字 の順に探す。
function extractAmount(body: string): { amount: number; note: string } | null {
  const tokens = body.split(/\s+/).filter(Boolean);
  for (const match of [markedAmount, exactAmount, attachedAmount]) {
    for (let i = 0; i < tokens.length; i++) {
      const hit = match(tokens[i]);
      if (hit) {
        const note = [...tokens.slice(0, i), hit.rest, ...tokens.slice(i + 1)]
          .filter(Boolean)
          .join(" ");
        return { amount: hit.amount, note };
      }
    }
  }
  return null;
}

export function parseLineMessage(raw: string): LineCommand {
  // 全角の数字・記号・空白を半角にそろえる
  const text = raw.normalize("NFKC").trim();

  const link = text.match(/^連携\s*([A-Za-z0-9]{8})$/);
  if (link) return { type: "link", code: link[1].toUpperCase() };

  // 「相手 1200 ランチ」「相手が1200」→ 相手が払った。「相手の誕生日」はメモとして扱う。
  const partner = text.match(/^相手が?(?=[\s\d¥])\s*/);
  const body = partner ? text.slice(partner[0].length) : text;

  const parsed = extractAmount(body);
  if (!parsed || parsed.amount < 1 || parsed.amount > MAX_AMOUNT) {
    return { type: "help" };
  }
  return { type: "expense", ...parsed, byPartner: partner !== null };
}

// メモの言葉から、デフォルトのカテゴリ名を推定する。上にあるものを優先。
const CATEGORY_KEYWORDS: [string, string[]][] = [
  ["外食", ["ランチ", "ディナー", "外食", "カフェ", "居酒屋", "飲み会", "レストラン", "ラーメン", "寿司", "焼肉", "ファミレス", "マック", "スタバ"]],
  ["食費", ["スーパー", "コンビニ", "食材", "食料", "野菜", "お米", "牛乳", "お菓子", "弁当"]],
  ["交通", ["電車", "バス", "タクシー", "ガソリン", "駐車", "高速", "新幹線", "suica", "飛行機"]],
  ["日用品", ["洗剤", "ティッシュ", "トイレットペーパー", "シャンプー", "ドラッグストア", "ドラスト", "薬", "ダイソー", "100均"]],
  ["娯楽", ["映画", "カラオケ", "ゲーム", "ライブ", "旅行", "ホテル", "温泉", "遊園地", "チケット"]],
];

export function guessCategory(note: string): string | null {
  const text = note.toLowerCase();
  for (const [category, words] of CATEGORY_KEYWORDS) {
    if (words.some((w) => text.includes(w))) return category;
  }
  return null;
}

// LINE からの通信か、x-line-signature（本文の HMAC-SHA256）で確かめる
export function verifyLineSignature(body: string, signature: string | null): boolean {
  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const actual = Buffer.from(signature, "base64");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function replyLine(replyToken: string, messages: LineMessage[]) {
  const res = await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`,
    },
    body: JSON.stringify({ replyToken, messages }),
  });
  if (!res.ok) {
    console.error(`LINE reply failed: ${res.status} ${await res.text()}`);
  }
}
