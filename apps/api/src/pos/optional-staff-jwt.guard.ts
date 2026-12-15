import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { SCANNER_TOKEN_PREFIX, PAIR_TOKEN_PREFIX } from './pos-scanner.constants';

/**
 * Attaches a staff principal when a normal access JWT is present.
 * Missing/invalid tokens are ignored so @Public() claim routes still work with pair tokens.
 */
@Injectable()
export class OptionalStaffJwtGuard extends AuthGuard('jwt') {
  override async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.toLowerCase().startsWith('bearer ')) {
      return true;
    }
    const token = header.slice(7).trim();
    if (!token || token.startsWith(SCANNER_TOKEN_PREFIX) || token.startsWith(PAIR_TOKEN_PREFIX)) {
      return true;
    }
    try {
      const result = await super.canActivate(context);
      return result as boolean;
    } catch {
      return true;
    }
  }

  override handleRequest<TUser>(err: Error | undefined, user: TUser): TUser | null {
    if (err || !user) {
      return null;
    }
    return user;
  }
}
