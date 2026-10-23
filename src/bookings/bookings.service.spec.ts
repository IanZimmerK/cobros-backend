import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BookingsService } from './bookings.service';

const TZ = 'America/Argentina/Buenos_Aires';
// Lunes lejano en el futuro para que la validación "no en el pasado" no interfiera.
const MONDAY_10AM_LOCAL = '2030-10-28T13:00:00.000Z';

function setup() {
  const prisma = {
    service: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ id: 'svc', durationMinutes: 60, staff: [] }),
    },
    customer: { count: jest.fn().mockResolvedValue(1) },
    booking: { create: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
  };
  const schedule = {
    resolveTarget: jest.fn().mockResolvedValue({ staffId: 'st1' }),
    timezone: jest.fn().mockResolvedValue(TZ),
    rules: jest
      .fn()
      .mockResolvedValue([
        { weekday: 1, startMinute: 9 * 60, endMinute: 18 * 60 },
      ]),
    busy: jest.fn().mockResolvedValue([]),
  };
  const notifications = {
    bookingConfirmed: jest.fn(),
    bookingRescheduled: jest.fn(),
    bookingCanceled: jest.fn(),
  };
  const service = new BookingsService(
    prisma as never,
    schedule as never,
    notifications as never,
  );
  const dto = {
    serviceId: 'svc',
    staffId: 'st1',
    customerId: 'c1',
    startsAt: MONDAY_10AM_LOCAL,
  };
  return { prisma, schedule, service, dto, notifications };
}

describe('BookingsService', () => {
  it('crea la reserva confirmada con fin según la duración del servicio', async () => {
    const { prisma, service, dto } = setup();
    prisma.booking.create.mockImplementation(({ data }) =>
      Promise.resolve(data),
    );
    const booking = await service.create('b1', dto);
    expect(booking).toMatchObject({
      status: 'CONFIRMED',
      staffId: 'st1',
      businessId: 'b1',
    });
    expect((booking as unknown as { endsAt: Date }).endsAt.toISOString()).toBe(
      '2030-10-28T14:00:00.000Z',
    );
  });

  it('rechaza horarios fuera de la disponibilidad', async () => {
    const { service, dto } = setup();
    await expect(
      service.create('b1', { ...dto, startsAt: '2030-10-28T21:30:00.000Z' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('responde 409 si el horario ya está ocupado', async () => {
    const { schedule, service, dto } = setup();
    schedule.busy.mockResolvedValue([
      {
        start: new Date('2030-10-28T13:30:00Z'),
        end: new Date('2030-10-28T14:30:00Z'),
      },
    ]);
    await expect(service.create('b1', dto)).rejects.toThrow(ConflictException);
  });

  it('traduce la violación de la exclusion constraint (carrera) a 409', async () => {
    const { prisma, service, dto } = setup();
    prisma.booking.create.mockRejectedValue(
      new Prisma.PrismaClientUnknownRequestError(
        'conflicting key value violates exclusion constraint "booking_staff_no_overlap"',
        { clientVersion: 'test' },
      ),
    );
    await expect(service.create('b1', dto)).rejects.toThrow(ConflictException);
  });

  it('rechaza un profesional que no ofrece el servicio', async () => {
    const { prisma, service, dto } = setup();
    prisma.service.findFirst.mockResolvedValue({
      id: 'svc',
      durationMinutes: 60,
      staff: [{ id: 'otro' }],
    });
    await expect(service.create('b1', dto)).rejects.toThrow('no ofrece');
  });

  it('no permite reactivar una reserva cancelada', async () => {
    const { prisma, service } = setup();
    prisma.booking.findFirst.mockResolvedValue({
      id: 'bk',
      status: 'CANCELED',
    });
    await expect(
      service.updateStatus('b1', 'bk', { status: 'CONFIRMED' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('al reprogramar excluye la propia reserva del cálculo de ocupación', async () => {
    const { prisma, schedule, service } = setup();
    prisma.booking.findFirst.mockResolvedValue({
      id: 'bk',
      staffId: 'st1',
      resourceId: null,
      startsAt: new Date('2030-10-28T13:00:00Z'),
      endsAt: new Date('2030-10-28T14:00:00Z'),
    });
    prisma.booking.update.mockResolvedValue({});
    await service.reschedule('b1', 'bk', {
      startsAt: '2030-10-28T13:30:00.000Z',
    });
    expect(schedule.busy).toHaveBeenCalledWith(
      'b1',
      { staffId: 'st1', resourceId: undefined },
      expect.any(Date),
      expect.any(Date),
      'bk',
    );
  });

  it('avisa al cliente al crear una reserva confirmada, pero no si espera el pago', async () => {
    const { prisma, service, dto, notifications } = setup();
    prisma.booking.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: 'bk1', ...data }),
    );
    await service.create('b1', dto);
    expect(notifications.bookingConfirmed).toHaveBeenCalledWith('bk1');
    notifications.bookingConfirmed.mockClear();
    await service.create('b1', dto, { status: 'PENDING' });
    expect(notifications.bookingConfirmed).not.toHaveBeenCalled();
  });
});
