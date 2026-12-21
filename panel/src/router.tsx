import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { Queue } from './home.tsx';
import { Lost, Shell } from './shell.tsx';
import { Ticket } from './ticket.tsx';

// Two screens: what waits for you, and the case for one piece of work.
const root = createRootRoute({ component: Shell, notFoundComponent: Lost });
const queue = createRoute({ getParentRoute: () => root, path: '/', component: Queue });
const ticket = createRoute({ getParentRoute: () => root, path: 't/$id', component: Ticket });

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
