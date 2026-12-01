import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import type { ExtendedError, Server, Socket } from 'socket.io';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimeService } from './realtime.service';
import { attachRedisSocketAdapter } from './realtime-redis.adapter';
import { buildSocketIoCorsOptions } from '../../common/config/cors.config';

type SocketJwtPayload = {
  sub: string;
  email: string;
  role?: string;
  iat?: number;
  exp?: number;
};

@WebSocketGateway({
  cors: buildSocketIoCorsOptions(process.env.CORS_ORIGINS),
})
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly config: ConfigService,
  ) {}

  afterInit(server: Server) {
    attachRedisSocketAdapter(server, this.config);
    const unauthorized = (): ExtendedError => {
      const err = new Error('Unauthorized') as ExtendedError;
      return err;
    };

    const getCookie = (cookieHeader: unknown, name: string): string | null => {
      if (typeof cookieHeader !== 'string' || !cookieHeader) return null;
      // Minimal cookie parsing to avoid extra deps. Format: "a=1; b=2; accessToken=..."
      const parts = cookieHeader.split(';');
      for (const part of parts) {
        const idx = part.indexOf('=');
        if (idx < 0) continue;
        const k = part.slice(0, idx).trim();
        if (k !== name) continue;
        const v = part.slice(idx + 1).trim();
        if (!v) return null;
        try {
          return decodeURIComponent(v);
        } catch {
          return v;
        }
      }
      return null;
    };

    // Validate token during handshake so invalid tokens yield `connect_error` on client
    server.use((socket, next) => {
      try {
        const authToken = (socket.handshake.auth as { token?: string } | undefined)?.token;
        const header = socket.handshake.headers?.authorization;
        const cookieHeader = socket.handshake.headers?.cookie;
        // Try sources in order; fall through when one is absent/unusable.
        let token: string | null = null;
        if (typeof authToken === 'string' && authToken.trim()) token = authToken.trim();
        if (!token && typeof header === 'string') {
          const match = header.match(/^Bearer\s+(.+)$/i);
          if (match?.[1]?.trim()) token = match[1].trim();
        }
        // Fallback: allow cookie-based auth (HTTP-only accessToken cookie)
        if (!token) token = getCookie(cookieHeader, 'accessToken');
        if (!token) return next(unauthorized());
        const payload = this.jwt.verify<SocketJwtPayload>(token);
        const userId = payload?.sub;
        if (!userId) return next(unauthorized());
        socket.data = socket.data || {};
        socket.data.userId = userId;
        return next();
      } catch {
        return next(unauthorized());
      }
    });
  }

  async handleConnection(client: Socket) {
    // `afterInit` middleware already validated the token and set `client.data.userId`.
    const userId = client.data?.userId as string | undefined;
    if (!userId) {
      client.disconnect(true);
      return;
    }
    client.join(`user:${userId}`);

    // Join all project rooms this user can access (owner or ACTIVE member).
    const projects = await this.prisma.project.findMany({
      where: {
        OR: [{ ownerId: userId }, { members: { some: { userId, status: 'ACTIVE' } } }],
      },
      select: { id: true },
    });
    for (const p of projects) {
      client.join(`project:${p.id}`);
    }

    // Make server available to emitters.
    this.realtime.setServer(this.server);
  }

  handleDisconnect(_client: Socket) {
    // no-op
  }
}
