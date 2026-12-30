import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** `npm run dev` answers /api/room itself, keeping rooms in memory. Vercel uses api/room.ts. */
function localRooms(): Plugin {
  let store: unknown;
  return {
    name: 'local-rooms',
    configureServer(server) {
      server.middlewares.use('/api/room', (req, res) => {
        let raw = '';
        req.on('data', chunk => { raw += chunk; });
        req.on('end', async () => {
          try {
            const { handle } = await server.ssrLoadModule('/src/online/handler.ts');
            const { memoryStore } = await server.ssrLoadModule('/src/online/memoryStore.ts');
            store ??= memoryStore();
            const reply = await handle(store, JSON.parse(raw || '{}'));
            res.writeHead(reply.status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(reply.body));
          } catch (error) {
            console.error(error);
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Local room server failed.' }));
          }
        });
      });
    },
  };
}

export default defineConfig({ plugins: [react(), localRooms()] });
