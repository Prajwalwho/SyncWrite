import React from 'react';
import { BrowserRouter, Routes, Route, useNavigate, useParams, useLocation, Navigate } from 'react-router-dom';
import Landing from './components/Landing';
import DocumentList from './components/DocumentList';
import DocumentEditor from './components/DocumentEditor';
import Login from './components/Login';
import { AuthProvider, useAuth } from './context/AuthContext';

const PageLoader = () => (
  <div className="page-loader">
    <span className="spinner" aria-label="Loading" />
  </div>
);

// "/" shows the landing page to visitors and the dashboard to logged-in users
const HomePage = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  if (!user) return <Landing />;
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
  if (loading) return <PageLoader />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
};

// After logging in (or signing up), go back to the page the user wanted.
const AuthRoute = ({ mode }) => {
  const { user } = useAuth();
  const location = useLocation();
  const from = location.state?.from;
  if (user) return <Navigate to={from || '/'} replace />;
  const notice = from?.startsWith('/document/')
    ? 'Log in or create a free account to open the shared document.'
    : null;
  return <Login key={mode} mode={mode} notice={notice} from={from} />;
};

const AppRoutes = () => {
  const { loading } = useAuth();
  if (loading) return <PageLoader />;

  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/login" element={<AuthRoute mode="login" />} />
      <Route path="/signup" element={<AuthRoute mode="signup" />} />
      <Route path="/document/:documentId" element={<ProtectedRoute><EditorPage /></ProtectedRoute>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
};

const App = () => (
  <AuthProvider>
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  </AuthProvider>
);

export default App;