-- 人物与场景的图改成出好就用、在页面上换(ADR-098),把已有的作品一次补齐:
-- 1. 一组里有几张没出成的旧图组:去掉没出成的几张,剩下的照常能挑(以前要在任务队列点「只采纳成功的几张」);
-- 2. 设定条目的图都归到素材库的「AI/条目」目录并起好名字(以前采纳时才归);
-- 3. 人物没有定妆照的:有头像或正面等图的,把现在出首帧照着画的那一张定为定妆照(ADR-056 的回退规则,画面不变);
--    一张图都没有的,用最近一次定妆照候选里的第一张;
-- 4. 其他角度、定场图、本体图空着的,用最近一次出好、还没用过的那张补上。用上的图算采纳;创作者挑过的一张都不动;
-- 5. 新技能「写设定图提示词」的模型和参数照「写画面提示词」配,能付写画面提示词的额度池也能付它。
-- 只改草稿,已发布的版本不受影响。只认文件目录里登记过的图(发布时要用)。
-- 旧结构的库(还没跑首批内容迁移,ADR-079)跳过,同 0058。
-- 回退:packages/db/rollback/0062_codex_images.down.sql(数据留着,旧代码也认)。
DO $$
DECLARE
	card record;
	pic record;
	visual jsonb;
	ref jsonb;
	used uuid[];
	main_order constant text[] := ARRAY['portrait', 'full_front', 'full_back', 'full_left', 'full_right'];
