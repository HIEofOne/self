/**
 * A guest saving their MAIA clinician passkey on this site (decision D13: someone who joined in person, or was let in, saves one later), used by their phone and before they sign out (Phone_First_Setup.md §6.10).
 */
import { startRegistration } from '@simplewebauthn/browser';

/** Saves a passkey for the clinician signed in here; throws an Error whose message can be shown. */
export async function saveClinicianPasskey(): Promise<void> {
  try {
    const o = await fetch('/gnap/clinician/passkey/register-options', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const od = await o.json().catch(() => ({}));
    if (!o.ok) throw new Error();
    const response = await startRegistration({ optionsJSON: od.options });
    const v = await fetch('/gnap/clinician/passkey/register-verify', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challengeId: od.challengeId, response })
    });
    if (!v.ok) throw new Error();
  } catch (e) {
    const n = (e as { name?: string })?.name;
    throw new Error(n === 'NotAllowedError' || n === 'AbortError' ? 'The passkey was cancelled.' : "The passkey couldn't be saved. Try again.");
  }
}
