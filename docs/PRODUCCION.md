# TURNIX · Puesta en producción

## Componentes

| Componente | Imagen / servicio | Notas |
| --- | --- | --- |
| API (este repo) | `Dockerfile` | Aplica migraciones al arrancar. Healthcheck `GET /api/health` (incluye la base). |
| Frontend | `Dockerfile` del repo Turnix-Frontend | `NEXT_PUBLIC_API_URL` se fija al construir la imagen. |
| PostgreSQL 16 | gestionado (RDS, Cloud SQL, Neon…) | Requiere la extensión `btree_gist` (la crea la migración). Backups diarios + PITR. |

Una sola instancia de la API alcanza para el piloto. Con varias instancias los procesos periódicos (vencimientos,
cola de notificaciones, reintentos de webhooks) siguen siendo seguros: cada envío o webhook se reclama antes de
procesarse.

## Variables de entorno (API)

La API **no arranca** en producción si falta algo o es inseguro (`src/config/env.validation.ts`).

| Variable | Producción |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | URL de Postgres con TLS (`sslmode=require`) |
| `JWT_SECRET` | ≥ 32 caracteres aleatorios (`openssl rand -base64 48`) |
| `TOKEN_ENCRYPTION_KEY` | 32 bytes en base64 (`openssl rand -base64 32`). **No rotar sin re-cifrar los tokens.** |
| `FRONTEND_URL` | `https://…` (admite varios separados por coma, para CORS) |
| `API_PUBLIC_URL` | `https://…/api` (callback de OAuth y notificaciones de pago) |
| `TRUST_PROXY` | `1` detrás de un balanceador (IP real para los límites de pedidos) |
| `BILLING_PROVIDER` + `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET` | `mercadopago` (cuenta cobradora de TURNIX) |
| `PAYMENTS_PROVIDER` + `MP_APP_CLIENT_ID`, `MP_APP_CLIENT_SECRET`, `MP_APP_WEBHOOK_SECRET` | `mercadopago` (aplicación OAuth) |
| `EMAIL_PROVIDER` + `SMTP_*`, `EMAIL_FROM` | `smtp` |
| `WHATSAPP_PROVIDER` + `WHATSAPP_*` | `cloud` (o `log` si todavía no está aprobada la plantilla) |

Los secretos van en el gestor del proveedor (Secrets Manager, Secret Manager, variables cifradas), nunca en el repo.

## Despliegue

1. Construir y publicar las imágenes (CI verde: lint, unitarias, build y E2E contra Postgres).
2. Desplegar la API: `prisma migrate deploy` corre solo al iniciar. Las migraciones son aditivas.
3. Desplegar el frontend con `NEXT_PUBLIC_API_URL` apuntando a la API.
4. Configurar en Mercado Pago las URLs de notificación:
   - suscripciones: `https://<api>/api/webhooks/billing/mercadopago`
   - cobros de los negocios: los define cada preferencia (`/api/webhooks/payments/mercadopago?business=…`)
   - redirect de OAuth: `https://<api>/api/integrations/mercadopago/callback`
5. Crear el primer Super Admin: registrarse en la web y correr `npm run admin:promote -- <email>` contra la base
   de producción. El resto del equipo se suma desde `/admin` → Equipo.

## Operación

- **Monitoreo**: healthcheck, logs de la API (sin secretos ni datos de pago) y el resumen de salud de `/admin`
  (webhooks fallidos, notificaciones fallidas, conexiones de Mercado Pago a reconectar).
- **Backups**: diarios con retención ≥ 30 días y prueba de restauración mensual.
- **Incidentes de cobro**: los webhooks fallidos se reintentan cada 5 minutos (hasta 5 veces) y se pueden reintentar
  desde `/admin` → Webhooks. Cada cambio de suscripción queda en `BillingEvent` y las acciones de soporte en `AuditLog`.
