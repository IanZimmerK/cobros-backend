-- AlterTable
ALTER TABLE "SubscriptionPlan" ADD COLUMN     "whatsappAddonPriceCents" INTEGER;

-- AlterTable
ALTER TABLE "BusinessSubscription" ADD COLUMN     "whatsappAddon" BOOLEAN NOT NULL DEFAULT false;


-- WhatsApp incluido desde Business; adicional de $15.000/mes en Starter y Pro.
UPDATE "SubscriptionPlan" SET "features" = array_append("features", 'whatsapp')
  WHERE "code" IN ('business', 'enterprise') AND NOT ('whatsapp' = ANY("features"));
UPDATE "SubscriptionPlan" SET "whatsappAddonPriceCents" = 1500000
  WHERE "code" IN ('starter', 'pro');
