import React, { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { User } from '../types';
import { loginUser, logoutUser, ProfileChanges, restoreSession, signupUser, updateProfile as saveProfile } from '../services/authService';

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  loading: boolean;
  /** Resolves to the signed-in user, or null on failure (see `error`). */
  login: (identifier: string, password: string) => Promise<User | null>;
  /** 'signed-in', 'pending' (waits for admin approval) or 'failed' */
  signup: (userData: Partial<User>, password: string) => Promise<'signed-in' | 'pending' | 'failed'>;
  logout: () => Promise<void>;
  /** Save own profile; throws with a readable message on failure. */
  updateProfile: (changes: ProfileChanges) => Promise<User>;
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
      const result = await signupUser(userData, password);
      if ('pending' in result) return 'pending' as const;
      setUser(result.user);
      return 'signed-in' as const;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create officer account');
      return 'failed' as const;
    }
  };

  const logout = async () => {
    await logoutUser();
    setUser(null);
  };

  const updateProfile = async (changes: ProfileChanges) => {
    const updated = await saveProfile(changes);
    setUser(updated);
    return updated;
  };

  const value = useMemo<AuthContextType>(() => ({
    user,
    updateProfile,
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
