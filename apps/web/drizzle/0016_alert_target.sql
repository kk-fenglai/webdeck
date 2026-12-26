-- The record of an alert to a robot keeps the service's name only. Safe to run again.
UPDATE "notifications" SET "target" = CASE "channel" WHEN 'wecom' THEN '企业微信' WHEN 'dingtalk' THEN '钉钉' ELSE '群机器人' END
WHERE "channel" NOT IN ('email', '-') AND "target" IS NOT NULL;
