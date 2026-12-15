import { NotFoundException, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { MediaController } from './media.controller';
import type { ObjectStorage } from './storage.types';

function setup(result: Awaited<ReturnType<ObjectStorage['get']>>) {
  const storage = { get: jest.fn().mockResolvedValue(result) } as unknown as ObjectStorage & { get: jest.Mock };
  const headers: Record<string, string> = {};
  const response = { setHeader: (name: string, value: string) => (headers[name] = value) } as unknown as Response;
  return { controller: new MediaController(storage), storage, headers, response };
}

describe('MediaController', () => {
  it('streams the object with the expected headers', async () => {
    const stream = Readable.from(['x']);
    const { controller, storage, headers, response } = setup({ stream });
    const result = await controller.getFile(['t1', 'products', 'Shirt 1.WEBP'], response);

    expect(storage.get).toHaveBeenCalledWith('t1/products/Shirt 1.WEBP');
    expect(result).toBeInstanceOf(StreamableFile);
    expect(result.getStream()).toBe(stream);
    expect(headers).toEqual({
      'Content-Type': 'image/webp',
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline; filename="Shirt_1.WEBP"',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
  });

  it('serves unknown extensions as attachments', async () => {
    const { controller, headers, response } = setup({ stream: Readable.from(['x']) });
    await controller.getFile('t1/doc.svg', response);
    expect(headers['Content-Type']).toBe('application/octet-stream');
    expect(headers['Content-Disposition']).toBe('attachment; filename="doc.svg"');
  });

  it('404s for custom-orders and .. without touching storage', async () => {
    const { controller, storage, response } = setup({ stream: Readable.from(['x']) });
    await expect(controller.getFile(['t1', 'custom-orders', 'a.png'], response)).rejects.toThrow(NotFoundException);
    await expect(controller.getFile('t1\\..\\secret.png', response)).rejects.toThrow(NotFoundException);
    expect(storage.get).not.toHaveBeenCalled();
  });

  it('404s when the object does not exist', async () => {
    const { controller, response } = setup(null);
    await expect(controller.getFile('t1/missing.png', response)).rejects.toThrow('File not found.');
  });
});
