import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, functions } from '../../firebase';
import { useRestaurant } from '../../contexts/RestaurantContext';
import { decideApplication } from '../../services/applicationDecisions';

function isFunctionUnavailable(error: { code?: string; message?: string }) {
  const code = String(error?.code || '');
  const message = String(error?.message || '');
  return ['not-found', 'internal', 'unavailable', 'unimplemented'].some(
    (value) => code.includes(value) || message.includes(value),
  );
}

interface ApplicationRecord {
  id: string;
  restaurantName: string;
  addressLine: string;
  town: string;
  postcode: string;
  groupName?: string;
  applicantName: string;
  applicantEmail: string;
  phone: string;
  position: string;
  additionalInfo?: string;
  status: string;
  duplicateFlags?: Array<{ applicationId: string; reason: string; status: string }>;
  rejectionReason?: string;
  createdRestaurantId?: string | null;
}

const ApplicationReview: React.FC = () => {
  const { applicationId } = useParams();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const navigate = useNavigate();
  const { user, platformRole, userRole } = useRestaurant();
  const [application, setApplication] = useState<ApplicationRecord | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirmDecision, setConfirmDecision] = useState<'approved' | 'declined' | null>(null);

  const isSuperAdmin = platformRole === 'super_admin' || userRole === 'super_admin';

  const loadApplication = async () => {
    if (!applicationId) return;
    setLoading(true);
    setError('');
    try {
      try {
        const review = httpsCallable(functions, 'getApplicationReview');
        const result = await review({ applicationId, token });
        setApplication((result.data as { application: ApplicationRecord }).application);
        return;
      } catch (loadError: any) {
        if (!isFunctionUnavailable(loadError)) throw loadError;
      }

      const snap = await getDoc(doc(db, 'restaurantApplications', applicationId));
      if (!snap.exists()) {
        throw new Error('Application not found.');
      }
      const data = snap.data();
      setApplication({
        id: snap.id,
        restaurantName: data.restaurantName || '',
        addressLine: data.addressLine || '',
        town: data.town || '',
        postcode: data.postcode || '',
        groupName: data.groupName || '',
        applicantName: data.applicantName || '',
        applicantEmail: data.applicantEmail || '',
        phone: data.phone || '',
        position: data.position || '',
        additionalInfo: data.additionalInfo || '',
        status: data.status || 'pending',
        duplicateFlags: data.duplicateFlags || [],
        rejectionReason: data.rejectionReason || '',
        createdRestaurantId: data.createdRestaurantId || null,
      });
    } catch (loadError: any) {
      setError(loadError.message || 'Could not load this application.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (user && isSuperAdmin) {
      loadApplication();
    }
  }, [user, isSuperAdmin, applicationId, token]);

  const handleSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (signInError: any) {
      setError(signInError.message || 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const submitDecision = async () => {
    if (!applicationId || !confirmDecision) return;
    setLoading(true);
    setError('');
    try {
      await decideApplication({
        applicationId,
        token,
        decision: confirmDecision,
        rejectionReason: reason,
      });
      setConfirmDecision(null);
      await loadApplication();
    } catch (decisionError: any) {
      setError(decisionError.message || 'Could not save the decision.');
    } finally {
      setLoading(false);
    }
  };

  if (!user) {
    return (
      <div className="auth-container">
        <div className="auth-card">
          <h1 className="auth-title">Super Admin sign in</h1>
          <p>Sign in to review this restaurant application. Opening the email link does not approve or decline it.</p>
          <form onSubmit={handleSignIn} className="auth-form">
            <input className="form-input" type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <input className="form-input" type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            {error && <div className="form-error">{error}</div>}
            <button className="btn btn-primary w-full" disabled={loading} type="submit">Sign in</button>
          </form>
        </div>
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="auth-container">
        <div className="auth-card">
          <h1 className="auth-title">Access denied</h1>
          <p>Only the Super Admin can review restaurant applications.</p>
          <button className="btn btn-primary" onClick={() => navigate('/dashboard')}>Back</button>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-container">
      <div className="auth-card" style={{ maxWidth: 720 }}>
        <h1 className="auth-title">Restaurant application</h1>
        {loading && <p>Loading...</p>}
        {error && <div className="form-error">{error}</div>}
        {application && (
          <>
            <p><strong>Status:</strong> {application.status}</p>
            {(application.duplicateFlags || []).length > 0 && (
              <div className="form-error">
                Possible duplicate application. Matching records should be reviewed before approval.
              </div>
            )}
            <table className="table">
              <tbody>
                <tr><td>Restaurant</td><td>{application.restaurantName}</td></tr>
                <tr><td>Address</td><td>{application.addressLine}</td></tr>
                <tr><td>Town / city</td><td>{application.town}</td></tr>
                <tr><td>Postcode</td><td>{application.postcode}</td></tr>
                <tr><td>Group / company</td><td>{application.groupName || '—'}</td></tr>
                <tr><td>Applicant</td><td>{application.applicantName}</td></tr>
                <tr><td>Email</td><td>{application.applicantEmail}</td></tr>
                <tr><td>Telephone</td><td>{application.phone}</td></tr>
                <tr><td>Position</td><td>{application.position}</td></tr>
                <tr><td>Additional information</td><td>{application.additionalInfo || '—'}</td></tr>
              </tbody>
            </table>
            {application.status === 'pending' || application.status === 'approving' ? (
              <div style={{ display: 'flex', gap: 12, marginTop: 16 }}>
                <button className="btn btn-primary" onClick={() => setConfirmDecision('approved')}>Approve</button>
                <button className="btn" onClick={() => setConfirmDecision('declined')}>Decline</button>
              </div>
            ) : null}
            {application.createdRestaurantId && <p>Restaurant ID: {application.createdRestaurantId}</p>}
            {application.rejectionReason && <p>Rejection reason: {application.rejectionReason}</p>}
          </>
        )}
        {confirmDecision && (
          <div style={{ marginTop: 24, padding: 16, border: '1px solid #e5e7eb', borderRadius: 12 }}>
            <h2>Confirm {confirmDecision === 'approved' ? 'approval' : 'decline'}</h2>
            <p>This action will be recorded against your Super Admin account.</p>
            {confirmDecision === 'declined' && (
              <textarea
                className="form-input"
                placeholder="Optional rejection reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
            <div style={{ display: 'flex', gap: 12, marginTop: 12 }}>
              <button className="btn btn-primary" disabled={loading} onClick={submitDecision}>Confirm</button>
              <button className="btn" onClick={() => setConfirmDecision(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ApplicationReview;
