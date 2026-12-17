#!/usr/bin/env node
/**
 * check-commit-msg —— commit message 的四条判据,给 git 的 `commit-msg` hook 用。
 *
 * **这份文件由 `xstack bootstrap` 从 `templates/repo/scripts/` 装进来。**
 * 要改判据就去改 xstack 那份真源,再重跑 bootstrap;在这里手改会在下次同步时被覆盖,
 * 而且会和 xstack 的 PreToolUse 闸门判据打架。
 *
 * 判据真源:`.cursor/rules/git-operations.mdc` →「Commit message format」。
 * 由来、阈值为什么是这几个、两道闸门怎么分工:xstack `docs/Commit Messages.md`。
 *
 * 为什么和 xstack `bin/check-commit-msg.mjs` 各写一遍而不是互相调用:那道闸门读的是
 * **命令行**(Claude Code 提交之前),这一道读的是**消息文件**(git 提交之中),输入
 * 根本不同;更要紧的是这个仓可能有不装 xstack 的协作者,让 git hook 去 require 另一个
 * 仓的脚本,等于给他们发一道静默失效的闸门。两边阈值靠 xstack 测试台里的漂移病例
 * 机械对齐 —— 不靠「记得两边都改」。
 *
 * 用法:
 *   node scripts/check-commit-msg.mjs <path-to-COMMIT_EDITMSG>   # hook 走这条
 *   node scripts/check-commit-msg.mjs --self-test                # 病例台,进 check 链
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/* ══ 判据阈值(与 xstack/bin/check-commit-msg.mjs 保持一致)══════════════ */

