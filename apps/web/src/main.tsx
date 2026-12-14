import '@fontsource-variable/inter';
import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { ToastProvider } from './components/ui/Toast';
import { createQueryClient } from './lib/query-client';
import { ThemeProvider } from './lib/theme';
import { createRouter } from './routes/router';
import './index.css';

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('Root element #root not found');

const queryClient = createQueryClient({
  onSessionExpired: () => {
    const here = `${window.location.pathname}${window.location.search}`;
    void router.navigate(`/login?expired=1&next=${encodeURIComponent(here)}`, { replace: true });
  },
});
const router = createRouter(queryClient);

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider>
      <ToastProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </ToastProvider>
    </ThemeProvider>
  </StrictMode>,
);
