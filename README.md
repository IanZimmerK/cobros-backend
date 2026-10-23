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

## Estado (Sprints 1–11)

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
| Mi plan (S6–S7) | `GET /businesses/:id/subscription` (incluye medio de pago y comprobantes), `POST …/subscription/change-plan`, `POST …/cancel`, `POST …/resume` |
| Cobro (S7) | `POST /businesses/:id/subscription/checkout` · `POST /webhooks/billing/:provider` |
| Mercado Pago del negocio (S8) | `GET/DELETE /businesses/:id/integrations/mercadopago`, `POST …/connect` · `GET /integrations/mercadopago/callback` |
| Cobros de reservas (S8) | `POST /businesses/:id/payments/:paymentId/refund` · `POST /webhooks/payments/:provider?business=` |
| Caja (S9, plan con `cash`) | `GET /businesses/:id/cash/current`, `POST …/cash/open`, `POST …/cash/close`, `GET …/cash/sessions`, `GET/POST …/cash/movements` |
| Cuenta corriente (S9) | `POST /businesses/:id/bookings/:bookingId/charge`, `GET …/customers/:customerId/account`, `POST …/account/payments`, `POST …/account/adjustments` |
| Notificaciones (S9) | `GET /businesses/:id/notifications?status=`, `POST …/notifications/:id/retry` |
| Métricas (S9) | `GET /businesses/:id/metrics?from=YYYY-MM-DD&to=YYYY-MM-DD` |
| Inventario (S10, plan con `inventory`) | `GET/POST /businesses/:id/inventory/products`, `PATCH …/products/:id`, `GET …/products/:id/movements`, `POST …/inventory/movements`, `POST …/inventory/sales` |
| Reportes (S10, plan con `reports`) | `GET /businesses/:id/reports/{staff,services,revenue}?from&to[&groupBy][&format=csv]` |
| Super Admin (S10) | `GET /admin/overview`, `GET /admin/businesses`, `GET /admin/businesses/:id`, `POST …/subscription/extend-trial`, `POST …/subscription/status`, `GET /admin/webhooks`, `POST /admin/webhooks/:id/retry`, `GET /admin/audit` |
| Simulador de cobros (S8, solo `PAYMENTS_PROVIDER=fake`) | `POST /dev/payments/oauth/authorize`, `GET /dev/payments/preferences/:id`, `POST …/pay` |
| Simulador (S7, solo `BILLING_PROVIDER=fake`) | `GET /dev/billing/checkouts/:id`, `POST …/authorize`, `POST /dev/billing/subscriptions/:id/charge`, `POST /dev/billing/payments/:id/refund` |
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
| `active` | cobro aprobado y confirmado por webhook | todo |
| `past_due` | fin de la prueba o del período sin pago | todo (período de gracia, `SUBSCRIPTION_GRACE_DAYS`, 7 por defecto) |
| `suspended` | fin de la gracia sin pago | **solo lectura**: consultar y exportar; escribir responde `402` y el portal no toma reservas |
| `canceled` | fin del período con cancelación programada | solo lectura |

- Las transiciones vencidas se aplican al acceder a la empresa y en un barrido cada hora;
  cada cambio queda en `BillingEvent`.
- **Cupos**: sucursales, profesionales, recursos y usuarios (las invitaciones pendientes cuentan).
- **Funciones**: `@RequiresFeature('reports')` en un endpoint exige que el plan la incluya.
- **Cambio de plan**: en prueba se aplica en el momento; con plan pago, bajar se programa para la
  renovación (el próximo débito ya sale con el precio nuevo) y subir se hace con un checkout. No se puede
  bajar a un plan cuyos cupos ya se superan.
- **Cancelación**: se programa para el fin de la prueba/período (el débito queda pausado) y se puede
  revertir hasta entonces.

### Cobro recurrente de la suscripción (flujo A)

La empresa le paga a TURNIX con débito automático (preapproval de Mercado Pago) en la **cuenta cobradora de
TURNIX**, separada de las cuentas de los comercios (Sprint 8).

