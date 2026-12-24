import { useCallback, useEffect, useRef, useState } from 'react';
import { currentStaff, loginStaff, logoutStaff, type StaffIdentity } from '../../api/admin-auth';
import { disconnectStaffSocket } from '../../lib/socket';
import { announceStaffChange, staffViewKey, updateStaffView, watchStaffChanges } from './session-view';

export function useStaffAccess() {
  const [staff, setStaff] = useState<StaffIdentity | null>(null),
    [checking, setChecking] = useState(true);
  const [error, setError] = useState(''),
    [working, setWorking] = useState(false);
  const live = useRef(false);
  const previous = useRef<StaffIdentity | null>(null),
    sequence = useRef(0);
  const apply = useCallback((next: StaffIdentity | null) => {
    const before = previous.current;
    if (!next || !before || staffViewKey(before) !== staffViewKey(next)) disconnectStaffSocket();
    previous.current = next;
    updateStaffView(next);
    setStaff(next);
  }, []);
  useEffect(() => {
    let mounted = true;
    live.current = true;
    async function check(source: 'initial' | 'focus' | 'changed') {
      if (!mounted) return;
      const version = ++sequence.current,
        before = previous.current;
      // A signal invalidates pending forms before reading the new cookie. Ordinary focus checks do not
      // discard work if the current staff member is unchanged.
      if (source !== 'focus') {
        setChecking(true);
        updateStaffView(null);
        disconnectStaffSocket();
      }
      try {
        const next = await currentStaff();
        if (!mounted || version !== sequence.current) return;
        apply(next);
        if (before && !next) {
          setError('Personel oturumu kapatıldı. Devam etmek için giriş yapın.');
          if (source === 'focus') announceStaffChange();
        } else if (next && before && staffViewKey(before) !== staffViewKey(next)) {
          setError('Açık personel hesabı değişti; önceki ekrandaki işlemler temizlendi.');
        } else if (next && source === 'changed') setError('');
      } catch {
        if (!mounted || version !== sequence.current) return;
        apply(null);
        setError('Oturum doğrulanamadı. Bağlantınızı kontrol edip tekrar deneyin.');
      } finally {
        if (mounted && version === sequence.current) setChecking(false);
      }
    }
    const expired = () => {
      const wasSignedIn = previous.current !== null;
      ++sequence.current;
      apply(null);
      setChecking(false);
      setError('Oturum süreniz doldu. Tekrar giriş yapın.');
      if (wasSignedIn) announceStaffChange();
    };
    const changedHere = () => {
      ++sequence.current;
      apply(null);
      setChecking(false);
      setError('Parolanız değiştirildi. Yeni parolanızla tekrar giriş yapın.');
      announceStaffChange();
    };
    const changedElsewhere = () => {
      void check('changed');
    };
    const regainFocus = () => {
      if (document.visibilityState !== 'hidden') void check('focus');
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) void check('changed');
      else regainFocus();
    };
    const unsubscribe = watchStaffChanges(changedElsewhere);
    window.addEventListener('staff-session-expired', expired);
    window.addEventListener('staff-password-changed', changedHere);
    window.addEventListener('staff-revalidate', changedElsewhere);
    window.addEventListener('focus', regainFocus);
    window.addEventListener('pageshow', restored);
    document.addEventListener('visibilitychange', regainFocus);
    void check('initial');
    return () => {
      mounted = false;
      live.current = false;
      ++sequence.current;
      unsubscribe();
      updateStaffView(null);
      disconnectStaffSocket();
      window.removeEventListener('staff-session-expired', expired);
      window.removeEventListener('staff-password-changed', changedHere);
      window.removeEventListener('staff-revalidate', changedElsewhere);
      window.removeEventListener('focus', regainFocus);
      window.removeEventListener('pageshow', restored);
      document.removeEventListener('visibilitychange', regainFocus);
    };
  }, [apply]);
  async function login(slug: string, username: string, password: string) {
    setWorking(true);
    setError('');
    try {
      const next = await loginStaff(slug, username, password);
      if (!live.current) {
        announceStaffChange();
        return;
      }
      ++sequence.current;
      apply(next);
      setChecking(false);
      announceStaffChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Giriş yapılamadı.');
    } finally {
      setWorking(false);
    }
  }
  async function logout() {
    setWorking(true);
    setError('');
    try {
      await logoutStaff();
      if (!live.current) {
        announceStaffChange();
        return;
      }
      ++sequence.current;
      apply(null);
      setChecking(false);
      announceStaffChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Çıkış doğrulanamadı. Yeniden deneyin.');
    } finally {
      setWorking(false);
    }
  }
  return { staff, checking, error, working, login, logout };
}
