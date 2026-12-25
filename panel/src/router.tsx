import { createRootRoute, createRoute, createRouter, lazyRouteComponent } from '@tanstack/react-router';
import { Queue, type Search } from './queue/index.tsx';
import { Lost, Shell } from './shell.tsx';

const one = <const Value extends string>(given: unknown, values: readonly Value[]): Value | undefined => values.find((value) => value === given);

// Two screens: what waits for you, and the case for one piece of work.
const root = createRootRoute({ component: Shell, notFoundComponent: Lost });
const queue = createRoute({
  getParentRoute: () => root,
  path: '/',
  component: Queue,
  // How the queue is shown lives in the address, so a reload or a link keeps it. Anything else in the address is dropped.
  validateSearch: (search: Record<string, unknown>): Search => ({
    q: typeof search.q === 'string' && search.q ? search.q.slice(0, 200) : undefined,
    tab: one(search.tab, ['earlier']),
    group: one(search.group, ['repository']),
    sort: one(search.sort, ['newest', 'most']),
  }),
});
// The case and everything on it is fetched when a case is first opened.
const ticket = createRoute({ getParentRoute: () => root, path: 't/$id', component: lazyRouteComponent(() => import('./case/index.tsx'), 'Case') });

export const router = createRouter({
  routeTree: root.addChildren([queue, ticket]),
  defaultPreload: 'intent',
  scrollRestoration: true,
  scrollToTopSelectors: ['#main'],
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
