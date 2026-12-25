import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './AuthProvider.jsx';
import { LoadingState } from './RequireAuth.jsx';
import { safeInternalDestination } from './safe-destination.js';

export default function GuestOnlyRoute() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'initializing') return <LoadingState />;
  if (status === 'authenticated') {
    return <Navigate to={safeInternalDestination(location.state?.from)} replace />;
  }
  return <Outlet />;
}
