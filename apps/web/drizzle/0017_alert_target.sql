-- The record of an alert to a robot keeps the service's name only. Safe to run again.
UPDATE "notifications" SET "target" = CASE "channel" WHEN 'wecom' THEN '企业微信' WHEN 'dingtalk' THEN '钉钉' ELSE '群机器人' END
WHERE "channel" NOT IN ('email', '-') AND "target" IS NOT NULL;--> statement-breakpoint
-- Only known reasons are kept: the list is KNOWN in lib/alert-reasons.ts. Safe to run again.
UPDATE "notifications" SET "error" = 'unknown' WHERE "error" !~ '^(too-many|merged|not finished|robot\.address|not configured|timed out|no answer|no connection( \([A-Z][A-Z0-9_]{1,40}\))?|errcode (-?[0-9]{1,10}|\?)|HTTP [0-9]{3}( [a-z_]{1,40})?)$';
