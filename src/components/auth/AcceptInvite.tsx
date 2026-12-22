import React, { useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { createUserWithEmailAndPassword, signInWithEmailAndPassword } from 'firebase/auth';
import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '../../firebase';

const AcceptInvite: React.FC = () => {
  const { invitationId } = useParams();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);

  const accept = async () => {
    const callable = httpsCallable(functions, 'acceptInvitation');
    await callable({ invitationId, token });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      if (mode === 'signup') {
        await createUserWithEmailAndPassword(auth, email.trim(), password);
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      }
      if (fullName.trim()) {
        const ensureProfile = httpsCallable(functions, 'ensureAccountProfile');
        await ensureProfile({ fullName: fullName.trim() });
      }
      await accept();
      setSuccess('Invitation accepted. You can now sign in to Chefflow.');
    } catch (inviteError: any) {
      setError(inviteError.message || 'Could not accept the invitation.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container">
      <div className="auth-card">
        <h1 className="auth-title">Accept invitation</h1>
        <p>Create an account or sign in with the invited email address. Existing accounts are reused.</p>
        <form onSubmit={handleSubmit} className="auth-form">
          {mode === 'signup' && (
            <input className="form-input" placeholder="Full name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          )}
          <input className="form-input" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <input className="form-input" type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error && <div className="form-error">{error}</div>}
          {success && <p>{success}</p>}
          <button className="btn btn-primary w-full" disabled={loading} type="submit">
            {mode === 'signup' ? 'Create account and accept' : 'Sign in and accept'}
          </button>
        </form>
        <button className="btn" style={{ marginTop: 12 }} onClick={() => setMode(mode === 'signup' ? 'signin' : 'signup')}>
          {mode === 'signup' ? 'I already have an account' : 'I need to create an account'}
        </button>
        <div className="auth-link">
          <Link to="/signin">Back to sign in</Link>
        </div>
      </div>
    </div>
  );
};

export default AcceptInvite;
