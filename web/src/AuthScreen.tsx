import { useState, type FormEvent } from 'react';
import { api } from './api';
import type { User } from './types';

interface AuthScreenProps {
  onAuthenticated: (user: User) => void;
}

type Mode = 'login' | 'register';

export default function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result =
        mode === 'login'
          ? await api.login({ email, password })
          : await api.register({ name, email, password });
      onAuthenticated(result.user);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  function switchMode(next: Mode) {
    setMode(next);
    setError(null);
  }

  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-intro">
          <div className="brand">
            <span className="brand-mark">TD</span>
            <span className="brand-name">TaskDeck</span>
          </div>
          <p className="eyebrow">Small task board</p>
          <h1 id="auth-title">
            {mode === 'login' ? 'Sign in to TaskDeck' : 'Create your TaskDeck account'}
          </h1>
          <p className="auth-copy">
            Keep boards, tasks, owners and due dates in one clear place. Your boards are private to
            your account.
          </p>
          <ul className="auth-points">
            <li>Three simple columns: Todo, Doing, Done.</li>
            <li>Priorities, assignees and due dates.</li>
            <li>Search and filter a board in one click.</li>
          </ul>
        </div>

        <div className="auth-form-panel">
          <form className="auth-form" onSubmit={handleSubmit} aria-label="Account form">
            {mode === 'register' && (
              <label className="field">
                <span>Name</span>
                <input
                  id="auth-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  required
                  maxLength={80}
                />
              </label>
            )}
            <label className="field">
              <span>Email</span>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                maxLength={254}
              />
            </label>
            <label className="field">
              <span>Password</span>
              <input
                id="auth-password"
                name="password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={mode === 'register' ? 10 : 1}
                maxLength={128}
              />
            </label>
            {mode === 'register' && (
              <p className="field-hint">Use at least 10 characters.</p>
            )}

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            <button className="button button-primary" type="submit" disabled={busy}>
              {busy ? 'Working…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </form>

          <p className="auth-switch">
            {mode === 'login' ? 'New to TaskDeck?' : 'Already have an account?'}{' '}
            <button
              type="button"
              className="link-button"
              onClick={() => switchMode(mode === 'login' ? 'register' : 'login')}
            >
              {mode === 'login' ? 'Create account' : 'Sign in'}
            </button>
          </p>
        </div>
      </section>
    </main>
  );
}
