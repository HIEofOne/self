/**
 * The phone's records setup (Documentation/Phone_First_Setup.md, phase B; Personal AS edition): register a PDF the phone uploaded and start the server-run stages, read their progress, and try a failed stage again.
 */
import { getEdition, isGroupOnlyHost } from '../edition.js';

// A file in the account's own top-level folder, as /api/files/upload names it.
const ownKey = (userId, key) => typeof key === 'string'
  && key.startsWith(`${userId}/`) && !key.includes('..') && !key.slice(userId.length + 1).includes('/')
  && key.length <= 512;

/** @param {{ phoneRecords: ReturnType<import('../phone-records.js').createPhoneRecords> }} deps */
export function setupPhoneRecordsRoutes(app, { phoneRecords }) {
  // Personal AS edition, on a host with patient accounts, signed in.
  const accountOf = (req, res, next) => {
    if (getEdition() !== 'personal-as' || isGroupOnlyHost()) { next(); return null; }
    const userId = req.session?.userId;
    if (!userId) { res.status(401).json({ success: false, error: 'SIGN_IN' }); return null; }
    return userId;
  };

  const reply = async (res, userId) => {
    const progress = await phoneRecords.progress(userId);
    if (!progress) return res.status(404).json({ success: false, error: 'USER_NOT_FOUND' });
    return res.json({ success: true, ...progress });
  };

  app.get('/api/phone-setup/records', async (req, res, next) => {
    const userId = accountOf(req, res, next);
    if (!userId) return;
    try {
      await reply(res, userId);
    } catch (e) {
      console.error('[phone-records] progress failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'PROGRESS_FAILED' });
    }
  });

  // The phone uploads with /api/files/upload, then names the file here.
  app.post('/api/phone-setup/records', async (req, res, next) => {
    const userId = accountOf(req, res, next);
    if (!userId) return;
    const { bucketKey, fileName, fileSize, isAppleHealth } = req.body || {};
    if (!ownKey(userId, bucketKey) || typeof fileName !== 'string' || !fileName.trim() || fileName.length > 255) {
      return res.status(400).json({ success: false, error: 'BAD_FILE' });
    }
    try {
      if (!await phoneRecords.register(userId, { bucketKey, fileName: fileName.trim(), fileSize, isAppleHealth: isAppleHealth === true })) {
        return res.status(404).json({ success: false, error: 'USER_NOT_FOUND' });
      }
      phoneRecords.run(userId, { bucketKey, fileName: fileName.trim() });
      await reply(res, userId);
    } catch (e) {
      console.error('[phone-records] register failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'REGISTER_FAILED' });
    }
  });

  // Try again: a stage that failed starts over.
  app.post('/api/phone-setup/records/retry', async (req, res, next) => {
    const userId = accountOf(req, res, next);
    if (!userId) return;
    try {
      phoneRecords.run(userId, { retry: true });
      await reply(res, userId);
    } catch (e) {
      console.error('[phone-records] retry failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'RETRY_FAILED' });
    }
  });
}
