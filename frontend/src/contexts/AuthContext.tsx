import React, { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { User } from '../types';
import { loginUser, logoutUser, restoreSession, signupUser } from '../services/authService';

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  loading: boolean;
  /** Resolves to the signed-in user, or null on failure (see `error`). */
  login: (identifier: string, password: string) => Promise<User | null>;
  signup: (userData: Partial<User>, password: string) => Promise<boolean>;
  logout: () => Promise<void>;
  error: string | null;
  clearError: () => void;
  hasRole: (...roles: User['role'][]) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Restore a saved session on first load
  useEffect(() => {
    let cancelled = false;
    restoreSession()
      .then((sessionUser) => !cancelled && setUser(sessionUser))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const login = async (identifier: string, password: string) => {
    setError(null);
    try {
      const loggedInUser = await loginUser(identifier, password);
      setUser(loggedInUser);
      return loggedInUser;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid email or password');
      return null;
    }
  };

  const signup = async (userData: Partial<User>, password: string) => {
    setError(null);
    try {
      setUser(await signupUser(userData, password));
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create officer account');
      return false;
    }
  };

  const logout = async () => {
    await logoutUser();
    setUser(null);
  };

  const value = useMemo<AuthContextType>(() => ({
    user,
    isAuthenticated: !!user,
    loading,
    login,
    signup,
    logout,
    error,
    clearError: () => setError(null),
    hasRole: (...roles) => !!user && roles.includes(user.role),
  }), [error, loading, user]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
