-- Base de la app de cobranza: se quitan los módulos de TURNIX que no se usan
-- (turnos, disponibilidad, torneos, catálogo online, pedidos, inventario, caja
-- y cobros de reservas). Inventario, pedidos y caja vuelven en la Etapa 2.

-- Tablas
DROP TABLE IF EXISTS "_ServiceToStaff" CASCADE;
DROP TABLE IF EXISTS "TournamentPlayer" CASCADE;
DROP TABLE IF EXISTS "TournamentTeam" CASCADE;
DROP TABLE IF EXISTS "Tournament" CASCADE;
DROP TABLE IF EXISTS "OrderItem" CASCADE;
DROP TABLE IF EXISTS "BookingItem" CASCADE;
DROP TABLE IF EXISTS "PaymentRefund" CASCADE;
DROP TABLE IF EXISTS "Payment" CASCADE;
DROP TABLE IF EXISTS "CustomerAccountEntry" CASCADE;
DROP TABLE IF EXISTS "CashMovement" CASCADE;
DROP TABLE IF EXISTS "CashSession" CASCADE;
DROP TABLE IF EXISTS "InventoryMovement" CASCADE;
DROP TABLE IF EXISTS "ProductStock" CASCADE;
DROP TABLE IF EXISTS "Product" CASCADE;
DROP TABLE IF EXISTS "Order" CASCADE;
DROP TABLE IF EXISTS "Booking" CASCADE;
DROP TABLE IF EXISTS "TimeBlock" CASCADE;
DROP TABLE IF EXISTS "AvailabilityRule" CASCADE;
DROP TABLE IF EXISTS "Resource" CASCADE;
DROP TABLE IF EXISTS "Service" CASCADE;
DROP TABLE IF EXISTS "Staff" CASCADE;
DROP TABLE IF EXISTS "Branch" CASCADE;

-- Columnas del portal de reservas y de los cobros de turnos
ALTER TABLE "Business"
DROP COLUMN "onlineBookingEnabled",
DROP COLUMN "minAdvanceMinutes",
DROP COLUMN "maxAdvanceDays",
DROP COLUMN "cancellationWindowMinutes",
DROP COLUMN "slotStepMinutes",
DROP COLUMN "onlinePaymentMode",
DROP COLUMN "paymentHoldMinutes",
DROP COLUMN "reminderHoursBefore";

ALTER TABLE "Notification" DROP COLUMN "bookingId";

-- Los planes solo limitan usuarios del panel
ALTER TABLE "SubscriptionPlan"
DROP COLUMN "maxStaff",
DROP COLUMN "maxBranches",
DROP COLUMN "maxResources";

-- Tipos
DROP TYPE IF EXISTS "OnlinePaymentMode";
DROP TYPE IF EXISTS "PaymentStatus";
DROP TYPE IF EXISTS "PaymentKind";
DROP TYPE IF EXISTS "CashSessionStatus";
DROP TYPE IF EXISTS "CashMovementType";
DROP TYPE IF EXISTS "PaymentMethod";
DROP TYPE IF EXISTS "InventoryMovementType";
DROP TYPE IF EXISTS "ResourceType";
DROP TYPE IF EXISTS "BookingSource";
DROP TYPE IF EXISTS "BookingStatus";
DROP TYPE IF EXISTS "BookingItemKind";
DROP TYPE IF EXISTS "OrderStatus";
DROP TYPE IF EXISTS "OrderPaymentMode";
DROP TYPE IF EXISTS "TournamentSport";
DROP TYPE IF EXISTS "TournamentFormat";
DROP TYPE IF EXISTS "TournamentFeeMode";
DROP TYPE IF EXISTS "TournamentStatus";
