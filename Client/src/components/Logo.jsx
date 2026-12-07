import React from 'react';
import { Link } from 'react-router-dom';

const Logo = () => (
  <Link to="/" className="logo" aria-label="SyncWrite home">
    <span className="logo-mark" aria-hidden="true">S</span>
    <span className="logo-text">SyncWrite</span>
  </Link>
);

export default Logo;