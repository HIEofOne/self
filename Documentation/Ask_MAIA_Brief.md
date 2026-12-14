# MAIA in brief

*A short, current overview. The "Ask about MAIA" box on the welcome page always reads this first, then the documentation sections that match the question. Reviewed 2026-09-28 (v1.6.x). When it disagrees with an older document, this one is right.*

## What MAIA is

MAIA (Medical AI Assistant) is free, open-source software for patients. Each patient has their own MAIA: a private AI that works only for them, and their own copy of their health records in a folder on their computer. It is built by volunteer patient advocates, and no company is behind it. The code is public at https://github.com/HIEofOne/self, so anyone, or any coding AI, can check what it does.

## Two editions

- **The Personal AS edition** is the MAIA that runs on maia.agropper.xyz (since MAIA 2.0.0, September 2026) and test.agropper.xyz; trustee.ai runs its groups. Your MAIA answers requests for your health information by rules you approve, and it can accept documents sent to you. It starts simple: other features stay hidden until you turn them on in Workbook → More features, or your private AI suggests one. "AS" stands for authorization server, the part that decides who may see what.
- **The full edition** is the earlier MAIA, with the setup wizard, a searchable knowledge base of your records, lists, deep links for chatting with your doctors, and public AIs. The User Guide and the FAQ were written for the full edition. Its code is still in the repository, but no public MAIA host runs it now.

## Getting started (Personal AS edition)

The welcome page has a 6½-minute video (no sound), MAIA Quick Start: how to get your health records and then set up MAIA, with a brief tour of key features. It stays on the welcome page after you have a MAIA.

You need Chrome on a computer that only you use. On the welcome page you confirm your email address, then GET STARTED creates your MAIA and starts your private AI at once (it takes 2 to 3 minutes; the checklist shows the time so far while you go on with setup), and opens a short setup checklist:

1. **Verify your email.** MAIA emails you when a request needs your decision or something was shared, plus a weekly summary. It never emails health information.
2. **Create a passkey**, so only you can sign in. Your MAIA ID is chosen for you and goes straight to the passkey prompt.
3. **Choose your MAIA folder** on your computer. MAIA keeps your own copy of everything there: your Patient Summary as a PDF, your rules, the request log, and documents sent to you. The record PDFs already in the folder are added to MAIA and shown in Workbook → Saved Files, which then says how many files and pages there are, whether one is an Apple Health export, whether they all fit in what the private AI reads for your Patient Summary, and how long indexing would take (about a minute per MB, plus one). Indexing is optional: it lets your private AI search the records in chat, and if you ask for your Patient Summary while it runs, MAIA waits for it (showing the progress, with "Write it now instead"). "Index all now" shows the progress, then goes back to setup; "Maybe Later" goes straight back, and indexing stays available in Workbook → More features.
4. **Join the host's group**, such as Trustee. The group suggests starter rules, for example "a doctor who has confirmed their email may see my current medications".
5. **Create your Patient Summary**, with your current medications. Your private AI drafts it from your records (an Apple Health export or the other record PDFs in your folder), or you answer a few questions if you have no records. If your private AI isn't ready yet, MAIA waits and shows the time so far. You review and verify it.
6. **Confirm your rules and turn on sharing.** Read each rule, try it out and change it if you like. Nothing is shared before you turn sharing on.

**On your phone, an iPad or in Safari.** Browsers on an iPhone or iPad, Chrome included, can't keep a MAIA folder, so a new MAIA starts in Chrome on a computer. Once your MAIA exists, open the same address on a phone, an iPad or in Safari and tap "Sign in with Passkey": no MAIA ID needed, just the passkey (synced by iCloud Keychain or Google Password Manager). There you can read your messages, answer requests, chat with your private AI and review your Patient Summary. Your MAIA folder stays on your computer and catches up there. To open your messages on the phone, your passkey carries your folder key: sign in once on your computer with your passkey (or use Workbook → More features → "Set up with your passkey"), then tap "Unlock with your passkey" on the phone. A new MAIA still starts in Chrome on a computer.

## How requests work

Every request comes in through the same door, a public internet standard called GNAP (RFC 9635), and MAIA handles it the same way every time. It checks who is asking and what they can prove, such as a confirmed email or group membership, and what they want and why. Then your rules decide:

- **Share**, if a rule allows it. Only the privacy-filtered copy leaves: names and other details that identify you are replaced.
- **Answer a question**, if a rule allows it. Software acting for a clinician can ask for specific parts of your record (for example lab results or conditions, from your Apple Health file) or ask one question about them. Your MAIA's private AI writes the answer from only those parts, with people's names replaced by made-up ones, and marks it as written by an AI. A clinician can also type the question in their own words on your request page: your MAIA drafts the request, they read it and send it. You can also let one clinician ask your twin anything: their questions are then answered from your whole record, with names replaced unless you invited them. MAIA knows them by the device they asked from. This is the first piece of the "digital twin" work.
- **Ask you**, if no rule decides. You get an email and decide in MAIA, in the Requests tab. Each waiting request says why no rule answered it (for example "Your rules already cover Conditions, but not Lab Results"). You can share once, share only the part your rules already cover, or add the rule that would have shared it, which you read as a sentence first. You can also reply in your own words: the requester gets what you wrote and nothing from your records. A reply to something you already shared goes along with it. The list refreshes every few seconds while you look at it, and a request that a rule answered says which rule. The requester's page checks back every few seconds too, so an answer reaches them moments after you tap.
- **Decline**, if a rule says no.

