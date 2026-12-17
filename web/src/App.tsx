import { useEffect, useState } from 'react';
import { api } from './api';
import AuthScreen from './AuthScreen';
import BoardWorkspace from './BoardWorkspace';
import type { User } from './types';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    api
      .me()
      .then((result) => {
        if (active) {
          setUser(result.user);
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
        }
      })
      .finally(() => {
        if (active) {
          setChecking(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  if (checking) {
    return (
      <main className="app-loading" aria-live="polite">
        <div className="brand-mark">TD</div>
        <p>Loading TaskDeck…</p>
      </main>
    );
  }

  if (!user) {
    return <AuthScreen onAuthenticated={setUser} />;
  }

  return <BoardWorkspace user={user} onSignedOut={() => setUser(null)} />;
}
