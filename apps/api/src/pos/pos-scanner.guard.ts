import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthPrincipal } from '../common/context/request-context';
import { PosScannerService } from './pos-scanner.service';

export type ScannerSessionPrincipal = {
  sessionId: string;
  tenantId: string;
  userId: string;
  registerId: string;
  deviceName: string;
  expiresAt: string;
  tokenHash: string;
  pairedAt: string;
};

export type ScannerAuthedRequest = Request & {
  user?: AuthPrincipal;
  tenantId?: string;
  scannerSession?: ScannerSessionPrincipal;
};

@Injectable()
export class PosScannerSessionGuard implements CanActivate {
  constructor(private readonly scanners: PosScannerService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ScannerAuthedRequest>();
    const header = request.headers.authorization;
    const token = typeof header === 'string' && header.toLowerCase().startsWith('bearer ')
      ? header.slice(7).trim()
      : '';
    if (!token) {
      throw new UnauthorizedException('Scanner session required.');
    }
    const session = await this.scanners.resolveSessionToken(token);
    if (!session) {
      throw new UnauthorizedException('Scanner session is invalid or has expired.');
    }

    request.scannerSession = session;
    request.tenantId = session.tenantId;
    // Minimal principal so TenantContextService / Prisma tenant scope work for product lookup.
    request.user = {
      userId: session.userId,
      tenantId: session.tenantId,
      email: '',
      name: session.deviceName,
      status: 'ACTIVE',
      mustChangePassword: false,
      roles: [],
      permissions: [],
      tokenVersion: 0,
      tenantSlug: '',
      tenantName: '',
      tokenJti: session.sessionId,
    };
    return true;
  }
}
