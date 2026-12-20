import { useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthContext.jsx';
import { BrandMark } from '../components/layout/Brand.jsx';
import { Button } from '../components/ui/Button.jsx';
import { Alert, ErrorAlert } from '../components/ui/Feedback.jsx';
import { TextField } from '../components/ui/Field.jsx';
import { useAction } from '../hooks/useAction.js';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';

const PASSWORD_HINT = 'At least 12 characters, with upper-case and lower-case letters and a number.';

/** A ring of tables, as a picture next to the form. */
const Hall = () => (
  <svg viewBox="0 0 400 400" aria-hidden className="w-full max-w-md">
    {[[200, 200, 46, 12], [90, 100, 30, 8], [310, 100, 30, 8], [70, 250, 30, 8], [330, 250, 30, 8], [200, 350, 30, 8], [200, 52, 30, 8]].map(([x, y, r, seats], table) => (
      <g key={`${x} ${y}`}>
        <circle cx={x} cy={y} r={r * 0.62} className={table === 0 ? 'fill-gold' : 'fill-brand-700 stroke-brand-500'} />
        {Array.from({ length: seats }, (_, i) => (
          <circle key={i} cx={x + r * Math.cos((2 * Math.PI * i) / seats)} cy={y + r * Math.sin((2 * Math.PI * i) / seats)} r={r * 0.17} className={(i * 5 + table) % 7 === 0 ? 'fill-gold' : 'fill-brand-200'} />
        ))}
      </g>
    ))}
  </svg>
);

function SignInForm({ onNewPassword }) {
  const { signIn, notice } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const submit = useAction(async () => {
    if ((await signIn(email, password)) === 'NEW_PASSWORD_REQUIRED') onNewPassword();
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit.run();
      }}
    >
      <h1 className="font-display text-3xl">Sign in</h1>
      {notice && !submit.error && <Alert tone="note">{notice}</Alert>}
      <TextField label="Email address" type="email" required autoComplete="username" value={email} onChange={setEmail} />
      <TextField label="Password" type="password" required autoComplete="current-password" value={password} onChange={setPassword} />
      <ErrorAlert error={submit.error} />
      <Button type="submit" isBusy={submit.isRunning}>
        Sign in
      </Button>
      <p className="text-[13px] text-ink-faint">Accounts are created by the administrator of this app.</p>
    </form>
  );
}

function NewPasswordForm() {
  const { setNewPassword } = useAuth();
  const [password, setPassword] = useState('');
  const [repeated, setRepeated] = useState('');
  const submit = useAction(async () => {
    if (password !== repeated) throw new Error('The two passwords are different.');
    await setNewPassword(password);
  });
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit.run();
      }}
    >
      <h1 className="font-display text-3xl">Choose your password</h1>
      <p className="text-ink-soft">You are signed in with a temporary password. Replace it with your own.</p>
      <TextField label="New password" type="password" required minLength={12} autoComplete="new-password" hint={PASSWORD_HINT} value={password} onChange={setPassword} />
      <TextField label="Repeat the new password" type="password" required autoComplete="new-password" value={repeated} onChange={setRepeated} />
      <ErrorAlert error={submit.error} />
      <Button type="submit" isBusy={submit.isRunning}>
        Save and continue
      </Button>
    </form>
  );
}

export function LoginPage() {
  useDocumentTitle('Sign in');
  const { status } = useAuth();
  const { state } = useLocation();
  const [needsNewPassword, setNeedsNewPassword] = useState(false);
  if (status === 'SIGNED_IN') return <Navigate to={state?.from ?? '/events'} replace />;
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <div className="hidden flex-col justify-between bg-brand-900 p-12 text-brand-100 lg:flex">
        <p className="flex items-center gap-3 text-white">
          <BrandMark className="size-11" /> <span className="font-display text-2xl">Shaadi Seating</span>
        </p>
        <div className="flex justify-center">
          <Hall />
        </div>
        <p className="max-w-md font-display text-3xl leading-snug text-balance text-white">A seat for every guest: families together, grandparents warm, and late RSVPs no drama.</p>
      </div>
      <main className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <p className="mb-8 flex items-center gap-2.5 text-brand-800 lg:hidden">
            <BrandMark /> <span className="font-display text-xl">Shaadi Seating</span>
          </p>
          {needsNewPassword ? <NewPasswordForm /> : <SignInForm onNewPassword={() => setNeedsNewPassword(true)} />}
        </div>
      </main>
    </div>
  );
}
