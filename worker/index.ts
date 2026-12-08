// Cloudflare Worker entry: handles the form endpoint, serves everything else from dist/.
import { handleContact, type Env as ContactEnv } from './contact';

interface Env extends ContactEnv { ASSETS: Fetcher }

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/contact') {
      if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
      return handleContact(request, env);
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
