import { request } from './http';

export const signup = ({ email, password, name }) =>
  request('/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password, name }),
  });

export const login = ({ email, password }) =>
  request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });

// Temporary guest account + a ready-made welcome document
export const demoLogin = () =>
  request('/auth/demo', {
    method: 'POST',
  });

// Checks that the saved login is still valid
export const getMe = () => request('/auth/me');