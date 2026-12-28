import { useState, type FormEvent } from 'react';
import { AlertTriangle, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';

interface LoginViewProps {
  onSubmit: (email: string, password: string) => Promise<void>;
  error: string | null;
  isSubmitting: boolean;
  configMissing: boolean;
}

export function LoginView({
  onSubmit,
  error,
  isSubmitting,
  configMissing,
}: LoginViewProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const handleFormSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!email.trim() || !password || isSubmitting || configMissing) return;
    void onSubmit(email.trim().toLowerCase(), password);
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md bg-white border border-gray-200 rounded-2xl p-8">
        <div className="flex items-center gap-3 mb-7">
          <div className="w-10 h-10 rounded-xl bg-obsidian text-white flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <p className="text-lg font-bold tracking-tight text-obsidian leading-tight">
              Senddly
            </p>
            <p className="text-xs font-medium text-gray-500">
              Operations Console
            </p>
          </div>
        </div>

        <h1 className="text-2xl font-bold tracking-tight text-obsidian mb-1.5">
          Admin sign in
        </h1>
        <p className="text-sm text-gray-600 mb-6">
          Review courier applications, inspect verification readiness, and manage rider approvals.
        </p>

        {configMissing ? (
          <div className="mb-5 flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <div>
              Missing Supabase environment variables. Copy{' '}
              <span className="font-semibold">.env.example</span> to{' '}
              <span className="font-semibold">.env</span>, fill in your keys, and restart Vite.
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="mb-5 flex items-start gap-2.5 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs leading-relaxed">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
            <div>{error}</div>
          </div>
        ) : null}

        <form onSubmit={handleFormSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="admin-email"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Admin email
            </label>
            <input
              id="admin-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@senddly.com"
              className="w-full h-11 px-3.5 rounded-xl border border-gray-300 bg-white text-sm text-obsidian placeholder:text-gray-400 focus:outline-none focus:border-obsidian"
            />
          </div>

          <div>
            <label
              htmlFor="admin-password"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-gray-300 bg-white text-sm text-obsidian placeholder:text-gray-400 focus:outline-none focus:border-obsidian"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 px-3 flex items-center text-gray-500 hover:text-obsidian"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting || configMissing}
            className="w-full h-11 mt-2 rounded-xl bg-obsidian text-white text-sm font-semibold hover:bg-gray-900 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Verifying access...
              </>
            ) : (
              'Sign in'
            )}
          </button>
        </form>

        <p className="mt-6 pt-5 border-t border-gray-100 text-xs text-gray-500 text-center">
          Restricted to authorized Senddly administrators. Public signup is disabled.
        </p>
      </div>
    </div>
  );
}
