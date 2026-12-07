import User from '../models/User.js';
import Document from '../models/Document.js';

// Deletes guest accounts older than 24 hours, their documents,
// and removes them from documents other people shared with them.
export const removeExpiredGuests = async () => {
  const expired = await User.find({ isGuest: true, expiresAt: { $lt: new Date() } })
    .select('_id')
    .lean();
  if (!expired.length) return 0;

  const ids = expired.map((u) => u._id);
  await Document.deleteMany({ owner: { $in: ids } });
  await Document.updateMany(
    { 'members.user': { $in: ids } },
    { $pull: { members: { user: { $in: ids } } } }
  );
  await User.deleteMany({ _id: { $in: ids } });
  return ids.length;
};

// Runs once when the server starts, then every hour.
export const startGuestCleanup = () => {
  const run = () =>
    removeExpiredGuests()
      .then((count) => {
        if (count) console.log(`Removed ${count} expired guest account(s)`);
      })
      .catch((err) => console.error('Guest cleanup failed:', err.message));

  run();
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
};