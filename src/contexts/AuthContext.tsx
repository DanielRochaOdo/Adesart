import { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { setRememberConnectedPreference, supabase, Profile } from '../lib/supabase';

interface AuthContextType {
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  signIn: (email: string, password: string, rememberConnected: boolean) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const mountedRef = useRef(true);
  const authStateRef = useRef<{ user: User | null; profile: Profile | null }>({ user: null, profile: null });
  const authRevisionRef = useRef(0);
  const sessionSyncRef = useRef<{
    userId: string;
    revision: number;
    result: Promise<{ user: User; profile: Profile } | null>;
  } | null>(null);
  const isCurrent = (revision: number) => mountedRef.current && authRevisionRef.current === revision;

  const setAuthState = (nextUser: User | null, nextProfile: Profile | null) => {
    if (!mountedRef.current) return;
    authStateRef.current = { user: nextUser, profile: nextProfile };
    setUser(prev => (prev?.id === nextUser?.id ? prev : nextUser));
    setProfile(prev => {
      if (
        prev?.id === nextProfile?.id &&
        prev?.role === nextProfile?.role &&
        prev?.team_id === nextProfile?.team_id &&
        prev?.is_active === nextProfile?.is_active &&
        prev?.updated_at === nextProfile?.updated_at
      ) {
        return prev;
      }

      return nextProfile;
    });
  };

  const fetchProfile = async (userId: string) => {
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      console.error('Error fetching profile:', error);
      return null;
    }

    return data;
  };

  const clearLocalSession = async (revision: number) => {
    if (!isCurrent(revision)) return;
    const { error } = await supabase.auth.signOut({ scope: 'local' });

    if (error) {
      console.error('Error clearing local session:', error);
    }

    if (isCurrent(revision)) setAuthState(null, null);
  };

  const syncSession = async (session: Session | null, revision: number) => {
    if (!isCurrent(revision)) return null;
    const nextUser = session?.user ?? null;

    if (!nextUser) {
      setAuthState(null, null);
      return null;
    }

    const profileData = await fetchProfile(nextUser.id);
    if (!isCurrent(revision)) return null;

    if (!profileData) {
      setAuthState(null, null);
      return null;
    }

    setAuthState(nextUser, profileData);
    return { user: nextUser, profile: profileData };
  };

  const refreshProfile = async () => {
    const currentUser = authStateRef.current.user;
    if (currentUser) {
      const revision = ++authRevisionRef.current;
      const profileData = await fetchProfile(currentUser.id);
      if (isCurrent(revision)) setAuthState(currentUser, profileData);
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    const initializationRevision = ++authRevisionRef.current;

    const initializeAuth = async () => {
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!isCurrent(initializationRevision)) return;

        if (error) {
          console.error('Error restoring session:', error);
          await clearLocalSession(initializationRevision);
          return;
        }

        await syncSession(session, initializationRevision);
      } catch (error) {
        if (!isCurrent(initializationRevision)) return;
        console.error('Unexpected error restoring session:', error);
        await clearLocalSession(initializationRevision);
      } finally {
        if (isCurrent(initializationRevision)) {
          setLoading(false);
        }
      }
    };

    void initializeAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      void (async () => {
        if (!mountedRef.current) return;

        if (event === 'TOKEN_REFRESHED' && session?.user && session.user.id === authStateRef.current.user?.id && authStateRef.current.profile) {
          setUser(prev => (prev?.id === session.user.id ? prev : session.user));
          return;
        }

        const revision = ++authRevisionRef.current;
        if (event === 'SIGNED_OUT' || !session?.user) {
          sessionSyncRef.current = null;
          setAuthState(null, null);
          setLoading(false);
          return;
        }

        // Chrome emits a visibility change when returning from the file picker.
        // Supabase can emit SIGNED_IN for that same session. Revalidate its
        // profile without unmounting the form and discarding the selected file.
        const sameIdentity = authStateRef.current.user?.id === session.user.id && Boolean(authStateRef.current.profile);
        if (!sameIdentity) {
          setAuthState(null, null);
          setLoading(true);
        }

        try {
          const result = syncSession(session, revision);
          sessionSyncRef.current = { userId: session.user.id, revision, result };
          await result;
        } catch (error) {
          if (!isCurrent(revision)) return;
          console.error('Error syncing auth state:', error);
          await clearLocalSession(revision);
        } finally {
          if (isCurrent(revision)) {
            setLoading(false);
          }
        }
      })();
    });

    return () => {
      mountedRef.current = false;
      ++authRevisionRef.current;
      subscription.unsubscribe();
    };
  }, []);

  const signIn = async (email: string, password: string, rememberConnected: boolean) => {
    const revision = ++authRevisionRef.current;
    setLoading(true);
    setRememberConnectedPreference(rememberConnected);
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      // SIGNED_IN is emitted before the SDK resolves this request. Await its
      // existing profile validation so explicit login still reports failures.
      const eventSync = sessionSyncRef.current;
      const loginRevision = isCurrent(revision) ? revision : eventSync?.revision;
      if (loginRevision === undefined || !isCurrent(loginRevision)) return;
      if (loginRevision !== revision && eventSync?.userId !== data.user?.id) return;
      const synced = await (loginRevision === revision
        ? syncSession(data.session, revision)
        : eventSync!.result);
      if (isCurrent(loginRevision) && !synced) {
        await clearLocalSession(loginRevision);
        throw new Error('Profile not found for authenticated user');
      }
    } finally {
      if (isCurrent(revision)) setLoading(false);
    }
  };

  const signOut = async () => {
    const revision = ++authRevisionRef.current;
    setLoading(true);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      if (isCurrent(revision)) setAuthState(null, null);
    } finally {
      if (isCurrent(revision)) setLoading(false);
    }
  };

  return (
    <AuthContext.Provider value={{ user, profile, loading, signIn, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
