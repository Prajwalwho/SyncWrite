import mongoose from 'mongoose';

// One applied operation, kept so clients that reconnect can catch up.
// `op` is an array like [5, 'abc', -3] (see ot/operations.js).
const HistoryEntrySchema = new mongoose.Schema(
  {
    revision: { type: Number, required: true },
    op: { type: mongoose.Schema.Types.Mixed, required: true },
    opId: { type: String, required: true },
    clientId: { type: String },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

// A person the owner invited, with what they are allowed to do.
const MemberSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    role: { type: String, enum: ['editor', 'viewer'], default: 'editor' },
  },
  { _id: false }
);

const DocumentSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      default: 'Untitled document',
    },
    content: {
      type: String,
      default: '',
    },
    revision: {
      type: Number,
      default: 0,
    },
    // last few hundred operations (trimmed in ot/serverDocument.js)
    history: {
      type: [HistoryEntrySchema],
      default: [],
    },
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    members: {
      type: [MemberSchema],
      default: [],
    },
    // What anyone with the link gets. Not set on older documents
    // (utils/access.js falls back to `isPublic` for those).
    linkAccess: {
      type: String,
      enum: ['none', 'viewer', 'editor'],
    },
    // ---- older fields, kept so existing documents keep working ----
    collaborators: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    }],
    isPublic: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

const Document = mongoose.model('Document', DocumentSchema);

export default Document;