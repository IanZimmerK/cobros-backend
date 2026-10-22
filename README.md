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

## Estado (Sprints 1–6)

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
| Clientes (S5) | `GET /businesses/:id/customers?q=`, `GET /:customerId` (ficha con historial y asistencia), `POST`, `PATCH` |
| Configuración (S5) | `GET/PATCH /businesses/:id/settings` (datos públicos y reglas del portal) |
| Planes (S6) | `GET /api/plans` (público) |
| Mi plan (S6) | `GET /businesses/:id/subscription`, `POST …/subscription/change-plan`, `POST …/cancel`, `POST …/resume` |
| Portal público (S5) | `GET /public/businesses/:slug`, `GET …/availability`, `POST …/bookings` · `GET /public/bookings/:token`, `POST …/cancel`, `POST …/reschedule` |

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

### Portal público de reservas

Sin login: el negocio se identifica por su `slug` y cada reserva por un token privado (`manageToken`)
que le permite al cliente ver, cancelar o reprogramar su turno.

- Solo expone datos públicos del negocio; de la reserva, únicamente el nombre de pila del cliente.
- Respeta anticipación mínima, horizonte máximo y ventana de cancelación configurados por el negocio.
- No acepta reservas si el negocio desactivó la reserva online o su suscripción está suspendida/cancelada.
- Límite de pedidos por IP (`@nestjs/throttler`): 10 escrituras por minuto.
- Los slugs que coinciden con rutas del frontend (`panel`, `login`, `reserva`…) están reservados.

### Suscripciones y control de acceso por plan

Ciclo de vida ([lifecycle.ts](src/subscriptions/lifecycle.ts)):

| Estado | Cómo se llega | Qué puede hacer el negocio |
| --- | --- | --- |
| `trialing` | al registrarse (días de prueba del plan) | todo, dentro de los cupos del plan |
| `active` | pago confirmado (Sprint 7) | todo |
| `past_due` | fin de la prueba o del período sin pago | todo (período de gracia, `SUBSCRIPTION_GRACE_DAYS`, 7 por defecto) |
| `suspended` | fin de la gracia sin pago | **solo lectura**: consultar y exportar; escribir responde `402` y el portal no toma reservas |
| `canceled` | fin del período con cancelación programada | solo lectura |

- Las transiciones vencidas se aplican al acceder a la empresa y en un barrido cada hora;
  cada cambio queda en `BillingEvent`.
- **Cupos**: sucursales, profesionales, recursos y usuarios (las invitaciones pendientes cuentan).
- **Funciones**: `@RequiresFeature('reports')` en un endpoint exige que el plan la incluya.
- **Cambio de plan**: en prueba se aplica en el momento; con plan pago, bajar se programa para la
  renovación y subir requiere pago (Sprint 7). No se puede bajar a un plan cuyos cupos ya se superan.
- **Cancelación**: se programa para el fin de la prueba/período y se puede revertir hasta entonces.

## Próximos sprints

- **S7** cobro recurrente de suscripciones, webhooks de facturación · **S8** Mercado Pago OAuth por empresa.

## Tests

```bash
npm test
```
