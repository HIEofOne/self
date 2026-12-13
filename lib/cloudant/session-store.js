/**
 * Cloudant session store for express-session: one record per browser session, so a patient may be signed in on their computer and their phone at once.
 *
 * A patient's session is kept as `<userId>__<sessionId>` (sorted under their
 * account in the database), a clinician's as `clinician_session_<sessionId>`,
 * and a deep-link session as before; a mapping document `session_<sessionId>`
 * points to it (`primaryId`, or `userId` in mappings written before records
 * were kept per session).
 */

import session from 'express-session';

const Store = session.Store;

export class CloudantSessionStore extends Store {
  constructor(options = {}) {
    super(options);
    this.cloudantClient = options.cloudantClient;
    this.dbName = options.dbName || 'maia_sessions';
    this.ttl = options.ttl || 24 * 60 * 60 * 1000; // 24 hours default

    if (!this.cloudantClient) {
      throw new Error('CloudantClient is required');
    }
  }

  /** Where a mapping points: `primaryId`, or `userId` in a mapping written before sessions were per browser. */
  pointerOf(mappingDoc) {
    return mappingDoc?.primaryId || mappingDoc?.userId || null;
  }

  /**
   * Ensure value is always an array
   */
  ensureArray(value) {
    return Array.isArray(value) ? value : (value ? [value] : []);
  }

  /**
   * Get session from Cloudant
   */
  async get(sessionId, callback) {
    try {
      if (!sessionId || typeof sessionId !== 'string') {
        if (callback) callback(null, null);
        return;
      }

      const cleanSessionId = sessionId.trim();
      if (!cleanSessionId || cleanSessionId === 'undefined') {
        if (callback) callback(null, null);
        return;
      }

      // First, find the session mapping to get userId
      const mappingId = `session_${cleanSessionId}`;
      let mappingDoc;
      try {
        mappingDoc = await this.cloudantClient.getDocument(this.dbName, mappingId);
      } catch (error) {
        // Mapping doesn't exist
        if (callback) callback(null, null);
        return;
      }

      const pointer = this.pointerOf(mappingDoc);
      if (!pointer) {
        if (callback) callback(null, null);
        return;
      }

      // The session's own record (or, for a session saved before records
      // were per browser, the one under the account)
      const sessionDoc = await this.cloudantClient.getDocument(this.dbName, pointer);

      if (!sessionDoc || !sessionDoc.isActive || sessionDoc.sessionId !== cleanSessionId) {
        if (callback) callback(null, null);
        return;
      }

      // Check if session has expired
      const now = new Date();
      const lastActivity = new Date(sessionDoc.lastActivity);

      if ((now - lastActivity) > this.ttl) {
        await this.destroy(cleanSessionId, () => {});
        if (callback) callback(null, null);
        return;
      }

      const storedData = sessionDoc.storedData ? { ...sessionDoc.storedData } : {};
      const isDeepLink = sessionDoc.sessionType === 'deep-link' || storedData.isDeepLink || sessionDoc.isDeepLink;

      const sessionData = {
        ...storedData,
        userId: sessionDoc.userId ?? storedData.userId,
        username: sessionDoc.username ?? storedData.username,
        displayName: sessionDoc.displayName ?? storedData.displayName,
        sessionType: sessionDoc.sessionType ?? storedData.sessionType,
        lastActivity: sessionDoc.lastActivity,
        createdAt: sessionDoc.createdAt,
        expiresAt: sessionDoc.expiresAt,
        authenticatedAt: sessionDoc.authenticatedAt ?? storedData.authenticatedAt,
        cookie: {
          expires: new Date(sessionDoc.expiresAt)
        }
      };

      if (isDeepLink) {
        sessionData.isDeepLink = true;
        sessionData.deepLinkUserId = storedData.deepLinkUserId ?? sessionDoc.deepLinkUserId ?? null;
        sessionData.deepLinkDisplayName = storedData.deepLinkDisplayName ?? sessionDoc.deepLinkDisplayName ?? null;
        sessionData.deepLinkShareIds = this.ensureArray(storedData.deepLinkShareIds ?? sessionDoc.deepLinkShareIds);
        sessionData.deepLinkShareId = storedData.deepLinkShareId ?? sessionDoc.deepLinkShareId ?? null;
        sessionData.deepLinkChatId = storedData.deepLinkChatId ?? sessionDoc.deepLinkChatId ?? null;
        sessionData.deepLinkAuthenticatedAt = storedData.deepLinkAuthenticatedAt ?? sessionDoc.deepLinkAuthenticatedAt ?? null;
        sessionData.deepLinkExpiresAt = storedData.deepLinkExpiresAt ?? sessionDoc.deepLinkExpiresAt ?? null;
      }

      if (callback) callback(null, sessionData);
    } catch (error) {
      if (callback) callback(error, null);
    }
  }

