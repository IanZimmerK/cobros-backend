# TURNIX · Piloto comercial

## Antes del piloto (validar con credenciales reales)

- [ ] **Mercado Pago, suscripciones** (cuenta cobradora de TURNIX, sandbox): alta en prueba, primer cobro, renovación,
      cobro rechazado, cambio de tarjeta, subida de plan, cancelación. Confirmar estados reales de
      `authorized_payments` y el formato de la firma de los webhooks.
- [ ] **Mercado Pago, OAuth por negocio** (aplicación TURNIX, cuentas de prueba): conectar, cobrar una seña,
      devolver, token vencido/revocado (debe quedar "a reconectar"), desconectar.
- [ ] **Email**: SPF/DKIM/DMARC del dominio remitente; confirmación, cambio, cancelación y recordatorio llegan a
      Gmail y Outlook sin caer en spam.
- [ ] **WhatsApp**: plantilla `turno_recordatorio` aprobada en Meta (4 parámetros: nombre, servicio, fecha, negocio).
- [ ] Decisiones comerciales pendientes del plan maestro: precio y duración de la prueba, política de impago
      (hoy 7 días de gracia), devolución automática de señas al cancelar, prorrateo al subir de plan.

## Durante el piloto (2 a 5 negocios, 4 semanas)

- Un rubro por negocio (peluquería, estética, consultorio, cancha) para cubrir profesionales y recursos.
- Alta acompañada: horarios, servicios con seña, conexión de Mercado Pago y link de reservas publicado.
- Seguimiento semanal desde `/admin` (uso, cobros, webhooks y notificaciones fallidas) y con cada dueño.
- Registrar cada incidente o pedido con prioridad. Los criterios de aceptación del plan maestro tienen pruebas
  automáticas (`npm run test:e2e`) que corren en cada cambio.

## Criterios para pasar a producción abierta

- Cero incidentes de cobro sin resolver y cero dobles reservas.
- Notificaciones entregadas ≥ 98 % y webhooks procesados ≥ 99,5 % sin intervención manual.
- Los dueños del piloto completan solos el alta, la conexión de Mercado Pago y la gestión diaria.
