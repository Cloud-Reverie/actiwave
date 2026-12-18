-- AI 图片节点选出图模型:GET /api/creator/image-models 和 /api/creator/tasks 平级,projects/* 通配覆盖不到,单独授权(同 0042、0048)。
INSERT INTO casbin_rule (id,ptype,v0,v1,v2)
SELECT gen_random_uuid(),'p','creator','/api/creator/image-models','GET'
WHERE NOT EXISTS (SELECT 1 FROM casbin_rule WHERE ptype='p' AND v0='creator' AND v1='/api/creator/image-models' AND v2='GET');
