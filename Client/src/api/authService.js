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

// Checks that the saved login is still valid
export const getMe = () => request('/auth/me');