import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App.jsx';
import { AuthProvider } from './auth/AuthContext.jsx';
import { createCognitoAuth } from './auth/cognito.js';
import { createLocalAuth } from './auth/localAuth.js';
import { ErrorBoundary } from './components/layout/ErrorBoundary.jsx';
import { config } from './config.js';
import { NoticesProvider } from './state/Notices.jsx';
import './index.css';

const auth = import.meta.env.DEV && config.localToken ? createLocalAuth(config.localToken) : createCognitoAuth(config);

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <BrowserRouter>
        <AuthProvider auth={auth} apiUrl={config.apiUrl}>
          <NoticesProvider>
            <App />
          </NoticesProvider>
        </AuthProvider>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
