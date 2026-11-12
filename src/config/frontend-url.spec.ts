import { frontendUrl, providerReturnUrl } from './frontend-url';

describe('URL pública del frontend', () => {
  it('usa el primer origen para los enlaces y callbacks', () => {
    const config = {
      get: () => ' https://turnix.app/, https://preview.turnix.app ',
    };
    expect(frontendUrl(config as never)).toBe('https://turnix.app');
  });
});

describe('URL de retorno para el proveedor de pagos', () => {
  const config = (env: Record<string, string>) =>
    ({ get: (k: string, d?: string) => env[k] ?? d }) as never;

  it('va directo al frontend cuando es https', () => {
    expect(
      providerReturnUrl(
        config({
          FRONTEND_URL: 'https://turnix.app',
          API_PUBLIC_URL: 'https://api.turnix.app/api',
        }),
        '/panel/b1/plan?checkout=c1',
      ),
    ).toBe('https://turnix.app/panel/b1/plan?checkout=c1');
  });

  it('pasa por la API pública cuando el frontend no es https', () => {
    expect(
      providerReturnUrl(
        config({
          FRONTEND_URL: 'http://localhost:3000',
          API_PUBLIC_URL: 'https://tunel.example/api/',
        }),
        '/panel/b1/plan?checkout=c1',
      ),
    ).toBe(
      'https://tunel.example/api/return?to=%2Fpanel%2Fb1%2Fplan%3Fcheckout%3Dc1',
    );
  });

  it('sin API pública https deja la URL del frontend', () => {
    expect(
      providerReturnUrl(
        config({ FRONTEND_URL: 'http://localhost:3000' }),
        '/reserva/t1',
      ),
    ).toBe('http://localhost:3000/reserva/t1');
  });
});
