import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildApp } from './http.ts';

export async function launch(preview?: (app: Awaited<ReturnType<typeof buildApp>>) => void) {
  const dataDir = fileURLToPath(new URL('../data/', import.meta.url));
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const app = await buildApp({ dataDir, creatorPreview: !!preview });
  try {
    preview?.(app);
    const address = await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 3210) });
    console.log(preview ? `如果也有后来 · ${address}/` : `000 local API: ${address}/worlds/0/now`);
    process.once('SIGINT', () => app.close());
    process.once('SIGTERM', () => app.close());
  } catch (error) {
    await app.close();
    throw error;
  }
}

if (import.meta.main) await launch();
