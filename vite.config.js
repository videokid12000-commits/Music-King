import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import itunes from './api/itunes.js';

// Lets `npm run dev` serve /api/itunes locally the same way Vercel does in production
const localApi = {
  name: 'local-api',
  configureServer(server) {
    server.middlewares.use('/api/itunes', async (req, res) => {
      const query = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
      const shim = {
        statusCode: 200,
        status(c) { this.statusCode = c; return this; },
        setHeader(k, v) { res.setHeader(k, v); },
        json(body) {
          res.statusCode = this.statusCode;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(body));
        },
      };
      await itunes({ query }, shim);
    });
  },
};

export default defineConfig({ plugins: [react(), localApi] });
