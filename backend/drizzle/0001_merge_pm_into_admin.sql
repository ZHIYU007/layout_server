-- 管理员与项目经理合并为一个角色。
-- 原项目经理角色下的用户改挂管理员角色，然后删除项目经理角色。
INSERT INTO user_roles (user_id, role_id)
SELECT ur.user_id, (SELECT id FROM roles WHERE code = 'admin')
FROM user_roles ur
WHERE ur.role_id = (SELECT id FROM roles WHERE code = 'pm')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
DELETE FROM user_roles WHERE role_id = (SELECT id FROM roles WHERE code = 'pm');
--> statement-breakpoint
DELETE FROM role_permissions WHERE role_id = (SELECT id FROM roles WHERE code = 'pm');
--> statement-breakpoint
DELETE FROM roles WHERE code = 'pm';
