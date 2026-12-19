import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server.ts';

const appPromise = createApp();

/**
 * Vercel serverless entry point. The whole Express app (API routes + the built
 * Vite client from dist/) is mounted as one function; `vercel.json` rewrites
 * every request here.
 */
export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  const app = await appPromise;
  app(req, res);
}
