import Document from '../models/Document.js';
import User from '../models/User.js';
import mongoose from 'mongoose';
import {
  getRole,
  canEdit,
  getMembers,
  getLinkAccess,
  migrateSharing,
  idOf,
  MEMBER_ROLES,
  LINK_ACCESS,
  ACCESS_FIELDS,
} from '../utils/access.js';

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

const userView = (u) => (u ? { _id: String(u._id), name: u.name, email: u.email } : null);

// Who has access, in the shape the Share window uses.
// Needs owner, members.user and collaborators populated.
const sharingView = (doc) => ({
  linkAccess: getLinkAccess(doc),
  owner: userView(doc.owner),
  members: getMembers(doc)
    .filter((m) => m.user && m.user.email !== undefined)
    .map((m) => ({ ...userView(m.user), role: m.role })),
});

const populateSharing = (query) =>
  query
    .populate('owner', 'name email')
    .populate('members.user', 'name email')
    .populate('collaborators', 'name email');

// Tells open editors about access changes (see sockets/documentSocket.js)
const documentEvents = (req) => req.app.get('documentEvents');

export const getDocuments = async (req, res) => {
  try {
    const uid = req.user._id;
    const documents = await Document.find({
      $or: [
        { owner: uid },
        { 'members.user': uid },
        { collaborators: uid },
      ],
    })
      .sort({ updatedAt: -1 })
      .select('_id title updatedAt owner members collaborators linkAccess isPublic')
      .populate('owner', 'name');

    res.json(documents.map((d) => ({
      _id: d._id,
      title: d.title,
      updatedAt: d.updatedAt,
      owner: d.owner ? { _id: d.owner._id, name: d.owner.name } : null,
      role: getRole(d, uid),
    })));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createDocument = async (req, res) => {
  try {
    const { title, content } = req.body;
    const newDocument = new Document({
      title: (title || '').trim().slice(0, 200) || 'Untitled document',
      content: typeof content === 'string' ? content : '',
      owner: req.user._id,
      linkAccess: 'none',
    });
    const saved = await newDocument.save();
    res.status(201).json({
      _id: saved._id,
      title: saved.title,
      updatedAt: saved.updatedAt,
      owner: { _id: req.user._id, name: req.user.name },
      role: 'owner',
    });
  } catch (error) {
    res.status(400).json({ message: error.message });
  }
};

// Document details + who has access. The text itself comes through the socket.
export const getDocumentById = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(404).json({ message: 'Document not found' });
    }
    const document = await populateSharing(
      Document.findById(req.params.id).select('-content -history -opsLog')
    );
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const role = getRole(document, req.user._id);
    if (!role) {
      return res.status(403).json({ message: 'You do not have access to this document. Ask the owner to share it with you.' });
    }

    res.json({
      _id: document._id,
      title: document.title,
      updatedAt: document.updatedAt,
      role,
      ...sharingView(document),
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Renames a document and tells everyone who has it open.
export const updateDocument = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const document = await Document.findById(req.params.id).select(ACCESS_FIELDS);
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    if (!canEdit(getRole(document, req.user._id))) {
      return res.status(403).json({ message: 'You can only view this document' });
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
    if (!isValidId(req.params.id)) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const document = await Document.findById(req.params.id).select('owner');
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }

    if (idOf(document.owner) !== idOf(req.user._id)) {
      return res.status(403).json({ message: 'Only the owner can delete this document' });
    }

    await Document.findByIdAndDelete(req.params.id);
    documentEvents(req)?.documentDeleted(String(req.params.id)).catch((err) => console.error(err));
    res.json({ message: 'Document deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// One endpoint for every sharing change (owner only). Body can contain any of:
//   linkAccess:   'none' | 'viewer' | 'editor'
//   invite:       { email, role }
//   updateMember: { userId, role }
//   removeMember: userId
export const updateSharing = async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(404).json({ message: 'Document not found' });
    }

    const document = await Document.findById(req.params.id).select('owner collaborators members linkAccess isPublic');
    if (!document) {
      return res.status(404).json({ message: 'Document not found' });
    }
    if (idOf(document.owner) !== idOf(req.user._id)) {
      return res.status(403).json({ message: 'Only the owner can change who has access' });
    }

    migrateSharing(document);
    const { linkAccess, invite, updateMember, removeMember } = req.body;

    if (linkAccess !== undefined) {
      if (!LINK_ACCESS.includes(linkAccess)) {
        return res.status(400).json({ message: 'Invalid link access' });
      }
      document.linkAccess = linkAccess;
    }

    if (invite) {
      const email = String(invite.email || '').toLowerCase().trim();
      const role = invite.role;
      if (!email) {
        return res.status(400).json({ message: 'Please enter an email address' });
      }
      if (!MEMBER_ROLES.includes(role)) {
        return res.status(400).json({ message: 'Invalid role' });
      }
      const invitee = await User.findOne({ email }).select('_id');
      if (!invitee) {
        return res.status(404).json({
          message: 'No SyncWrite account uses this email yet. Ask them to sign up first, then invite them.',
        });
      }
      if (idOf(invitee._id) === idOf(document.owner)) {
        return res.status(400).json({ message: 'You already own this document' });
      }
      const existing = document.members.find((m) => idOf(m.user) === idOf(invitee._id));
      if (existing) existing.role = role;
      else document.members.push({ user: invitee._id, role });
    }

    if (updateMember) {
      const { userId, role } = updateMember;
      if (!isValidId(userId) || !MEMBER_ROLES.includes(role)) {
        return res.status(400).json({ message: 'Invalid change' });
      }
      const member = document.members.find((m) => idOf(m.user) === idOf(userId));
      if (!member) {
        return res.status(404).json({ message: 'This person does not have access' });
      }
      member.role = role;
    }

    if (removeMember) {
      if (!isValidId(removeMember)) {
        return res.status(400).json({ message: 'Invalid person' });
      }
      document.members = document.members.filter((m) => idOf(m.user) !== idOf(removeMember));
    }

    document.isPublic = document.linkAccess !== 'none';
    await document.save();

    // update the role of everyone who has this document open right now
    documentEvents(req)?.refreshAccess(String(document._id)).catch((err) => console.error(err));

    const populated = await populateSharing(
      Document.findById(document._id).select('owner members collaborators linkAccess isPublic')
    );
    res.json(sharingView(populated));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};