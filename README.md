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

## Estado (Sprints 1–3)

| Módulo | Endpoints |
| --- | --- |
| Salud | `GET /api/health` |
| Auth (S2) | `POST /api/auth/register` (crea usuario + empresa + sucursal + prueba del plan), `POST /api/auth/login`, `GET /api/auth/me` |
| Equipo (S2) | `GET /businesses/:id/members`, `GET/POST /businesses/:id/invitations`, `POST /invitations/accept` |
| Catálogo (S3) | `GET/POST/PATCH /businesses/:id/{branches,services,staff,resources}` |

Todas las rutas `/api/businesses/:businessId/...` pasan por `JwtAuthGuard` + `TenantGuard`:
el usuario debe ser miembro de esa empresa y tener el rol requerido. Los servicios filtran
siempre por `businessId`, y las altas de sucursales/profesionales/recursos respetan los cupos
del plan y bloquean si la suscripción está `suspended` o `canceled`.

## Próximos sprints

- **S4** motor de disponibilidad + exclusion constraint en Postgres contra doble reserva.
- **S5** portal público y reservas · **S6–S7** suscripciones y cobro recurrente · **S8** Mercado Pago OAuth por empresa.

## Tests

```bash
npm test
```
