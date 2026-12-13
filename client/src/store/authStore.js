import { create } from 'zustand';
import {
  getSession,
  login as apiLogin,
  logout as apiLogout,
  register as apiRegister,
  onUnauthorized,
} from '../api';

const NETWORK_ERROR = 'Cannot reach the PRISM server. Is the backend running?';

export const useAuthStore = create((set) => ({
  isAuthenticated: false,
  isCheckingSession: true,
  employeeId: null,
  loginError: null,
  registerError: null,

  checkSession: async () => {
    set({ isCheckingSession: true });
    try {
      const res = await getSession();
      if (res.ok) {
        const data = await res.json();
        set({
          isAuthenticated: true,
          employeeId: data.employee_id,
          isCheckingSession: false,
          loginError: null,
        });
        return;
      }
    } catch {
      /* network */
    }
    set({ isAuthenticated: false, employeeId: null, isCheckingSession: false });
  },

  login: async (employeeId, password) => {
    set({ loginError: null });
    try {
      const res = await apiLogin(employeeId, password);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        set({ loginError: data.error || 'Authentication Failed' });
        return false;
      }
      set({
        isAuthenticated: true,
        employeeId: data.employee_id || employeeId,
        loginError: null,
      });
      return true;
    } catch {
      set({ loginError: NETWORK_ERROR });
      return false;
    }
  },

  logout: async () => {
    try {
      await apiLogout();
    } catch {
      /* clear the local session anyway */
    }
    set({ isAuthenticated: false, employeeId: null });
  },

  register: async (employeeId, fullName, email, password) => {
    set({ registerError: null });
    try {
      const res = await apiRegister(employeeId, fullName, email, password);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        set({ registerError: data.error || 'Registration failed.' });
        return false;
      }
      set({
        isAuthenticated: true,
        employeeId: data.employee_id || employeeId,
        registerError: null,
      });
      return true;
    } catch {
      set({ registerError: NETWORK_ERROR });
      return false;
    }
  },
}));

// An expired session anywhere in the app sends the user back to the sign-in page.
onUnauthorized(() => {
  if (useAuthStore.getState().isAuthenticated) {
    useAuthStore.setState({ isAuthenticated: false, employeeId: null, loginError: 'Your session expired. Please sign in again.' });
  }
});
