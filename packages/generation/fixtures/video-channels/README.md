# 真实渠道样本

`scripts/check-video-channels.mjs` 跑真实渠道时把每一项的渠道原样返回存到这里（视频地址去掉签名参数，不含密钥）。
`apps/server/src/modules/llm/video-usage-fixtures.test.ts` 对着这些样本测结算（ADR-078）。样本可以提交进仓库。
