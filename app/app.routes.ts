import { Component } from '@angular/core';
import { RouterLink, Routes } from '@angular/router';
import { ConceptPage } from './concepts/concept-page';
import { ConceptsPage } from './concepts/concepts-page';
import { CONCEPTS } from './concepts/content.generated';
import { StatePill } from './ui/state-pill';

@Component({
  selector: 'jc-not-found',
  imports: [RouterLink, StatePill],
  template: `
    <h1>Page not found</h1>
    <p><span jcStatePill tone="unknown" glyph="?" word="Unknown"></span> No page has this address.</p>
    <p><a routerLink="/">Go to the concepts</a></p>
  `,
})
class NotFound {}

const missing = { title: 'Page not found · jorch console', component: NotFound };

export const routes: Routes = [
  { path: '', title: 'jorch console', component: ConceptsPage },
  ...CONCEPTS.map((page) => ({ path: `concepts/${page.id}`, title: `${page.title} · jorch console`, component: ConceptPage, data: { page } })),
  // The live pages are loaded on demand, with their feed.
  { path: 'sessions', title: 'Sessions · jorch console', loadComponent: () => import('./sessions/sessions-page').then((page) => page.SessionsPage) },
  { path: 'sessions/:address', title: ({ params }) => `${params['address']} · jorch console`, loadComponent: () => import('./sessions/run-page').then((page) => page.RunPage) },
  { path: 'plans', title: 'Plans · jorch console', loadComponent: () => import('./plans/plans-page').then((page) => page.PlansPage) },
  // `404` is written as a static page of its own: the one a host gives for an unknown address.
  { path: '404', ...missing },
  { path: '**', ...missing },
];
