import React from 'react';
import { useAuth } from '../context/AuthContext';
import Logo from './Logo';
import Avatar from './Avatar';

const AppHeader = () => {
  const { user, logoutUser } = useAuth();
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <Logo />
        <div className="header-user">
          <Avatar name={user?.name} size="sm" />
          <span className="header-name">{user?.name}</span>
          <button type="button" className="btn btn-ghost" onClick={logoutUser}>
            Log out
          </button>
        </div>
      </div>
    </header>
  );
};

export default AppHeader;