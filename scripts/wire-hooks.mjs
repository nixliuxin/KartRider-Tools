#!/usr/bin/env node
/**
 * wire-hooks —— 把 `core.hooksPath` 指向仓库里的 `hooks/`。
 *
 * **这份文件由 `xstack bootstrap` 从 `templates/repo/scripts/` 装进来。**
 *
 * 为什么需要这一步:git 默认只看 `.git/hooks/`,那个目录**不进版本库**。
 * 真实后果(01.SPACE,2026-08-19 查出):`.cursor/rules/git-operations.mdc` 从 2026-04
 * 起就写着「A pre-commit hook blocks commits without GIT_CONFIRM — an intentional
 * safety net」,而那个 clone 的 `.git/hooks/` 里从头到尾只有 `.sample` 文件 ——
 * 规则宣称有一道网,机器上一根线都没有,四个月里没有任何人知道。
 *
 * 所以 hook 本体放 `hooks/`(版本化),这里只把指针设过去,并由 `postinstall` 跑。
 * 幂等,已经设好就什么都不做。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOOKS = join(ROOT, "hooks");

// 不是 git checkout(tarball、Docker build)就安静退出 —— postinstall 不该因此失败。
if (!existsSync(join(ROOT, ".git"))) {
  console.log("[wire-hooks] not a git checkout — skipped");
  process.exit(0);
}

/*
 * 部署构建(Vercel、Docker、各家 CI)也会跑 postinstall。那里不提交,接 hooks 没有意义;
 * 而 .git 在、git 命令不在的镜像里,下面的 git config 会失败,把整个 install 带挂。
 */
if (process.env.CI) {
  console.log("[wire-hooks] CI — skipped");
  process.exit(0);
}
try {
  execFileSync("git", ["--version"], { cwd: ROOT, stdio: "ignore", windowsHide: true });
} catch {
  console.log("[wire-hooks] git not available — skipped");
  process.exit(0);
}

/*
 * 零匹配报错(xstack docs/Rule Writing.md 第 5 问)。目录在、里面空 = 指针设了、
 * 一个 hook 都没有,而 git 完全不会吭声。这正是本脚本要治的那种病,不能自己也犯。
 */
if (!existsSync(HOOKS) || readdirSync(HOOKS).length === 0) {
  console.error("[wire-hooks] FAILED: hooks/ 不存在或是空的 —— 指过去等于把闸门关掉。");
  process.exit(1);
}

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();

let current = "";
try {
  current = git("config", "--get", "core.hooksPath");
} catch {
  /* 没设过,git config --get 会以 1 退出 */
}

if (current === "hooks") {
  console.log("[wire-hooks] core.hooksPath already → hooks/");
  process.exit(0);
}

try {
  git("config", "core.hooksPath", "hooks");
  console.log(
    `[wire-hooks] core.hooksPath → hooks/ (${readdirSync(HOOKS).join(", ")})` +
      (current ? `  — 覆盖了原来的 ${current}` : ""),
  );
} catch (err) {
  console.error(`[wire-hooks] 设不上 —— 手动跑: git config core.hooksPath hooks\n  ${err.message}`);
  process.exit(1);
}
