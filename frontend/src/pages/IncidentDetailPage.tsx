import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ChevronLeft, AlertTriangle } from 'lucide-react';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import IncidentDetail from '../components/incidents/IncidentDetail';
import { useAuth } from '../contexts/AuthContext';
import { useAlerts } from '../contexts/AlertContext';
import { BorderIncident, IncidentUpdate } from '../types';

const IncidentDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { incidents, getIncidentDetails, updateIncident: saveIncidentUpdate, loading: dataLoading } = useAlerts();
  const navigate = useNavigate();
  
  const [incident, setIncident] = useState<BorderIncident | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  useEffect(() => {
    setLoading(true);
    const foundIncident = id ? getIncidentDetails(id) || incidents.find((item) => item.id === id) : undefined;
    
    if (foundIncident) {
      setIncident(foundIncident);
      setError(null);
    } else {
      if (!dataLoading) setError('Incident not found');
    }
    setLoading(!foundIncident && dataLoading);
  }, [getIncidentDetails, id, incidents, dataLoading]);
  
  const handleBack = () => {
    navigate('/incidents');
  };
  
  const handleAddUpdate = async (content: string, status?: BorderIncident['status']) => {
    if (!incident || !user) return;
    
    // Create a new update
    const newUpdate: IncidentUpdate = {
      id: `up_${Date.now()}`,
      content,
      timestamp: new Date().toISOString(),
      updatedBy: user.id || "Dispatcher",
      status
    };
    
    const newStatus = status || incident.status;
    const newUpdates = [...incident.updates, newUpdate];
    
    // Optimistic update
    setIncident({
      ...incident,
      updates: newUpdates,
      status: newStatus
    });
    
    // Call Supabase API
    await saveIncidentUpdate(incident.id, { updates: newUpdates, status: newStatus });
  };
  
  if (loading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-grow px-4 lg:px-6 py-6 flex items-center justify-center">
          <div className="text-center">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-army-green-600"></div>
            <p className="mt-2 text-army-green-700">Loading incident details...</p>
          </div>
        </main>
        <Footer />
      </div>
    );
  }
  
  if (error || !incident) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-grow px-4 lg:px-6 py-6">
          <div className="mx-auto max-w-[1400px]">
            <div className="bg-white rounded-lg border border-line p-6 text-center">
              <AlertTriangle className="h-12 w-12 text-army-red-500 mx-auto mb-4" />
              <h2 className="text-xl font-bold text-army-red-700 mb-2">Error</h2>
              <p className="text-gray-600 mb-4">{error || 'Incident not found'}</p>
              <button 
                onClick={handleBack}
                className="btn btn-primary"
              >
                Return to Incidents
              </button>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }
  
  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      
      <main className="flex-grow px-4 lg:px-6 py-6">
        <div className="mx-auto max-w-[1400px]">
          <button
            className="mb-4 inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink print:hidden"
            onClick={handleBack}
          >
            <ChevronLeft className="h-4 w-4" /> Incidents
          </button>

          <IncidentDetail incident={incident} onAddUpdate={handleAddUpdate} />
        </div>
      </main>
      
      <Footer />
    </div>
  );
};

export default IncidentDetailPage;
