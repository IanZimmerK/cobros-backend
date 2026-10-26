import { frontendUrl } from './frontend-url';

describe('URL pública del frontend', () => {
  it('usa el primer origen para los enlaces y callbacks', () => {
    const config = {
      get: () => ' https://turnix.app/, https://preview.turnix.app ',
    };
    expect(frontendUrl(config as never)).toBe('https://turnix.app');
  });
});
