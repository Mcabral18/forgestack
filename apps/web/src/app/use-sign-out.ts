import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { logout } from '../features/auth/api';

/** Signs out (the cache is cleared in `logout`) and goes to the sign-in page. */
export function useSignOut(): () => void {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return () => {
    void logout(queryClient)
      .catch(() => undefined)
      .finally(() => {
        void navigate('/login', { replace: true });
      });
  };
}
