UPDATE "SubscriptionPlan" SET "whatsappAddonPriceCents"=NULL,
"features"=CASE WHEN 'whatsapp'=ANY("features") THEN "features" ELSE array_append("features",'whatsapp') END WHERE code='pro';