BEGIN
	IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'c_shots' AND column_name = 'content') THEN
		RETURN;
	END IF;

	UPDATE "c_assets" AS a SET "status" = 'ready', "meta" = NULL, "updated_at" = now(),
		"storage_key" = coalesce(a."storage_key", a."project_id" || '/tmp/' || a."id"),
		"provenance" = a."provenance" || jsonb_build_object('items', x.keep,
			'droppedSlots', (CASE WHEN jsonb_typeof(a."provenance"->'droppedSlots') = 'array' THEN a."provenance"->'droppedSlots' ELSE '[]'::jsonb END) || x.dropped)
	FROM (
		SELECT s."id",
			jsonb_agg(i.item ORDER BY i.ord) FILTER (WHERE jsonb_typeof(i.item->'ext') = 'string') AS keep,
			jsonb_agg(i.item->'slot' ORDER BY i.ord) FILTER (WHERE jsonb_typeof(i.item->'ext') IS DISTINCT FROM 'string') AS dropped
		FROM "c_assets" s
		CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s."provenance"->'items') = 'array' THEN s."provenance"->'items' ELSE '[]'::jsonb END) WITH ORDINALITY AS i(item, ord)
		WHERE s."kind" = 'image' AND s."status" = 'failed' AND s."provenance"->>'entitySlug' IS NOT NULL
			AND NOT EXISTS (SELECT 1 FROM "c_generation_executions" r WHERE r."asset_id" = s."id" AND r."status" IN ('queued', 'running', 'calling', 'submitted', 'materializing'))
		GROUP BY s."id"
	) x
	WHERE x."id" = a."id" AND x.keep IS NOT NULL AND x.dropped IS NOT NULL;

	CREATE TEMPORARY TABLE "tmp_codex_files" ON COMMIT DROP AS
	SELECT a."id", a."project_id", e."slug", CASE
			WHEN a."provenance"->>'target' = 'anchor' THEN '定妆照·' || e."name"
			WHEN jsonb_typeof(a."provenance"->'items') = 'array' THEN e."name"
			ELSE coalesce((SELECT l.label || '·' FROM (VALUES ('portrait', '头像'), ('full_front', '正面'), ('full_back', '背面'), ('full_left', '左侧'), ('full_right', '右侧'), ('establishing', '定场图'), ('main', '本体图')) AS l(slot, label) WHERE l.slot = a."provenance"->>'slot'), '') || e."name"
		END AS display_name
	FROM "c_assets" a
	JOIN "c_codex_entities" e ON e."project_id" = a."project_id" AND e."slug" = a."provenance"->>'entitySlug'
	WHERE a."kind" = 'image' AND a."folder_id" IS NULL;
	INSERT INTO "c_asset_folders" ("id", "project_id", "parent_id", "name", "kind")
	SELECT gen_random_uuid(), p."project_id", NULL, 'AI', 'system' FROM (SELECT DISTINCT "project_id" FROM "tmp_codex_files") p
	WHERE NOT EXISTS (SELECT 1 FROM "c_asset_folders" f WHERE f."project_id" = p."project_id" AND f."parent_id" IS NULL AND f."name" = 'AI');
	INSERT INTO "c_asset_folders" ("id", "project_id", "parent_id", "name", "kind", "entity_slug")
	SELECT gen_random_uuid(), p."project_id", r."id", p."slug", 'system', p."slug" FROM (SELECT DISTINCT "project_id", "slug" FROM "tmp_codex_files") p
	JOIN "c_asset_folders" r ON r."project_id" = p."project_id" AND r."parent_id" IS NULL AND r."name" = 'AI'
	WHERE NOT EXISTS (SELECT 1 FROM "c_asset_folders" f WHERE f."parent_id" = r."id" AND f."name" = p."slug");
	UPDATE "c_assets" AS a SET "folder_id" = f."id", "display_name" = t.display_name
	FROM "tmp_codex_files" t
	JOIN "c_asset_folders" r ON r."project_id" = t."project_id" AND r."parent_id" IS NULL AND r."name" = 'AI'
	JOIN "c_asset_folders" f ON f."parent_id" = r."id" AND f."name" = t."slug"
	WHERE a."id" = t."id";

	-- 出好、还没用过的每一张:旧图组一行几张(带 variant),再早的单张记在顶层 slot
	CREATE TEMPORARY TABLE "tmp_codex_images" ON COMMIT DROP AS
	SELECT a."id" AS asset_id, a."project_id", a."provenance"->>'entitySlug' AS slug, a."created_at", i.ord,
		CASE WHEN a."provenance"->>'target' = 'anchor' THEN 'anchor' ELSE i.slot END AS slot,
		jsonb_strip_nulls(jsonb_build_object('assetId', a."id", 'variant', i.variant)) AS ref
	FROM "c_assets" a
	CROSS JOIN LATERAL (
		SELECT t.item->>'slot' AS slot, t.item->>'slot' AS variant, t.ord
		FROM jsonb_array_elements(CASE WHEN jsonb_typeof(a."provenance"->'items') = 'array' THEN a."provenance"->'items' ELSE '[]'::jsonb END) WITH ORDINALITY AS t(item, ord)
		WHERE jsonb_typeof(t.item->'ext') = 'string'
		UNION ALL
		SELECT a."provenance"->>'slot', NULL, 0 WHERE NOT a."provenance" ? 'items' AND a."provenance"->>'slot' IS NOT NULL
	) i
	WHERE a."kind" = 'image' AND a."status" = 'ready' AND NOT a."adopted" AND a."storage_key" IS NOT NULL AND a."provenance"->>'entitySlug' IS NOT NULL
		AND EXISTS (SELECT 1 FROM "c_asset_files" f JOIN "c_blobs" b ON b."id" = f."blob_id" WHERE f."asset_id" = a."id" AND f."slot" = coalesce(i.variant, '') AND b."state" = 'ready');

	FOR card IN SELECT "id", "project_id", "slug", "type"::text AS type, "doc" FROM "c_codex_entities" WHERE jsonb_typeof("doc") = 'object' LOOP
		visual := '{"prompt":"","slots":[]}'::jsonb || coalesce(card.doc->'visual', '{}'::jsonb);
		CONTINUE WHEN jsonb_typeof(visual->'slots') <> 'array';
		used := '{}';
		-- 现在照着画的那一张(图组里的一张要写明是哪张)
		IF card.type = 'character' AND visual->'anchor'->>'assetId' IS NULL THEN
			SELECT jsonb_strip_nulls(jsonb_build_object('assetId', s.item->'asset'->>'assetId', 'variant', CASE
					WHEN s.item->'asset'->>'variant' IS NOT NULL THEN s.item->'asset'->>'variant'
					WHEN EXISTS (SELECT 1 FROM "c_assets" a WHERE a."id"::text = s.item->'asset'->>'assetId' AND jsonb_typeof(a."provenance"->'items') = 'array') THEN s.item->>'slot' END))
				INTO ref
			FROM jsonb_array_elements(visual->'slots') AS s(item)
			WHERE s.item->>'slot' = ANY (main_order) AND coalesce(s.item->'asset'->>'assetId', '') <> ''
			ORDER BY array_position(main_order, s.item->>'slot') LIMIT 1;
			IF NOT FOUND THEN
				SELECT t.ref, t.asset_id INTO pic FROM "tmp_codex_images" t
				WHERE t."project_id" = card.project_id AND t.slug = card.slug AND t.slot = 'anchor' ORDER BY t."created_at" DESC, t.ord LIMIT 1;
				IF FOUND THEN ref := pic.ref; used := used || pic.asset_id; END IF;
			END IF;
			IF ref IS NOT NULL THEN visual := visual || jsonb_build_object('anchor', ref); END IF;
		END IF;
		FOR pic IN
			SELECT DISTINCT ON (t.slot) t.slot, t.ref, t.asset_id FROM "tmp_codex_images" t
			WHERE t."project_id" = card.project_id AND t.slug = card.slug
				AND t.slot = ANY (CASE card.type WHEN 'character' THEN main_order WHEN 'scene' THEN ARRAY['establishing'] ELSE ARRAY['main'] END)
				AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(visual->'slots') AS s(item) WHERE s.item->>'slot' = t.slot AND coalesce(s.item->'asset'->>'assetId', '') <> '')
			ORDER BY t.slot, t."created_at" DESC, t.ord
		LOOP
			visual := jsonb_set(visual, '{slots}', coalesce((SELECT jsonb_agg(s.item ORDER BY s.ord) FROM jsonb_array_elements(visual->'slots') WITH ORDINALITY AS s(item, ord) WHERE s.item->>'slot' <> pic.slot), '[]'::jsonb)
				|| jsonb_build_array(jsonb_build_object('slot', pic.slot, 'asset', pic.ref)));
			used := used || pic.asset_id;
		END LOOP;
		-- 定妆照候选也没有:刚补上的头像(没有就按顺序往后)当定妆照
		IF card.type = 'character' AND visual->'anchor'->>'assetId' IS NULL AND cardinality(used) > 0 THEN
			SELECT s.item->'asset' INTO ref FROM jsonb_array_elements(visual->'slots') AS s(item)
			WHERE s.item->>'slot' = ANY (main_order) AND coalesce(s.item->'asset'->>'assetId', '') <> ''
			ORDER BY array_position(main_order, s.item->>'slot') LIMIT 1;
			visual := visual || jsonb_build_object('anchor', ref);
		END IF;
		IF visual IS DISTINCT FROM '{"prompt":"","slots":[]}'::jsonb || coalesce(card.doc->'visual', '{}'::jsonb) THEN
			UPDATE "c_codex_entities" SET "doc" = card.doc || jsonb_build_object('visual', visual), "revision" = "revision" + 1 WHERE "id" = card.id;
			UPDATE "c_assets" SET "adopted" = true, "updated_at" = now() WHERE "id" = ANY (used);
		END IF;
	END LOOP;

	INSERT INTO "c_ai_skill_settings" ("skill", "default_model", "creator_choice", "allow_creator_local", "max_tokens", "temperature")
	SELECT 'codex.entity.imageprompt', "default_model", "creator_choice", "allow_creator_local", "max_tokens", "temperature"
	FROM "c_ai_skill_settings" WHERE "skill" = 'shot.beat.imageprompt' ON CONFLICT DO NOTHING;
	INSERT INTO "c_ai_skill_models" ("skill", "model_key", "position")
	SELECT 'codex.entity.imageprompt', "model_key", "position" FROM "c_ai_skill_models" WHERE "skill" = 'shot.beat.imageprompt' ON CONFLICT DO NOTHING;
	UPDATE "c_ai_pool_types" SET "skills" = "skills" || 'codex.entity.imageprompt'::text, "updated_at" = now()
	WHERE 'shot.beat.imageprompt' = ANY ("skills") AND NOT 'codex.entity.imageprompt' = ANY ("skills");
END $$;