To see both sides at once, turn on **Mobile Preview** in Workbook → More features. It adds a tab with two phone screens, yours and a physician's (with your name at the top, as your Patient Summary gives it). Each page is a conversation between the physician, your MAIA twin and you, as in an exam room where someone who knows your history came along. Each phone pages through the conversations on its own, and **+** starts a new one. Every Send asks where it goes: the physician can write to you or ask your twin; you can write to the physician or ask your twin anything, privately. If you ask for records ("show me my patient summary", "list my medications"), you get the records themselves, copied from your files, and no AI rewrites them. A question ("is my TSH going up?") is answered by your private AI from your whole record, just as in your private chat, and its answer is marked **written by AI**. Only you see what comes back; then you tap **Share** to send the physician your question and the records or the answer (with names replaced, unless you invited them), or **Keep private**. A shared AI answer stays marked as written by AI on the physician's side too. Your twin stays silent unless someone asks it. Messages a person wrote are white and messages your twin wrote are gray; status lines are small and plain; a rule your MAIA suggests is in a square box. A page number in an answer, like "p. 12", opens that page of your health-record file. The physician's phone shows only what their device is told. Each phone hears of the other's changes at once, so a message, your decision or an answer shows on the other phone within about a second.

On your own phone, once your MAIA has a Patient Summary, signing in opens this encounter screen: your side of the conversations, full screen. The grid button at the top left opens the full MAIA (chat, Workbook, rules) for that tab. On a computer, the same screen is at /m. You can be signed in on your computer and your phone at the same time; signing out on one leaves the other signed in.

During a visit, either phone can listen: tap the **microphone** at the top. The first time, your phone asks you to turn listening on (Workbook → More features → **Listening in a visit** does the same); it says where the audio goes. The audio is sent to AssemblyAI to be written out and isn't kept; what was said is kept with that conversation on your MAIA, with who said it, until you delete it (**Delete it**, under the last statement). The first time a new voice speaks, the listening phone asks who it is: the physician, you, or someone else; one tap names that voice for the rest of the session. When the physician asks something MAIA can look up, their phone shows the request MAIA drafted under what they said, with an **Ask MAIA** button; nothing is sent unless they tap it, and your rules decide it as for any request. When you ask a question aloud, your phone shows **Ask your MAIA twin** under it: one tap asks your twin privately, just as typing it would, and you then choose whether the physician sees the answer. Only one phone listens at a time, and the screen must stay on: listening stops when the phone locks.

To let a real physician use MAIA as your twin from their own phone, tap the **person icon** on your phone in the Mobile Preview and make an invitation: their name, how long the link stays open (1, 7 or 30 days), and whether they may read your records and ask MAIA anything about them, with real names (ticked by default; untick it and each request waits for you). A rule like this made before December 13, 2026 covers their questions only; asking them for the records themselves still waits for you. Send them the link, or show the QR code. The link works once: whoever opens it first and continues with a passkey holds it, so you'll see when it was accepted and the name they gave. They create a passkey on this site (one passkey serves every patient who invites them here), and then ask and write to you from their phone, at /c. When MAIA cites a page of your file to them ("p. 12"), they can open that one page. Their answers use real names, and no email check is needed. When they accept while the invitation is still on your screen, it closes, so you see their first message. If a page says your sign-in has ended (sign-ins last a day), reload it and sign in again. You can withdraw an invitation any time, before or after it's used: their phones stop working for you, and the rule it added is removed. Without a Notary, the passkey shows only that this is the person who accepted your invitation, not that they are a licensed physician.

The requester is never told which rule decided. Health information never travels by email: a requester collects the answer from a secure page, with a permission that lasts an hour and works only in their own browser or program. A log of every request is saved in your folder.

Who can ask:

- **Anyone, directly**, with your personal request link or QR code, for example a new doctor before a visit.
- **Anyone, to a whole group**, with the group's request page, for example a researcher. The group passes the request to every member's MAIA but can't read the answers, and the requester never learns who is in the group.
- **Another group member**, from their own MAIA.
- **Someone else's MAIA**, for its own user. Your MAIA can also ask other MAIAs for you: your private AI can draft a request, and you decide whether to send it.
- **Software**, using the same standard.

Someone can also **add a document** to your MAIA, such as a radiology report. Adding needs its own rule. While a document waits for you, it is locked with a key that exists only in your folder; once accepted, it is saved in your folder under Received.