1. **Checkout** (`POST …/subscription/checkout`): crea el débito y devuelve la URL donde el dueño autoriza.
   El primer cobro es al terminar la prueba, al vencer lo ya pago (cambio de tarjeta) o en el momento
   (subida de plan, regularizar una deuda o volver después de cancelar).
2. **Confirmación solo por servidor**: el plan y el estado cambian cuando llega el webhook y se vuelve a
   consultar el recurso en el proveedor. La vuelta del navegador no cambia nada.
3. **Webhooks**: firma validada (HMAC de Mercado Pago, con ventana anti-replay), registro en `WebhookEvent`
   con clave única (un duplicado no se reprocesa), reintento de los fallidos cada 5 minutos y `500` al
   proveedor para que también reintente.
4. **Conciliación**: un comprobante por pago (`providerPaymentId` único), la fila de la suscripción se
   bloquea mientras se procesa y un webhook tardío no puede "desaprobar" un cobro. Una renovación continúa
   donde terminó el período anterior.
5. Al adoptar un débito nuevo se cancela el anterior; si falla el primer cobro de un débito nuevo, se cancela.

Simplificación conocida: al subir de plan el nuevo período empieza el día del pago y no se prorratea lo
que quedaba del plan anterior.

**Desarrollo**: con `BILLING_PROVIDER=fake` (por defecto) el simulador guarda todo en memoria y notifica
al webhook por HTTP y con firma, igual que el proveedor real. El frontend tiene la pantalla
`/simulador-pago/:id`. No se puede usar en producción.

