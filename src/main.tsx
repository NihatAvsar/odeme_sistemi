import React from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from 'react-router-dom';
import { queryClient } from './lib/query-client';
import { ConnectionNotice } from './features/network/ConnectionNotice';
import { router } from './routes/Router';
import './index.css';

import { removeLegacyCredentials } from './api/admin-auth';
removeLegacyCredentials();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ConnectionNotice />
      <RouterProvider router={router} />
    </QueryClientProvider>
  </React.StrictMode>,
);
