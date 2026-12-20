import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatYen } from "@/lib/calculations";
import {
  guessCategory,
  parseLineMessage,
  replyLine,
  verifyLineSignature,
  type LineMessage,
} from "@/lib/line";

type LineEvent = {
  type: string;
  replyToken?: string;
  source?: { type: string; userId?: string };
  message?: { type: string; text?: string };
  postback?: { data: string };
};

type AddExpenseResult =
  | { status: "ok"; expense_id: string; category: string; payer: string }
  | { status: "not_linked" | "no_couple" | "no_partner" | "no_category" };

const HELP = [
  "金額とメモを送ると、今日の支出として追加します。",
  "例）1200 ランチ",
  "相手が払ったときは「相手 1200 ランチ」",
].join("\n");

const HOW_TO_LINK =
  "warikan の設定画面の「LINE連携」で連携コードを発行して、「連携 XXXXXXXX」とこのトークに送ってください。";

function text(message: string): LineMessage {
  return { type: "text", text: message };
}

export async function POST(request: NextRequest) {
  const body = await request.text();
  if (!verifyLineSignature(body, request.headers.get("x-line-signature"))) {
    return new NextResponse("invalid signature", { status: 401 });
  }

  const { events } = JSON.parse(body) as { events: LineEvent[] };
  for (const event of events) {
    // 1:1 トークのみ対応（グループ・複数人トークは無視）
    const lineUserId = event.source?.type === "user" ? event.source.userId : undefined;
    if (!lineUserId || !event.replyToken) continue;

    try {
      const messages = await handleEvent(event, lineUserId);
      if (messages) await replyLine(event.replyToken, messages);
    } catch (e) {
      console.error("LINE webhook error", e);
      await replyLine(event.replyToken, [
        text("エラーが起きました。少し時間をおいて、もう一度送ってください。"),
      ]).catch((err) => console.error("LINE reply failed", err));
    }
  }

  return NextResponse.json({ ok: true });
}

async function handleEvent(
  event: LineEvent,
  lineUserId: string
): Promise<LineMessage[] | null> {
  const supabase = createAdminClient();

  if (event.type === "follow") {
    return [text(`友だち追加ありがとうございます。\n${HOW_TO_LINK}`)];
  }

  if (event.type === "postback") {
    const expenseId = event.postback?.data.match(/^undo:([0-9a-f-]{36})$/)?.[1];
    if (!expenseId) return null;
    const { data: deleted, error } = await supabase.rpc("delete_expense_from_line", {
      p_line_user_id: lineUserId,
      p_expense_id: expenseId,
    });
    if (error) throw error;
    return [
      text(
        deleted
          ? "取り消しました。"
          : "取り消せませんでした。すでに消えているか、あなたが追加した支出ではありません。"
      ),
    ];
  }

  if (event.type !== "message") return null;
  if (event.message?.type !== "text" || !event.message.text) return [text(HELP)];

  const command = parseLineMessage(event.message.text);

  if (command.type === "help") return [text(HELP)];

  if (command.type === "link") {
    const { data: linked, error } = await supabase.rpc("link_line_account", {
      p_line_user_id: lineUserId,
      p_code: command.code,
    });
    if (error) throw error;
    return [
      text(
        linked
          ? `連携しました。\n\n${HELP}`
          : "連携コードが違うか、期限（10分）が切れています。warikan の設定画面でもう一度発行してください。"
      ),
    ];
  }

  const { data, error } = await supabase.rpc("add_expense_from_line", {
    p_line_user_id: lineUserId,
    p_amount: command.amount,
    p_note: command.note,
    p_category_hint: guessCategory(command.note),
    p_by_partner: command.byPartner,
  });
  if (error) throw error;
  const result = data as AddExpenseResult;

  switch (result.status) {
    case "ok": {
      const payer = command.byPartner ? `${result.payer}が払った` : "あなたが払った";
      const label = command.note ? `${command.note} ` : "";
      return [
        {
          type: "text",
          text: `追加しました\n${label}${formatYen(command.amount)}（${result.category}・${payer}）`,
          quickReply: {
            items: [
              {
                type: "action",
                action: {
                  type: "postback",
                  label: "取り消す",
                  data: `undo:${result.expense_id}`,
                  displayText: "取り消す",
                },
              },
            ],
          },
        },
      ];
    }
    case "not_linked":
      return [text(`まだ warikan と連携していません。\n${HOW_TO_LINK}`)];
    case "no_partner":
      return [text("パートナーがまだ参加していないので、「相手」払いでは追加できません。")];
    default:
      return [text("warikan でふたりの登録が済んでいないため、追加できませんでした。")];
  }
}