**Mercado Pago** (`BILLING_PROVIDER=mercadopago`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`): configurar la URL
de notificaciones `https://<api>/api/webhooks/billing/mercadopago` con los tópicos de suscripciones.
⚠️ Pendiente de validar en sandbox con credenciales reales: estados de `authorized_payments`, montos anuales
y disponibilidad del producto para la cuenta (ver punto 12 del plan maestro).

### Cobro de reservas con el Mercado Pago de cada negocio (flujo B)

Cada negocio vincula **su propia cuenta** en Configuración → Integraciones → Mercado Pago. No se usa una
credencial global: cada cobro se crea y se consulta con el token de ese negocio, así que el dinero va
directo a su cuenta.

- **OAuth (Authorization Code)**: `state` aleatorio de un solo uso, atado al negocio y al usuario, que
  vence a los 10 minutos. Requiere un plan con `online_payments` (Pro en adelante) y rol de dueño.
- **Tokens** cifrados con AES-256-GCM (`TOKEN_ENCRYPTION_KEY`), nunca en respuestas ni logs. Se renuevan
  antes de vencer (al usarse y en un barrido diario). Si Mercado Pago los rechaza, la conexión queda en
  `ERROR` y el panel pide reconectar. Desvincular borra los tokens, apaga el cobro online y libera los
  turnos que esperaban un pago.
- **Checkout**: con el modo `DEPOSIT` (seña del servicio) o `FULL` (precio completo), la reserva del portal
  queda `PENDING`, ocupando el horario, durante `paymentHoldMinutes`. Si el pago no llega a tiempo, el turno
  se libera.
- **Webhooks**: firma validada, idempotencia por evento (`WebhookEvent`) y reintentos. El pago se vuelve a
  consultar con el token del negocio y se exige que pertenezca a un cobro de ese negocio, con el mismo monto
  y moneda. Solo entonces la reserva pasa a `CONFIRMED`. Un rechazo tardío no deshace una aprobación.
- **Pago tardío**: si llega después de liberado el turno, se confirma si el horario sigue libre y, si no, se
  devuelve automáticamente.
- **Devoluciones** totales desde el panel (dueño o administrador). Cancelar una reserva no devuelve la seña
  sola: lo decide el negocio.

### Caja y cuentas corrientes (Sprint 9)

- **Caja**: apertura con monto inicial y **arqueo** al cierre: efectivo esperado (apertura + ingresos − egresos
  en efectivo) contra lo contado y diferencia. Hay una sola caja abierta por negocio (índice único parcial), y el
  efectivo solo se registra con caja abierta. Tarjeta, transferencia y otros medios quedan en la caja abierta pero
  no entran en el arqueo.
- **Cobros online**: cada seña aprobada entra sola como ingreso `MERCADOPAGO` y cada devolución como egreso, una vez
  por cobro (`@@unique([paymentId, type])`). No afectan el efectivo.
- **Cobrar un turno** desde la agenda: entra a la caja con el medio elegido o queda **a cuenta** como deuda.
- **Cuenta corriente**: movimientos con signo (positivo = deuda). El pago de deuda ingresa a la caja y los
  ajustes (bonificaciones) los hace el dueño o un administrador.
- Requiere un plan con `cash` (Business en adelante).

### Notificaciones (Sprint 9)

- **Cola en la base** (`Notification`, patrón outbox) y un worker cada minuto que reclama cada envío antes de
  mandarlo (no se duplica aunque haya varias instancias). Hasta 3 intentos con espera creciente. Los fallidos se
  reintentan desde el panel. `dedupeKey` único impide encolar dos veces lo mismo. Más adelante se puede pasar la
  cola a Redis/BullMQ sin cambiar la interfaz.
- **Eventos**: turno confirmado (panel, portal o al acreditarse la seña), reprogramado y cancelado, por email.
  El **recordatorio** sale `reminderHoursBefore` horas antes por email y, si el plan incluye `reminders`, por
  WhatsApp. Antes de enviarse se verifica que el turno siga confirmado y en el mismo horario.
- Sin email o sin celular válido el envío queda `SKIPPED` en el historial.
- **Proveedores**: `EMAIL_PROVIDER=log|smtp` y `WHATSAPP_PROVIDER=log|cloud` (WhatsApp Business Cloud API con
  plantilla aprobada `WHATSAPP_TEMPLATE_REMINDER`). En `log` no se envía nada y el contenido queda en el historial.
  ⚠️ Validar plantilla, idioma y parámetros en la cuenta de Meta antes de producción.

### Métricas básicas (Sprint 9)

Para un rango de fechas: reservas por estado y canal, tasa de cancelación y de ausentismo, **ocupación** (minutos
reservados sobre minutos ofrecidos por los horarios semanales, descontando bloqueos y feriados), ingresos por medio de
pago, clientes nuevos, servicios más pedidos y la serie diaria.

### Inventario (Sprint 10)

- Productos con precio, costo, SKU único por negocio y **stock mínimo**. El stock se lleva **por sucursal**.
- Movimientos: ingreso de mercadería, ajuste por conteo (con signo), consumo interno y venta. Todos quedan en el
  historial del producto.
- **Venta**: descuenta el stock y registra el cobro (caja con el medio elegido, o a cuenta corriente) en una sola
  transacción. Si falta stock de un producto no se registra nada.
- El stock nunca queda negativo, aunque haya ventas simultáneas: los egresos son un UPDATE condicional
  (`quantity >= n`) y una check constraint en la base es la última barrera.
- Alerta de bajo stock: alguna sucursal en el mínimo o por debajo.

### Reportes ampliados (Sprint 10)

- **Por profesional y recurso**: turnos, atendidos, ausentes, cancelados, horas reservadas y ofrecidas, ocupación
  (descontando bloqueos propios y feriados del negocio) e ingresos.
- **Por servicio**: turnos, cancelaciones, ingresos y ticket promedio.
- **Ingresos** por día, semana o mes, por medio de pago y por origen (servicios, productos, cuentas corrientes y otros).
- Todos se exportan con `format=csv`: separador `;`, coma decimal y BOM UTF-8, listos para Excel en español.

### Panel Super Admin (Sprint 10)

Para el equipo de TURNIX (`platformRole = SUPER_ADMIN`). El rol se vuelve a leer en la base en cada pedido, así que
revocarlo corta el acceso aunque el token siga vigente.

- **Resumen**: empresas por estado, altas del mes, pruebas que vencen en 7 días, MRR (anuales /12), cobros de los
  últimos 30 días y salud (webhooks y notificaciones fallidas, conexiones de Mercado Pago caídas).
- **Empresas**: búsqueda por nombre, slug o email del dueño, y detalle con plan, uso, historial, comprobantes y estado
  de Mercado Pago. Nunca expone tokens ni datos de los clientes finales.
- **Soporte**: extender la prueba y forzar el estado (bonificar meses, suspender, dar de baja). Siempre con motivo;
  queda en el historial de la suscripción y en `AuditLog`.
- **Webhooks fallidos**: listado y reintento.
- Dar o quitar el rol: `npm run admin:promote -- <email> [--revoke]`.

### Super Admin de prueba en localhost

Con Node 20.12+ y las migraciones aplicadas, creá `.env.super-admin.local` en el backend
(ignorado por Git) con `NODE_ENV=development`, `DATABASE_URL` de la **misma base local
que usa la API**, `DEV_ADMIN_EMAIL` y `DEV_ADMIN_PASSWORD`. Elegí un email de prueba y
una contraseña aleatoria propia de al menos 16 caracteres (máximo 72 bytes).
Protegé el archivo con `chmod 600 .env.super-admin.local` y ejecutá:

```bash
npm run db:seed:admin
```

Las variables ya exportadas en la terminal tienen prioridad sobre este archivo.
El comando usa el seed existente con `--dev-admin`: solo crea la cuenta, sin alterar
planes, empresas ni usuarios existentes. Exige desarrollo y una URL PostgreSQL de
loopback, guarda la contraseña con bcrypt y nunca imprime credenciales. Repetirlo
con la misma cuenta y contraseña no cambia nada; otro rol o contraseña produce un error.
Para otra cuenta usá un email nuevo; este seed no restablece contraseñas ni promueve usuarios.
El seed habitual (`npm run db:seed`) sigue cargando únicamente los planes.

Entrá a `/login` en el frontend con el email y contraseña del archivo. Una cuenta Super Admin
sin empresa se redirige a `/admin`. La URL habitual es `http://localhost:3000/login`;
si tu frontend se inició en otro puerto, usá ese puerto. No publiques el archivo local
ni pongas estas credenciales en `.env.example` o migraciones.

## Próximos sprints

Los 11 sprints del plan maestro están implementados. Lo que falta para salir a producción es validar con
credenciales reales (Mercado Pago, email, WhatsApp) y hacer el piloto: ver [docs/PILOTO.md](docs/PILOTO.md).

## Pruebas, seguridad y producción (Sprint 11)

- `npm test`: pruebas unitarias. `npm run test:e2e`: criterios de aceptación del plan maestro (punto 10) y controles de
  seguridad contra la API real y Postgres. Requiere `E2E_DATABASE_URL` con una base vacía, nunca la de desarrollo.
- CI (`.github/workflows/ci.yml`): lint, unitarias, build y E2E contra Postgres 16 en cada push y pull request.
- Seguridad: encabezados con helmet, sin `x-powered-by`, límite de 100 kB por pedido, CORS con lista de orígenes,
  10 intentos por minuto en login, alta e invitaciones, login con tiempo constante (no revela qué emails existen) y
  validación del entorno al arrancar (en producción no levanta con secretos débiles, http o simuladores).
- `GET /api/health` verifica la base (503 si no responde).
- Imagen Docker (`Dockerfile`) que aplica las migraciones al arrancar. Guía en [docs/PRODUCCION.md](docs/PRODUCCION.md).
- Panel Super Admin: cambiar el plan de una empresa (subir o bajar, Enterprise incluido), activarla o desactivarla, y
  gestionar el equipo con acceso (`/admin` → Equipo TURNIX). Todo queda en la auditoría.

## Tests

```bash
npm test
```