## Groups

A group is a community, such as a patient group or a practice, that suggests rules to its members. The group keeps a membership list, not medical records. Each member confirms or changes every rule, and each member's own rules decide every request. A MAIA host can run patients' MAIAs, groups, or both. trustee.ai is a group-only host: it runs two demonstration groups, Demo Patients and Demo Clinic, and keeps no health records. You join its groups from your own MAIA host. Use made-up records there. Members' messages to each other are sealed in the sender's browser to each recipient's MAIA folder key, so hosts and the group carry them sealed and they open only in MAIA on a computer with the member's MAIA folder (a member whose MAIA hasn't registered a folder key yet still gets them sealed host to host).

## Your private AI

Each patient's private AI runs on DigitalOcean's AI platform, for that patient only. A new private AI runs on Qwen3.8-Max, an open model DigitalOcean hosts; in Workbook → AI Agents the patient can switch it to another of the most capable open models there, or to the low-cost GPT-oss-120b, and its knowledge base stays connected. The Patient Summary is drafted from the full text of your records (when they fit, which typical Apple Health exports do), so it includes trends such as cholesterol over the years, with each fact linked to its page. In the Personal AS edition it knows your Patient Summary, your rules and whether sharing is on. It helps you write rules, explains requests, drafts requests to other MAIAs and suggests features. It also knows the state of your MAIA (setup, saved files, the search index, your summary) and your recent activity (the maia-log), so it can help when something didn't work or you're not sure what to do next. It never decides who gets your information: your confirmed rules do, or you do. "Search all my records", which you can turn on, indexes the records in your folder so your private AI can search them; its answers cite the file and page they come from, as links. Workbook → More features and Saved Files show the indexing's progress.

## Public AIs

Below your private AI, the chat's "To:" menu lists four public AIs: commercial models such as GPT-5.4 Pro and Claude Fable 5.1, reached through DigitalOcean's serverless inference. They stay off until you turn on Public AIs; choosing one the first time asks. Everything in that chat goes to the company that runs the model you pick, and your summary and rules aren't sent unless they're in the chat. Some reason before they answer, and they can read an image you attach; an image stays in your browser, isn't saved with the chat, and goes only to a public AI that reads images.

## Privacy, trust and regulation

- Your folder holds your own copy of everything. The host keeps what your MAIA needs to answer while you're away, such as your summary, its privacy-filtered copy and your rules.
- Whoever runs and pays for the hosting could, in principle, reach the data on it. For full control, host your own MAIA on your own account. The code's author needs no access to anyone's data.
- The Privacy page (linked in the welcome page's footer, /page.html?doc=Privacy) opens with "Who can see what": what a group admin, a host's operator and MAIA's admin account can and can't see. In the Personal AS edition the admin account manages accounts and Credits but can't open a patient's data through the app. A group-only host's admin never sees records or message content.
- MAIA is decision-support software. The FAQ explains why it falls outside FDA device regulation. It doesn't replace your clinicians.
- The security and privacy design, with its numbered invariants, is published in the repository and as a PDF linked from the welcome page.

## Running your own MAIA host

The README has a Deploy to DigitalOcean button. Hosting costs roughly $10–40 a month for a small group. Almost everything is derived from one DigitalOcean API token. A host can be set up as group-only (`MAIA_HOST_ROLE=group-only`), as trustee.ai is.

## Learn more

- The welcome page's two diagrams: "How MAIA groups connect" (/MAIA_Group_Network.html) and "How MAIA handles requests" (/MAIA_Request_Map.html).
- The community forum: https://forum.agropper.xyz. No personal health information there.
- The code and documentation: https://github.com/HIEofOne/self.
- Where MAIA is going: `Documentation/Blinded_Notary_Spec.md` is the working specification for one-time invitations, requests by record category (lab results, conditions, medications and so on), and a "Notary" that would let a clinician use one passkey for all their patients. Its last section says which parts MAIA already implements.
- Essays on Substack: https://trustee.substack.com.
- The paper: MAIA is published in The New England Journal of Medicine AI Journal as "The Medical AI Assistant as Publication, Not Device: Why Peer-Reviewed, Open-Source AI Belongs in the Standard of Care" (June 2026), with a free access link on the welcome page.

## About "Ask Claude about MAIA"

Claude, an AI made by Anthropic, answers through DigitalOcean's serverless inference. With every question it gets this overview, a map of MAIA's code and documents, and the history of every merged pull request; it reads the exact files, document sections or pull requests it needs, shows what it looks up as it goes, and links to them. It lives at /ask; the welcome page's "Ask Claude about MAIA" card opens it. It can't see anyone's MAIA, records or account. It is not private, so don't type health information into it. Where a host is set up for it, as maia.agropper.xyz is, each question (never the answer) is posted publicly to the Community Forum (https://forum.agropper.xyz) as a new topic, and the page says so below the question box. Answers aren't saved, and they can be wrong: the code and documents themselves are the reference.
