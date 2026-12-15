import { Inject, Logger, forwardRef } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway } from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import type { WebSocket } from 'ws';
import { REALTIME_PATH } from '@jersey-commerce/utils';
import { TokenService } from '../auth/token.service';
import { ACCESS_TOKEN_TYPE } from '../auth/auth.constants';
import { PosScannerService } from '../pos/pos-scanner.service';
import { RealtimeService } from './realtime.service';

interface AuthenticatedSocket extends WebSocket {
  realtimeChannels?: string[];
}

@WebSocketGateway({ path: REALTIME_PATH })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly realtime: RealtimeService,
    private readonly tokens: TokenService,
    @Inject(forwardRef(() => PosScannerService))
    private readonly scanners: PosScannerService,
  ) {}

  async handleConnection(client: AuthenticatedSocket, request: IncomingMessage): Promise<void> {
    try {
      if (!this.originAllowed(request.headers.origin)) {
        client.close();
        return;
      }
      const token = this.readToken(request);
      if (!token) {
        client.close();
        return;
      }

      if (token.startsWith('pss_')) {
        const session = await this.scanners.resolveSessionToken(token);
        if (!session) {
          client.close();
          return;
        }
        const channel = this.scanners.scannerRealtimeChannel(session.sessionId);
        client.realtimeChannels = [channel];
        this.realtime.register(channel, client);
        return;
      }

      const payload = this.tokens.verifyAccessToken(token);
      if (payload.typ !== ACCESS_TOKEN_TYPE || (await this.tokens.isAccessTokenDenied(payload.jti))) {
        client.close();
        return;
      }
      client.realtimeChannels = [payload.tenantId];
      this.realtime.register(payload.tenantId, client);
    } catch (error) {
      this.logger.debug(
        `Realtime connection rejected: ${error instanceof Error ? error.message : String(error)}`,
      );
      client.close();
    }
  }

  handleDisconnect(client: AuthenticatedSocket): void {
    for (const channel of client.realtimeChannels ?? []) {
      this.realtime.unregister(channel, client);
    }
  }

  private readToken(request: IncomingMessage): string | undefined {
    try {
      const host = request.headers.host ?? 'localhost';
      const url = new URL(request.url ?? '/', `http://${host}`);
      return url.searchParams.get('token') ?? undefined;
    } catch {
      return undefined;
    }
  }

  private originAllowed(origin: string | undefined): boolean {
    // Missing Origin is allowed when the JWT path already authenticated the socket
    // (some Electron / staff clients omit Origin on the upgrade request).
    if (!origin) {
      return true;
    }
    const allowed = (process.env.CORS_ORIGINS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (process.env.NODE_ENV !== 'production' && allowed.length === 0) {
      return true;
    }
    return allowed.includes(origin);
  }
}
