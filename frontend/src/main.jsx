import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App.jsx';
import { setUnauthorizedHandler } from './lib/apiClient.js';
import { ME_KEY } from './features/auth/useAuth.js';
import './i18n/index.js';
import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { refetchOnWindowFocus: false, retry: 1 },
  },
});

// If any request says the session expired, mark the user as logged out.
// RequireAuth then shows the login page.
setUnauthorizedHandler(() => queryClient.setQueryData(ME_KEY, null));

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
