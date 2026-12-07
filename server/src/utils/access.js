// One place that decides who can do what with a document.
//
// Roles:   'owner' | 'editor' | 'viewer' | null (no access)
// Link:    'none' | 'viewer' | 'editor'  (what anyone with the link gets)

export const MEMBER_ROLES = ['editor', 'viewer'];
export const LINK_ACCESS = ['none', 'viewer', 'editor'];
const RANK = { viewer: 1, editor: 2, owner: 3 };

// Works with plain ids and with populated user documents
export const idOf = (value) => String(value?._id ?? value);

// Older documents only have `isPublic` (which meant "anyone with the link can edit")
export const getLinkAccess = (doc) => doc.linkAccess || (doc.isPublic ? 'editor' : 'none');

// Everyone invited, with their role. Older documents kept editors in `collaborators`.
export const getMembers = (doc) => {
  const members = (doc.members || [])
    .filter((m) => m && m.user)
    .map((m) => ({ user: m.user, role: m.role === 'viewer' ? 'viewer' : 'editor' }));
  for (const c of doc.collaborators || []) {
    if (c && !members.some((m) => idOf(m.user) === idOf(c))) {
      members.push({ user: c, role: 'editor' });
    }
  }
  return members;
};

// The best access this user has: owner, their invited role, or the link role.
export const getRole = (doc, userId) => {
  const uid = idOf(userId);
  if (doc.owner && idOf(doc.owner) === uid) return 'owner';

  let role = null;
  const member = getMembers(doc).find((m) => idOf(m.user) === uid);
  if (member) role = member.role;

  const link = getLinkAccess(doc);
  if (link !== 'none' && (!role || RANK[link] > RANK[role])) role = link;
  return role;
};

export const canEdit = (role) => role === 'owner' || role === 'editor';

// Moves old-style sharing data into the new fields. Call before saving changes.
export const migrateSharing = (doc) => {
  if (doc.collaborators && doc.collaborators.length) {
    for (const c of doc.collaborators) {
      if (!doc.members.some((m) => idOf(m.user) === idOf(c))) {
        doc.members.push({ user: c, role: 'editor' });
      }
    }
    doc.collaborators = [];
  }
  if (!doc.linkAccess) doc.linkAccess = doc.isPublic ? 'editor' : 'none';
};

// Fields needed to work out access
export const ACCESS_FIELDS = 'title owner collaborators members linkAccess isPublic';