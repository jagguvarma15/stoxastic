import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { queries } from './api.ts';
import './app.css';
import { borrowKey, takeKey } from './key.ts';
import { router } from './router.tsx';

takeKey();
// The address of a panel that was started again differs only after the #, which loads no new page.
addEventListener('hashchange', () => takeKey() && queries.resetQueries());

await borrowKey();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
