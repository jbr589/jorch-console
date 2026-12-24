import { DOCUMENT, ViewportScroller } from '@angular/common';
import { ApplicationConfig, inject, provideAppInitializer } from '@angular/core';
import { provideClientHydration } from '@angular/platform-browser';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes, withInMemoryScrolling({ anchorScrolling: 'enabled', scrollPositionRestoration: 'enabled' })),
    provideClientHydration(),
    // The router's own way to an anchor ignores `scroll-padding-top`, the room of the fixed bar, and moves the focus a
    // frame after the browser did: the browser's way is used instead.
    provideAppInitializer(() => {
      const document = inject(DOCUMENT);
      const scroller = inject(ViewportScroller);
      const target = () => document.getElementById(document.location.hash.slice(1));
      scroller.scrollToAnchor = (anchor) => document.getElementById(anchor)?.scrollIntoView();
      // Back and forward: the position the router kept is not that of the anchor. An address with an anchor wins.
      const toPosition = scroller.scrollToPosition.bind(scroller);
      scroller.scrollToPosition = (position, options) => (target() ? target()!.scrollIntoView() : toPosition(position, options));
      // Reload: the router forbids the browser to scroll, and does not scroll itself while hydrating. A reader who has
      // already moved is left where they are.
      if (!document.defaultView?.scrollY) target()?.scrollIntoView();
    }),
  ],
};
