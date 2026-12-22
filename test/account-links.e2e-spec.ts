import { createBusiness, startApp } from './app';
import {
  EMAIL_SENDER,
  type EmailSender,
} from '../src/notifications/senders/senders';
import { AccountLinksService } from '../src/auth/account-links.service';

it('confirma correo, impide reutilizar enlaces y cierra sesiones previas al recuperar contraseña', async () => {
  const { app, http, db } = await startApp();
  try {
    const a = await createBusiness(http);
    const user = await db.user.findUniqueOrThrow({ where: { email: a.email } });
    const mock = jest
      .spyOn(app.get<EmailSender>(EMAIL_SENDER), 'send')
      .mockResolvedValue({ messageId: 'test' });
    const links = app.get(AccountLinksService);
    await links.issue('verify', user.id);
    const verify = mock.mock.calls[0][0].text.split('#verify=')[1].slice(0, 64);
    await http()
      .post('/api/auth/verify-email')
      .send({ token: verify })
      .expect(201);
    await http()
      .post('/api/auth/verify-email')
      .send({ token: verify })
      .expect(400);
    await links.issue('reset', a.email);
    const token = mock.mock.calls[1][0].text.split('#reset=')[1].slice(0, 64);
    const password = 'Saldix-new-test-123';
    const reset = () =>
      http().post('/api/auth/reset-password').send({ token, password });
    expect(
      (await Promise.all([reset(), reset()])).map((r) => r.status).sort(),
    ).toEqual([201, 400]);
    await http().get('/api/auth/me').set(a.auth).expect(401);
    const response = await http()
      .post('/api/auth/login')
      .send({ email: a.email, password })
      .expect(201);
    expect(response.body.user.emailVerifiedAt).toBeTruthy();
    expect(response.body.user.passwordHash).toBeUndefined();
  } finally {
    await db.$disconnect();
    await app.close();
  }
});
