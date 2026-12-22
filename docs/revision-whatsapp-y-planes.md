# Saldix · Revisión de WhatsApp, Meta y cambios de plan

Fecha de corte 15 de diciembre de 2026. Documento para revisión técnica y comercial con Claude. Describe el código local, las decisiones tomadas y las validaciones pendientes. No contiene credenciales ni datos de clientes.

## Contexto para Claude

Revisar [la conversación original](https://claude.ai/share/8eec71c6-b450-4c6e-88d8-7565b8db1436) junto con este documento. El enlace no devolvió el contenido de la conversación durante la implementación. Las fuentes disponibles fueron el código, la captura de WhatsApp Manager y [el catálogo de textos y parámetros](plantillas-whatsapp.md). Contrastar las decisiones originales con lo que efectivamente quedó programado.

El objetivo es que un negocio pueda empezar a recordar vencimientos sin contratar una API. Si automatiza, debe usar su propio número y conocer el costo. La suscripción de Saldix y la facturación de los mensajes de Meta son independientes.

## Paquetes fijos y alternativas a Flex

| Función | Starter | Pro | Business | Enterprise estándar |
|---|---|---|---|---|
| Borrador manual editable | Sí | Sí | Sí | Sí |
| WhatsApp Business vinculado | Con adicional | Incluido | Incluido | Incluido |
| Avisos automáticos | Con adicional y configuración | Sí | Sí | Sí |
| Selector de lotes | No | No | Sí | Sí |
| Integración de cobros con Mercado Pago | No | Sí | Sí | Sí |

Para los planes fijos anteriores, el adicional de Starter tiene un valor inicial de ARS 15.000 mensuales en la semilla y puede cambiar desde administración. Pro pasó a incluir WhatsApp. Verificar las suscripciones antiguas con adicional y el importe del débito en el proveedor antes de publicar. La migración del catálogo no ajusta contratos externos. Los planes personalizados requieren revisión según sus funciones y su código.

### Envío manual

Desde Deudas o la ficha del cliente, **Recordar** pide un borrador a `GET /businesses/:businessId/debts/:id/reminder-draft`. La API verifica el negocio, la deuda abierta, el teléfono y las pausas. Usa el saldo pendiente y el alias cuando existe. El usuario revisa destinatario y texto y abre `wa.me`. El envío se confirma en la cuenta activa del dispositivo, que puede diferir del número vinculado. No se encola, no consume la API de Meta y Saldix desconoce si el usuario lo envió. Evitar incluir datos sensibles en un enlace que puede persistir en el historial.

### Vinculación y envío automático

1. El titular inicia Embedded Signup desde Configuración. Se solicita el flujo de coexistencia para cuentas de WhatsApp Business elegibles. El frontend recibe el código temporal y los identificadores de cuenta y teléfono.
2. El backend intercambia el código con Meta, verifica que el número esté verificado y pertenezca a la cuenta, consulta plantillas y suscribe la app a los eventos de esa cuenta. Guarda un token cifrado con AES-256-GCM y un teléfono único por negocio. El panel solo recibe estado y datos de presentación.
3. La conexión se gestiona en `/businesses/:businessId/whatsapp` con GET y los POST `connect`, `refresh` y `disconnect`. Actualizar vuelve a leer las plantillas. Desconectar quita el token local y cancela avisos en cola. Revocar el permiso externo en Meta es una operación aparte.
4. El programador revisa vencimientos cada 15 minutos. Un trabajador procesa la cola cada minuto. Revalida permisos, destinatario, pausa y saldo según el tipo de aviso. Usa las credenciales del negocio. Las solicitudes por lote admiten hasta 20 selecciones en pantalla, una deuda vencida por cliente, con confirmación. El límite visual no equivale a una cuota diaria del servidor.
5. Los comprobantes llegan a `/api/webhooks/whatsapp`. En modo cloud se valida la firma y se identifica al negocio por el teléfono receptor. Se requiere un aviso previo al remitente dentro de ese negocio. Un teléfono receptor desconocido se descarta.
6. El estado SENT indica aceptación por el proveedor. No acredita entrega ni lectura. El modo log simula mensajes. No hay múltiples números por negocio, medición completa del gasto ni configuración automática del pagador en Meta.

### Plantillas observadas

La captura del 14 de diciembre muestra seis plantillas activas con calidad pendiente en español de Argentina. Los nombres coinciden con el proyecto. El texto completo no es visible en la captura.

| Nombre | Categoría observada | Variables en orden |
|---|---|---|
| recordatorio_vencimiento | Utilidad | Cliente, fecha relativa, negocio, saldo, alias |
| saldo_vencido | Utilidad | Cliente, negocio, saldo, días, alias |
| recibo_pago | Utilidad | Cliente, negocio, importe recibido, saldo |
| aviso_pago_duenio | Utilidad | Cliente, importe, conceptos |
| alerta_comprobante | Utilidad | Cliente, importe, problema |
| resumen_diario_duenio | Marketing | Cantidad y total del día, cantidad y total vencidos, ingresos por revisar |

El filtro requiere APPROVED, UTILITY, es_AR, un único cuerpo y texto idéntico al código. El resumen queda excluido mientras siga en Marketing. Las plantillas de una cuenta no se copian automáticamente a las demás. La verificación se guarda al vincular o actualizar. Revisar cambios de categoría posteriores y diferencias de espacios o componentes. Considerar notificaciones de estado y categoría antes de activar automatizaciones a escala.

### Configuración pendiente de Meta

- Configurar el dominio HTTPS, Embedded Signup, permisos de administración y mensajería, revisión de la aplicación y webhook de mensajes. Validar la elegibilidad de coexistencia y el método de pago de cada negocio.
- En el servidor se usan `WHATSAPP_PROVIDER`, `WHATSAPP_APP_ID`, `WHATSAPP_CONFIG_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` y `TOKEN_ENCRYPTION_KEY`. Esta última debe ser estable, de 32 bytes en base64, y se comparte con el cifrado de Mercado Pago. No sobrescribirla sin migrar las credenciales. Respaldarla por separado. Revocar el token expuesto previamente y evitar compartir archivos .env.
- Confirmar con Meta los casos permitidos, registrar el consentimiento y atender bajas. Una plantilla aprobada no garantiza que cualquier actividad de cobranza sea admisible. Revisar [políticas](https://business.whatsapp.com/policy), [precios](https://business.whatsapp.com/products/platform-pricing) y [Embedded Signup](https://www.postman.com/meta/whatsapp-business-platform/documentation/du6gzjv/embedded-signup). No presupuestar usando una tarifa fija sin verificar destino, categoría, moneda y fecha.
- La prueba de conexión usó respuestas simuladas. Quedan pendientes alta con una cuenta real, entrega controlada, recepción de comprobante, desconexión, revocación y conciliación de cargos. No se enviaron mensajes reales en estas pruebas.

## Registro, costos y facturación por módulos

### Decisiones de producto

El alta empieza por el negocio, el rubro y la cantidad de usuarios. Teléfono y dirección son opcionales. Luego se eligen herramientas sin mostrar tarifas. Si se seleccionan Mercado Pago o WhatsApp aparece un paso para el alias o CBU/CVU. WhatsApp permite elegir la frecuencia de los recordatorios o dejarlos desactivados. El titular completa sus datos, revisa la propuesta y confirma la prueba. La cuenta se crea al confirmar. Los equipos de más de 15 personas pasan a contacto comercial. Los datos del formulario se mantienen al retroceder mientras la página permanezca abierta.

La interfaz usa [Motion para React](https://motion.dev/docs/react-animate-presence) con transiciones direccionales, indicador de avance y respeto por la preferencia de movimiento reducido. Si una versión anterior de la API devuelve 404 al cotizar, el registro identifica la alternativa de plan fijo y pide confirmación. Esa alternativa no factura módulos. Si el precio cambia, hay que volver a confirmar.

El panel permite omitir y retomar las conexiones. La marca temporal de Mercado Pago pertenece a la pestaña. Las sugerencias se guardan por negocio en ese navegador sin guardar contraseña ni datos de contacto. El backend persiste la cuenta, los datos comerciales, los permisos y las preferencias de cobro. El vínculo con Meta sigue dependiendo de la configuración externa.

### Saldix Flex

La propuesta se calcula en el servidor con POST `/api/plans/quote`. La selección contiene `members` y la lista `modules`. El cliente no elige el precio. Al registrar o cambiar la suscripción el servidor recalcula la propuesta y verifica su identificador. Configuraciones equivalentes reutilizan un plan privado sin datos personales. El registro no requiere migración adicional. El detalle se conserva en el plan asociado a la suscripción y los comprobantes usan el importe total.

| Concepto | Importe mensual de prueba en ARS | Origen |
|---|---:|---|
| Base con dos usuarios, Excel, cuotas y WhatsApp manual | 15.000 | Precio y cupo actuales de Starter |
| Mercado Pago | 7.000 | MODULE_MERCADOPAGO_CENTS |
| WhatsApp automático | 8.000 | MODULE_WHATSAPP_CENTS |
| Envíos por lote | 5.000 | MODULE_BATCH_CENTS, requiere WhatsApp automático |
| Usuario adicional | 3.000 por persona | MODULE_SEAT_CENTS |

Los importes de módulos son supuestos para desarrollo. Antes de comercializar, configurar las variables en centavos de ARS en el servidor. En producción o al usar un proveedor de cobro real, un módulo sin tarifa configurada bloquea su cotización. Una nueva tarifa genera otra propuesta y no cambia el débito de clientes anteriores. Las líneas se suman en un único débito recurrente. No se emiten facturas fiscales ni débitos separados por línea. Flex aplica 20 % de descuento sobre los módulos pagos salvo el más caro. Excluye base y usuarios. Se aplica el mejor precio entre esa oferta y el paquete compatible más económico, sin acumular ambos beneficios. Sobre el resultado, el pago anual anticipado usa la proporción anual/mensual de Starter (por defecto diez meses), con redondeo al centavo y tope de doce mensualidades. El titular puede elegir el ciclo al suscribirse durante la prueba. Si se cambia por una configuración de precio igual o inferior, el cambio espera a la renovación. Una ampliación más cara se cobra por período completo. Revisar antes de publicar si conviene prorratear.

### Quién paga cada costo

- **Negocio cliente.** Paga su suscripción a Saldix. Para Cloud API se propone que configure su propio método de pago en Meta. La vinculación por sí sola no prueba quién paga. Verificar la cuenta de facturación y que no exista una línea de crédito del proveedor. [Modelo de cobro de Tech Providers](https://meteor.com.co/en/blog/api-de-whatsapp-para-agencias-con-varios-clientes). Las comisiones de sus propias ventas en Mercado Pago dependen de cómo cobre. Saldix no las agrega por leer movimientos.
- **Meta.** Para números argentinos, el [tarifario en USD efectivo desde octubre de 2026](https://www.gupshup.ai/resources/wp-content/uploads/2026/11/USD_Oct2026.pdf) indica USD 0,026 por mensaje de utilidad entregado en el primer tramo y USD 0,0618 para marketing. Cien avisos de utilidad equivalen a USD 2,60 y mil a USD 26, antes de impuestos. Cuatro avisos por cada una de cien deudas serían USD 10,40 si se entregaran todos. Sumar también recibos y avisos al dueño. Verificar el destino, categoría, moneda, descuentos por volumen y precios vigentes. El estimador del formulario es orientativo. El enlace manual no utiliza Cloud API.
- **Saldix.** [Mercado Pago Argentina](https://www.mercadopago.com.ar/herramientas-para-vender/suscripciones) publica 6,99 % más IVA para disponibilidad inmediata, 4,49 % a diez días, 3,39 % a dieciocho días y 1,49 % a treinta y cinco días. Pueden cambiar según condiciones e impuestos provinciales. Para ARS 22.000 son ARS 1.537,80 o ARS 327,80 de comisión antes de IVA en los extremos. Confirmar las condiciones de la cuenta recaudadora.
- **Lectura de comprobantes.** En el entorno local se simula. Con Anthropic se paga por consumo. El lector admite hasta 600 tokens de salida por solicitud. Como referencia, el [listado de Anthropic](https://www-cdn.anthropic.com/files/4zrzovbb/website/3684c2faafb97418665782cea0001f439f74b1d2.pdf) indica para Haiku 4.5 estándar global USD 1 y USD 5 por millón de tokens de entrada y salida respectivamente. Es un ejemplo para otro modelo. Verificar el identificador real del lector y su tarifa antes de habilitarlo. Aún no hay medición de gasto real por comprobante.
- **Infraestructura.** Hay que sumar alojamiento de API y panel, PostgreSQL, imágenes y PDF, copias externas, dominio, correo, monitoreo y soporte. El repositorio no acredita el gasto real. Los simuladores locales de cobros e IA no generan comisiones de proveedores.

Para evaluar margen por negocio, restar del ingreso la comisión de la suscripción, impuestos aplicables, consumo de IA, correo, soporte y la parte proporcional de infraestructura. Incluir Meta si Saldix asume la facturación. Convertir monedas con la cotización de liquidación efectiva. No interpretar la tarifa de un módulo como margen neto.

## Cambios de plan y protección de funciones

Antes, el titular podía pasar de Starter a Business en prueba, usar funciones y volver sin pagar. Había dos caminos que concedían acceso anticipado. El cambio directo modificaba planId y la autorización de un débito diferido también lo hacía. La regla actual separa plan vigente, selección pendiente y pago acreditado.

| Situación | Resultado esperado |
|---|---|
| Alta con prueba | Se conserva el plan elegido y su vencimiento original. |
| Elegir otro plan durante la prueba | Se autoriza el débito. El nuevo plan queda programado para el primer cobro. |
| Pago rechazado o pendiente | No habilita el nuevo plan. Siguen aplicándose las reglas de gracia y suspensión. |
| Subir desde una suscripción paga | Requiere pago acreditado del nuevo período completo. No se calcula prorrateo. |
| Bajar desde una suscripción paga | Se ajusta el próximo débito. Se mantienen las funciones del período ya abonado hasta la renovación acreditada. |
| Deshacer el cambio | Se restaura el importe del plan actual y se borra la selección pendiente. El débito sigue vigente. |
| Cancelación pendiente | Primero se debe reanudar la suscripción para elegir otro plan. |
| Cambio programado existente | Se debe deshacer antes de elegir otro. Los cupos de equipo respetan el menor de ambos límites. |
| Baja a Starter | La sincronización de nuevos pagos de Mercado Pago se detiene. Los avisos sobre pagos existentes pueden actualizar ajustes o devoluciones. |

Solo el titular gestiona el cambio desde el panel. La intervención de soporte en Super Admin sigue siendo una excepción inmediata y auditada. El backend valida la operación aunque se invoque fuera del panel. El retorno del navegador y la autorización del débito por sí solos no activan mejoras. No se impuso un período arbitrario de permanencia.

### Casos para probar y decisiones abiertas

- Registrar Starter y elegir Business. Antes de cobrar, comprobar que Mercado Pago siga bloqueado. Simular un rechazo y luego un pago válido. Programar Starter, deshacerlo, repetir y renovar. Verificar el historial y el importe del próximo débito.
- Probar un cambio que exceda el cupo con invitaciones pendientes. Probar cancelación, reactivación, cambio de tarjeta, cobro anual, autorización tardía, dos pestañas simultáneas y errores de red del proveedor.
- La prueba inicial puede empezar en un plan superior. Decidir si conviene una prueba única por empresa verificada y límites independientes de consumo para funciones costosas. Revisar los permisos de integraciones ya conectadas cuando cambia el plan.
- Evaluar prorrateo, reembolsos, comportamiento durante la gracia, límites por número y control de gasto. Revisar conciliación si el proveedor actualiza el débito y la escritura local falla. Revisar la recuperación de autorizaciones simuladas después de reiniciar el proceso.
- El error reportado de cambio imposible no se reprodujo de forma inequívoca. Registrar plan de origen y destino, rol, estado, cupos, código HTTP y texto del error sin credenciales. El simulador local guarda autorizaciones en memoria.

## Mapa del código y verificación

| Área | Archivos principales |
|---|---|
| WhatsApp | src/notifications/whatsapp-business.ts, src/notifications/notifications.service.ts, src/reminders/templates.ts, src/receipts/whatsapp-inbound.controller.ts |
| Panel de WhatsApp | cobros-frontend/src/components/manual-reminder.tsx, whatsapp-settings.tsx, aging-report.tsx |
| Suscripción | src/subscriptions/subscriptions.service.ts, plan-limits.service.ts, src/billing/billing.service.ts |
| Plan en el panel | cobros-frontend/src/app/panel/[businessId]/plan/page.tsx |
| Pruebas | test/acceptance.e2e-spec.ts, test/reminders.e2e-spec.ts, src/notifications/whatsapp-business.spec.ts |

Las rutas de backend son relativas a cobros-backend. Las migraciones 20261215000300_whatsapp_business y 20261215000400_whatsapp_pro se aplicaron en la base local. Las reglas de cambio de plan reutilizan los campos actuales. Probar las migraciones, semilla y pagos simulados en una base PostgreSQL descartable. Evitar ejecutar las pruebas de integración contra la base habitual.

### Evidencia de esta revisión

Pasaron 159 pruebas unitarias del backend y 66 de integración en PostgreSQL 16 temporal con proveedores simulados. El caso de aceptación cubre Starter en prueba, autorización diferida de Business, rechazo, cobro aprobado, baja programada, reversión y renovación en Starter. También verifica que la sincronización manual de Mercado Pago requiera un plan compatible después de bajar. El simulador acelera los cobros para verificar las transiciones.

El puerto 4000 todavía devolvió 404 al consultar POST /api/plans/quote antes del reinicio. Después de reiniciar el backend, verificar que la misma ruta devuelva 200 para {"members":1,"modules":["mercadopago"]} y revisar el importe según el catálogo. Se probó el registro desde el componente de React contra una API aislada y una base temporal. No se movieron suscripciones existentes.

## Pedido sugerido para la revisión

Compará este diseño con el chat original y el código. Priorizá fallos que habiliten funciones sin pago, cobren de más, mezclen datos de negocios o incumplan requisitos de Meta. Para cada hallazgo indicá cómo reproducirlo, su impacto, el cambio mínimo y una prueba. Separá los defectos comprobados de las decisiones de producto y de las hipótesis que necesitan una cuenta real.
