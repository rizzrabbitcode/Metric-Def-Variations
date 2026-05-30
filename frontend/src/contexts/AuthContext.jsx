import React, { createContext, useContext, useState, useEffect } from 'react';

const API = process.env.REACT_APP_API_URL || 'http://localhost:8000';

const AuthContext = createContext(null);

const GUEST_ID_KEY = 'dfuse_guest_id';

function getOrCreateGuestId() {
  let id = localStorage.getItem(GUEST_ID_KEY);
  if (!id) {
    id = `guest-${crypto.randomUUID()}`;
    localStorage.setItem(GUEST_ID_KEY, id);
  }
  return id;
}

export function createGuestUser() {
  return {
    id: getOrCreateGuestId(),
    email: 'guest@local.dfuse',
    name: 'Guest',
    picture: null,
    isGuest: true,
  };
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  // Check for existing session on mount
  useEffect(() => {
    const storedUser = localStorage.getItem('dfuse_user');
    if (storedUser) {
      try {
        setUser(JSON.parse(storedUser));
      } catch (error) {
        console.error('Failed to parse stored user:', error);
        localStorage.removeItem('dfuse_user');
      }
    }
    setIsLoading(false);
  }, []);

  const login = (userData) => {
    setUser(userData);
    localStorage.setItem('dfuse_user', JSON.stringify(userData));
  };

  const loginAsGuest = () => {
    const guest = createGuestUser();
    login(guest);
    return guest;
  };

  const logout = async () => {
    // Notify backend of logout (don't block if this fails)
    if (user) {
      try {
        await fetch(`${API}/auth/logout`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: user.id,
            email: user.email,
            name: user.name,
          }),
        });
        console.log('👋 Logout tracked');
      } catch (error) {
        console.warn('⚠️ Failed to record logout:', error);
      }
    }
    
    setUser(null);
    localStorage.removeItem('dfuse_user');
  };

  const value = {
    user,
    isLoading,
    isAuthenticated: !!user,
    login,
    loginAsGuest,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export default AuthContext;