const TYPES = [
  "feat",
  "fix",
  "refactor",
  "docs",
  "chore",
  "build",
  "test",
  "perf",
  "ci",
  "revert",
];
const SUBJECT_MAX = 72;
const CJK = /[㐀-䶿一-鿿豈-﫿぀-ヿ]/;
const MERGE_SUBJECT = /^Merge (branch|commit|remote-tracking branch|tag|pull request)\b/;
// 豁免出口:写一行理由,照常继续。git 会把 `#` 开头的行剥掉,所以理由不会进提交历史。
const OVERRIDE = /^\s*#.*提交权衡\s*[:：]/m;
// 判据 4:任何 AI 都不署 —— 尾注行、正文的「由某工具生成」、提交身份本身是 AI,三种形状都拦。
// 工具名在 AI_CREDIT 里区分大小写:「made with cursor keys」不是署名,「Generated with Cursor」是。
const AI_TRAILER = /^\s*(co-authored-by|claude-session|codex-session|generated-by|assisted-by|ai-assisted(-by)?|made-with)\s*:/i;
const AI_CREDIT = /\b([Gg]enerated|[Cc]reated|[Ww]ritten|[Aa]uthored|[Mm]ade|[Bb]uilt|[Pp]roduced|[Cc]oded)\s+(with|by|using|via)\s+\[?(Claude|Codex|Cursor|Copilot|ChatGPT|GPT-?\d[\w.-]*|Gemini|OpenAI|Anthropic|Devin|Aider|Windsurf|Cline)\b|\u{1F916}/u;
const AI_IDENTITY = /^\s*"?(claude|codex|cursor|cursor agent|copilot|chatgpt|openai|gemini|devin|aider|windsurf|cline)\b|noreply@anthropic\.com|cursoragent@cursor\.com|copilot@users\.noreply\.github\.com|@openai\.com|devin-ai-integration/i;

/**
 * 查一条消息,返回问题清单(空数组 = 通过)。
 *
 * 注释行(`#` 开头)要先剥掉再查:`git commit` 的模板里满是 `# Please enter the commit
 * message…`,还有 `# 修改的文件:` 这类中文提示 —— 拿模板去撞「全英文」判据会每次都红,
 * 而这种误伤会让人直接 `--no-verify`,等于把闸门拆了。
 */
export function checkCommitMessage(raw) {
  if (OVERRIDE.test(raw)) return [];

  const body = raw
    .split("\n")
    .filter((l) => !/^\s*#/.test(l))
    .join("\n");
  // diff 区(`git commit -v`)不是消息的一部分。
  const message = body.split(/^diff --git /m)[0].trim();
  if (!message) return [];

  const lines = message.split("\n");
  const subject = lines[0].trim();
  const isMerge = MERGE_SUBJECT.test(subject);
  const problems = [];

  const cjkLines = lines
    .map((l, i) => [i + 1, l])
    .filter(([, l]) => CJK.test(l))
    .slice(0, 4);
  if (cjkLines.length) {
    problems.push(
      [
        "1. Commit messages are English only. These lines are not:",
        ...cjkLines.map(([n, l]) => `     line ${n}: ${l.trim().slice(0, 70)}`),
        "   `git log --oneline` is a monospace table and CJK takes two columns while",
        "   counting as one character; `--grep` cannot see Chinese word boundaries; and",
        "   the message is frozen in its hash. To refer to Chinese UI copy, write the",
        "   string's key, its English equivalent, or where it lives.",
      ].join("\n"),
    );
  }

  const typeRe = new RegExp(`^(${TYPES.join("|")})(\\([^)]+\\))?!?: .`);
  if (!isMerge && !typeRe.test(subject)) {
    const bare = subject.match(/^([a-z][a-z0-9/_-]*): /);
    problems.push(
      [
        `2. Subject has no type prefix: ${subject.slice(0, 70)}`,
        bare
          ? `   \`${bare[1]}:\` is a scope, not a type — write \`<type>(${bare[1]}): …\`.`
          : "   Shape is `<type>(<scope>): …` or `<type>: …`.",
        `   type is one of: ${TYPES.join(" / ")}`,
      ].join("\n"),
    );
  }

  if (!isMerge && subject.length > SUBJECT_MAX) {
    problems.push(
      `3. Subject is ${subject.length} characters, over ${SUBJECT_MAX}. Move detail into the body.\n` +
        `   ${subject.slice(0, SUBJECT_MAX)}│${subject.slice(SUBJECT_MAX)}`,
    );
  }

  const creditLine = lines.find((l) => AI_TRAILER.test(l) || AI_CREDIT.test(l));
  if (creditLine) {
    problems.push(
      `4. Message carries AI attribution: ${creditLine.trim().slice(0, 70)}\n` +
        "   No AI tool is credited in a commit: no Co-Authored-By line, no tool trailer\n" +
        "   (Claude-Session:, Generated-By:, Assisted-By:, Made-With:), no 'Generated with …'\n" +
        "   or robot-emoji line. Add one only when the user asked for it this turn.",
    );
  }

  return problems;
}

/**
 * 提交身份是不是 AI。传入 `Name <email>` 列表,返回问题清单。
 * 云端会话常以 `Claude <noreply@anthropic.com>` 直接提交 —— 消息干干净净,身份本身就是署名。
 */
export function checkIdentity(idents) {
  const ai = idents.find((v) => AI_IDENTITY.test(v));
  if (!ai) return [];
  return [
    `4. The commit's author or committer is an AI identity: ${ai}\n` +
      "   Commit under the person who asked for the work: set user.name / user.email for\n" +
      "   this repo, or drop --author.",
  ];
}

/** git 这次提交要用的作者和提交者(hook 里 git 已把 --author 导出成 GIT_AUTHOR_*)。 */
function currentIdentities() {
  const out = [];
  for (const v of ["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]) {
    try {
      out.push(
        execFileSync("git", ["var", v], { encoding: "utf8", windowsHide: true })
          .replace(/\s+\d+\s+[+-]\d{4}\s*$/, "")
          .trim(),
      );
    } catch {
      /* 身份没配好时 git 自己会拒绝提交,这里不重复报 */
    }
  }
  return out;
}

/* ══ 病例台 ══════════════════════════════════════════════════════════════
 *
 * 每种判据一个病例(xstack docs/Rule Writing.md 的规矩)。病例不是编的 —— 全部取自
 * 2026-08-19 那次审计里真实溜过去的提交:893 条里 126 条带中文、365 条标题超 72、
 * 186 条带 AI 署名。挂进这个仓的 check 链 —— 闸门的死法是静默失效,
 * 没有病例台就没人知道它还活着。
 */
const CASES = [
  // [label, message, 期望拦不拦, 拦的话 reason 里该有什么]
  ["整句中文标题(审计里的真实 HEAD)", "安全加固:R2 上传走自有域 + 对抗式评审 confirmed 六项全修", true, "English only"],
  ["标题合规、正文中文(审计里最多的一种)", "fix(viewer): open a 2.5D work at the photo's own camera\n\n改成读照片自己的相机参数。", true, "English only"],
  ["全英文的规范提交", "fix(viewer): open a 2.5D work at the photo's own camera\n\n- read the camera from the photo", false],
  ["裸 scope 当成了 type", "marketing: rebuild six pages and wire the case films", true, "not a type"],
  ["完全没有前缀", "rebuild six pages and wire the case films", true, "no type prefix"],
  ["不带 scope 的 docs: 合法", "docs: record how Vercel access control is set up", false],
  ["标题 100 字符", `feat(shell,public): build the app-shell frame and rebuild the public work page as an immersive stage`, true, "over 72"],
  ["标题正好 72", `fix(x): ${"a".repeat(64)}`, false],
  ["标题 73", `fix(x): ${"a".repeat(65)}`, true, "over 72"],
  ["带 AI 署名", "feat(url): give every work an address\n\nCo-Authored-By: Claude Opus 5 <noreply@anthropic.com>", true, "Co-Authored-By"],
  // 2026-12-16 扩到任何 AI:Once 团队仓 49 条署名里有 Cursor 式小写尾注、会话尾注和正文署名行。
  ["Cursor 的小写尾注", "feat(url): give every work an address\n\nCo-authored-by: Cursor <cursoragent@cursor.com>", true, "AI attribution"],
  ["会话尾注", "feat(url): give every work an address\n\nClaude-Session: https://claude.ai/code/session_01abc", true, "AI attribution"],
  ["正文 Generated with 行", "feat(url): give every work an address\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)", true, "AI attribution"],
  ["正文写由 Codex 生成", "feat(url): give every work an address\n\nGenerated with Codex from the issue description.", true, "AI attribution"],
  ["提到 AI 产品不算署名", "feat(ai): switch the default model to Claude Opus\n\n- keep the cursor position when the panel reopens", false],
  ["merge 标题免 type 和长度", "Merge remote-tracking branch 'origin/main' into rel-launch", false],
  ["merge 正文中文仍然拦", "Merge branch 'main' into release\n\n远端那 7 个提交和本轮没有交集。", true, "English only"],
  // 误伤防线:git 自己塞进来的注释行不参与判据,否则每次开编辑器提交都红。
  ["git 模板的注释行不算", "feat(x): do a thing\n\n# Please enter the commit message for your changes.\n# 修改的文件:\n#\tmodified: a.ts", false],
  ["commit -v 的 diff 区不算", "feat(x): do a thing\n\n# ------------------------ >8 ------------------------\ndiff --git a/x b/x\n+中文注释", false],
  ["行尾理由豁免", "#提交权衡: 帮同事存他手上的活,消息按他的写法保留\n照搬同事原话存盘", false],
];

// 提交身份的病例:[label, "Name <email>", 期望拦不拦]。
const IDENTITY_CASES = [
  ["Claude 云端会话的身份", "Claude <noreply@anthropic.com>", true],
  ["Cursor agent", "Cursor Agent <cursoragent@cursor.com>", true],
  ["Copilot coding agent", "Copilot <198982749+Copilot@users.noreply.github.com>", true],
  ["Codex 用 OpenAI 邮箱", "codex <codex@openai.com>", true],
  ["人", "Chiyu Wang <wcy_james@outlook.com>", false],
  ["名字里有 Claude 但不在开头", "Jean-Claude Duss <jc@example.com>", false],
];

if (process.argv.includes("--self-test")) {
  let failures = 0;
  for (const [label, ident, wantBlock] of IDENTITY_CASES) {
    const blocked = checkIdentity([ident]).length > 0;
    if (blocked !== wantBlock) {
      failures++;
      console.error(`  ✗ ${label} —— 期望 ${wantBlock ? "拦" : "放行"},实际 ${blocked ? "拦" : "放行"}`);
    }
  }
  for (const [label, msg, wantBlock, mustContain] of CASES) {
    const problems = checkCommitMessage(msg);
    const blocked = problems.length > 0;
    const joined = problems.join("\n");
    if (blocked !== wantBlock) {
      failures++;
      console.error(`  ✗ ${label} —— 期望 ${wantBlock ? "拦" : "放行"},实际 ${blocked ? "拦" : "放行"}`);
      if (blocked) console.error(`      ${joined.split("\n")[0]}`);
    } else if (mustContain && !joined.includes(mustContain)) {
      failures++;
      console.error(`  ✗ ${label} —— 拦是拦了,但理由里没有「${mustContain}」`);
    }
  }
  /*
   * 零匹配报错(xstack docs/Rule Writing.md 第 5 问)。病例数组被清空/搬走时,
   * 上面的循环走零次,照样打「全过」—— 那一刻这道闸门就守着空气了。
   */
  if (CASES.length < 10) {
    console.error(`check-commit-msg FAILED: 病例只剩 ${CASES.length} 个 —— 病例台被清空或搬走,检查对象归零。`);
    process.exit(1);
  }
  if (failures) {
    console.error(`\ncheck-commit-msg FAILED: ${failures}/${CASES.length} 个病例失败\n`);
    process.exit(1);
  }
  console.log(`check-commit-msg passed — ${CASES.length + IDENTITY_CASES.length} 个病例全过`);
  process.exit(0);
}

/* ══ hook 模式 ═══════════════════════════════════════════════════════════ */

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/check-commit-msg.mjs <COMMIT_EDITMSG> | --self-test");
  process.exit(2);
}

let raw;
try {
  raw = readFileSync(file, "utf8");
} catch (err) {
  console.error(`check-commit-msg: 读不到 ${file} —— ${err.message}`);
  process.exit(1);
}

const problems = [
  ...checkCommitMessage(raw),
  ...(OVERRIDE.test(raw) ? [] : checkIdentity(currentIdentities())),
];
if (!problems.length) process.exit(0);

console.error(
  [
    "",
    "  ✗ commit message rejected",
    "",
    ...problems.map((p) => `  ${p}`),
    "",
    "  Shape:  <type>(<scope>): <what and why>",
    "  Rule:   .cursor/rules/git-operations.mdc → Commit message format",
    "  Why:    xstack/docs/Commit Messages.md",
    "",
    "  真要破例:在消息里加一行 `# 提交权衡: <理由>` —— `#` 开头的行 git 会剥掉,",
    "  理由留在你的编辑器里、不进提交历史。不要用 --no-verify 绕过。",
    "",
  ].join("\n"),
);
process.exit(1);
