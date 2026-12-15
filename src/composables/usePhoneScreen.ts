/**
 * The patient's phone screen and the full MAIA on a phone (App.vue, PatientPhone.vue): whether this tab chose the full MAIA, and the way back, shared with the Workbook's rail.
 *
 * The choice lasts for this tab (sessionStorage), across reloads, until the
 * patient goes back to the phone screen or signs in again.
 */
import { reactive } from 'vue';

const FULL_APP_KEY = 'maia_full_app';
const chosen = () => { try { return sessionStorage.getItem(FULL_APP_KEY) === '1'; } catch { return false; } };

const state = reactive({
  /** This tab chose the full MAIA over the phone screen. */
  fullAppChosen: chosen(),
  /** The phone screen is there to go back to (App.vue sets this). */
  canReturn: false
});

export function usePhoneScreen() {
  const chooseFullApp = () => {
    try { sessionStorage.setItem(FULL_APP_KEY, '1'); } catch { /* this page only, then */ }
    state.fullAppChosen = true;
  };
  const backToPhone = () => {
    try { sessionStorage.removeItem(FULL_APP_KEY); } catch { /* ignore */ }
    state.fullAppChosen = false;
  };
  return { state, chooseFullApp, backToPhone };
}
