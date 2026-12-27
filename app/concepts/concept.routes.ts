// The routes of the concept pages, in a file of their own: loaded on demand, with the text of the pages.
import { Routes } from '@angular/router';
import { ConceptPage } from './concept-page';
import { ConceptsPage } from './concepts-page';
import { CONCEPTS } from './content.generated';

export const conceptRoutes: Routes = [
  { path: '', pathMatch: 'full', title: 'jorch console', component: ConceptsPage },
  ...CONCEPTS.map((page) => ({ path: `concepts/${page.id}`, title: `${page.title} · jorch console`, component: ConceptPage, data: { page } })),
];
