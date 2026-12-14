#!/usr/bin/env bash
# 判断推送到 main 的提交能否沿用 PR 上已通过的 CI 结果(只在 ci.yml 的 push 事件里调用)。
# 用法:ci-pr-already-tested.sh <推送前的 main 提交> <推送后的提交>
# 退出码 0 = 可以沿用,跳过 build-test;非 0 = 跑完整 CI。任何一步拿不准都按「跑完整 CI」处理。
#
# 沿用的条件(全部满足):
#   1. 这个提交来自某个 PR(合并提交、squash、rebase 都能通过 API 找到 PR);
#   2. 推送前的 main 是 PR 头提交的祖先,即合并时分支已与 main 同步。
#      这样 PR 上 CI 测的合并结果(refs/pull/N/merge)与 PR 头提交的代码相同;
#   3. 推送后的提交与 PR 头提交的目录树(tree)完全相同;
#   4. PR 头提交有一次 pull_request 触发的 CI 运行成功,且其中构建测试真的跑了并成功(不是被跳过):
#      看 build-test 任务里「集成测试」这一步(旧版工作流叫 Run pnpm test:integration)的结果。
# 满足时,main 上这份代码与 PR 上测过的那份逐字节相同,重复构建测试没有意义。
set -euo pipefail

before=$1
sha=$2
repo=${GITHUB_REPOSITORY:?}

if [ -z "$before" ] || [ "$before" = "0000000000000000000000000000000000000000" ]; then
  echo "没有推送前的提交,跑完整 CI"; exit 1
fi

pr=$(gh api "repos/$repo/commits/$sha/pulls" \
  --jq 'map(select(.merged_at != null and .base.ref == "main")) | .[0] // empty | "\(.number) \(.head.sha)"')
if [ -z "$pr" ]; then
  echo "这个提交不是由 PR 合并产生的,跑完整 CI"; exit 1
fi
read -r number head <<<"$pr"
echo "来自 PR #$number,PR 头提交 $head"

# 分支可能已被自动删除,squash 合并时头提交也不在 main 的历史里,从 PR 的只读引用取
git cat-file -e "$head^{commit}" 2>/dev/null || git fetch --quiet origin "pull/$number/head"

if ! git merge-base --is-ancestor "$before" "$head"; then
  echo "合并时分支没有与 main 同步(期间有别的提交进了 main),跑完整 CI"; exit 1
fi

sha_tree=$(git rev-parse "$sha^{tree}")
head_tree=$(git rev-parse "$head^{tree}")
if [ "$sha_tree" != "$head_tree" ]; then
  echo "合并后的代码与 PR 头提交不同($sha_tree != $head_tree),跑完整 CI"; exit 1
fi

runs=$(gh api "repos/$repo/actions/workflows/ci.yml/runs?head_sha=$head&event=pull_request&status=success&per_page=20" \
  --jq '.workflow_runs[].id')
for run in $runs; do
  build=$(gh api "repos/$repo/actions/runs/$run/jobs?per_page=50" \
    --jq '[.jobs[] | select(.name == "build-test") | .steps[]?
           | select(.name == "集成测试" or .name == "Run pnpm test:integration")][0].conclusion // "none"')
  if [ "$build" = "success" ]; then
    echo "PR #$number 的 CI 运行 $run 已对同一份代码完整通过 build-test,沿用该结果"
    echo "https://github.com/$repo/actions/runs/$run"
    exit 0
  fi
done
echo "PR 头提交没有完整跑过且通过的 build-test,跑完整 CI"; exit 1
