// The live site's Worker. Cloudflare serves every file straight from the
// static assets, except the paths listed under assets.run_worker_first in
// wrangler.jsonc: /player, /event and /ranking come through here so each one
// gets its own link preview (see share-preview.js). Anything else that
// reaches this Worker is passed to the static assets unchanged.
import { withSharePreview } from './share-preview.js';

const PREVIEW_PAGES = {
  '/player': ['player', 'player'],
  '/event': ['event', 'tournament'],
  '/ranking': ['ranking', 'id'],
};

export default {
  async fetch(request, env) {
    const response = await env.ASSETS.fetch(request);
    if (request.method !== 'GET') return response;
    const page = PREVIEW_PAGES[new URL(request.url).pathname];
    if (!page) return response;
    try {
      return await withSharePreview(request, env, response, page[0], page[1]);
    } catch (error) {
      return env.ASSETS.fetch(request);
    }
  },
};
