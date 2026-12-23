-- 文本技能的默认模型换成思考短、出字快的那个(2026-12-23 全部技能复查,P-93)。
-- 线上 16 个文本技能默认都是 MiniMax-M3。同样的输入它比 DeepSeek V4.1 Flash 慢两到四倍(思考占输出的七八成),
-- 翻译、章节结算、主题都有调用顶到输出上限、贴着 Cloudflare 的 100 秒;其中 14 个技能的模型列表里只有它一个,渠道出问题时没有可换的。
-- 改成 DeepSeek 排第一并设为默认,M3 排第二:渠道没收下请求时自动换它,写提示词的两个技能创作者仍然可以点名用它。
-- 只动「列表正好是 [M3] 或 [M3, DeepSeek]、默认是 M3 或没设」的文本技能,后台调成别的样子的不碰。
-- 两个模型有一个不在、已下线或渠道停用时不动(本地开发库和测试库没有这两个模型)。
-- 另:「秘书池·免费」限定的模型 minimax-m3-1-flash 从来没有建过(0053 的内测默认配置里写的),这个池付不了任何调用。
-- 小秘书现在只接得了 DeepSeek,限定还是原样时改成它。
-- 回退:packages/db/rollback/0060_text_skill_models.down.sql(只删迁移记录,配置留着,后台随时可以改回去)。
DO $$
DECLARE
	fast constant text := 'deepseek-v4-1-flash-1214';
	slow constant text := 'minimax-m3';
	usable int;
BEGIN
	SELECT count(*) INTO usable FROM "c_ai_models" m JOIN "c_ai_channels" c ON c."id" = m."channel_id"
	WHERE m."key" IN (fast, slow) AND m."modality" = 'chat' AND m."scope" <> 'offline' AND c."enabled";
	IF usable = 2 THEN
		CREATE TEMPORARY TABLE "tmp_text_skills" ON COMMIT DROP AS
		SELECT s."skill" FROM "c_ai_skill_settings" s
		WHERE s."skill" = ANY (ARRAY[
				'shot.beat.videoprompt', 'shot.beat.imageprompt',
				'codex.entity.character.profile.expand', 'codex.entity.scene.profile.expand', 'codex.entity.item.profile.expand',
				'codex.bio', 'work.codexLabels', 'ending.hint', 'ending.echoes', 'chapter.recap',
				'wizard.polish', 'wizard.design', 'wizard.story.shots', 'wizard.story.endings',
				'work.theme', 'work.translate'
			])
			AND (s."default_model" IS NULL OR s."default_model" = slow)
			AND (SELECT array_agg(sm."model_key" ORDER BY sm."position") FROM "c_ai_skill_models" sm WHERE sm."skill" = s."skill") IN (ARRAY[slow], ARRAY[slow, fast]);
		DELETE FROM "c_ai_skill_models" WHERE "skill" IN (SELECT "skill" FROM "tmp_text_skills");
		INSERT INTO "c_ai_skill_models" ("skill", "model_key", "position")
		SELECT "skill", fast, 0 FROM "tmp_text_skills" UNION ALL SELECT "skill", slow, 1 FROM "tmp_text_skills";
		UPDATE "c_ai_skill_settings" SET "default_model" = fast, "updated_at" = now() WHERE "skill" IN (SELECT "skill" FROM "tmp_text_skills");
		DROP TABLE "tmp_text_skills";
	END IF;

	UPDATE "c_ai_pool_types" SET "models" = ARRAY[fast], "updated_at" = now()
	WHERE "models" = ARRAY['minimax-m3-1-flash']
		AND NOT EXISTS (SELECT 1 FROM "c_ai_models" WHERE "key" = 'minimax-m3-1-flash')
		AND EXISTS (SELECT 1 FROM "c_ai_models" WHERE "key" = fast AND "modality" = 'chat');
END $$;
