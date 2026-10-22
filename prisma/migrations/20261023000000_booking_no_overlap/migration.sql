-- Sprint 4: prevención de doble reserva a nivel base de datos.
-- Dos reservas activas (PENDING/CONFIRMED) no pueden superponerse para el mismo
-- profesional ni para el mismo recurso, aunque lleguen en paralelo.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Booking"
  ADD CONSTRAINT booking_valid_range CHECK ("endsAt" > "startsAt");

ALTER TABLE "Booking"
  ADD CONSTRAINT booking_staff_no_overlap
  EXCLUDE USING gist ("staffId" WITH =, tsrange("startsAt", "endsAt", '[)') WITH &&)
  WHERE ("staffId" IS NOT NULL AND status IN ('PENDING', 'CONFIRMED'));

ALTER TABLE "Booking"
  ADD CONSTRAINT booking_resource_no_overlap
  EXCLUDE USING gist ("resourceId" WITH =, tsrange("startsAt", "endsAt", '[)') WITH &&)
  WHERE ("resourceId" IS NOT NULL AND status IN ('PENDING', 'CONFIRMED'));

ALTER TABLE "AvailabilityRule"
  ADD CONSTRAINT availability_rule_valid CHECK (
    weekday BETWEEN 0 AND 6 AND "startMinute" >= 0 AND "endMinute" <= 1440 AND "endMinute" > "startMinute"
  );

ALTER TABLE "TimeBlock"
  ADD CONSTRAINT time_block_valid_range CHECK ("endsAt" > "startsAt");
