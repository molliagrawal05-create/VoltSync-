import type { Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { authenticateTokenString, type SessionUser } from './auth.ts';

interface ConnectedClient {
  socket: WebSocket;
  user: SessionUser;
}

export interface WsEventPayload {
  type:
    | 'connected'
    | 'notification:new'
    | 'delivery:updated'
    | 'vehicle:updated'
    | 'charging:updated'
    | 'reoptimization:created'
    | 'analytics:refresh';
  data: unknown;
  timestamp: string;
}

const clients = new Set<ConnectedClient>();

export function initWebSocketServer(server: HttpServer): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', async (socket, req) => {
    try {
      const url = new URL(req.url ?? '/ws', 'http://localhost');
      const token = url.searchParams.get('token') ?? '';
      const user = token ? await authenticateTokenString(token) : null;

      if (!user) {
        socket.close(4001, 'Unauthorized');
        return;
      }

      const client: ConnectedClient = { socket, user };
      clients.add(client);

      sendToSocket(socket, {
        type: 'connected',
        data: { userId: user.id, role: user.role, fleetId: user.fleetId },
        timestamp: new Date().toISOString(),
      });

      socket.on('close', () => {
        clients.delete(client);
      });

      socket.on('error', () => {
        clients.delete(client);
      });
    } catch {
      socket.close(4000, 'Connection error');
    }
  });

  return wss;
}

function sendToSocket(socket: WebSocket, payload: WsEventPayload): void {
  if (socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
  }
}

export function broadcastToUser(userId: number, type: WsEventPayload['type'], data: unknown): void {
  const payload: WsEventPayload = { type, data, timestamp: new Date().toISOString() };
  for (const client of clients) {
    if (client.user.id === userId) {
      sendToSocket(client.socket, payload);
    }
  }
}

export function broadcastToFleet(
  fleetId: number | null,
  type: WsEventPayload['type'],
  data: unknown,
): void {
  const payload: WsEventPayload = { type, data, timestamp: new Date().toISOString() };
  for (const client of clients) {
    if (
      client.user.role === 'ADMIN' ||
      (fleetId != null && client.user.role === 'FLEET_MANAGER' && client.user.fleetId === fleetId)
    ) {
      sendToSocket(client.socket, payload);
    }
  }
}

export function broadcastToAdmins(type: WsEventPayload['type'], data: unknown): void {
  const payload: WsEventPayload = { type, data, timestamp: new Date().toISOString() };
  for (const client of clients) {
    if (client.user.role === 'ADMIN') {
      sendToSocket(client.socket, payload);
    }
  }
}

export function broadcastToAll(type: WsEventPayload['type'], data: unknown): void {
  const payload: WsEventPayload = { type, data, timestamp: new Date().toISOString() };
  for (const client of clients) {
    sendToSocket(client.socket, payload);
  }
}
