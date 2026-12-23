-- 新手上手(ADR-094),把已有的作品一次补齐:
-- 1. 画布上的 AI 图片节点还没挑过图的,用最新一轮里第一张出好的(新出的图由 agent 在完成时写);
-- 2. 拍的视频原来要在任务队列点「采纳」才会播:没有采纳过的拍,生成好的全部采纳(播放取最新一段);
--    采纳过的拍只补比现在播的那段更早的,更新的不动,不替创作者换掉正在播的视频;
-- 3. 空白作品:以前打开剧情页才在网页上建主线,会连着建出两三条空的「主线」。多出来的空线删掉,没有线的补一条,空线都放上「开始」。
-- 只改草稿,已发布的版本不受影响。只认文件目录里登记过的视频(发布时要用)。
-- 旧结构的库(还没跑首批内容迁移,ADR-079)跳过:那时分镜还没有 content 这一列,线上早已迁完。
-- 回退:packages/db/rollback/0058_new_creator.down.sql(数据留着,旧代码也认)。
DO $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'c_shots' AND column_name = 'content') THEN
		RETURN;
	END IF;

	UPDATE "c_shots" AS s SET "board" = jsonb_set(s."board", '{nodes}', x.nodes), "revision" = s."revision" + 1
	FROM (
		SELECT t."id",
			jsonb_agg(CASE WHEN pick."id" IS NULL THEN n.node ELSE n.node || jsonb_build_object('picked', jsonb_build_object('assetId', pick."id")) END ORDER BY n.ord) AS nodes,
			bool_or(pick."id" IS NOT NULL) AS changed
		FROM "c_shots" t
		CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(t."board"->'nodes') = 'array' THEN t."board"->'nodes' ELSE '[]'::jsonb END) WITH ORDINALITY AS n(node, ord)
		LEFT JOIN LATERAL (
			SELECT a."id" FROM "c_assets" a
			WHERE n.node->>'kind' = 'imageAi' AND NOT (n.node ? 'picked')
				AND a."project_id" = t."project_id" AND a."kind" = 'image' AND a."status" = 'ready' AND a."storage_key" IS NOT NULL
				AND a."provenance"->>'shotId' = t."slug" AND a."provenance"->>'nodeId' = n.node->>'id'
			ORDER BY a."created_at" DESC, (a."provenance"->>'candidate')::int NULLS FIRST, a."id"
			LIMIT 1
		) pick ON true
		GROUP BY t."id"
	) x
	WHERE x."id" = s."id" AND x.changed;
	CREATE TEMPORARY TABLE "tmp_beat_videos" ON COMMIT DROP AS
	SELECT v."id", v."project_id", coalesce(nullif(s."title", ''), v."provenance"->>'shotId') AS shot_title,
		(SELECT b.ord FROM jsonb_array_elements(CASE WHEN jsonb_typeof(s."content"->'beats') = 'array' THEN s."content"->'beats' ELSE '[]'::jsonb END) WITH ORDINALITY AS b(beat, ord)
			WHERE b.beat->>'id' = v."provenance"->>'beatId' LIMIT 1) AS beat_no
	FROM "c_assets" v
	LEFT JOIN "c_shots" s ON s."project_id" = v."project_id" AND s."slug" = v."provenance"->>'shotId'
	WHERE v."kind" = 'video' AND v."status" = 'ready' AND NOT v."adopted" AND v."storage_key" IS NOT NULL
		AND v."provenance"->>'shotId' IS NOT NULL AND v."provenance"->>'beatId' IS NOT NULL
		AND EXISTS (SELECT 1 FROM "c_asset_files" f JOIN "c_blobs" o ON o."id" = f."blob_id" WHERE f."asset_id" = v."id" AND o."state" = 'ready')
		AND v."created_at" < coalesce((
			SELECT max(w."created_at") FROM "c_assets" w
			WHERE w."project_id" = v."project_id" AND w."kind" = 'video' AND w."status" = 'ready' AND w."adopted"
				AND w."provenance"->>'shotId' = v."provenance"->>'shotId' AND w."provenance"->>'beatId' = v."provenance"->>'beatId'
		), 'infinity'::timestamptz);
	INSERT INTO "c_asset_folders" ("id", "project_id", "parent_id", "name", "kind")
	SELECT gen_random_uuid(), p."project_id", NULL, 'AI', 'system' FROM (SELECT DISTINCT "project_id" FROM "tmp_beat_videos") p
	WHERE NOT EXISTS (SELECT 1 FROM "c_asset_folders" f WHERE f."project_id" = p."project_id" AND f."parent_id" IS NULL AND f."name" = 'AI');
	UPDATE "c_assets" AS a SET "adopted" = true, "folder_id" = f."id",
		"display_name" = '视频·' || t.shot_title || CASE WHEN t.beat_no IS NULL THEN '' ELSE ' 第 ' || t.beat_no || ' 拍' END, "updated_at" = now()
	FROM "tmp_beat_videos" t
	JOIN "c_asset_folders" f ON f."project_id" = t."project_id" AND f."parent_id" IS NULL AND f."name" = 'AI'
	WHERE a."id" = t."id";
	DELETE FROM "c_storyboard_maps" AS m
	USING "c_storyboard_maps" AS keep
	WHERE m."title" = '主线' AND m."backdrop" IS NULL AND coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(m."doc"->'nodes') = 'array' THEN m."doc"->'nodes' END), 0) = 0
		AND keep."project_id" = m."project_id" AND keep."title" = '主线' AND keep."storyline_slug" <> m."storyline_slug"
		AND (coalesce(jsonb_array_length(CASE WHEN jsonb_typeof(keep."doc"->'nodes') = 'array' THEN keep."doc"->'nodes' END), 0) > 0 OR keep."backdrop" IS NOT NULL OR keep."storyline_slug" < m."storyline_slug")
		AND NOT EXISTS (
			SELECT 1 FROM "c_projects" p, jsonb_array_elements(CASE WHEN jsonb_typeof(p."selection"->'candidates') = 'array' THEN p."selection"->'candidates' ELSE '[]'::jsonb END) AS c(item)
			WHERE p."id" = m."project_id" AND c.item->>'storyline' = m."storyline_slug");
	INSERT INTO "c_storyboard_maps" ("project_id", "storyline_slug", "title", "doc", "version")
	SELECT p."id", 'main', '主线', '{"nodes":[],"edges":[]}'::jsonb, 0 FROM "c_projects" p
	WHERE NOT EXISTS (SELECT 1 FROM "c_storyboard_maps" m WHERE m."project_id" = p."id");
	UPDATE "c_storyboard_maps" SET "doc" = '{"nodes":[{"id":"start","kind":"start"}],"edges":[]}'::jsonb
	WHERE jsonb_typeof("doc"->'nodes') = 'array' AND jsonb_array_length("doc"->'nodes') = 0;
END $$;
