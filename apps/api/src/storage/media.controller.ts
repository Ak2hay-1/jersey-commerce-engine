import { Controller, Get, Inject, NotFoundException, Param, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator';
import { OBJECT_STORAGE, type ObjectStorage } from './storage.types';

@Controller('media')
@ApiTags('media')
export class MediaController {
  constructor(@Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage) {}

  @Public()
  @Get('*path')
  @ApiOperation({ summary: 'Serve a stored catalog image by storage key' })
  async getFile(@Param('path') storagePath: string | string[], @Res({ passthrough: true }) response: Response) {
    const relative = (Array.isArray(storagePath) ? storagePath.join('/') : storagePath).replace(/\\/g, '/');
    if (relative.split('/').includes('custom-orders') || relative.includes('..')) {
      throw new NotFoundException('File not found.');
    }
    const object = await this.storage.get(relative);
    if (!object) {
      throw new NotFoundException('File not found.');
    }
    const lower = relative.toLowerCase();
    const mime = lower.endsWith('.png')
      ? 'image/png'
      : lower.endsWith('.webp')
        ? 'image/webp'
        : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
          ? 'image/jpeg'
          : 'application/octet-stream';
    const filename = (relative.split('/').pop() ?? 'file').replace(/[^A-Za-z0-9._-]/g, '_');
    const disposition = mime === 'application/octet-stream' ? 'attachment' : 'inline';
    response.setHeader('Content-Type', mime);
    response.setHeader('Cache-Control', 'public, max-age=86400');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Disposition', `${disposition}; filename="${filename}"`);
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return new StreamableFile(object.stream);
  }
}
