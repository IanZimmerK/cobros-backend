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
| `resumen_diario_duenio` | Resumen de hoy: vencen {{1}} deudas por ${{2}}. Hay {{3}} deudas vencidas por ${{4}}. Ingresos por revisar: {{5}}. Podés ver el detalle en el panel. | 4 · 180.000,04 · 7 · 320.500,12 · 2 |
| `alerta_comprobante` | Atención: el comprobante que mandó {{1}} por ${{2}} {{3}}. Revisalo en el panel antes de entregar mercadería. | Almacén Don José · 50.000,01 · no coincide con ningún pago de tu cuenta |

## Variables de entorno

```
WHATSAPP_PROVIDER=cloud
WHATSAPP_TOKEN=...            # token permanente del usuario del sistema
WHATSAPP_PHONE_NUMBER_ID=...  # id del número (no el número)
WHATSAPP_LANGUAGE=es_AR
```

Sin `WHATSAPP_PROVIDER=cloud` los mensajes no salen: quedan en el historial de notificaciones como enviados (modo log).
