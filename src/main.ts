/**
 * User app Vue main entry point
 */

import { createApp } from 'vue';
import { Quasar, Dialog, Notify } from 'quasar';
import App from './App.vue';
import RequestPage from './components/RequestPage.vue';
import GroupRequestPage from './components/GroupRequestPage.vue';
import AskPage from './components/AskPage.vue';
import InvitePage from './components/InvitePage.vue';
import ClinicianPage from './components/ClinicianPage.vue';

// Quasar components and styles
import '@quasar/extras/material-icons/material-icons.css';
import 'quasar/src/css/index.sass';

// A patient's personal request link (/r/<asId>) and a group's request page
// (/g/<groupId>/request) open the requester's pages, never the patient app
// (group_requests.md §10.10). /ask is the full "Ask about MAIA" page.
// A patient's one-time invitation (/i/<token>) and the invited clinician's
// pages (/c, /c/<asId>) are the clinician's side (Blinded_Notary_Spec.md Steps 1–3).
const path = window.location.pathname;
const isRequestPage = /^\/r\/[0-9a-f]{32}\/?$/.test(path);
const isGroupRequestPage = /^\/g\/[^/]+\/request\/?$/.test(path);
const isAskPage = /^\/ask\/?$/.test(path);
const isInvitePage = /^\/i\/[A-Za-z0-9_-]{32}\/?$/.test(path);
const isClinicianPage = /^\/c(\/[0-9a-f]{32})?\/?$/.test(path);
const app = createApp(isRequestPage ? RequestPage : isGroupRequestPage ? GroupRequestPage : isAskPage ? AskPage
  : isInvitePage ? InvitePage : isClinicianPage ? ClinicianPage : App);

app.use(Quasar, {
  plugins: {
    Dialog,
    Notify
  },
  config: {
    // Toasts linger long enough to read (default was 5s) and every one
    // carries an X so nobody has to wait a notification out.
    notify: {
      timeout: 10000,
      actions: [{ icon: 'close', color: 'white', round: true, dense: true }]
    }
  }
});

// Defer mount until page is fully loaded to avoid "Layout was forced before the page was fully loaded"
// and reduce flash of unstyled content (FOUC), especially in Firefox
function mountApp() {
  app.mount('#app');
}
if (document.readyState === 'complete') {
  mountApp();
} else {
  window.addEventListener('load', mountApp);
}

