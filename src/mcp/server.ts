import { createMcpHandler } from '@modelcontextprotocol/server';
import type { Request, Response } from 'express';
import { createTwiggyMcpServer, type DomainDeps } from './tools.js';
import type { PublicUser } from '../auth/service.js';
import { DomainError } from '../domain/errors.js';

export function createMcpExpressHandler(deps: DomainDeps) {
  const mcpHandler = createMcpHandler(
    (ctx) => {
      const authUser = ctx.authInfo?.extra?.user as PublicUser | undefined;
      if (!authUser) {
        throw new DomainError('UNAUTHENTICATED', 'Authentication required for MCP tools.');
      }
      return createTwiggyMcpServer(deps, authUser);
    },
    {
      legacy: 'stateless',
      responseMode: 'json',
      maxRequestBodySize: 1024 * 1024
    }
  );

  return async (req: Request, res: Response) => {
    if (!req.auth || req.auth.authType !== 'bearer') {
      const err = new DomainError('UNAUTHENTICATED', 'Valid Bearer token required to access /mcp.', {
        nextStep: 'Create a token in your profile or POST /api/tokens and pass Authorization: Bearer <token>.'
      });
      res.setHeader('WWW-Authenticate', 'Bearer realm="twiggy-genie"');
      res.status(401).json(err.toJSON());
      return;
    }

    const host = req.headers.host ?? 'localhost';
    const proto = req.protocol || 'http';
    const url = `${proto}://${host}${req.originalUrl}`;

    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const v of value) headers.append(key, v);
      } else {
        headers.set(key, value);
      }
    }

    const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
    const parsedBody =
      hasBody && req.body !== undefined && typeof req.body === 'object' && Object.keys(req.body ?? {}).length > 0
        ? req.body
        : undefined;

    const webReq = new globalThis.Request(url, {
      method: req.method,
      headers,
      body: parsedBody ? JSON.stringify(parsedBody) : undefined
    });

    const webRes = await mcpHandler.fetch(webReq, {
      parsedBody,
      authInfo: {
        token: req.auth.tokenId ?? req.auth.sessionId ?? 'authenticated',
        clientId: req.auth.user.id,
        scopes: ['commerce'],
        extra: {
          user: req.auth.user
        }
      }
    });

    res.status(webRes.status);
    webRes.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'transfer-encoding') return;
      res.setHeader(key, value);
    });
    const text = await webRes.text();
    res.send(text);
  };
}
