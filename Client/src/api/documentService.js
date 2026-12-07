import { request } from './http';

export const getDocuments = () => request('/documents');

export const createDocument = (payload) =>
  request('/documents', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const getDocument = (id) => request(`/documents/${id}`);

export const updateDocument = (id, payload) =>
  request(`/documents/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ title: payload.title }),
  });

export const deleteDocument = (id) =>
  request(`/documents/${id}`, {
    method: 'DELETE',
  });

// payload: { linkAccess } | { invite: { email, role } } |
//          { updateMember: { userId, role } } | { removeMember: userId }
export const updateSharing = (id, payload) =>
  request(`/documents/${id}/share`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });