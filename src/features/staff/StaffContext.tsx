import { createContext, useContext } from 'react';
import type { StaffIdentity } from '../../api/admin-auth';
export const StaffContext = createContext<StaffIdentity | null>(null);
export function useStaffIdentity(): StaffIdentity {
  const identity = useContext(StaffContext);
  if (!identity) throw new Error('Personel oturumu bulunamadı.');
  return identity;
}
