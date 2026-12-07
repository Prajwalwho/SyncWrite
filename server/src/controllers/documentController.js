import Document from '../models/Document.js';
import User from '../models/User.js';
import mongoose from 'mongoose';

// Fields the browser never needs from the REST API (they can be large).
const HIDDEN_FIELDS = '-history -opsLog';

const isOwner = (document, user) => document.owner.equals(user._id);
const isCollaborator = (document, user) => document.collaborators.some((c) => c.equals(user._id));

export const getDocuments = async (req, res) => {
  try {
    const documents = await Document.find({
      $or: [
        { owner: req.user._id },
        { collaborators: req.user._id },
      ],
    })
      .sort({ updatedAt: -1 })
      .select('_id title updatedAt owner');
    res.json(documents);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createDocument = async (req, res) => {
  try {
    const { title, content } = req.body;
    const newDocument = new Document({
      title: (title || '').trim() || 'Untitled document',
      content: content || '',
      owner: req.user._id,
    });
    const saved = await newDocument.save();
    res.status(201).json({ _id: saved._id, title: saved.title, updatedAt: saved.updatedAt, owner: saved.owner });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const getDocumentById = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Document not found' });
    }
    const document = await Document.findById(req.params.id).select(HIDDEN_FIELDS);
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    if (!isOwner(document, req.user) && !isCollaborator(document, req.user) && !document.isPublic) {
      return res.status(403).json({ message: 'You do not have access to this document' });
    }

    // send names and emails of collaborators (the share window shows them)
    await document.populate('collaborators', 'name email');
    res.json(document);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Renames a document and tells everyone who has it open.
// The text itself is edited live through the socket.
export const updateDocument = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const document = await Document.findById(req.params.id).select('title owner collaborators isPublic');
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    if (!isOwner(document, req.user) && !isCollaborator(document, req.user)) {
      return res.status(403).json({ message: 'You do not have permission to edit this document' });
    }

    const title = typeof req.body.title === 'string' ? req.body.title.trim().slice(0, 200) : '';
    document.title = title || 'Untitled document';
    const updated = await document.save();

    const io = req.app.get('io');
    if (io) {
      const documentId = String(updated._id);
      io.to(documentId).emit('title-updated', { documentId, title: updated.title });
    }

    res.json({ _id: updated._id, title: updated.title, updatedAt: updated.updatedAt });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

export const deleteDocument = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const document = await Document.findById(req.params.id).select('owner');
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    if (!isOwner(document, req.user)) {
      return res.status(403).json({ message: 'Only the owner can delete this document' });
    }

    await Document.findByIdAndDelete(req.params.id);
    res.json({ message: 'Document deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Sharing settings: public toggle and adding collaborators by email
export const shareDocument = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const document = await Document.findById(req.params.id).select('owner collaborators isPublic');
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    if (!isOwner(document, req.user)) {
      return res.status(403).json({ message: 'Only the owner can manage sharing' });
    }

    const { isPublic, collaboratorEmail } = req.body;

    if (typeof isPublic === 'boolean') {
      document.isPublic = isPublic;
    }

    if (collaboratorEmail) {
      const collaborator = await User.findOne({ email: String(collaboratorEmail).toLowerCase().trim() });
      if (!collaborator) {
        return res.status(404).json({ message: 'No user found with that email' });
      }
      if (collaborator._id.equals(document.owner)) {
        return res.status(400).json({ message: 'You already own this document' });
      }
      if (!document.collaborators.some((c) => c.equals(collaborator._id))) {
        document.collaborators.push(collaborator._id);
      }
    }

    await document.save();
    const populated = await Document.findById(document._id)
      .select(HIDDEN_FIELDS)
      .populate('collaborators', 'name email');
    res.json(populated);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const removeCollaborator = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const document = await Document.findById(req.params.id).select('owner collaborators');
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    if (!isOwner(document, req.user)) {
      return res.status(403).json({ message: 'Only the owner can manage sharing' });
    }

    const { collaboratorId } = req.body;
    if (!mongoose.Types.ObjectId.isValid(collaboratorId)) {
      return res.status(400).json({ message: 'Invalid collaborator' });
    }
    document.collaborators = document.collaborators.filter((c) => !c.equals(collaboratorId));
    await document.save();

    const populated = await Document.findById(document._id)
      .select(HIDDEN_FIELDS)
      .populate('collaborators', 'name email');
    res.json(populated);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};