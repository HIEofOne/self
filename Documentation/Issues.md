# MAIA issues: found, not fixed yet

Things we have seen while building the digital twin and decided not to fix yet. Each one says what we saw, why it matters, and when it should be decided. When one is fixed or dropped, it moves to the end with the date.

Started 2026-12-11 in the patient's own folder; moved here 2026-12-22, with private details (real MAIA IDs, the names used in testing, values from the patient's own records) replaced with ####. This file is public: keep such details out of it.

The stages: 1 request vocabulary (done), 2 typed questions and the patient's options, 3 invitation and the physician's passkey, 4 the two-phone encounter, 5 speech, 6 UCAN and a separate resource server, 7 the Notary.

## From testing with #### (2026-12-11)

**1. A rule for questions and a rule for reading are confusing.** (####, 2026-12-11)
- Seen: with a rule that allows only questions, one question returned the whole Conditions list (test 3), while a request for the same records waited for the patient (test 4).
- Why it matters: the patient is asked to choose between two rules that release the same content.
- Status: changed in the stage 2 update (built 2026-12-11, not yet merged). The patient's screens now offer one kind of rule, sharing, which covers questions too. A questions-only rule can no longer be made in the app, but it still exists in the code and the specification.
- Left over: #### still has the questions-only rule made in test 3. It can be deleted in Sharing Policies.
- Decide: whether to remove the questions-only rule from the specification as well.

**2. A lab result with no test name.**
- Seen: the entry for #### has a result of #### with nothing in front of it (tests 1 and 2).
- Why it matters: a clinician cannot use a number without its name, and the twin repeats what the list says.
- Likely cause: the name was lost when the Apple Health file was read into the lists. To confirm: Workbook, Lists, Lab Results, ####.
- Decide: with the first Lists improvement.

**3. A date range hides standing conditions.**
- Seen: "Conditions since 2025-10-01" returned none, though #### are on record (test 2).
- Why it matters: a clinician who asks about a recent period would wrongly conclude there are no conditions.
- Proposal: a date range does not filter Conditions, as it already does not filter an undated allergy list.
- Decide: stage 2.

**4. The requester waits too long after the patient decides.**
- Seen: the requester's software checks back after 60, 120, 240 and then 480 seconds. In test 1 the answer was ready 63 s before it was collected. In test 5 the wait after the click was about 6 minutes.
- Why it matters: in an encounter the answer has to appear within a second or two of the patient's tap.
- Status: the patient's Requests tab now refreshes every 4 seconds while it is in view. The requester's side now checks back every 5 seconds for two minutes, every 15 seconds for three more, then at growing intervals (built 2026-12-11, not yet merged). In a local run the answer reached the clinician's page within 9 seconds of the patient's tap, most of it the model writing the answer.
- Left over: it is still checking back, not a push. Within "a second or two" needs a live connection to both phones.
- Decide: stage 4 for the encounter.

**5. MAIA's own request log does not say what was asked or what was answered.**
- Seen: in `Requests/Request Log.html` every new request reads "categories". The question, the categories and the period are missing, and the response is never kept.
- Why it matters: the patient cannot review what their twin said in their name. (Specification, open issue 13.)
- For now: `Testing/Test Log.md` in the patient's own folder keeps the full record for test requests.
- Status: the wording is fixed in the stage 2 update. The log will name the categories, the period and the question, and say when only part was shared. The response is still not kept.
- Decide: keeping the response needs a design (sealed to the patient's key, like documents others add).

**6. Visits and screenings are listed as conditions.**
- Seen: "####" and "####" came back as conditions (test 3).
- Why it matters: the twin reports them as medical conditions. This is how the Apple Health file lists them.
- Decide: with Lists improvements.

**7. All of a day's lab results are one entry.**
- Seen: "Lab Results (####)" means #### days, not #### results. A long note on a result is split into pieces.
- Why it matters: counts mislead, and one result cannot be cited or shared by itself.
- Decide: with Lists improvements.

**8. An "always" rule made from an unverified request applies to anyone.**
- Seen: the rule made in test 3 reads "Anyone (no identity check) may get answers…". Anyone with the request link is covered while sharing is on.
- Why it matters: the patient meant "this clinician", and there is no lasting identity for a requester until the invitation exists.
- For now: turn sharing off, or delete the rule, when testing ends.
- Decide: stage 3.

**23. Each refresh of the Requests tab reads the whole request database.**
- Seen: in the code. With the new 4-second refresh this happens for every open tab.
- Why it matters: fine for testing, too slow with many patients.
- Decide: before the new version replaces agropper/self.

**24. Drafting a request is open to anyone who has the link.** (Specification, open issue 18.)
- Seen: in the design. Turning typed words into a request costs a model call, and the page asks for no sign-in before it. It is limited to 60 drafts per 10 minutes from one place.
- Why it matters: cost, and a stranger can use the patient's host as a free model call (the reply is only a request, never an answer about the patient).
- Decide: stage 3, when clinicians sign in.

**25. The drafted question is the model's rewording, and the patient never sees the original words.** (Specification, open issue 19.)
- Seen: "what was her last TSH" becomes "What was the patient's most recent TSH result?". The clinician reads it before sending and can edit it.
- Why it matters: in an encounter the clinician may confirm without reading, and a rewording can shift the meaning.
- Decide: stage 4 or 5. Proposed: keep the original words with the request in both logs.

**26. The drafter does not know what the patient has.** (Specification, open issue 20.)
- Seen: "any allergies?" drafts a request for Current Medications and Allergies, the verified document. A patient without one gets a waiting request, not an answer from the Allergies list.
- Why it matters: the clinician waits for something a different category could have answered at once.
- Decide: stage 3. Telling the drafter what exists would tell every requester the same.

**27. Mobile Preview can show an answer only while MAIA still holds it.**
- Seen: the physician's phone in the preview shows the answer for the hour MAIA holds it for the requester, and not after a server restart. After that it says the answer was shown.
- Why it matters: the patient cannot look back at what was said for them. Same root as issue 5.
- Decide: with issue 5.

**28. A new requester on the request page is sent to an email check first.**
- Seen: the first typed question from a browser goes through the email check page. A returning browser skips it.
- Why it matters: it is one more step for the physician in the first demonstration.
- Decide: stage 3. The invitation and passkey replace this step for invited clinicians.

**29. The low-cost model is too slow to draft requests.**
- Seen: 4 to 10 seconds per draft, against under a second for the default model. The default model also sometimes reasoned aloud and ran out of room; asking it for JSON output fixed that.
- Why it matters: speech will need drafts in well under a second, many per minute.
- Status: drafting now uses the default model first. Decide the model for speech in stage 5.

**30. The physician in the Mobile Preview is unverified.** (Mobile Preview rework, 2026-12-11)
- Seen: requests typed on the preview's physician phone go to the patient's real request endpoint without the email check, so the patient sees "Email not verified" and a rule for "anyone (no identity check)" is the one offered. A browser that verified on the request page before asks under that name instead.
- Why it matters: the demonstration shows the weakest kind of requester, and its suggested rules are the broadest.
- Decide: stage 3. An invited clinician with a passkey replaces this.

**31. A reply in the patient's own words is checked against nothing.**
- Seen: a typed reply answers a waiting request, and the physician gets the words marked "in their own words, nothing from the records". Nothing compares them with the records. (Specification, open issue 21.)
- Why it matters: in an encounter the physician may treat it like record data.
- Decide: before a clinical demonstration.

**32. The patient's replies are stored in the clear on the host.** Kept with the request until it is removed, as the question and message are, and written to the folder's request log. Not sealed to the folder key. (Specification, open issue 22.) Decide: with issue 5.

**33. A reply on a waiting request answers it with words only.** Typing in the patient's box on a waiting request shares nothing from the records, even if the patient meant to share and add a note. The Send sheet says so before sending. To share and add words, the patient taps Share first and then replies. Decide: stage 4, when the encounter view is designed.

**34. Only one phone pair is shown, and the physician's phone shows every request.** The preview's physician phone shows all requests to this patient, including ones from other requesters, as one physician. Fine for the demonstration; a real physician's phone shows only their own. Decide: stage 4.

**39. A conversation is a label the physician's software chooses.** It only groups requests on the patient's phone and grants nothing. Software that reused another's label would land on the same page. (Specification, open issue 25.) Decide: stage 3, by tying it to the invited clinician's key.

**40. Each message from the physician is a request.** Messages count against 30 requests per address in 10 minutes and 50 waiting requests per patient; a long encounter could reach them. (Specification, open issue 26.) Decide: stage 4.

**41. The real request page learns of the patient's later words only by reading again.** The preview's physician phone is drawn from the server, so it sees every entry. The request page and the reference client read once, so words or twin answers that come after are not fetched. (Specification, open issue 27.) Decide: stage 4.

**42. Page links open the patient's own file.** In the preview both phones run in the patient's browser, so "p. 12" on the physician's phone opens the patient's PDF. A real physician cannot open it. The file is the one the Lists were made from. (Specification, open issue 28.) Decide: stage 4, whether MAIA sends the page itself.

**43. The Requests tab treats a message like a request for records.** A message from the physician shows "Share once" and "Always share a notification with anyone", and the tab doesn't show the patient's words or questions to the twin, only that they replied. #### set the Requests tab aside on 2026-12-12. Decide: when the tab is revisited.

**44. The patient can start a conversation only with a physician who can still read.** Words in a conversation the patient starts with + travel on that physician's newest request from the last hour. With none, the box is off and says why. Decide: stage 3, when an invited physician has standing that lasts.

**48. "Ask anything" draws on the whole record, without limit.** Under that rule each answer may use anything the patient's private AI finds, sensitive records included, with names replaced only as well as the privacy filter finds them, and there is no cap on questions. (Specification, open issue 30.) Decide: before a clinical demonstration.

**49. The twin's private answers are kept on the host in the clear.** The patient's questions to their twin and its answers are stored on the patient's own copy of the request, as chat history is, whether shared or kept private. (Specification, open issue 31.) Decide: with issue 32, whether to seal them to the folder key.

**50. A private answer can mention the patient's rules or requests.** The twin gets the same context as the private chat, which includes the patient's sharing rules and waiting requests. For a question during a visit it is told to leave them out unless asked, and the patient reads the answer before sharing. (Specification, open issue 32.) Decide: after testing with ####, whether to take them out of the context for visit questions.

**51. The twin's answer to the patient can't be tried locally.** A local server has no private AI, so the patient's question gets "Your private AI isn't set up yet". The share and keep steps, and the "ask anything" rule, were tried locally with a made-up answer put in by hand; the real answer needs test.agropper.xyz. Decide: test there after the merge.

**53. An unused invitation link is kept on the host.** (Invitations, 2026-12-12) So that you can copy an unused link again, MAIA keeps it until it's accepted or withdrawn; anyone who could read the host's database meanwhile could use it. (Specification, open issue 33.) Decide: whether to show the link only once, when it's made.

**54. A clinician's passkey and a patient's passkey are both for this site.** The browser's passkey picker may offer the wrong kind on either sign-in page; each sign-in refuses the other kind, but someone who is both (as in a demonstration on one computer) may pick wrong. (Specification, open issue 34.) Decide: with the Notary.

**55. The clinician signs in again every day, and shares the browser's session with a patient.** Their phone keeps its standing, but their page asks for the passkey after 24 hours. On a browser where you're also signed in as the patient, signing out as the patient signs the clinician out too. (Specification, open issue 35.) Decide: after a first demonstration on two real phones.

**56. The name a clinician gives isn't checked.** You see the name typed when the link was accepted beside the name you invited; a forwarded link is accepted under whatever name its holder types. (Specification, open issue 36.) Decide: with the Notary.

**57. The rule added when an invitation is accepted isn't in the rules PDF in your folder yet.** The server adds it (you ticked it), but the Sharing Policies PDF in your folder is written by your app, and is updated only the next time your app saves the rules. (Specification, open issue 37.) Decide: whether the app should rewrite the PDF when it notices a new rule.

**58. Identified answers to an invited physician aren't sealed to their phone.** They travel under TLS and a token bound to the phone's key, like every other answer, but aren't encrypted to that key. (Specification, open issue 38.) Decide: before identified answers leave MAIA for real patients.

**59. One browser playing both roles shares the physician's device.** In a local run, the patient's Mobile Preview and the invited physician's page were in the same browser, so after the physician accepted, the preview's physician phone also asked as the invited physician; after a withdrawal it starts over as an unverified requester. On two real phones this doesn't arise. Decide: whether the preview's physician phone should keep its own key apart from a real invitation's.

**66. A phone can miss a pushed change if the host runs more than one copy of the server.** (Two-phone encounter, 2026-12-13) The server tells the phones from the copy that saved the change. test.agropper.xyz runs one copy today; with more, a phone on another copy would see the change at its next regular check, up to 15 seconds later. (Specification, open issue 39.)

**67. Pushed changes haven't been tried through DigitalOcean yet.** In the local run every change reached the other phone in about 0.3 seconds. Whether DigitalOcean's proxies keep the stream open without holding it back has to be checked on test.agropper.xyz with real phones; if they don't, the phones fall back to checking every few seconds. (Specification, open issue 40.)

**71. On an iPhone, Sign in with Passkey doesn't list passkeys kept in Google Password Manager.** Seen 2026-12-13 with #### in Chrome on the iPhone, after turning Chrome on under Settings → General → AutoFill & Passwords. Sign in with Passkey asks for any passkey for this site without naming one, and the iPhone's sheet showed only Apple Passwords. Use my MAIA ID names the passkey, and then Chrome was offered. The phone never remembers the MAIA ID, so this is typed at every sign-in. Proposed fix: remember the MAIA ID on the device after a sign-in, and name its passkey next time. Stage: now (phone sign-in). **Fixed 2026-12-14 (phase A of phone-first setup, built, not yet merged):** after a sign-in the device remembers the MAIA ID, and the new phone welcome's *Sign in* says "Sign in as <MAIA ID>" and names that passkey. On a new device, typing the email and its code finds the MAIA and signs in with its passkey.

**72. Listening hasn't met a real speech service or a real phone.** Step 5 (2026-12-13) was tried locally only, with Chrome's fake microphone and a stand-in for AssemblyAI's stream. Needs an AssemblyAI account and its API key (`ASSEMBLYAI_API_KEY`, set locally and on the test app), then a visit on two iPhones: the microphone prompt, the audio path in Safari, the screen staying on, and how well voices are told apart.

**73. Every question the physician asks the patient becomes a suggestion.** In the local run, "Any chest pain?" (asked of the patient, not of MAIA) was drafted as "an answer from Conditions". Ignored suggestions send nothing, but a real visit may show one under most of the physician's questions. Decide whether to draft only when the words sound like a records question, or to show suggestions folded away.

**74. A follow-up is drafted alone.** "And her potassium?" means something only after "What was her last A1c?"; the drafter sees one statement at a time (spec open issue 43).

**75. Naming after the visit is one statement at a time.** If nobody names the voices while a phone listens, the names are forgotten when listening stops, and afterwards each statement gets its own Who said this? buttons. A long visit would show many.

**76. Handing over listening takes up to 20 seconds to reach the first phone.** When the other phone takes over, the first keeps streaming until its next check-in (every 20 s; 7 s in the local run), so both phones send audio for that time, and both are billed.

**77. Listening stops when the screen locks or the browser goes to the background** (spec open issue 46). The page keeps the screen on while listening where the browser allows it.

## Choices Claude made that are not yet confirmed

**35. The preview's physician sends on a second tap.** The first tap drafts; the drafted question (or, for records, the typed words as a message) is shown in the box with what MAIA will ask for, and the second tap sends. Matches the request page. Decide with "sent automatically or on the clinician's tap" below.

**45. Each page is one conversation, and a phone follows a new one only from its newest page.** A conversation is what one physician's software labels as one (or one request without a label), plus what the patient sent into it. A phone on its newest page moves to a conversation that just started; otherwise it shows a "New conversation" button. Decide: stage 4.

**9. Someone who was not invited never gets real names, even if a rule says unfiltered.** ####'s instruction was "pseudonymized by default" for other requesters. Decide: stage 3, with the invitation.

**10. "Made-up names" replaces people's names only.** Dates, places, organizations and values are unchanged, so it is not de-identified. (Specification, open issue 15.) Decide: before any research or public-health use.

**11. A question is answered at most three times, and answers are free to the requester.** Each answer is a model call the patient's host pays for. (Specification, open issue 14.) Decide: with deposits.

**12. An answer written by AI can be wrong, and a requester who may only ask cannot check it.** The answer cites its entries and says an AI wrote it. (Specification, open issue 16.) Decide: before a clinical demonstration.

**68. On a phone, signing in opens the encounter screen once there is a Patient Summary.** It is decided by what the browser can do (a phone browser can't pick a folder), so a tablet does the same. The grid button at the top left opens the full MAIA for that browser tab only; a new tab opens the encounter screen again. On a computer it is at /m. (Specification, open issue 41.)

**69. The setup checklist doesn't appear over the encounter screen.** A patient with a Patient Summary has finished setup on their computer; the checklist still appears in the full MAIA (the grid button).

## Not built yet, by plan

**13. Real names for an invited clinician.** Built and unit-tested, cannot be reached until stage 3.

**14. A request to a whole group cannot name categories.** (Specification, open issue 17.)

**15. Only the Apple Health lists are served.** Other documents are not indexed into categories. (####, 2026-12-11: decide later whether to extend Lists.)

## Decisions still open

- Whether a request drafted from the clinician's words is sent automatically or on the clinician's tap.
- Whether audio may leave DigitalOcean for speech-to-text, and which service.
- The details of the physician's passkey on the host (proposed, not yet confirmed).

## Carried over from the setup review (2026-12-11)

**17.** ####

**18.** ####

**19.** ####

**20. About twenty local branches hold commits that are on no pull request.** To review before deleting.

**21.** ####

## Fixed or dropped

**63. A lapsed sign-in looked like a broken invitation.** Fixed 2026-12-13 (built, not yet merged): sign-ins last a day; after that the Mobile Preview said only "The invitation couldn't be made" and quietly stopped refreshing. Both phones now say the sign-in has ended, with Reload (or Sign in on the physician's phone).

**64. The invite sheet stayed open after the physician accepted, hiding their first message.** Fixed 2026-12-13 (built, not yet merged): it closes when the link is accepted, says "… accepted your invitation", and the patient's phone turns to the physician's first conversation when it arrives.

**65. A cited page ("p. 2") did nothing on the physician's iPhone.** Fixed 2026-12-13 (built, not yet merged): on an invited physician's own phone, a page cited to them with real names opens as that one page of the source file.

**60. A clinician without a patient account couldn't stay signed in.** Fixed 2026-12-12 (built, not yet merged; found in the local run): the server's session store saved only sessions that belong to a patient, so a physician's passkey sign-in on their own phone would have been forgotten at once. It now keeps a clinician's session per browser.

**61. After a withdrawal, the physician's next send would have gone out as a stranger.** Fixed 2026-12-12 (built, not yet merged; found in the local run): their phone now says the invitation was withdrawn and sends nothing.

**62. A suggested rule read "Anyone with verified-by-me identity or stronger".** Fixed 2026-12-12 (built, not yet merged): it now reads "Anyone I invited may receive my Lab Results…".

**47. A rule could name one physician only by their device's key.** Fixed 2026-12-12 (built, not yet merged): a rule can now name the person you invited (vocabulary v6), on any phone or computer they add by signing in with their passkey. A physician you didn't invite is still known by their device's key.

**22. The Requests tab does not say which rule answered a request.** Fixed 2026-12-11 (built, not yet merged): a request a rule answered now shows "Decided by your rule", with the rule as a sentence. Requests answered before the fix show only that a rule decided. The requester is still never told.

**16. A page where the clinician types the question.** Built 2026-12-11 (not yet merged): on the request page the clinician types what they want to know, MAIA drafts the request, they read it and send it. See issues 24 to 28 for what this leaves open.

**36. Each request is one page.** Replaced 2026-12-12 (built, not yet merged): each page is now a conversation (issue 45), and + starts a new one.

**46. A missing PDF froze the viewer.** Fixed 2026-12-12 (built, not yet merged): the server's PDF route never answered when a file was not found, so a page link to a moved file spun for ever. It now answers "not found". Found while testing page links locally.

**37. The twin's answer to the patient's own question was held for an hour only.** Fixed 2026-12-12 (built, not yet merged): the patient now asks privately, and an answer they share is kept with the request like their own words.

**38. Asking the twin in front of the physician was the patient's consent.** Fixed 2026-12-12 (built, not yet merged): the question goes privately to the patient's own AI with their whole record, as in their chat; only after reading the answer does the patient choose Share or Keep private.

**52. A failed answer looked like one already delivered.** Fixed 2026-12-12 (built, not yet merged): when the model failed to write an answer, both phones said it had been shown and not kept. They now say it couldn't be written, and the physician's next read tries again. Found in the local run.

**70. Signing in on the phone signed you out on the computer.** Fixed 2026-12-13 (built, not yet merged): a patient can now be signed in on several devices at once, and signing out on one leaves the others signed in. Each sign-in still lasts a day.

**78. The + was dimmed after the physician's hour to read had passed.** Fixed 2026-12-13 (merged in PR 383, v2.0.23). Seen on the iPhone: on a conversation with an invited physician that was answered over an hour earlier, the + and the entry box said there was nobody to send to. That hour is how long a token lasts, but an invited physician reads with their own sign-in, so the patient can now write to them, and start a new conversation with them, for as long as the invitation stands. Anyone not invited still has only the hour.

**79. The iPhone never asked for the microphone.** Fixed 2026-12-13 (merged in PR 383, v2.0.23). Every iPhone browser (WebKit, Chrome included) asks for the microphone only within the tap itself, and MAIA asked its server for a session first, so by the time it asked for the microphone the tap had passed and WebKit refused without asking. The microphone and audio now open at the tap, before anything else. If it is still refused, the message names the app to allow in the iPhone's Settings (for example Settings → Apps → Chrome → Microphone) and the browser's error name. Not yet tried on the iPhone: if it was refused once, the iPhone may keep refusing until the browser is closed completely and opened again.
  Tried on the iPhone after v2.0.23: Chrome still refused at once (NotAllowedError), because iOS had Chrome's own microphone access off; no web page can ask again once it is off, only Settings can turn it back on. Safari asked and listened.

**80. A question the patient said aloud went nowhere.** Fixed 2026-12-13 (built, not yet merged). Seen on the iPhone in Safari: "What is my TSH?" said aloud was written down as the patient's, but only the physician's spoken questions could become requests, so the patient had to type the question to ask the twin. Now a question the patient says gets an **Ask your MAIA twin** button under it on their own phone: one tap asks the twin privately, as typing it would, and the answer appears right under the question with Share or Keep private. The physician's phone never shows the button. After sharing, the physician's phone shows the question again with the answer, as for a typed question.

**81. Asking the twin for the summary got a rewritten summary.** Fixed 2026-12-13 (built, not yet merged). Seen in the Mobile Preview: "Show me the patient summary" went to the private AI, which wrote a new summary without its page citations ("(ref ####)" in it was a lab reference range, not a link), and it was shared with the physician. Now the patient's words are drafted first, as the physician's are: asking for records returns the records themselves from the files (the verified summary as it is, with its page links on the phones), and only a real question goes to the private AI. Every AI-written answer is marked "written by AI", also on the physician's side after sharing. Spec v0.17, §3.2.4.

**82. "May ask anything" now also lets them read, for rules made from now on.** Built 2026-12-13, not yet merged. A rule letting an invited physician ask anything, made before this change, still covers only questions: if they ask for the records themselves, it waits for you. Re-inviting them, or saving the rule again from a waiting request's options, makes it cover reads too. Spec open issue 50.

**83. The drafter decides whether the patient wants records or an answer.** Open. "Show me…" and "list…" get records; most other questions get an AI answer. If it guesses wrong, a question returns records or a request for records gets an AI answer, labelled as such. Spec open issue 48.

**84. An invited physician's request for the summary waits if there is no privacy-filtered summary.** Open, older than v0.17. Found in a local run: MAIA checks whether the summary is "on file" using the privacy-filtered version, even for someone who gets real names. A patient who verified their summary but has no privacy-filtered version yet sees the request wait for them. #### has one, so this doesn't show there.

**85. Signing in with a passkey alone, from a signed-out browser, could never finish.** Fixed 2026-12-14 (phase A, not yet merged). Found in a local run: the sign-in's challenge was kept in a session the server never stores before sign-in, so the second step answered "Start the passkey sign-in again". It now waits under a token the page sends back. This was likely part of what you saw with Sign in with Passkey on the iPhone, alongside issue 71.

**86. After Set passkey on a phone, the full MAIA's setup list opens.** Open until phase B. It says to choose the folder in Chrome on a computer. Phase B replaces it with the phone's own steps: get the Apple Health export, upload it, watch setup, verify the summary.

**87. A computer choosing a folder can replace a folder key made on the phone.** Open (phase F). If the computer's sign-in gave the passkey's secret, the folder takes the phone's key from the passkey copy. If it didn't, as over the cross-device QR, it makes a new key, as for any lost key today, and the phone's key stops working for new documents. Design open issue 9.

**88. No limits yet on codes or new accounts per network address.** Open. Each new MAIA starts a private AI. Today a code can be re-sent every 30 seconds per address, as on the old welcome page. Design open issue 6.

**89. Where the new setup starts.** Decided 2026-12-14 (D5), in 2.1.0: the welcome page stays the landing page on computers and phones, with a prominent **Get Started** under its title that opens the new setup. On a computer the folder setup is folded under "Or set up with a folder on this computer", and its button now reads SET UP WITH A FOLDER. A computer that already knows a MAIA folder shows that MAIA's sign-in instead of Get Started.

**90. The phone's "Open your MAIA" sign-in on the welcome page didn't use the remembered MAIA ID.** Fixed 2026-12-14, in 2.1.0. Its button now reads "Sign in as ####" on a phone that signed in before, and names that passkey, as Get Started → Sign in does. If no passkey is chosen, the next tap asks for any passkey.

**91. After a deploy, a browser that had MAIA open before kept the old page.** Fixed 2026-12-14, in 2.1.1. Seen on the iPhone after 2.1.0: the old "Open your MAIA" screen with no Get Started, and the "new version available" banner's Reload brought the same page back. Every DigitalOcean build dates its files 1980, and the edge drops the other check (ETag), so the server answered "not modified" to a browser asking about its saved copy of the page, deploy after deploy. Pages, workers and PDFs whose names don't change now carry the server's start time, so a deploy always looks changed. Until the fix deploys, test.agropper.xyz/start, an address the phone hasn't saved, opens the new setup directly.

**92. On a phone that knows a MAIA, the welcome page hid Get Started.** Fixed 2026-12-14, in 2.1.1. A computer shows a known MAIA's card in place of Get Started; a phone shows no cards, so it showed neither. A phone that once opened the full MAIA keeps a local copy that counts as knowing it. The phone now always shows Get Started.

**93. After Set passkey, a phone opened the full MAIA's setup list, which needs a computer's folder.** Seen 2026-12-14 on the iPhone after phase A; only Sign out worked. Fixed 2026-12-15 (phase B), in 2.1.2: a phone opens "Get your health records", then the upload, the setup progress and the Patient Summary with Verify. A MAIA set up from a phone no longer needs a folder to finish setup.

**94. The phone's setup chain stops if the server restarts.** Open, phase B. It picks up at the next progress check (S6 open, or the next time a phone opens this MAIA); in between, a MAIA left alone waits.

**95. The summary screen on the phone shows page citations as plain text** ([File 1 p.1]); the full MAIA links them. Open, phase B. Seen 2026-12-15 on the iPhone (####). The patient's encounter screen already opens cited pages in its PDF viewer; S7 can do the same. Fixed 2026-12-15, not yet merged: S7 shows "(p. 12)", which opens that page.

**96. Only one file from the phone.** A second export, or other records, are added in the full MAIA for now. Open, phase B.

**97. On the phone, the Lists step first said "Not an Apple Health export, so no Lists", then finished.** Seen 2026-12-15 on the iPhone (####, 2.1.2). The phone's upload registers the file without the Apple Health flag; the desktop sets it in the browser before registering. The Lists build then checks the file's text for the Apple Health disclaimer after its page-footer cleanup has removed it, so it finished with no Lists (00:10:53). Two seconds later the draft step's own builder, which checks the uncleaned text, recognized it and built the Lists. Fixed 2026-12-15, not yet merged: the build checks for the disclaimer before its cleanup (all paths), and the phone flags the file at upload. My phase B report wrongly blamed my made-up sample for this.

**98. A computer that knows other MAIAs offers no way to sign in to a new one.** Seen 2026-12-15 on the Mac: the landing page shows the known cards (Continue) and "Start another MAIA on this computer", but no Get Started and no "Sign in with a passkey" (shown only when the browser knows no MAIA). Until fixed, test.agropper.xyz/start on the Mac: the email and its code open that MAIA's passkey sign-in. Fixed 2026-12-15, not yet merged: Get Started stays, and "Sign in to another MAIA" sits next to "Start another MAIA on this computer".

**99. The Patient Summary can't be changed on the phone.** By design in phase B: S7 has only Verify, and "Something's wrong" points to the full MAIA. Phase G (Phone_First_Setup.md) revises the draft from "What's wrong?".

**100. After setup, the phone has no conversation with the patient's own MAIA.** Seen 2026-12-15: "No conversations yet", the entry box says "Nobody to send to here", + is dimmed. Conversations exist only with a physician; asking the twin happens inside one. Only the full MAIA (grid icon) has the patient's private chat. **Fixed in 2.1.4 (PR 391, merged 2026-12-15):** *My MAIA* is now the first page of the patient's phone, and **Verify** opens it (Phone_First_Setup.md §6.9, phase B2; spec v0.18). Asking for records returns the records; a question goes to the private AI, marked "written by AI". **+** starts a new topic; one exchange or all of it can be deleted. Checked locally with a made-up patient (no private AI, so its answer was stood in); not yet on an iPhone.


**101. On the encounter screen, a citation of a second file links to the first file's page.** Seen in code 2026-12-15, not on a phone. "[File 2 p.3]" stays as written, but its "p.3" becomes a link that opens page 3 of File 1. Only a MAIA with several record files is affected (one set up on a phone has one). The summary screen (S7) links only File 1's citations. Open.


**102. Signing in on the iPhone opened the full MAIA, not the phone screen.** Seen 2026-12-15 on 2.1.4 as ####, in Safari. The phone screen's grid button (*Full MAIA*) had been tapped earlier in that tab; the choice was kept for the tab (`sessionStorage maia_full_app`) through sign-out and sign-in, and nothing in the full MAIA led back except opening `/m`. **Fixed in 2.1.5 (PR 392):** a sign-in opens the phone screen again, and the full MAIA's Workbook shows **Phone screen** above Sign out on a phone (Phone_First_Setup.md v0.9). Checked locally on a simulated phone; not yet on an iPhone. 

**103. The first passkey sign-in on the iPhone failed; the second worked.** Seen 2026-12-15 on 2.1.4 as ####. The server recorded only the success (01:16 UTC) and no failure, so the first attempt ended in the browser before reaching the server. Most likely cause found in the code: a page left open more than four minutes (across the deploy, or with the phone locked) fetched new sign-in options inside the tap, and Safari opens the passkey sheet only straight from a tap; the error then fetched fresh options, so the next tap worked. A dismissed sheet looks the same, and the server can't tell them apart. **Fixed in 2.1.5 (PR 392):** the tap never waits: a named MAIA's options are used however old, and options for any passkey are refreshed in the background. Not reproduced on an iPhone.

**104. Discovery at the QR code's address answered nothing.** Found 2026-12-15 in the local run of phase C: the app's CORS layer answered every `OPTIONS` outside `/gnap/` with an empty 204, so `OPTIONS /r/<asId>` never reached the discovery route. The backend tests didn't catch it (their app has no CORS layer). **Fixed in 2.1.6 (PR 393):** that layer lets `OPTIONS /r/<asId>` through.

**105. A doctor let in sees "names replaced with made-up ones" on their first answer if they picked it from the menu.** Seen 2026-12-15 in the local run: the request page's menu items (Patient Summary; medications and allergies) are version 1 requests, answered only from the privacy-filtered copy, whoever asks, so *Let them in* answers them with made-up names although S10 says "real names". What the doctor types is drafted into a version 2 request and answered with real names. Not fixed: decide whether letting someone in should answer their v1 request with real names (Phone_First_Setup.md open issue 16, spec open issue 54).

**106. A doctor let in has no passkey yet.** By design (phase D, which would give them one, is set aside as of 2026-12-15): only the browser they asked from opens their conversation; clearing it, or another phone, loses the way in. The patient withdraws and lets them in again. Each *Let them in* makes a new clinician, even for an email already known. Not fixed (Phone_First_Setup.md open issue 14, spec open issue 52).

**107. Keeping the QR code in Apple Wallet: to check on an iPhone.** Decided 2026-12-15: MAIA makes no Wallet card of its own (phase E set aside); iOS 27's Wallet makes a pass from a photo of a code. The QR card now has **Save image** and, on an iPhone, the line "To keep it in Wallet: tap Save image, then open it in Photos, swipe up and tap Add Pass to Wallet." Checked locally: the saved image scans as the request page. Not yet checked on an iPhone: that the Wallet pass shows a QR code that still opens the request page, and what an iPhone without Apple Intelligence offers (Phone_First_Setup.md open issue 17). Asked 2026-12-15: no unlabelled codes. The card and the saved image now carry the patient's name, as the Patient Summary gives it ("MAIA" until it names them), and their MAIA ID; the one-time link's view names nobody. Checked locally: the saved image shows both lines and still scans as the request page. Not yet merged.

**108. The QR card said "Your QR code couldn't be made" on its first opening.** Seen 2026-12-15 in a local run, right after Verify on a new MAIA: two parts of the phone ask the server for the request address at the same moment; both found none and made the same one, and the second to save it failed. Came in with phase C (2.1.6). Fixed: the second request now accepts the address the first just made for the same patient; a backend test replays the race (it fails without the fix). Three local runs after the fix opened the card every time. Not yet merged.

**109. The doctor's email code was refused: "Could not verify. Try again."** Seen 2026-12-15 on test.agropper.xyz (2.1.7). The doctor's request from the QR code was made at 19:20:32 UTC; the patient's phone answered it at 19:21:14 (decided by the patient, not a rule), before the doctor entered their code. Email verification only works while a request is waiting, so the server refused it, and the page's generic message invites a retry that can never work. Not yet fixed: proposed that verifying still records the email after the patient has answered (the answer stays as decided) and takes the doctor back to their request; a declined or expired request says so plainly. To test Let them in meanwhile: verify the email before acting on the patient's phone. Planned in phase C2b (Phone_First_Setup.md v0.12, §6.10): the visitor verifies before anything is sent, and an older request can still verify after it was answered. **Fixed in phase C2 (branch claude/visitors-in-person-remote, not yet merged):** the request page asks for the email before sending; an email step that's still open works after the patient answered, and a declined or expired request says it's closed instead of "Try again". Backend test replays it.

**110. Visitors can't tell in person from remote, and nobody knows where they stand.** Seen 2026-12-15 on an iPhone (2.1.7). Every QR scan asks for an email; after sending, the visitor's only way on is the welcome page with Get Started; a doctor who redeems an invitation sees an empty conversation and the patient's phone shows nothing; the header's QR and + guess what the patient wants; the Wallet pass says Membership / Member Number with Wallet's own icon and no MAIA; the Save image button and the share sheet's Save Image don't say Photos. Designed as phase C2 (Phone_First_Setup.md v0.12, §6.10; decisions D11–D13). **Built in phase C2 (branch claude/visitors-in-person-remote, not yet merged):** one + sheet, the in-person code with a name only, the request address asking who and whether with you, Let them in with no email, the guest's arrival on both phones, Add to Photos and Wallet, and "MAIA" over the saved image's code. Whether Wallet uses that heading is untried on an iPhone (design open issue 20).

**111. The physician couldn't ask MAIA in a listening conversation.** Seen 2026-12-15 on test.agropper.xyz (2.1.8), the doctor's phone listening. "What else should I be asking about?" (three times) and "Maya." got no Ask MAIA option: a question that names no record category drafted nothing, and MAIA's name alone was too short to draft. Fixed (built, not yet merged): every question the doctor says gets *Ask MAIA this*; one that starts with MAIA's name (or follows "Maya." from the same voice within 20 s) is sent at once; a question with no category is asked about the whole picture; the speech service is told to expect "MAIA". A typed question sent with *Ask their MAIA twin* works the same way.

**112. An invited doctor's answer came with made-up names.** Seen 2026-12-15 in the same visit: the doctor's TSH question was decided by an older rule (anyone, conditions and lab results, privacy-filtered), saved before the doctor's own "may ask anything, real names" rule, because the first rule that allows decides. Fixed (built, not yet merged): in the Personal AS edition a rule that shares real names decides over a filtered one.

**113. The doctor has no copy of what MAIA showed them.** Asked 2026-12-15. Fixed in 2.1.9: **+** on the doctor's phone, *Save the patient record in my Files*: a PDF of every conversation with the patient, with the record pages MAIA cited to them, to Files on an iPhone. Answers are held an hour, so a record saved later notes the ones it no longer has.

**114. Sharing never turns on for a MAIA set up on a phone.** Found 2026-12-15 in the local run of 111–113: a MAIA made on a phone stays in the setup state (`asState` unset), where no rule decides; even a doctor let in with "may ask anything" waits for the patient on every request. The only way to turn sharing on is in the full MAIA (Workbook → Sharing). #### has it on, so it doesn't show there. Decided 2026-12-15: Verify turns sharing on (D14). Fixed in 2.1.10.

**115. The in-person QR opened over another guest's conversation.** Seen 2026-12-15 on an iPhone (2.1.9): the code card showed over the previous encounter with a different doctor. Fixed in 2.1.10: the in-person QR, the link and the MAIA card open over a blank screen.

**116. Naming who spoke seemed optional; transcription went on without it.** Seen 2026-12-15 on test.agropper.xyz (2.1.9): every statement of a visit stayed unnamed, so "Maya, what was my last blood pressure?" was never drafted. The listening phone alone asked, with a "Me" button. Fixed in 2.1.10: both phones show a new voice's first words with the two people's names and *Someone else*; a tap on either names it, and its words wait until then. Only the patient's phone listens. Open: a second listening session asks again (spec open issue 58).

**117. "Maya" was still written instead of MAIA.** Seen 2026-12-15 (2.1.9), with MAIA given to the speech service as a term to expect. Fixed in 2.1.10: MAIA's server and the phones write it as MAIA at the start of what is said or after "ask" or "tell"; elsewhere a person called Maya keeps her name.

**118. The doctor said "Sign out" and nothing happened.** Seen 2026-12-15 (2.1.9). Fixed in 2.1.10: four short commands (sign out, stop listening, new conversation, save the record) are offered in a box on the speaker's phone, done with a tap, and the box goes when anyone says more. Open: other commands, and commands inside a longer sentence (spec open issue 51). A guest without a passkey who signs out may need a new invitation; the box says so.

**119. Nothing prompted listening when a doctor joined.** Asked 2026-12-15. Fixed in 2.1.10: when a guest joins in person (the in-person QR or *Let them in*), the patient's phone asks **Activate listening**; the tap opens the microphone in that guest's conversation.


**120. The setting-up screen was too sparse.** Seen 2026-12-16 on an iPhone (2.1.10): four rows (Uploaded, Lists, Indexed, Summary) with no word of the private AI. Fixed in 2.1.11: the private AI and the Patient Summary are rows of their own, each saying the step it is on (creating, deploying, starting; waiting, reading, writing from N pages) and its time; the Lists row says how many lists from how many pages.

**121. "About a minute" was misleading.** Seen 2026-12-16 (2.1.10). Fixed in 2.1.11: a running clock, minutes and seconds from the upload, stops when the draft is ready; the summary screen says "Ready in m:ss from the upload". The phone's clock is set against the server's.

**122. Setting up stopped advancing until the page was reloaded.** Seen 2026-12-16 on #### (2.1.10): the draft started about 4 minutes after the Lists were done. Cause: nothing on a phone told the server the private AI was running; the full app's setup check, which the computer runs, did that, so the phone waited until the Mac's app was open (or 20 minutes). Fixed in 2.1.11: the chain asks DigitalOcean itself every 10 seconds while it waits, and each progress read checks too. The phone's progress reads could also hang after sleep or a network change: each is now given up after 10 seconds, asked again every 3 seconds and at once when the phone wakes or comes back online, with "Reconnecting to MAIA…" after 15 seconds. Not confirmed which of the two stopped ####'s screen; to watch for.

**123. Mobile Preview showed a physician with no conversation.** Seen 2026-12-16 on the Mac's Workbook (2.1.10): "Physician · Dr. Preview" and "Nothing asked yet". Fixed in 2.1.11: "Physician's phone · No one has joined" with **Show the in-person code** and **Try it as Dr. Preview**; the label above it names whoever is on it.

**124. Demonstrating the physician's side from the in-person code.** Asked 2026-12-16. Fixed in 2.1.11: with the code shown from the Workbook's Mobile Preview, a phone that scans it in another browser joins as the physician; the preview turns its physician phone to them, shows their side as it happens (no entry box: "writes from their own phone"), turns the patient phone to their page, and offers Activate listening on the computer, whose microphone then listens (once one screen listens, the offer goes from the others). To check on a real iPhone: Chrome as the patient, Safari as the doctor; a phone browser in the background stops listening, which is why the computer listens in this demo.

**125. Mobile Preview didn't show what the phones show.** Seen 2026-12-17 on the Mac (2.1.11), signed in as the patient: the physician's phone named Dr. Preview with nobody there, and the patient's said "you". Fixed in 2.1.12: the patient's phone is labelled with the name on the Patient Summary; the physician's is blank and grayed, labelled only "Physician", until a physician joins, then named and shown as their own phone shows it (checked line by line against the guest's phone in a local run), with their entry box inactive.

**126. Dr. Preview was always on.** Asked 2026-12-17. Fixed in 2.1.12: the physician-name field at the top right is now a button, **Demo as Dr. Preview**; during the demo the name can be changed, and **End the demo** goes back to the physician shown before.

**127. + on the patient's phone in the preview.** Asked 2026-12-17: it should offer the choices, including the in-person code. It did already (since 2.1.10); checked again in the local run of 125. The physician phone's own *Show the in-person code* button (2.1.11) is gone, so the demo starts from the patient's +.

**128. A phone that scans the code may still be signed in as the patient.** Asked 2026-12-17. Fixed in 2.1.12: the invitation page asks first ("This phone is signed in as the patient", or "…to a MAIA" for someone else's); **Sign out of <MAIA ID>** ends only the patient's session on that browser, keeping a guest's own sign-in there; **Stay signed in** goes on. To check on the iPhone: Safari signed in as the patient, scanning the code from the Mac.

**129. The in-person code offered "Accept as ####", then let "####" in with no passkey.** Seen 2026-12-17 on the iPhone (2.1.12). Cause: that Safari had joined ####'s in-person code as "####" at 22:03 UTC (no passkey), and kept that guest sign-in; signing out the patient keeps a guest's own sign-in on purpose, so the page offered to accept as them, without saying where the name came from. "Not me" signed #### out, and "####" joined ####'s code with a name only at 23:03 UTC: that is D13 (the in-person code is used with a name only, a passkey saved later), not a passkey check that failed. Both are still guests (#### of ####, #### of ####) until withdrawn in *Your guests*. Open: say on the Accept screen where the name comes from and label its button "Use another name"; whether in person should ask for a passkey after all (D13).

**130. The Mac's physician phone stopped following ####.** Seen 2026-12-18 recording the demo (2.1.12), ####: the iPhone showed ####'s conversation, the Mac's physician phone went back to "You're connected", and the Mac's patient phone titled that page "Dr. Preview · Email not verified". Cause: under the doctor's spoken words, the Mac's mirror still had a working **Ask MAIA**, which sends as the stand-in: at 15:38:42 UTC it sent "Show me the patient summary." as Dr. Preview, 12 s before ####'s iPhone sent the same words. That request, first in the conversation, renamed it and took it off the mirror. It is still waiting in ####'s Requests (the badge 1): decline it. Built, not yet merged (2.1.13): the mirror's Ask MAIA and Ask MAIA this are inactive and guarded; a conversation is named for the visit's guest or its first invited requester; the mirror shows only that physician's requests. Checked in a local run that named the voice on the Mac, forced the Mac's button (nothing sent), and added a stand-in request to the doctor's conversation (the page stayed ####'s, the mirror matched the doctor's phone).

**131. #### signed out on the iPhone; the Mac's preview didn't notice.** Seen 2026-12-18 (2.1.13). Signing out (`/gnap/clinician/logout`) only ended the phone's session; nothing told the patient's phones. Merged 2026-12-18 (2.1.14): the sign-out is marked on each invitation the guest holds (`signedOutAt`), which tells the patient's phones; the Mac's physician phone goes back to "Waiting for a physician", the patient's phone says "#### signed out.", and *Your guests* says *signed out*. Their next signed-in call clears it, and the preview shows them again. Checked in a local run.

**132. Conversation pages on the patient's phone had no clear way to delete them.** Seen 2026-12-18 (2.1.13). Only *Me and my MAIA* topics and what was said ("Delete it", at the bottom) could be deleted; requests couldn't. Merged 2026-12-18 (2.1.14): a trash at the top of the patient's phone deletes the conversation on screen, after asking: its requests, answers, what the patient wrote or asked, and what was said, from both phones; what it still shares stops. A request waiting for the patient holds it (share or decline first). Checked in a local run: gone from both phones.

**133. *Your guests* was one long list, with no way to take anyone off it.** Asked 2026-12-18 (2.1.14). Merged 2026-12-19 (2.1.15): a badge for the current guest (Here now, or Signed out / Last seen; In person or Remote; Has passkey or No passkey), which stays a day after they leave or until someone else joins; everyone else behind **History**, with the same details; a trash on each. The trash also ends their access, so nobody off the list can still ask; conversations stay until deleted. To check on the iPhone: the sheet with several guests, and a guest coming back after signing out.

**134. An old guest could drop off the list and keep their access.** Found 2026-12-19 while building 133: the server listed only the latest 50 invitations, counting unused codes. Merged 2026-12-19 (2.1.15): it lists them all, and unused codes and links leave the list a day after they end.

**135. A guest with no passkey can come back after signing out.** Corrects what I said on 2026-12-18 (that they need a new code). Opening the patient's page again in the same browser signs them back in by that browser's key, until they save a passkey. Seen in the local run of 133. On a phone others use, signing out is therefore not enough; removing the guest is. To decide: whether signing out should end that too.

**136. Listening stopped when the Mac went to another desktop, and the conversation vanished.** Seen 2026-12-19 with #### (2.1.15), ####. What MAIA recorded (UTC): joined 19:05:38; listening began 19:05:48 and ended 19:05:56, when the preview's window was hidden. The page treated "hidden" as a phone being put away. With nothing said yet, the conversation wasn't kept, so both screens dropped it and fell back to the previous doctor's. Merged 2026-12-19 (2.1.16): the visit is a record on MAIA, made when the doctor joins, and every screen is drawn from it. A hidden window goes on listening; a lost connection, a locked phone or a reload goes on by itself for up to ten minutes; only a person stops it. The conversation stays until deleted. Checked in a local run with a stand-in speech stream (29 checks): another desktop, dropped connection, reload, another Workbook tab, stop with nothing said.

**137. The microphone then listened in another doctor's conversation.** Found 2026-12-19 in the same test: "Tap the microphone to listen again" listened to the page on screen, which by then was ####'s. It ran there from 19:07:14 to 19:09:44. Nothing was said or stored in that time, so nothing reached ####'s phone, but it could have. Merged 2026-12-19 (2.1.16): during a visit the microphone listens to the visit, whatever page is on screen, and the phone turns to it.

**138. The doctor's iPhone sat on "Your patients" with no clear way back.** Seen 2026-12-19 (2.1.15). The back arrow leads there, and a stray tap is enough. Merged 2026-12-19 (2.1.16): no back arrow during a visit (the list and Sign out are in their +); the list shows "Back to your visit with ..." first and goes back by itself after a minute; opening /c goes straight to the visit; and the Mac says when the doctor's phone is asleep or on another page. To check on the iPhone: lock it for a minute during a visit and unlock it.

**139. The phones didn't follow the conversation, so Ask MAIA could be below the screen.** Seen 2026-12-20 on the doctor's iPhone (2.1.16); the patient's phone does the same. A phone scrolled only when a message was added, not when a button came later under one, nor when "Who said this?" took room (that hid the last 162 points on both phones); a reopened page started at the top. Merged 2026-12-20 (2.1.17): both follow whatever changes, show an answer from its start and hold it for half a minute, and leave someone who scrolled up where they are, with an arrow back. Checked in a local run (24 checks, four screens). To check on the iPhone: a long visit, and scrolling up by hand.

**140. A guest had no obvious way to sign out.** Asked 2026-12-20. Merged 2026-12-20 (2.1.17): **Sign out** left of the + on the doctor's phone. It asks once, because it ends the visit for both.

**141. A guest who signed out within 10 seconds of listening starting left the microphone on for up to about 15 seconds more.** Found 2026-12-20 while checking 140 (nothing could be kept from it: the visit had ended). Merged 2026-12-20 (2.1.17): it goes off as soon as the 10 seconds are up.

**142. The patient's phone didn't follow the visit to the bottom.** Seen 2026-12-20 on the iPhone (2.1.17). Cause: the hold that keeps an answer on screen for half a minute (139) applied on the patient's phone too, so whatever the doctor said kept the page where it was. Merged 2026-12-20 (2.1.18): only the doctor's phone holds an answer; the patient's phone always goes on to the bottom. Checked in a local run (the iPhone at /m and the Mac's patient phone, both within 2 points of the bottom).

**143. My MAIA suggested "Show me my allergies".** Asked 2026-12-20. Merged 2026-12-20 (2.1.18): "Show me the patient summary" instead, which returns the verified summary itself, not written by AI.

**144. Past guests dropped off History without the trash.** Asked 2026-12-20: why not every past conversation's guest shows there. Cause: History was built only from invitations still standing. The trash on the current guest's badge withdrew the invitation (####'s phone shows that), and a withdrawn guest dropped off the list entirely. Merged 2026-12-20 (2.1.18): the badge has **Stop access** instead; a stopped guest stays in History as *Access stopped*; only History's trash takes a guest off the list, for good. After the update, guests withdrawn earlier (####, ####, and any trashed through History before) show again as *Access stopped*, since old removals can't be told apart; trash them once more to take them off for good.

**145. The doctor's phone turned to a blank "New conversation" after the patient stopped them.** Seen 2026-12-20 (####, 2.1.17): "withdrew your invitation", "Your visit is on", "Back to it". Merged 2026-12-20 (2.1.18): the doctor's phone stays on the conversation, and a card says what the patient did (stopped your access, ended the visit, deleted this conversation), with **Ask to Restart** and **Close Conversation**. The ask shows on the patient's phones with **Let them in** (the same invitation back, and the visit reopened in that conversation for a guest in the room) and **Not now** (they may ask again in ten minutes). Checked in a local run (32 checks: stop, restart yes and no, end visit, deleted conversation, History's trash). To check on the iPhone: stop the doctor from the Mac, ask from the iPhone, let them in.

**146. "MAIA Not available" with an empty "Your patients".** Seen 2026-12-20 (2.1.17). Merged 2026-12-20 (2.1.18): a doctor the patient stopped sees "<patient> stopped your access", when, and **Ask to Restart** (or that they were taken off the list, with no ask); *Your patients* only when it has someone; **Sign out** always; the list also names patients who stopped them.

**147. Scanning the in-person code with the iPhone camera is fussy.** Seen 2026-12-20: the camera's link pill sometimes takes two or three taps, or panning away and back, and sometimes Safari seemed to need closing first. What MAIA controls: the code was a 260-pixel picture stretched to fit (on the Mac by the preview's scale, on the iPhone about three times), so its edges were soft, with a one-square border and the "Works once" line close under it. Merged 2026-12-20 (2.1.19): drawn sharp (SVG) with the standard four-square white border, and larger on the phone (300 points). Checked in a local run: read from both screens by the browser's own code reader. What happens between the pill and Safari opening is iOS's, before MAIA's page loads. To check on the iPhone: scan from the Mac and from the patient's iPhone.

**148. The guest's suggestions didn't include the patient summary.** Asked 2026-12-20. Merged 2026-12-20 (2.1.19): "Show the patient summary" first (replacing "Any allergies?", which the summary includes). Checked in a local run: it drafts a request for the Patient Summary, and with "may ask anything" the guest gets the summary itself.

**149. A guest with no passkey who signed out lost what came after.** Asked 2026-12-20 (####, 2.1.19). Merged 2026-12-22 (2.1.20): Sign out on the doctor's phone offers **Save a passkey** first when they have none, and their record as a PDF (made as the card opens, one tap to save); Sign out on their list of patients offers the passkey too. Note: such a guest can still come back by reopening their page on the same phone (the browser's key, issue 135); only another device needs a passkey or a new invitation. Checked in a local run: the PDF downloads, the passkey saves.

**150. The patient could "send" to a guest who can't see it.** Asked 2026-12-20. Merged 2026-12-22 (2.1.20): when the conversation's guest signed out with no passkey, or their access was stopped, the patient's phone says so above the entry box, and Send offers **Add to this conversation only** with the warning; sharing a twin's answer says *Add to this conversation*. A guest who signed out but has a passkey is still written to. Checked in a local run.

**151. "Someone else" had no name.** Asked 2026-12-22. Merged 2026-12-22 (2.1.20): tapping *Someone else* asks for their name (or none); the name goes on everything that voice said in the session, earlier bubbles too, and on what it says next. A tap on the name of someone else's bubble changes it, on the patient's phone or the doctor's own. Checked in a local run with a stand-in speech stream.

**152. No way to use MAIA in a conversation with someone who isn't on MAIA.** Asked 2026-12-22. Merged 2026-12-22 (2.1.20): **Just me**, first under *Invite* on the +, "No invitation. Help support the conversation in-person, on a phone call or Zoom." It opens a page of the patient's own as the visit (no guest), offers listening, names voices *you* or *someone else*, drafts nothing, and asks the twin privately from what is typed or said there; the answers stay on that page. *Just me is on* with **End** heads the +; the trash deletes the page with what was asked. In the Workbook the physician phone is grayed, says why, and *Demo as* waits until it ends; a guest's phone never sees it. Checked in a local run (22 checks, the iPhone at /m and the Workbook). To check on the iPhone: Just me on a phone call on speaker.

**153. Three questions to ask, past the last conversation.** Asked 2026-12-22. Merged 2026-12-22 (2.1.21): on the patient's phone, a swipe left on the last conversation (or its ›) opens *3 questions to ask*, asked at once of the patient's private AI with the summary, their records and that conversation; nothing is added to the conversation and listening goes on. Swiping back leaves the screen as it is; coming back asks again, with a blue **Keep this screen** until the new answers replace it (Phone_First_Setup.md §6.11). Checked in a local run with a stand-in private AI (23 checks, the phone at /m and the Workbook with a guest). Found while checking: the phone's 15-second refresh put it back on the conversation, so it left the questions page by itself; fixed before the checks passed. Asked the same day: the guest's phone has it too, while a rule lets them ask MAIA anything; each answer they get is shown folded on the patient's phone in that conversation, and goes when the conversation is deleted. Their PDF record is a legal record of what they saw, so a set goes into it only once their phone has shown it on screen; one dropped by **Keep this screen**, or that came after they left, never does (checks of the guest's phone, the patient's view, an answer that came while they were away, Keep this screen, the PDF, the rule switched off). To check on the iPhone: during a visit, swipe past the last conversation, back, and past again, on both phones; then save the doctor's PDF.

**154. A private turn sends MAIA's instructions as the patient's words.** Found 2026-12-22 while checking 153. `DigitalOceanProvider.chat` turns every message that isn't the assistant's into role `user`, so the system lines a private turn adds (who is asking, where, what to leave out) reach the private AI as if the patient wrote them. It has always been so, for the chat, the twin's answers and My MAIA. The answers still follow them in testing; a model may weigh them less than real system instructions. Open: whether to send them as system messages, which the agent endpoint may or may not accept alongside its own instructions.

**155. The welcome page was confusing, and setup differed by device.** Asked 2026-12-24. Merged 2026-12-24 (2.1.22): every account button, badge and link at the top of the welcome page, under *MAIA and <group> Host Group*: Get Started, *Continue setting up* (left before the passkey), or *Sign in to* the MAIA that signed in last, with *Delete account*; this device's other MAIAs as badges; *Sign in with your MAIA ID* and *Start a new MAIA account*. One setup on phones and computers in any browser: email, code and passkey, the *Welcome to MAIA* email with a link to the MAIA's sign-in, one PDF (with a 35-second Apple Health video, or a hand-made PDF), the summary, then a MAIA Patient Folder suggested for later (**Got it**, or **Let's do it now** in Chrome on a computer). A signed year-long cookie names the MAIA that last signed in. The welcome page's folder-first form is gone. Checked in a local run on a simulated iPhone and in Chrome on a computer (47 checks); not yet on a real iPhone, nor with a real email (Phone_First_Setup.md §6.12).

**156. The Apple Health video shows personal details.** Found 2026-12-24 while placing it (`public/apple-health-export.mp4`, from `MAIA-3-AHonly.mp4`): the recording shows the recorder's own Health screen, health record accounts, the first page of their export, the file's name and the share sheet's contacts (####). It must be re-recorded with a test account, or trimmed and blurred, before it is committed or served. Not committed; until it is, the upload screen leaves out its button (it shows only when the host serves the file).

**157. Signing in and deleting from the welcome page were checked only in Chrome.** Found 2026-12-24 (2.1.22): the passkey sheet opens from the tap with options fetched ahead, as Safari needs, but that was checked with Chrome's virtual passkeys. Try *Sign in to* and *Delete account* on the iPhone.

**158. When a MAIA set up this way joins the host's group.** Found 2026-12-24: the setup checklist joins the host's group when it opens. It doesn't open on a phone, nor after **Got it** on a computer, so a MAIA set up on a phone joins at its first computer sign-in, and one that never uses a computer never joins. Open: join at Verify instead?

**159. One MAIA: the full edition and `MAIA_EDITION` are gone.** Asked 2026-12-24. Merged 2026-12-24 (2.1.22, with 155): every edition check is removed from the server, the browser and the tests, keeping what the Personal AS edition did; a feature is on, off until the patient turns it on, or retired (`legacy-requests`, refused as before). Gone with it: the full edition's welcome page (its text, the people found on that computer, the request form), its Policy Advisor context, its "Private AI unavailable" dialog, the separate medications check before a summary, the Backup button, and OpenSearch at startup (it is made at the first index, as before). `/health` and `/api/edition` no longer report an edition. The patient welcome page now waits for `/api/edition`, so a group-only host never shows it first. Tests that ran under the full edition by default now start accounts with a verified email and confirmed rules. The setting is ignored from 2.1.22; an app on an earlier version still needs `MAIA_EDITION=personal-as` until it is updated.

**160. The full edition's leftover code.** Found 2026-12-24 while doing 159: code no longer reachable but too tangled to remove in the same change. The old setup wizard in `ChatInterface.vue` (suppressed everywhere), `welcomeSetupFiles` and the welcome runner in `App.vue`, the Get Started choice and family-member flows, the outside-request routes and their member-side handling in `server/routes/groups.js` (feature `legacy-requests`, refused by the gate), and `tests/backend/crosshost-autonomous.test.js`, which covers them by calling the handlers directly. Remove them, then `legacy-requests` itself, in a change of their own.

**161. A new account on a computer was offered another MAIA's sign-in.** Seen 2026-12-24 on test.agropper.xyz (2.1.22): an email typed for a new MAIA opened *Welcome back* for ####, an older test MAIA. The email step sends a verified address to the MAIA that has it, and only account creation and the Workbook's notification email ever save a verified address, so that MAIA had the address from earlier testing; the screen offered no other way on. Built, not yet merged (2.1.23): *Welcome back* names the MAIA the address used last and its other MAIAs (up to four, a tap naming one instead), and offers **Make a new MAIA** (another with the same email, or the one still waiting for its passkey) and **Change email**. Phone_First_Setup.md v0.27 §6.1, decision D4 revised.

**162. Activate listening went away unanswered.** Asked 2026-12-24: people won't know to tap the microphone. The box went after 15 minutes, or with a tap beside it, which counted as Not now. Built, not yet merged (2.1.23): it stays until **Activate listening** or **Not now**, on whichever of the patient's phones, for a guest's visit and for *Just me*; a reload asks again; Not now is kept on the visit (op `not-now`), until a guest who signed out comes back. Phone_First_Setup.md v0.27 §6.10, spec v0.27 §4.4 item 7.

**163. "Folders need Chrome on a computer" had a gap in its title.** Seen 2026-12-24 on an iPhone: Quasar gives an h2 a 60-pixel line, so the two-line title spread over most of the card, and OK sat against the text. Built, not yet merged (2.1.23).
