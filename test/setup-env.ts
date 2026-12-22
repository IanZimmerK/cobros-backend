/**
 * Se ejecuta antes de importar la app: @nestjs/config toma el entorno al
 * importarse AppModule, así que todo lo de pruebas tiene que estar acá (si no,
 * se usaría el .env de desarrollo, p. ej. otro PORT para los webhooks simulados).
 */
export const E2E_PORT = 4520;

Object.assign(process.env, {
  NODE_ENV: 'test',
  EMAIL_PROVIDER: 'log',
  WHATSAPP_PROVIDER: 'log',
  DATABASE_URL: process.env.E2E_DATABASE_URL,
  JWT_SECRET: 'e2e-secret',
  PORT: String(E2E_PORT),
  FRONTEND_URL: 'http://localhost:3000',
  API_PUBLIC_URL: `http://127.0.0.1:${E2E_PORT}/api`,
  BILLING_PROVIDER: 'fake',
  PAYMENTS_PROVIDER: 'fake',
  RECEIPTS_AI_PROVIDER: 'fake',
  WHATSAPP_APP_SECRET: 'e2e-whatsapp-secret',
  WHATSAPP_VERIFY_TOKEN: 'e2e-verify',
  // La suite crea decenas de negocios desde la misma IP; el login mantiene su límite.
  AUTH_REGISTER_LIMIT: '1000',
});
