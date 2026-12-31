import React from 'react';
import { Navigate } from 'react-router-dom';

/**
 * Admins sign in on the normal sign-in page with the admin username.
 * This route is kept so old links and the admin-route redirect still work.
 */
const AdminLoginPage: React.FC = () => (
  <Navigate to="/login" replace state={{ from: { pathname: '/admin/dashboard' } }} />
);

export default AdminLoginPage;
