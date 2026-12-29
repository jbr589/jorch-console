import { Component } from '@angular/core';
import { RouterLink, Routes } from '@angular/router';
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
  // The live pages are loaded on demand, with their feed.
  { path: 'sessions', title: 'Sessions · jorch console', loadComponent: () => import('./sessions/sessions-page').then((page) => page.SessionsPage) },
  // `S` and digits as written, parameters after `;` included, which would take the place of the address: a link writes no title.
  { path: 'sessions/:address', canMatch: [(_, segments) => /^S\d+$/.test(`${segments[1]}`)], title: ({ params }) => `${params['address']} · jorch console`, loadComponent: () => import('./sessions/run-page').then((page) => page.RunPage) },
  { path: 'plans', title: 'Plans · jorch console', loadComponent: () => import('./plans/plans-page').then((page) => page.PlansPage) },
  { path: 'ideas', title: 'Ideas · jorch console', loadComponent: () => import('./ideas/ideas-page').then((page) => page.IdeasPage) },
  { path: 'costs', title: 'Costs · jorch console', loadComponent: () => import('./costs/costs-page').then((page) => page.CostsPage) },
  // The concept pages too, with their text. After the live pages, which then never load it.
  { path: '', loadChildren: () => import('./concepts/concept.routes').then((concepts) => concepts.conceptRoutes) },
  // `404` is written as a static page of its own: the one a host gives for an unknown address.
  { path: '404', ...missing },
  { path: '**', ...missing },
];
