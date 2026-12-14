-- Rubros de Turnix → rubros de negocios que venden a cuenta corriente.
-- RENAME VALUE conserva el dato de los negocios ya creados.
ALTER TYPE "BusinessCategory" RENAME VALUE 'BARBERSHOP' TO 'DISTRIBUTOR';
ALTER TYPE "BusinessCategory" RENAME VALUE 'BEAUTY' TO 'WHOLESALE';
ALTER TYPE "BusinessCategory" RENAME VALUE 'HEALTH' TO 'MANUFACTURER';
ALTER TYPE "BusinessCategory" RENAME VALUE 'STUDIO' TO 'RETAIL';
ALTER TYPE "BusinessCategory" RENAME VALUE 'SPORTS' TO 'SERVICES';
