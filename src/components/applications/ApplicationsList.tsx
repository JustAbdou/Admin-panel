import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { httpsCallable } from 'firebase/functions';
import { collection, getDocs } from 'firebase/firestore';
import { db, functions } from '../../firebase';
import { useRestaurant } from '../../contexts/RestaurantContext';
import Layout from '../layout/Layout';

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
  town: string;
  postcode: string;
  applicantName: string;
  applicantEmail: string;
  status: string;
  duplicateFlags?: Array<{ applicationId: string; reason: string }>;
}

const ApplicationsList: React.FC = () => {
  const { platformRole, userRole } = useRestaurant();
  const [applications, setApplications] = useState<ApplicationRecord[]>([]);
  const [error, setError] = useState('');
  const isSuperAdmin = platformRole === 'super_admin' || userRole === 'super_admin';

  useEffect(() => {
    const load = async () => {
      try {
        try {
          const list = httpsCallable(functions, 'listApplicationsForAdmin');
          const result = await list({});
          setApplications((result.data as { applications: ApplicationRecord[] }).applications || []);
          return;
        } catch (loadError: any) {
          if (!isFunctionUnavailable(loadError)) throw loadError;
        }

        const snapshot = await getDocs(collection(db, 'restaurantApplications'));
        setApplications(snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          return {
            id: docSnap.id,
            restaurantName: data.restaurantName || '',
            town: data.town || '',
            postcode: data.postcode || '',
            applicantName: data.applicantName || '',
            applicantEmail: data.applicantEmail || '',
            status: data.status || 'pending',
            duplicateFlags: data.duplicateFlags || [],
          };
        }));
      } catch (loadError: any) {
        setError(loadError.message || 'Could not load applications.');
      }
    };
    if (isSuperAdmin) load();
  }, [isSuperAdmin]);

  if (!isSuperAdmin) {
    return (
      <Layout>
        <h1 className="page-title">Applications</h1>
        <p>Only the Super Admin can review restaurant applications.</p>
      </Layout>
    );
  }

  return (
    <Layout>
      <h1 className="page-title">Restaurant applications</h1>
      {error && <div className="form-error">{error}</div>}
      <div className="table-container">
        <table className="table">
          <thead>
            <tr>
              <th>Restaurant</th>
              <th>Applicant</th>
              <th>Status</th>
              <th>Flags</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {applications.map((application) => (
              <tr key={application.id}>
                <td>{application.restaurantName}<br />{application.town} {application.postcode}</td>
                <td>{application.applicantName}<br />{application.applicantEmail}</td>
                <td>{application.status}</td>
                <td>{(application.duplicateFlags || []).length ? 'Possible duplicate' : '—'}</td>
                <td><Link to={`/applications/${application.id}`}>Review</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Layout>
  );
};

export default ApplicationsList;
