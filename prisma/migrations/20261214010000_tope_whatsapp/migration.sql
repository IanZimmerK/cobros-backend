-- Tope mensual de mensajes de WhatsApp por plan (null = sin tope).
ALTER TABLE "SubscriptionPlan" ADD COLUMN "whatsappMonthlyLimit" INTEGER;

UPDATE "SubscriptionPlan" SET "whatsappMonthlyLimit" = 300 WHERE "code" = 'starter';
UPDATE "SubscriptionPlan" SET "whatsappMonthlyLimit" = 600 WHERE "code" = 'pro';
UPDATE "SubscriptionPlan" SET "whatsappMonthlyLimit" = 1500 WHERE "code" = 'business';
