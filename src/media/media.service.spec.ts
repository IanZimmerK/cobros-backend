import { BadRequestException } from '@nestjs/common';
import { MediaService } from './media.service';

const png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aXv8AAAAASUVORK5CYII=';
describe('MediaService.upload', () => {
  const create = jest.fn().mockResolvedValue({ id: 'image-id' });
  const service = new MediaService(
    { mediaAsset: { create } } as never,
    { get: () => 'https://api.test/api' } as never,
  );
  beforeEach(() => create.mockClear());
  it('acepta PNG y guarda su tamaño real', async () => {
    await expect(
      service.upload('business', `data:image/png;base64,${png}`),
    ).resolves.toEqual({
      id: 'image-id',
      url: 'https://api.test/api/public/media/image-id',
    });
    expect(create).toHaveBeenCalledWith({
      data: {
        businessId: 'business',
        mimeType: 'image/png',
        size: Buffer.from(png, 'base64').length,
        data: Buffer.from(png, 'base64'),
      },
      select: { id: true },
    });
  });
  it.each([
    `data:image/jpeg;base64,${png}`,
    `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`,
    'data:image/png;base64,====',
    `data:image/svg+xml;base64,${png}`,
    `data:image/png;base64,${Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64')}`,
  ])('rechaza formatos, contenido o tamaño inválidos', async (dataUrl) => {
    await expect(service.upload('business', dataUrl)).rejects.toThrow(
      BadRequestException,
    );
    expect(create).not.toHaveBeenCalled();
  });
});
