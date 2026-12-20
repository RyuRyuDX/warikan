"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { applyTheme, getStoredTheme, type Theme } from "@/lib/theme";

type Member = { user_id: string; display_name: string; role: "owner" | "partner" };
type Category = { id: string; name: string; color: string; sort_order: number };

export default function SettingsClient({
  currentUserId,
  couple,
  members,
  categories: initialCategories,
  lineLinked: initialLineLinked,
}: {
  currentUserId: string;
  couple: { id: string; default_ratio: number; invite_token: string };
  members: Member[];
  categories: Category[];
  lineLinked: boolean;
}) {
  const router = useRouter();
  const [ratio, setRatio] = useState(couple.default_ratio);
  const [inviteToken, setInviteToken] = useState(couple.invite_token);
  const [categories, setCategories] = useState(initialCategories);
  const [addingCat, setAddingCat] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [confirmDeleteCatId, setConfirmDeleteCatId] = useState<string | null>(null);
  const [catError, setCatError] = useState<string | null>(null);
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [memberDisplayName, setMemberDisplayName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMessage, setPwMessage] = useState<
    { type: "ok" | "err"; text: string } | null
  >(null);
  const [theme, setTheme] = useState<Theme>("system");
  const [lineLinked, setLineLinked] = useState(initialLineLinked);
  const [lineCode, setLineCode] = useState<string | null>(null);
  const [lineError, setLineError] = useState<string | null>(null);
  const lineBotId = process.env.NEXT_PUBLIC_LINE_BOT_ID;

  useEffect(() => {
    setTheme(getStoredTheme());
  }, []);

  function handleSelectTheme(next: Theme) {
    setTheme(next);
    applyTheme(next);
  }

  const owner = members.find((m) => m.role === "owner");
  const partner = members.find((m) => m.role === "partner");
  const inviteUrl = `${typeof window !== "undefined" ? window.location.origin : ""}/invite/${inviteToken}`;

  // ドラッグ確定時にのみ DB へ書き込む（onChange 連打で UPDATE が飛ぶのを防ぐ）
  async function persistRatio(newRatio: number) {
    const supabase = createClient();
    await supabase
      .from("couples")
      .update({ default_ratio: newRatio })
      .eq("id", couple.id);
  }

  async function saveDisplayName(memberId: string, name: string) {
    if (!name.trim()) return;
    const supabase = createClient();
    await supabase
      .from("couple_members")
      .update({ display_name: name })
      .eq("user_id", memberId);
    setEditingMemberId(null);
    router.refresh();
  }

  async function regenerateInvite() {
    if (!confirm("招待リンクを再発行しますか? 前のリンクは無効になります。")) return;
    const supabase = createClient();
    const { data, error } = await supabase.rpc("regenerate_invite_token");
    if (!error && data) setInviteToken(data);
  }

  async function copyInvite() {
    await navigator.clipboard.writeText(inviteUrl);
    alert("招待リンクをコピーしました");
  }

  async function addCategory() {
    const name = newCatName.trim();
    if (!name) return;
    setCatError(null);
    const supabase = createClient();
    const { data, error } = await supabase
      .from("categories")
      .insert({
        couple_id: couple.id,
        name,
        color: "#888888",
        sort_order: categories.length + 1,
      })
      .select()
      .single();
    if (error) {
      setCatError(error.message);
      return;
    }
    if (data) {
      setCategories([...categories, data]);
      setNewCatName("");
      setAddingCat(false);
    }
  }

  async function deleteCategory(id: string) {
    // 支出はカテゴリ必須。最低 1 つは残す。
    if (categories.length <= 1) {
      setCatError("カテゴリは最低 1 つ必要です");
      setConfirmDeleteCatId(null);
      return;
    }
    setCatError(null);
    const supabase = createClient();
    // アーカイブ方式のソフト削除。過去の支出はカテゴリ名/色を保持したまま残る。
    const { error } = await supabase
      .from("categories")
      .update({ archived: true })
      .eq("id", id);
    if (error) {
      setCatError(error.message);
      setConfirmDeleteCatId(null);
      return;
    }
    setCategories(categories.filter((c) => c.id !== id));
    setConfirmDeleteCatId(null);
  }

  async function issueLineCode() {
    setLineError(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc("issue_line_link_code");
    if (error) {
      setLineError(error.message);
      return;
    }
    setLineCode(data);
  }

  async function copyLineCode() {
    await navigator.clipboard.writeText(`連携 ${lineCode}`);
    alert("コピーしました");
  }

  async function unlinkLine() {
    setLineError(null);
    const supabase = createClient();
    const { error } = await supabase
      .from("line_accounts")
      .delete()
      .eq("user_id", currentUserId);
    if (error) {
      setLineError(error.message);
      return;
    }
    setLineLinked(false);
    setLineCode(null);
  }

  async function logout() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
  }

  async function changePassword() {
    if (newPassword.length < 6) {
      setPwMessage({ type: "err", text: "6 文字以上にしてください" });
      return;
    }
    setPwSaving(true);
    setPwMessage(null);
    const supabase = createClient();
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setPwSaving(false);
    if (error) {
      setPwMessage({ type: "err", text: error.message });
      return;
    }
    setNewPassword("");
    setShowNewPassword(false);
    setPwMessage({ type: "ok", text: "パスワードを変更しました" });
  }

  const ownerPercent = Math.round(ratio * 100);
  const partnerPercent = 100 - ownerPercent;

  return (
    <div className="max-w-md mx-auto safe-top">
      <header className="px-5 pt-6 pb-4 flex items-center justify-between">
        <div className="w-6" />
        <h1 className="text-xl font-bold">設定</h1>
        <button
          onClick={logout}
          className="text-xs text-gray-500 dark:text-zinc-400 px-2"
        >
          ログアウト
        </button>
      </header>

      {/* プロフィール */}
      <Section title="プロフィール">
        <div className="bg-gray-100 dark:bg-zinc-800 rounded-2xl divide-y divide-white dark:divide-zinc-700">
          {members.map((m) => {
            const isMe = m.user_id === currentUserId;
            const isEditing = editingMemberId === m.user_id;
            return (
              <div key={m.user_id} className="flex items-center p-4">
                <div
                  className={`w-9 h-9 rounded-full flex items-center justify-center text-white font-bold mr-3 ${
                    m.role === "owner" ? "bg-primary" : "bg-partner"
                  }`}
                >
                  {m.display_name.slice(0, 1)}
                </div>
                <div className="flex-1">
                  <div className="text-[10px] text-gray-500 dark:text-zinc-400">
                    {m.role === "owner" ? "あなた" : "パートナー"}
                  </div>
                  {isEditing ? (
                    <input
                      type="text"
                      value={memberDisplayName}
                      onChange={(e) => setMemberDisplayName(e.target.value)}
                      onBlur={() =>
                        saveDisplayName(m.user_id, memberDisplayName)
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          saveDisplayName(m.user_id, memberDisplayName);
                        }
                      }}
                      maxLength={20}
                      className="w-full bg-white dark:bg-zinc-900 rounded px-2 py-0.5 text-sm font-semibold outline-none"
                      autoFocus
                    />
                  ) : (
                    <div className="text-sm font-semibold">{m.display_name}</div>
                  )}
                </div>
                {isMe && !isEditing && (
                  <button
                    onClick={() => {
                      setEditingMemberId(m.user_id);
                      setMemberDisplayName(m.display_name);
                    }}
                    className="text-xs text-primary font-semibold"
                  >
                    編集 ›
                  </button>
                )}
              </div>
            );
          })}
          {members.length === 1 && (
            <div className="p-4 text-xs text-gray-500 dark:text-zinc-400">
              パートナーはまだ参加していません。下の招待リンクを共有してください。
            </div>
          )}
        </div>
      </Section>

      {/* デフォルト比率 */}
      <Section title="デフォルト比率">
        <div className="bg-gray-100 dark:bg-zinc-800 rounded-2xl p-5">
          <div className="flex justify-between text-sm font-bold mb-3">
            <span>{owner?.display_name ?? "あなた"} {ownerPercent}%</span>
            <span>{partner?.display_name ?? "パートナー"} {partnerPercent}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={ownerPercent}
            onChange={(e) => setRatio(parseInt(e.target.value, 10) / 100)}
            onPointerUp={(e) => persistRatio(parseInt(e.currentTarget.value, 10) / 100)}
            onKeyUp={(e) => persistRatio(parseInt(e.currentTarget.value, 10) / 100)}
            className="w-full accent-primary"
          />
          <div className="flex justify-between text-[10px] text-gray-500 dark:text-zinc-400 mt-2">
            <span>あなたが多い</span>
            <span>パートナーが多い</span>
          </div>
        </div>
      </Section>

      {/* カテゴリ管理 */}
      <Section title="カテゴリ管理">
        <div className="bg-gray-100 dark:bg-zinc-800 rounded-2xl divide-y divide-white dark:divide-zinc-700">
          {categories.map((c) => (
            <div key={c.id} className="flex items-center p-3">
              <span className="text-gray-300 dark:text-zinc-600 text-lg mr-3">≡</span>
              <span
                className="w-3 h-3 rounded-full mr-3"
                style={{ backgroundColor: c.color }}
              />
              <span className="flex-1 text-sm">{c.name}</span>
              {confirmDeleteCatId === c.id ? (
                <span className="flex items-center gap-1">
                  <button
                    onClick={() => setConfirmDeleteCatId(null)}
                    className="text-xs text-gray-500 dark:text-zinc-400 px-2"
                  >
                    やめる
                  </button>
                  <button
                    onClick={() => deleteCategory(c.id)}
                    className="text-xs font-bold text-white bg-red-500 rounded-md px-2 py-1 active:opacity-80"
                  >
                    削除する
                  </button>
                </span>
              ) : (
                <button
                  onClick={() => {
                    setCatError(null);
                    setConfirmDeleteCatId(c.id);
                  }}
                  className="text-xs text-red-500 dark:text-red-400 px-2"
                >
                  削除
                </button>
              )}
            </div>
          ))}

          {addingCat ? (
            <div className="flex items-center gap-2 p-3">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") addCategory();
                }}
                placeholder="カテゴリ名"
                maxLength={20}
                className="flex-1 min-w-0 bg-white dark:bg-zinc-900 rounded-lg px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
                autoFocus
              />
              <button
                onClick={() => {
                  setAddingCat(false);
                  setNewCatName("");
                  setCatError(null);
                }}
                className="text-xs text-gray-500 dark:text-zinc-400 px-2 shrink-0"
              >
                やめる
              </button>
              <button
                onClick={addCategory}
                disabled={!newCatName.trim()}
                className="text-xs font-bold text-white bg-primary rounded-md px-3 py-2 disabled:opacity-40 shrink-0 active:opacity-80"
              >
                追加
              </button>
            </div>
          ) : (
            <button
              onClick={() => {
                setCatError(null);
                setAddingCat(true);
              }}
              className="flex items-center w-full p-3 text-primary text-sm font-bold"
            >
              <span className="text-lg mr-2">+</span>
              新しいカテゴリを追加
            </button>
          )}
        </div>
        {catError && (
          <p className="text-xs text-red-600 dark:text-red-400 mt-2 px-1">{catError}</p>
        )}
      </Section>

      {/* LINE連携 */}
      <Section title="LINE連携">
        <div className="bg-gray-100 dark:bg-zinc-800 rounded-2xl p-4 space-y-3">
          {lineLinked ? (
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold">LINEと連携済み</span>
              <button
                onClick={unlinkLine}
                className="text-xs text-red-500 dark:text-red-400 px-2"
              >
                解除
              </button>
            </div>
          ) : lineCode ? (
            <>
              <p className="text-xs text-gray-600 dark:text-zinc-300">
                warikan の LINE を友だち追加して、10 分以内に次のメッセージを送ってください。
              </p>
              <div className="text-sm font-mono font-bold text-center bg-white dark:bg-zinc-900 rounded-lg p-2">
                連携 {lineCode}
              </div>
              <div className="flex gap-2">
                {lineBotId && (
                  <a
                    href={`https://line.me/R/ti/p/${encodeURIComponent(lineBotId)}`}
                    className="flex-1 py-2 border border-primary text-primary text-xs font-bold rounded-lg text-center active:opacity-80"
                  >
                    友だち追加
                  </a>
                )}
                {lineBotId && (
                  <a
                    href={`https://line.me/R/oaMessage/${encodeURIComponent(lineBotId)}/?${encodeURIComponent(`連携 ${lineCode}`)}`}
                    className="flex-1 py-2 bg-primary text-white text-xs font-bold rounded-lg text-center active:opacity-80"
                  >
                    LINEで送る
                  </a>
                )}
                <button
                  onClick={copyLineCode}
                  className="flex-1 py-2 border border-primary text-primary text-xs font-bold rounded-lg active:opacity-80"
                >
                  コピー
                </button>
              </div>
              <p className="text-[10px] text-gray-400 dark:text-zinc-500 italic">
                ※ 送ったあと、この画面を開き直すと「連携済み」になります
              </p>
            </>
          ) : (
            <>
              <p className="text-xs text-gray-600 dark:text-zinc-300">
                LINE に「1200 ランチ」のように送るだけで、支出を追加できます。
              </p>
              <button
                onClick={issueLineCode}
                className="w-full py-2 bg-primary text-white text-xs font-bold rounded-lg active:opacity-80"
              >
                連携コードを発行
              </button>
            </>
          )}
          {lineError && (
            <p className="text-xs text-red-600 dark:text-red-400">{lineError}</p>
          )}
        </div>
      </Section>

      {/* 表示モード */}
      <Section title="表示モード">
        <div className="bg-gray-100 dark:bg-zinc-800 rounded-2xl p-1 grid grid-cols-3 gap-1">
          {(
            [
              { value: "light" as const, label: "ライト" },
              { value: "system" as const, label: "システム" },
              { value: "dark" as const, label: "ダーク" },
            ]
          ).map((opt) => {
            const selected = theme === opt.value;
            return (
              <button
                key={opt.value}
                onClick={() => handleSelectTheme(opt.value)}
                className={`py-2.5 rounded-lg text-sm font-bold transition ${
                  selected
                    ? "bg-white dark:bg-zinc-900 text-primary shadow-sm"
                    : "text-gray-600 dark:text-zinc-300"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </Section>

      {/* アカウント (パスワード変更) */}
      <Section title="アカウント">
        <div className="bg-gray-100 dark:bg-zinc-800 rounded-2xl p-4 space-y-3">
          <div>
            <label className="text-[10px] text-gray-500 dark:text-zinc-400 mb-1 block">
              新しいパスワード
            </label>
            <div className="relative">
              <input
                type={showNewPassword ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="6 文字以上"
                className="w-full pl-3 pr-14 py-2.5 rounded-lg bg-white dark:bg-zinc-900 outline-none text-sm"
                autoComplete="new-password"
                minLength={6}
              />
              <button
                type="button"
                onClick={() => setShowNewPassword((v) => !v)}
                className="absolute right-1 top-1/2 -translate-y-1/2 px-2 py-1 text-[10px] font-bold text-gray-500 dark:text-zinc-400 active:text-primary"
                tabIndex={-1}
                aria-label={showNewPassword ? "パスワードを隠す" : "パスワードを表示"}
              >
                {showNewPassword ? "隠す" : "表示"}
              </button>
            </div>
          </div>
          {pwMessage && (
            <p
              className={`text-xs ${
                pwMessage.type === "ok" ? "text-primary" : "text-red-600 dark:text-red-400"
              }`}
            >
              {pwMessage.text}
            </p>
          )}
          <button
            onClick={changePassword}
            disabled={pwSaving || newPassword.length < 6}
            className="w-full py-2 bg-primary text-white text-xs font-bold rounded-lg disabled:opacity-50 active:opacity-80"
          >
            {pwSaving ? "変更中..." : "パスワードを変更"}
          </button>
        </div>
      </Section>

      {/* 招待 */}
      <Section title="カップル招待">
        <div className="bg-gray-100 dark:bg-zinc-800 rounded-2xl p-4 space-y-3">
          <div>
            <div className="text-[10px] text-gray-500 dark:text-zinc-400 mb-1">招待リンク</div>
            <div className="text-xs font-mono break-all bg-white dark:bg-zinc-900 rounded-lg p-2">
              {inviteUrl}
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={copyInvite}
              className="flex-1 py-2 bg-primary text-white text-xs font-bold rounded-lg active:opacity-80"
            >
              コピー
            </button>
            <button
              onClick={regenerateInvite}
              className="flex-1 py-2 border border-primary text-primary text-xs font-bold rounded-lg active:opacity-80"
            >
              再発行
            </button>
          </div>
          <p className="text-[10px] text-gray-400 dark:text-zinc-500 italic">
            ※ 再発行すると前のリンクは無効になります
          </p>
        </div>
      </Section>
    </div>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-5 mb-6">
      <h2 className="text-xs font-bold text-gray-500 dark:text-zinc-400 mb-2 px-1">{title}</h2>
      {children}
    </div>
  );
}
