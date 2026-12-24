import { RenderMode, ServerRoute } from '@angular/ssr';

export const serverRoutes: ServerRoute[] = [
  // No address of a run is known at build time: its page is written in the browser.
  { path: 'sessions/:address', renderMode: RenderMode.Client },
  { path: '**', renderMode: RenderMode.Prerender },
];
