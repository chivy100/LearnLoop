import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { startArrivals } from './components/arrivals.js';
import { AuthProvider } from './auth/AuthProvider.jsx';
import RenderErrorBoundary from './components/RenderErrorBoundary.js';
import { installNativeValidationMessages } from './i18n/native-validation.js';
import { ThemeProvider } from './theme/ThemeProvider.jsx';

installNativeValidationMessages();
startArrivals(document.getElementById('root'));

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
      <RenderErrorBoundary>
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </RenderErrorBoundary>
    </ThemeProvider>
  </StrictMode>,
);
