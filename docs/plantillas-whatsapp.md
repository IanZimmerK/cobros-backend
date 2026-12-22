# Plantillas de WhatsApp para aprobar en Meta

Cargarlas en WhatsApp Manager → Plantillas de mensajes, con categoría **Utilidad** e idioma **Español (ARG)** (`es_AR`).
El nombre y el texto tienen que ser exactamente estos: el backend las manda por nombre y completa las variables en orden
(`src/reminders/templates.ts`).

Consejos para que Meta no las pase a "Marketing" (que cuesta más del doble):
- no agregar promociones, descuentos, emojis de venta ni botones de "comprar";
- el ejemplo de cada variable tiene que ser realista.

| Nombre | Texto | Ejemplo de variables |
| --- | --- | --- |
| `recordatorio_vencimiento` | Hola {{1}}, te recordamos que {{2}} vence tu saldo con {{3}} por ${{4}}. Podés transferir ese monto exacto al alias {{5}}. Si ya pagaste, ignorá este mensaje. | José · el 15/12 · Distribuidora El Galpón · 50.000,01 · galpon.mp |
| `saldo_vencido` | Hola {{1}}, tu saldo con {{2}} por ${{3}} venció hace {{4}} días. Podés transferir ese monto exacto al alias {{5}}. Si ya pagaste, ignorá este mensaje. | José · Distribuidora El Galpón · 50.000,01 · 3 · galpon.mp |
| `recibo_pago` | Hola {{1}}, {{2}} recibió tu pago de ${{3}}. Tu saldo pendiente es ${{4}}. Gracias. | José · Distribuidora El Galpón · 50.000,01 · 0,00 |
| `aviso_pago_duenio` | Entró un pago de {{1}} por ${{2}}. Se imputó a: {{3}}. Podés ver el detalle en el panel. | Almacén Don José · 50.000,01 · Pedido semanal |
| `alerta_comprobante` | Atención: el comprobante que mandó {{1}} por ${{2}} {{3}}. Revisalo en el panel antes de entregar mercadería. | Almacén Don José · 50.000,01 · no coincide con ningún pago de tu cuenta |

El resumen diario al dueño va por email (Meta lo clasificaba como marketing), así que `resumen_diario_duenio` no se usa. Si ya está cargada en Meta, no molesta.

## Quién pone el número: `WHATSAPP_MODE`

**`plataforma` (por defecto).** Un solo número de Saldix para todos los negocios. Los mensajes dicen de qué negocio vienen, y Meta le cobra a Saldix. Los comprobantes que mandan los clientes se asignan al negocio que les mandó el último aviso.

```
WHATSAPP_PROVIDER=cloud
WHATSAPP_MODE=plataforma
WHATSAPP_TOKEN=...            # token permanente del usuario del sistema
WHATSAPP_PHONE_NUMBER_ID=...  # id del número (no el número)
WHATSAPP_LANGUAGE=es_AR
WHATSAPP_APP_SECRET=...       # firma del webhook
WHATSAPP_VERIFY_TOKEN=...
```

**`comercio`.** Cada titular vincula su propio número en Configuración con Embedded Signup, y Meta le cobra a cada negocio. Requiere que Saldix esté aprobado por Meta como Tech Provider (verificación del negocio y revisión de la app). Además del webhook, se usan `WHATSAPP_APP_ID`, `WHATSAPP_CONFIG_ID`, `WHATSAPP_APP_SECRET` y `TOKEN_ENCRYPTION_KEY` (32 bytes en base64, estable y respaldada por separado; no reemplazarla si ya cifra otras conexiones). Solo se habilitan las plantillas APPROVED de categoría UTILITY cuyo cuerpo coincide con el proyecto. Al desconectar se borra el token local y se cancelan los avisos en cola; el acceso en Meta se revoca aparte.

Sin `WHATSAPP_PROVIDER=cloud` los mensajes no salen: quedan en el historial como enviados (modo log). "Recordar" también prepara un borrador para mandar a mano por `wa.me`, sin pasar por Meta.

## Tope de mensajes

En modo plataforma los mensajes los paga Saldix, así que cada plan con WhatsApp tiene un tope por mes (`SubscriptionPlan.whatsappMonthlyLimit`, null = sin tope): Pro 600, Business 1500, Enterprise sin tope, y el módulo "WhatsApp automático" de Flex `MODULE_WHATSAPP_MONTHLY_LIMIT` (300 por defecto). En la prueba gratis, si eligió WhatsApp, tiene 100 mensajes para toda la prueba. Al llegar al tope los envíos quedan como "No enviado" con el motivo, y el uso se ve en "Mi plan". En modo comercio, además, cada negocio puede fijar su presupuesto mensual estimado.
