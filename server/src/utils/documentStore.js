import Document from '../models/Document.js';

// Read just what the live editor needs.
export const loadDocument = async (documentId) => {
  const doc = await Document.findById(documentId).select('content revision history').lean();
  if (!doc) return null;
  return {
    content: doc.content || '',
    revision: Number.isInteger(doc.revision) ? doc.revision : 0,
    history: Array.isArray(doc.history) ? doc.history : [],
  };
};

// Save content, revision and history together, so they always match.
export const saveDocument = async (documentId, { content, revision, history }) => {
  await Document.updateOne(
    { _id: documentId },
    { $set: { content, revision, history } }
  );
};