  /**
   * Set session in Cloudant: one record per browser session. A patient's
   * is `<userId>__<sessionId>`, so their sessions sort together under their
   * account and another sign-in never replaces this one.
   */
  async set(sessionId, sessionData, callback) {
    try {
      if (!sessionId || typeof sessionId !== 'string') {
        if (callback) callback(new Error('Invalid sessionId'));
        return;
      }

      const cleanSessionId = sessionId.trim();
      if (!cleanSessionId || cleanSessionId === 'undefined') {
        if (callback) callback(new Error('Invalid sessionId value'));
        return;
      }

      const isDeepLinkSession = !!(sessionData.isDeepLink || sessionData.deepLinkUserId);
      // A clinician signed in with their passkey, and no patient in this
      // browser (server/routes/invitations.js): kept per browser session.
      const isClinicianSession = !sessionData.userId && !isDeepLinkSession && !!sessionData.clinicianId;

      if (!sessionData.userId && !isDeepLinkSession && !isClinicianSession) {
        if (callback) callback(new Error('userId required in sessionData'));
        return;
      }

      const now = new Date();
      const expiresAt = new Date(now.getTime() + this.ttl);
      const nowIso = now.toISOString();
      const expiresAtIso = expiresAt.toISOString();

      const storedData = { ...sessionData };
      delete storedData.cookie;
      storedData.lastActivity = nowIso;
      storedData.expiresAt = expiresAtIso;

      const primaryId = isDeepLinkSession
        ? (sessionData.deepLinkUserId ? `deeplink_${sessionData.deepLinkUserId}` : `deeplink_session_${cleanSessionId}`)
        : isClinicianSession ? `clinician_session_${cleanSessionId}` : `${sessionData.userId}__${cleanSessionId}`;
      const isPatientSession = !isDeepLinkSession && !isClinicianSession;

      // Main session document
      const sessionDoc = {
        _id: primaryId,
        sessionId: cleanSessionId,
        isActive: true,
        userId: isDeepLinkSession || isClinicianSession ? null : sessionData.userId,
        username: sessionData.username,
        displayName: sessionData.displayName,
        sessionType: isDeepLinkSession ? 'deep-link' : isClinicianSession ? 'clinician' : (sessionData.sessionType || 'authenticated'),
        lastActivity: nowIso,
        createdAt: sessionData.createdAt || nowIso,
        expiresAt: expiresAtIso,
        authenticatedAt: sessionData.authenticatedAt,
        storedData
      };

      if (isDeepLinkSession) {
        sessionDoc.isDeepLink = true;
        sessionDoc.deepLinkUserId = sessionData.deepLinkUserId || null;
        sessionDoc.deepLinkDisplayName = sessionData.deepLinkDisplayName || null;
        sessionDoc.deepLinkShareIds = this.ensureArray(sessionData.deepLinkShareIds);
        sessionDoc.deepLinkShareId = sessionData.deepLinkShareId || null;
        sessionDoc.deepLinkChatId = sessionData.deepLinkChatId || null;
        sessionDoc.deepLinkAuthenticatedAt = sessionData.deepLinkAuthenticatedAt || nowIso;
        sessionDoc.deepLinkExpiresAt = sessionData.deepLinkExpiresAt || expiresAtIso;
      }

      // A session saved before records were per browser is moved to its
      // own record; the old one under the account is removed if it is this
      // session's.
      if (isPatientSession) {
        const before = await this.cloudantClient.getDocument(this.dbName, `session_${cleanSessionId}`).catch(() => null);
        const old = this.pointerOf(before);
        if (old && old !== primaryId) {
          const oldDoc = await this.cloudantClient.getDocument(this.dbName, old).catch(() => null);
          if (oldDoc && oldDoc.sessionId === cleanSessionId) {
            await this.cloudantClient.deleteDocument(this.dbName, old).catch(() => {});
          }
        }
      }

      // Mapping document: sessionId -> the session's record. A patient's
      // carries their userId, so deleting an account's sessions finds it.
      const mappingDoc = {
        _id: `session_${cleanSessionId}`,
        primaryId,
        userId: isPatientSession ? sessionData.userId : primaryId,
        type: 'session_mapping'
      };

      // Save both documents
      await this.cloudantClient.saveDocument(this.dbName, sessionDoc);
      await this.cloudantClient.saveDocument(this.dbName, mappingDoc);
      
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }

  /**
   * Destroy session
   */
  async destroy(sessionId, callback) {
    try {
      const cleanSessionId = sessionId.trim();
      const mappingId = `session_${cleanSessionId}`;
      
      // Get mapping to find userId
      try {
        const mappingDoc = await this.cloudantClient.getDocument(this.dbName, mappingId);
        const pointer = this.pointerOf(mappingDoc);
        if (pointer) {
          // Delete this session's record, never another browser's
          try {
            const doc = await this.cloudantClient.getDocument(this.dbName, pointer);
            if (doc && (!doc.sessionId || doc.sessionId === cleanSessionId)) {
              await this.cloudantClient.deleteDocument(this.dbName, pointer);
            }
          } catch (error) {
            // Session doc might not exist, that's okay
          }
        }
      } catch (error) {
        // Mapping doesn't exist, that's okay
      }
      
      // Delete mapping document
      try {
        await this.cloudantClient.deleteDocument(this.dbName, mappingId);
      } catch (error) {
        // Mapping might not exist, that's okay
      }
      
      if (callback) callback(null);
    } catch (error) {
      // If document doesn't exist, that's okay for destroy operations
      if (callback) callback(null);
    }
  }

  /**
   * Touch session (update lastActivity)
   */
  async touch(sessionId, sessionData, callback) {
    try {
      const cleanSessionId = sessionId.trim();
      const mappingId = `session_${cleanSessionId}`;
      
      // Get mapping to find userId
      try {
        const mappingDoc = await this.cloudantClient.getDocument(this.dbName, mappingId);
        const pointer = this.pointerOf(mappingDoc);
        if (pointer) {
          const sessionDoc = await this.cloudantClient.getDocument(this.dbName, pointer);
          if (sessionDoc && (!sessionDoc.sessionId || sessionDoc.sessionId === cleanSessionId)) {
            sessionDoc.lastActivity = new Date().toISOString();
            if (sessionDoc.storedData) {
              sessionDoc.storedData.lastActivity = sessionDoc.lastActivity;
            }
            await this.cloudantClient.saveDocument(this.dbName, sessionDoc);
          }
        }
      } catch (error) {
        // Document doesn't exist, that's okay for touch operations
      }
      
      if (callback) callback(null);
    } catch (error) {
      if (callback) callback(error);
    }
  }

  /**
   * Get all sessions
   */
  async all(callback) {
    try {
      const query = {
        selector: {
          isActive: true,
          type: { $exists: false } // Exclude mapping documents
        }
      };
      
      const result = await this.cloudantClient.findDocuments(this.dbName, query);
      const sessions = {};
      
      result.docs.forEach(doc => {
        // Use sessionId from doc, fallback to _id if sessionId doesn't exist
        const sessionId = doc.sessionId || doc._id;
        sessions[sessionId] = {
          userId: doc.userId,
          username: doc.username,
          displayName: doc.displayName,
          sessionType: doc.sessionType,
          lastActivity: doc.lastActivity,
          createdAt: doc.createdAt,
          authenticatedAt: doc.authenticatedAt
        };
      });
      
      if (callback) callback(null, sessions);
    } catch (error) {
      if (callback) callback(error, null);
    }
  }

  /**
   * Get session count
   */
  async length(callback) {
    try {
      const query = {
        selector: {
          isActive: true,
          type: { $exists: false } // Exclude mapping documents
        }
      };
      
      const result = await this.cloudantClient.findDocuments(this.dbName, query);
      if (callback) callback(null, result.docs.length);
    } catch (error) {
      if (callback) callback(error, null);
    }
  }
}

