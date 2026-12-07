import React from 'react';
import { BrowserRouter, Routes, Route, useNavigate, useParams, useLocation, Navigate } from 'react-router-dom';
import DocumentList from './components/DocumentList';
import DocumentEditor from './components/DocumentEditor';
import Login from './components/Login';
import { AuthProvider, useAuth } from './context/AuthContext';

const ListPage = () => {
  const navigate = useNavigate();
  return <DocumentList onSelectDocument={(id) => navigate(`/document/${id}`)} />;
};

const EditorPage = () => {
  const { documentId } = useParams();
  const navigate = useNavigate();
  return <DocumentEditor documentId={documentId} onBack={() => navigate('/')} />;
};

// Not logged in? Go to login, and remember where the user wanted to go.
const ProtectedRoute = ({ children }) => {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <div>Loading...</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
};

// After logging in (or signing up), go back to the page the user wanted.
const LoginRoute = () => {
  const { user } = useAuth();
  const location = useLocation();
  const from = location.state?.from;
  if (user) return <Navigate to={from || '/'} replace />;
  const notice = from?.startsWith('/document/')
    ? 'Log in or create a free account to open the shared document.'
    : null;
  return <Login notice={notice} />;
};

const AppRoutes = () => {
  const { loading } = useAuth();
  if (loading) return <div>Loading...</div>;

  return (
    <Routes>
      <Route path="/login" element={<LoginRoute />} />
      <Route path="/" element={<ProtectedRoute><ListPage /></ProtectedRoute>} />
      <Route path="/document/:documentId" element={<ProtectedRoute><EditorPage /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};

const App = () => {
  return (
    <AuthProvider>
      <BrowserRouter>
        <div className="container">
          <AppRoutes />
        </div>
      </BrowserRouter>
    </AuthProvider>
  );
};

export default App;