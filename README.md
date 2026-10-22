# TURNIX · Backend

API de TURNIX (by fabrika.dev): plataforma SaaS multiempresa de turnos y reservas.

**Stack:** NestJS + TypeScript · PostgreSQL · Prisma · (Redis para colas en sprints siguientes)

## Puesta en marcha

```bash
cp .env.example .env
docker compose up -d          # Postgres 16 + Redis 7
npm install
npm run db:deploy             # aplica migraciones
npm run db:seed               # carga planes Starter/Pro/Business/Enterprise
npm run start:dev             # http://localhost:4000/api
```

## Estado (Sprints 1–4)

| Módulo | Endpoints |
| --- | --- |
| Salud | `GET /api/health` |
| Auth (S2) | `POST /api/auth/register` (crea usuario + empresa + sucursal + prueba del plan), `POST /api/auth/login`, `GET /api/auth/me` |
| Equipo (S2) | `GET /businesses/:id/members`, `GET/POST /businesses/:id/invitations`, `POST /invitations/accept` |
| Catálogo (S3) | `GET/POST/PATCH /businesses/:id/{branches,services,staff,resources}` |
| Horarios (S4) | `GET/PUT /businesses/:id/availability-rules?staffId=…\|resourceId=…` (reemplaza el horario semanal) |
| Bloqueos (S4) | `GET /businesses/:id/time-blocks?from&to`, `POST`, `DELETE /:blockId` (sin profesional/recurso = todo el negocio, p. ej. feriado) |
| Disponibilidad (S4) | `GET /businesses/:id/availability?serviceId&date=YYYY-MM-DD&staffId\|resourceId[&stepMinutes]` |
| Reservas (S4) | `GET /businesses/:id/bookings?from&to`, `POST`, `PATCH /:bookingId/reschedule`, `PATCH /:bookingId/status` |
| Clientes | `GET /businesses/:id/customers?q=`, `POST` (fichas completas en S5) |

Todas las rutas `/api/businesses/:businessId/...` pasan por `JwtAuthGuard` + `TenantGuard`:
el usuario debe ser miembro de esa empresa y tener el rol requerido. Los servicios filtran
siempre por `businessId`, y las altas de sucursales/profesionales/recursos respetan los cupos
del plan y bloquean si la suscripción está `suspended` o `canceled`.

### Prevención de doble reserva

1. El motor de disponibilidad ([slots.ts](src/availability/slots.ts)) solo ofrece horarios dentro del
   horario semanal del profesional/recurso (en la zona horaria del negocio) y fuera de reservas y bloqueos.
2. Al reservar o reprogramar se revalida lo mismo (respuesta `409` si el horario está tomado).
3. La garantía final ante pedidos simultáneos son las *exclusion constraints* de Postgres
   (`btree_gist`) de la migración `20261023000000_booking_no_overlap`: dos reservas `PENDING/CONFIRMED`
   no pueden superponerse para el mismo profesional ni recurso. La violación se traduce a `409`.

## Próximos sprints

- **S5** portal público y reservas · **S6–S7** suscripciones y cobro recurrente · **S8** Mercado Pago OAuth por empresa.

## Tests

```bash
npm test
```
