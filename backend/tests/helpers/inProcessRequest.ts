import { Duplex } from 'node:stream';
import http from 'node:http';
import type { Express } from 'express';

export interface InProcessResponse {
  status: number;
  headers: http.OutgoingHttpHeaders;
  text: string;
  body: Record<string, any>;
}

class MemorySocket extends Duplex {
  public readonly chunks: Buffer[] = [];
  public remoteAddress = '127.0.0.1';
  public encrypted = false;

  override _read() {
    // Request body is pushed explicitly before dispatch.
  }

  override _write(chunk: Buffer | string, encoding: BufferEncoding, callback: (error?: Error | null) => void) {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    callback(null);
  }
}

export function injectRequest(app: Express) {
  const send = (
    method: string,
    url: string,
    options: { headers?: Record<string, string>; body?: unknown } = {},
  ): Promise<InProcessResponse> => {
    return new Promise((resolve, reject) => {
      const socket = new MemorySocket();
      const rawBody =
        options.body !== undefined ? Buffer.from(JSON.stringify(options.body), 'utf8') : undefined;

      const req = new http.IncomingMessage(socket as unknown as import('node:net').Socket);
      req.method = method.toUpperCase();
      req.url = url;
      req.httpVersion = '1.1';
      req.httpVersionMajor = 1;
      req.httpVersionMinor = 1;

      const normalizedHeaders: Record<string, string> = {
        host: '127.0.0.1',
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
      };
      for (const [k, v] of Object.entries(options.headers ?? {})) {
        normalizedHeaders[k.toLowerCase()] = v;
      }
      if (rawBody) {
        normalizedHeaders['content-length'] = String(rawBody.byteLength);
      }
      req.headers = normalizedHeaders;

      const res = new http.ServerResponse(req);
      res.assignSocket(socket as unknown as import('node:net').Socket);

      const outChunks: Buffer[] = [];
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);

      res.write = ((chunk: unknown, encoding?: unknown, cb?: unknown) => {
        if (chunk) {
          outChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'));
        }
        return origWrite(chunk as never, encoding as never, cb as never);
      }) as typeof res.write;

      res.end = ((chunk?: unknown, encoding?: unknown, cb?: unknown) => {
        if (chunk && typeof chunk !== 'function') {
          outChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8'));
        }
        const result = origEnd(chunk as never, encoding as never, cb as never);
        const text = Buffer.concat(outChunks).toString('utf8');
        let body: Record<string, any> = {};
        if (text) {
          try {
            body = JSON.parse(text) as Record<string, any>;
          } catch {
            body = {};
          }
        }
        resolve({
          status: res.statusCode,
          headers: res.getHeaders(),
          text,
          body,
        });
        return result;
      }) as typeof res.end;

      res.on('error', reject);
      req.on('error', reject);

      if (rawBody) {
        req.push(rawBody);
      }
      req.push(null);

      try {
        (app as unknown as (req: http.IncomingMessage, res: http.ServerResponse) => void)(req, res);
      } catch (err) {
        reject(err);
      }
    });
  };

  return {
    get: (url: string, headers?: Record<string, string>) => send('GET', url, { headers }),
    post: (url: string, body?: unknown, headers?: Record<string, string>) => send('POST', url, { body, headers }),
    put: (url: string, body?: unknown, headers?: Record<string, string>) => send('PUT', url, { body, headers }),
    delete: (url: string, headers?: Record<string, string>) => send('DELETE', url, { headers }),
  };
}
