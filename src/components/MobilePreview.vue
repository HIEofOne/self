<template>
  <div class="mp" :class="{ 'mp--live': fullScreen }">
    <div v-if="!fullScreen" class="mp__bar">
      <div class="col">
        <div class="text-subtitle2">Mobile Preview</div>
        <div class="text-caption text-grey-7">
          Your phone and a physician's, as in an exam room. + on your phone invites someone: a physician who scans the in-person code with their own phone shows here as they join, and both sides follow as it happens.
          To try the physician's side yourself, demo it: what you send there goes to your MAIA for real.
        </div>
      </div>
      <div class="mp__demo">
        <template v-if="demo">
          <q-input v-model="clinician" dense outlined class="mp__name" label="Physician's name" maxlength="60" :disable="!!known" @blur="saveClinician">
            <q-tooltip v-if="known">This browser verified an email on your request page before, so the preview asks under that name.</q-tooltip>
          </q-input>
          <q-btn outline no-caps color="primary" label="End the demo" @click="endDemo" />
        </template>
        <q-btn v-else unelevated no-caps color="primary" :label="`Demo as ${askingAs}`" :disable="!asId || justMe" @click="startDemo">
          <q-tooltip v-if="!asId">Asking needs your request link (Requests tab).</q-tooltip>
          <q-tooltip v-else-if="justMe">Just me is on: no physician's phone in it.</q-tooltip>
        </q-btn>
      </div>
    </div>

    <div ref="stage" class="mp__stage" :style="fullScreen ? {} : { height: `${stageHeight}px` }">
      <div v-for="side in sides" :key="side" class="mp__col">
        <div v-if="!fullScreen" class="mp__who">
          <template v-if="side === 'patient'"><strong>Patient</strong> · {{ patientName || 'you' }}</template>
          <template v-else><strong>Physician</strong><template v-if="physicianOnPhone"> · {{ physicianOnPhone }}</template></template>
        </div>
        <div class="mp__fit" :style="fullScreen ? {} : fitStyle">
          <div class="mp__phone" :class="{ 'mp__phone--idle': side === 'physician' && idle }" :style="fullScreen ? {} : phoneStyle" role="group" :aria-label="side === 'patient' ? 'The patient\'s phone' : 'The physician\'s phone'">
            <div class="mp__screen" @pointerdown.capture="touched(side)" @keydown.capture="touched(side)">
              <div class="mp__island"></div>
              <div class="mp__status"><span>{{ clock }}</span><span class="mp__status-icons"><q-icon name="signal_cellular_alt" /><q-icon name="wifi" /><q-icon name="battery_full" /></span></div>
              <div class="mp__appbar">
                <a v-if="live && !visit" href="/c?list" class="mp__nav mp__back" aria-label="Your patients"><q-icon name="chevron_left" size="24px" /></a>
                <button v-else-if="!live && patientPhone" type="button" class="mp__nav mp__back" aria-label="Full MAIA" @click="emit('full-app')"><q-icon name="apps" size="22px" /><q-tooltip>Full MAIA: chat, Workbook, rules</q-tooltip></button>
                <div class="mp__head">
                  <div class="mp__apptitle">{{ titleOf(side) }}</div>
                  <div class="mp__appsub">{{ subtitleOf(side) }}</div>
                </div>
                <div class="mp__pager">
                  <template v-if="pagesOf(side).length > 1 || qFor(side)">
                    <button type="button" class="mp__nav" :disabled="!onQ[side] && at[side] <= 0" :aria-label="onQ[side] ? 'Back to the conversation' : 'Earlier conversation'" @click="onQ[side] ? leaveQ(side) : goTo(side, at[side] - 1)"><q-icon name="chevron_left" size="22px" /></button>
                    <span v-if="!onQ[side]">{{ at[side] + 1 }} of {{ pagesOf(side).length }}</span>
                    <!-- Past the last conversation: the three questions to ask (Phone_First_Setup.md §6.11) -->
                    <button type="button" class="mp__nav" :disabled="onQ[side] || (at[side] >= pagesOf(side).length - 1 && !qFor(side))"
                            :aria-label="at[side] >= pagesOf(side).length - 1 && qFor(side) ? '3 questions to ask' : 'Later conversation'"
                            @click="at[side] >= pagesOf(side).length - 1 ? toQ(side) : goTo(side, at[side] + 1)"><q-icon name="chevron_right" size="22px" /></button>
                  </template>
                  <!-- The patient deletes the conversation on screen (Phone_First_Setup.md §6.10); their own with their twin has its own Delete -->
                  <button v-if="canDelete(side) && !onQ[side]" type="button" class="mp__nav mp__plus" aria-label="Delete this conversation" @click="deleteConv(shown('patient'))">
                    <q-icon name="delete_outline" size="20px" />
                    <q-tooltip>Delete this conversation</q-tooltip>
                  </button>
                  <button v-if="canListen(side) && (hearing(side) || paused(side) || !!visit || !onMe(side))" type="button" class="mp__nav mp__plus" :class="{ 'mp__mic--on': hearing(side), 'mp__mic--paused': paused(side) }" :disabled="hear.starting && !paused(side)"
                    :aria-label="hearing(side) ? 'Stop listening' : 'Listen to the visit'" :aria-pressed="hearing(side)" @click="onMic(side)">
                    <q-icon :name="hearing(side) ? 'mic' : 'mic_none'" size="21px" />
                    <q-tooltip>{{ hearing(side) ? 'Stop listening' : 'Listen to the visit' }}</q-tooltip>
                  </button>
                  <!-- The physician's way out, always in sight; the preview shows it as their phone does. It asks first: a stray tap would end the visit -->
                  <button v-if="side === 'physician' && !signedOut && (live || (mirrorOnly && guest))" type="button" class="mp__signout" :disabled="!live" @click="leaving = true">Sign out</button>
                  <!-- One + on the patient's phone: what to start, who to invite (Phone_First_Setup.md §6.10) -->
                  <button v-if="side === 'patient'" type="button" class="mp__nav mp__plus" aria-label="New, your guests and invitations" @click="openPlus">
                    <q-icon name="add" size="22px" />
                    <q-tooltip>New topic or conversation, your guests, invite someone, your MAIA card</q-tooltip>
                  </button>
                  <!-- The physician's own phone: a new conversation, or their record of this patient in Files (Phone_First_Setup.md §6.7) -->
                  <button v-else-if="live" type="button" class="mp__nav mp__plus" aria-label="New conversation, or save the patient record" :disabled="gone" @click="docSheet = true">
                    <q-icon name="add" size="22px" />
                  </button>
                  <button v-else-if="!idle" type="button" class="mp__nav mp__plus" :disabled="!demo || !canStart(side)" aria-label="Start a new conversation" @click="startNew(side)">
                    <q-icon name="add" size="22px" />
                  </button>
                </div>
              </div>

              <div v-if="signedOut" class="mp__n mp__n--warn mp__bar" role="alert">
                <q-icon name="lock_clock" size="16px" />
                <span>{{ live ? 'Your sign-in has ended. Sign in again to keep going.' : 'Your sign-in has ended. Reload the page and sign in again.' }}</span>
                <button type="button" class="mp__link" @click="reloadPage">{{ live ? 'Sign in' : 'Reload' }}</button>
              </div>
              <div v-else-if="gone && !cut.kind" class="mp__n mp__n--warn mp__bar" role="alert">{{ patientLabel }} stopped your access, so MAIA no longer answers you for them.</div>
              <!-- In person or let in, no passkey yet (D13): offered once something was answered -->
              <div v-else-if="side === 'physician' && passkeyOffer" class="mp__n mp__n--plain mp__bar" role="status">
                <q-icon name="key" size="16px" />
                <span>{{ guestMe.saved ? 'Passkey saved. Sign in with it on any device, at this site.' : 'Save a passkey to come back later, or from another device.' }}</span>
                <button v-if="!guestMe.saved" type="button" class="mp__link" :disabled="guestMe.busy" @click="savePasskey">{{ guestMe.busy ? 'Saving…' : 'Save a passkey' }}</button>
              </div>
              <div v-if="side === 'physician' && guestMe.error" class="mp__n mp__n--error mp__bar" role="alert">{{ guestMe.error }}</div>
              <div v-else-if="flash[side]" class="mp__n mp__n--plain mp__bar" role="status"><q-icon name="check_circle" size="16px" /><span>{{ flash[side] }}</span></div>
              <!-- A guest the patient stopped, or whose visit or conversation they ended, asks to restart (Phone_First_Setup.md §6.10) -->
              <template v-if="side === 'patient'">
                <div v-for="r in restartAsks" :key="r.id" class="mp__n mp__n--plain mp__bar mp__restart" role="alert">
                  <q-icon name="replay" size="16px" />
                  <span>{{ guestName(r) }} asks to restart your conversation.</span>
                  <button type="button" class="mp__link" :disabled="!!restarting.busy" @click="answerRestart(r, true)">Let them in</button>
                  <button type="button" class="mp__link" :disabled="!!restarting.busy" @click="answerRestart(r, false)">Not now</button>
                </div>
                <div v-if="restarting.error" class="mp__n mp__n--error mp__bar" role="alert"><span>{{ restarting.error }}</span><button type="button" class="mp__link" @click="restarting.error = ''">OK</button></div>
              </template>
              <!-- Another page during a visit: the phone goes back by itself after a minute, or with a tap -->
              <button v-if="offVisit(side)" type="button" class="mp__tovisit" @click="toVisit(side)">
                <q-icon name="groups" size="18px" /><span>{{ visit?.how === 'just-me' ? 'Just me is on' : `Your visit${side === 'patient' && visit?.physicianName ? ` with ${visit.physicianName}` : ''} is on` }}</span><strong>Back to it</strong>
              </button>
              <!-- Listening in a visit: this phone, or the other one -->
              <template v-if="hearing(side)">
                <div class="mp__listen" role="status"><span class="mp__dot"></span><span>Listening · {{ elapsed(hear.since) }}</span><button type="button" class="mp__link" @click="stopListening">Stop</button></div>
                <div v-if="hear.partial" class="mp__partial" aria-live="off">{{ hear.partial }}</div>
              </template>
              <div v-else-if="paused(side)" class="mp__listen mp__listen--paused" role="status"><span class="mp__dot"></span>
                <span>{{ hear.needsTap ? 'Listening is paused. Tap anywhere to go on.' : 'Listening is paused, starting again…' }}</span><button type="button" class="mp__link" data-listen-stop @click.stop="stopListening">Stop</button>
              </div>
              <div v-else-if="pausedElsewhere(side)" class="mp__listen mp__listen--paused" role="status"><span class="mp__dot"></span><span>{{ pausedElsewhere(side) }}</span>
                <button v-if="canListen(side)" type="button" class="mp__link" :disabled="hear.starting" @click="listenHere">Listen here</button>
              </div>
              <div v-else-if="whoListens(side)" class="mp__listen mp__listen--other" role="status"><span class="mp__dot"></span><span>{{ whoListens(side) }}</span></div>
              <div v-if="side === 'physician' && mirrorAway" class="mp__listen mp__listen--paused" role="status"><span class="mp__dot"></span><span>{{ mirrorAway }}</span></div>
              <div v-if="hear.error && canListen(side)" class="mp__n mp__n--warn mp__bar" role="alert">
                <span>{{ hear.error }}</span>
                <button v-if="hear.takeOver" type="button" class="mp__link" @click="takeOverListening">Listen here instead</button>
                <button v-else type="button" class="mp__link" @click="hear.error = ''">OK</button>
              </div>
              <div v-if="mic.offer && canListen(side)" class="mp__policy mp__offer">
                <div class="mp__policy-head"><q-icon name="mic" size="16px" /> Listening in a visit</div>
                <div class="mp__policy-rule">Your phone listens and writes out what is said. The first time each voice speaks, either phone taps who it is. Say “MAIA” first to put a question to MAIA.</div>
                <div class="mp__policy-warn">The audio goes to {{ speech.provider }} to be written out and isn’t kept. What was said is kept with the conversation until you delete it.</div>
                <div class="mp__pair">
                  <button type="button" class="mp__btn mp__btn--primary" :disabled="hear.starting" @click="turnOnListening">Turn on and listen</button>
                  <button type="button" class="mp__btn mp__btn--plain" :disabled="hear.starting" @click="mic.offer = false">Not now</button>
                </div>
              </div>
              <div class="mp__viewport">
                <div v-if="!pagesOf(side).length" class="mp__empty">
                  <q-icon :name="side === 'patient' ? 'forum' : 'chat_bubble_outline'" size="40px" color="grey-5" />
                  <!-- The Workbook's preview: no physician until one joins (the in-person code, + on the patient's phone), or the demo -->
                  <template v-if="side === 'physician' && justMe">
                    <div>Just me</div>
                    <div class="mp__n">No guest in this conversation: it's with someone who isn't on MAIA, in person, on a phone call or Zoom. This phone is off until the patient ends it.</div>
                  </template>
                  <template v-else-if="side === 'physician' && idle">
                    <div>Waiting for a physician</div>
                    <div class="mp__n">A physician joins by scanning the in-person code with their own phone: + on the patient's phone, then Someone here now.</div>
                  </template>
                  <!-- As the physician's own phone shows it; in the preview, a guest's is only shown -->
                  <template v-else-if="side === 'physician'">
                    <div>You're connected to {{ patientLabel }}'s MAIA</div>
                    <div class="mp__n">Ask about their records below. {{ patientLabel }} sees what you ask and what MAIA answers.</div>
                    <div class="mp__examples">
                      <button v-for="x in GUEST_EXAMPLES" :key="x" type="button" class="mp__chip" :disabled="ask.busy || gone || mirrorOnly" @click="ask.text = x">{{ x }}</button>
                    </div>
                  </template>
                  <template v-else>
                    <div>No conversations yet.</div>
                    <div class="mp__n">When a physician writes or asks, the conversation appears here.</div>
                  </template>
                </div>
                <div :ref="trackRef[side]" class="mp__track" @scroll.passive="onScroll(side)" @pointerdown="onDown(side, $event)" @click="onPageLink">
                  <section v-for="c in pagesOf(side)" :key="c.id" v-follow="{ side, id: c.id }" class="mp__page"><div class="mp__page-in">
                    <div v-if="c.me && me.loaded && !me.entries.length" class="mp__blank">
                      <q-icon name="smart_toy" size="36px" color="grey-5" />
                      <div>Ask your MAIA about your records</div>
                      <div class="mp__n">Only you see this. Asking for records gets the records themselves. Other questions are answered by your private AI from your whole record.</div>
                      <div class="mp__examples">
                        <button v-for="x in ME_EXAMPLES" :key="x" type="button" class="mp__chip" :disabled="say.busy || me.busy" @click="askMe(x)">{{ x }}</button>
                      </div>
                    </div>
                    <!-- A visit in which nothing was said or asked yet: the physician sees what they may ask -->
                    <div v-if="side === 'physician' && isEmptyVisit(c)" class="mp__blank">
                      <q-icon name="chat_bubble_outline" size="36px" color="grey-5" />
                      <div>You're connected to {{ patientLabel }}'s MAIA</div>
                      <div class="mp__n">Ask about their records below. {{ patientLabel }} sees what you ask and what MAIA answers.</div>
                      <div class="mp__examples">
                        <button v-for="x in GUEST_EXAMPLES" :key="x" type="button" class="mp__chip" :disabled="ask.busy || gone || mirrorOnly" @click="ask.text = x">{{ x }}</button>
                      </div>
                    </div>
                    <!-- Just me with nothing in it yet (Phone_First_Setup.md §6.10) -->
                    <div v-else-if="c.solo && isEmptyVisit(c)" class="mp__blank">
                      <q-icon name="record_voice_over" size="36px" color="grey-5" />
                      <div>{{ visit?.thread === c.id ? 'Just me' : 'Nothing was said or asked here' }}</div>
                      <div v-if="visit?.thread === c.id" class="mp__n">For a conversation with someone who isn't on MAIA: in person, on a phone call or Zoom. {{ speech.configured ? 'Your phone can listen and write out what is said. ' : '' }}Ask your twin below: only you see it.</div>
                    </div>
                    <div v-else-if="isEmptyVisit(c)" class="mp__blank">
                      <q-icon name="how_to_reg" size="36px" color="grey-5" />
                      <div>{{ visit?.thread === c.id ? `${physicianOf(c) || 'Your guest'} is your guest` : `Your visit with ${physicianOf(c) || 'your guest'}` }}</div>
                      <div class="mp__n">{{ visit?.thread !== c.id ? 'Nothing was said or asked in it.' : `What ${physicianOf(c) || 'they'} and you say or ask shows here.` }}</div>
                    </div>
                    <div v-if="c.blank" class="mp__blank">
                      <q-icon :name="side === 'patient' && arrivals[c.physician || ''] ? 'how_to_reg' : 'add_comment'" size="36px" color="grey-5" />
                      <div>{{ side === 'patient' && arrivals[c.physician || ''] ? `${c.physician} is your guest` : 'New conversation' }}</div>
                      <div class="mp__n">{{ side === 'patient'
                        ? (channelFor(c) ? `Write to ${c.physician || 'the physician'} or ask your twin below.` : `${c.physician || 'They'} can ask from their phone; it shows here. You can write to them once they have.`)
                        : `Write to ${patientLabel} or ask their twin below.` }}</div>
                    </div>
                    <div v-if="side === 'patient' && arrivalWords(c)" class="mp__n mp__n--plain mp__arrived" role="status">
                      <q-icon name="how_to_reg" size="16px" /><span>{{ arrivalWords(c) }}</span>
                    </div>
                    <template v-for="it in itemsOf(c, side)" :key="it.key">
                      <!-- A message: who wrote it, to whom, and whether a person or the twin did. The physician's phone shows
                           what they have to read from its start; the patient's always goes on to the latest (src/utils/followLatest.ts) -->
                      <div v-if="it.bubble" class="mp__msg" :class="it.bubble.mine ? 'mp__msg--mine' : 'mp__msg--theirs'" :data-read="side === 'patient' || it.bubble.mine || it.bubble.aloud ? undefined : it.bubble.at || '-'">
                        <div class="mp__label">
                          <q-icon :name="it.bubble.icon" size="15px" />
                          <button v-if="it.bubble.rename" type="button" class="mp__label-name" :aria-label="`Give ${it.bubble.label} a name`" @click="askOtherName(it.bubble.rename.s, side)">{{ it.bubble.label }}<q-icon name="edit" size="12px" /></button>
                          <span v-else>{{ it.bubble.label }}</span><span v-if="it.bubble.tag" class="mp__tag">{{ it.bubble.tag }}</span><span v-if="it.bubble.at" class="mp__label-time">{{ timeOf(it.bubble.at) }}</span>
                        </div>
                        <div class="mp__bubble" :class="it.bubble.model ? 'mp__bubble--model' : 'mp__bubble--human'">
                          <template v-if="it.bubble.records">
                            <div v-for="p in it.bubble.records" :key="p.datatype" class="mp__rec">
                              <div class="mp__rec-title">{{ p.label }} <span>{{ p.count }} {{ p.count === 1 ? 'entry' : 'entries' }}</span></div>
                              <div v-if="p.text" class="mp__rec-text" v-html="richText(p.text)"></div>
                              <div v-else class="mp__rec-text">No entries in the period asked for.</div>
                            </div>
                          </template>
                          <div v-else-if="it.bubble.html" v-html="it.bubble.html"></div>
                          <template v-else>{{ it.bubble.text }}</template>
                        </div>
                        <div v-if="it.bubble.caption" class="mp__cap">{{ it.bubble.caption }}</div>
                      </div>

                      <!-- A note on its own: small, never drawn like a message -->
                      <div v-else-if="it.note" class="mp__notes">
                        <div class="mp__n" :class="`mp__n--${it.note.tone}`">
                          <q-icon v-if="it.note.icon" :name="it.note.icon" size="15px" class="mp__n-icon" /><span>{{ it.note.text }}</span>
                        </div>
                      </div>

                      <!-- A guest asked MAIA for 3 questions to ask, from their own phone (Phone_First_Setup.md §6.11): folded, opened with a tap -->
                      <div v-else-if="it.guestQ" class="mp__notes">
                        <button type="button" class="mp__n mp__n--plain mp__gq" :aria-expanded="!!qOpen[it.guestQ.id]" @click="qOpen[it.guestQ.id] = !qOpen[it.guestQ.id]">
                          <q-icon name="tips_and_updates" size="15px" class="mp__n-icon" /><span>{{ it.guestQ.name || 'Your guest' }} asked MAIA for 3 questions to ask · {{ timeOf(it.guestQ.at) }}</span>
                          <span class="mp__gq-more">{{ qOpen[it.guestQ.id] ? 'Hide' : 'Show' }}</span>
                        </button>
                        <div v-if="qOpen[it.guestQ.id]" class="mp__msg mp__msg--theirs">
                          <div class="mp__label"><q-icon name="smart_toy" size="15px" /><span>MAIA twin</span><span class="mp__tag">to {{ it.guestQ.name || 'your guest' }}, written by AI</span></div>
                          <div class="mp__bubble mp__bubble--model"><div v-html="richText(it.guestQ.text)"></div></div>
                          <div class="mp__cap">{{ it.guestQ.shownAt ? "Shown on their phone, and in their record. It isn't in the conversation." : "Not shown on their phone yet, so it isn't in their record. It isn't in the conversation." }}</div>
                        </div>
                      </div>

                      <!-- Under a twin's answer only the patient sees: share it, or keep it -->
                      <div v-else-if="it.ask" class="mp__notes">
                        <div v-if="it.ask.a.sharedAt" class="mp__n mp__n--ok"><q-icon name="check_circle" size="15px" class="mp__n-icon" /><span>Shared with {{ nameOf(it.ask.row) }}.</span></div>
                        <div v-else-if="it.ask.a.keptAt" class="mp__n mp__n--off"><q-icon name="lock" size="15px" class="mp__n-icon" /><span>Kept private. {{ nameOf(it.ask.row) }} didn’t see it.</span></div>
                        <template v-else>
                          <div v-if="unseenBy(it.ask.row)" class="mp__n mp__n--warn"><span>{{ unseenWords(it.ask.row) }}</span></div>
                          <div v-else class="mp__n mp__n--prompt"><span>{{ sharePrompt(it.ask.row, it.ask.a) }}</span></div>
                          <div class="mp__pair">
                            <button type="button" class="mp__btn mp__btn--primary" :disabled="sharing === askKey(it.ask)" @click="shareTwin(it.ask, true)">{{ unseenBy(it.ask.row) ? 'Add to this conversation' : `Share with ${nameOf(it.ask.row)}` }}</button>
                            <button type="button" class="mp__btn mp__btn--plain" :disabled="sharing === askKey(it.ask)" @click="shareTwin(it.ask, false)">Keep private</button>
                          </div>
                          <div v-if="shareError && shareErrorKey === askKey(it.ask)" class="mp__n mp__n--error">{{ shareError }}</div>
                        </template>
                      </div>

                      <!-- Under something said aloud: who said it, or what MAIA could ask from the physician's words -->
                      <div v-else-if="it.said" class="mp__notes">
                        <!-- Someone else: their name, put on everything that voice said (Phone_First_Setup.md §6.10) -->
                        <template v-if="namingOther(it.said.s, side)">
                          <div class="mp__n mp__n--prompt"><span>Who is it?</span></div>
                          <div class="mp__othername" role="group" aria-label="Their name">
                            <input :ref="focusOnce" v-model="othering.name" class="mp__othername-input" type="text" maxlength="60" autocomplete="off" placeholder="Their name" aria-label="Their name"
                                   @keydown.enter.prevent="othering.name.trim() && nameOther(it.said.c, it.said.s)" />
                            <div class="mp__pair mp__pair--wrap">
                              <button type="button" class="mp__btn mp__btn--primary" :disabled="!othering.name.trim() || mic.naming === it.said.s.id" @click="nameOther(it.said.c, it.said.s)">Save</button>
                              <button type="button" class="mp__btn mp__btn--outline" :disabled="mic.naming === it.said.s.id" @click="nameOther(it.said.c, it.said.s, false)">{{ it.said.s.speaker === 'other' && it.said.s.name ? 'No name' : 'Without a name' }}</button>
                              <button type="button" class="mp__btn mp__btn--plain" :disabled="mic.naming === it.said.s.id" @click="othering.id = ''">Back</button>
                            </div>
                            <div class="mp__n mp__n--plain">What they said here is relabelled, and what they say next.</div>
                          </div>
                        </template>
                        <template v-else-if="!it.said.s.speaker && it.said.naming">
                          <div class="mp__n mp__n--prompt"><span>Who said this?</span></div>
                          <div class="mp__pair mp__pair--wrap">
                            <button v-for="o in whoOptions(it.said.c)" :key="o.speaker" type="button" class="mp__btn" :class="o.speaker === 'other' ? 'mp__btn--plain' : 'mp__btn--outline'"
                                    :disabled="mic.naming === it.said.s.id" @click="o.speaker === 'other' ? askOtherName(it.said.s, side) : nameSpeaker(it.said.c, it.said.s, o.speaker)">{{ o.label }}</button>
                          </div>
                        </template>
                        <template v-else-if="side === 'patient' && it.said.s.speaker === 'patient'">
                          <div v-if="spokenAskOf(it.said.c, it.said.s)" class="mp__n mp__n--ok"><q-icon name="check_circle" size="15px" class="mp__n-icon" /><span>Asked your MAIA twin</span></div>
                          <div v-else-if="spokenAsk.id === it.said.s.id" class="mp__n mp__n--wait"><q-spinner-dots size="16px" class="mp__n-icon" /><span>Your twin is writing the answer · {{ elapsed(spokenAsk.since) }}</span></div>
                          <template v-else>
                            <div class="mp__n mp__n--prompt"><span>{{ it.said.c.solo ? 'Ask your twin this? Only you see the answer.' : `Ask your twin this? Only you see the answer; then you choose whether ${channelFor(it.said.c)?.to || 'the physician'} sees it.` }}</span></div>
                            <div class="mp__pair">
                              <button type="button" class="mp__btn mp__btn--primary" :disabled="!!spokenAsk.id || say.busy || (it.said.c.solo ? me.busy : !channelFor(it.said.c))" @click="askSpoken(it.said.c, it.said.s)">Ask your MAIA twin</button>
                            </div>
                          </template>
                          <div v-if="spokenAsk.errorId === it.said.s.id" class="mp__n mp__n--error">{{ spokenAsk.error }}</div>
                        </template>
                        <div v-else-if="it.said.s.sent" class="mp__n mp__n--ok"><q-icon name="check_circle" size="15px" class="mp__n-icon" /><span>Asked MAIA</span></div>
                        <template v-else-if="side === 'physician' && it.said.s.speaker === 'physician'">
                          <!-- Said with MAIA's name first: this phone sends it, no tap (spec §4.4, v0.21) -->
                          <div v-if="autoPending(it.said.s)" class="mp__n mp__n--wait"><q-spinner-dots size="16px" class="mp__n-icon" /><span>Asking MAIA · {{ elapsed(it.said.s.at) }}</span></div>
                          <template v-else-if="it.said.s.suggestion">
                            <div class="mp__n mp__n--prompt"><span>MAIA could ask for <strong>{{ it.said.s.suggestion.words || 'the records' }}</strong><template v-if="it.said.s.suggestion.action === 'ask' && it.said.s.suggestion.question">: “{{ it.said.s.suggestion.question }}”</template></span></div>
                            <div class="mp__pair">
                              <button type="button" class="mp__btn mp__btn--primary" :disabled="!!spokenBusy || !asId || mirrorOnly" @click="sendSpoken(it.said.c, it.said.s)">Ask MAIA</button>
                            </div>
                          </template>
                          <div v-else class="mp__n mp__n--plain"><span><button type="button" class="mp__link" :disabled="!!spokenBusy || !asId || mirrorOnly" @click="askSpokenAnyway(it.said.c, it.said.s)">{{ spokenBusy === it.said.s.id ? 'Asking MAIA…' : 'Ask MAIA this' }}</button></span></div>
                          <div v-if="spokenError.id === it.said.s.id" class="mp__n mp__n--error">{{ spokenError.text }}</div>
                        </template>
                      </div>
                      <div v-else-if="it.saidEnd" class="mp__notes">
                        <div class="mp__n mp__n--plain"><span>What was said is kept with this conversation on your MAIA. <button type="button" class="mp__link" @click="deleteSaid(it.saidEnd)">Delete it</button></span></div>
                      </div>

                      <!-- My MAIA (Phone_First_Setup.md §6.9): a topic line, what is under each exchange, and the end of the page -->
                      <div v-else-if="it.topic" class="mp__topic" role="separator"><span>New topic · {{ timeOf(it.topic.at) }}</span></div>
                      <div v-else-if="it.me" class="mp__notes mp__notes--me">
                        <div v-if="it.me.status === 'pending'" class="mp__n mp__n--wait"><q-spinner-dots size="16px" class="mp__n-icon" /><span>Your twin is answering · {{ elapsed(it.me.at) }}</span></div>
                        <template v-else>
                          <div v-if="it.me.status === 'error'" class="mp__n mp__n--error mp__n--tight"><span>{{ meErrorWords(it.me.error) }}</span></div>
                          <div class="mp__n mp__n--plain mp__me-acts">
                            <button v-if="it.me.status === 'error'" type="button" class="mp__link" :disabled="say.busy || me.busy || meBusyId === it.me.id" @click="retryMe(it.me)">Try again</button>
                            <button type="button" class="mp__link" :disabled="meBusyId === it.me.id" @click="deleteMe(it.me.id)">Delete</button>
                          </div>
                        </template>
                      </div>
                      <div v-else-if="it.meEnd" class="mp__notes">
                        <div class="mp__n mp__n--plain"><span>Only you see this conversation. It's kept on your MAIA until you delete it. <button type="button" class="mp__link" :disabled="me.busy" @click="clearMe">Delete all of it</button></span></div>
                      </div>

                      <!-- What happened to a request, and what the patient can do: right below it -->
                      <template v-else-if="it.row">
                        <div v-if="notesOf(it.row, side).length" class="mp__notes">
                          <div v-for="(n, i) in notesOf(it.row, side)" :key="i" class="mp__n" :class="`mp__n--${n.tone}`">
                            <q-spinner-dots v-if="n.spin" size="16px" class="mp__n-icon" />
                            <q-icon v-else-if="n.icon" :name="n.icon" size="15px" class="mp__n-icon" />
                            <span>{{ n.text }}<template v-if="n.since"> · {{ elapsed(n.since) }}</template></span>
                          </div>
                        </div>

                        <!-- S10 (Phone_First_Setup.md §6.6): someone who verified an email, asking in person -->
                        <div v-if="side === 'patient' && letInable(it.row) && !onlyThis[it.row.id]" class="mp__letin">
                          <div class="mp__letin-text">
                            <strong>{{ it.row.requester?.email }}</strong>, verified. Let them in to make {{ it.row.requester?.name || 'them' }} your doctor:
                            real names, and they may read your records and ask your MAIA anything. You can withdraw this any time.
                          </div>
                          <div v-if="letInError[it.row.id]" class="mp__n mp__n--error">{{ letInError[it.row.id] }}</div>
                          <button type="button" class="mp__btn mp__btn--primary" :disabled="busyId === it.row.id" @click="letIn(it.row)">{{ busyId === it.row.id ? 'Letting them in…' : 'Let them in' }}</button>
                          <button type="button" class="mp__link" :disabled="busyId === it.row.id" @click="onlyThis[it.row.id] = true">Decide this request only</button>
                        </div>
                        <template v-if="side === 'patient' && decidable(it.row) && (!letInable(it.row) || onlyThis[it.row.id])">
                          <div class="mp__actions">
                            <button type="button" class="mp__btn mp__btn--primary" :disabled="busyId === it.row.id" @click="decide(it.row, 'accept')">{{ onceLabel(it.row) }}</button>
                            <button v-for="(o, i) in optionsOf(it.row, 'less')" :key="`less${i}`" type="button" class="mp__btn mp__btn--outline" :disabled="busyId === it.row.id" @click="decide(it.row, 'accept', o.scopes)">{{ o.label }}</button>
                            <div class="mp__pair">
                              <button type="button" class="mp__btn mp__btn--plain" :disabled="busyId === it.row.id" @click="decide(it.row, 'decline')">Decline</button>
                              <button type="button" class="mp__btn mp__btn--plain mp__btn--danger" :disabled="busyId === it.row.id" @click="decide(it.row, 'block')">Ignore</button>
                            </div>
                          </div>
                          <!-- A rule MAIA suggests: boxed and square, apart from the conversation -->
                          <div v-for="(o, i) in optionsOf(it.row, 'rule')" :key="`rule${i}`" class="mp__policy">
                            <div class="mp__policy-head"><q-icon name="policy" size="16px" /> Suggested rule</div>
                            <div class="mp__policy-rule">“{{ o.sentence }}”</div>
                            <div v-if="o.broad" class="mp__policy-warn">No identity check: it covers anyone who has your request link.</div>
                            <div v-if="o.anything" class="mp__policy-warn">Your twin answers their questions from your whole record, not only what they name. MAIA knows them by the device they asked from.</div>
                            <template v-if="confirming === `${it.row.id}:${i}`">
                              <div class="mp__policy-warn">Add it? {{ o.anything ? 'Their later questions are then answered from your whole record without asking you.' : 'Later requests like this one are then answered without asking you.' }}<template v-if="sharingOff"> Sharing is turned off now, so that starts when you turn sharing on.</template></div>
                              <div v-if="ruleError" class="mp__n mp__n--error">{{ ruleError }}</div>
                              <div class="mp__pair">
                                <button type="button" class="mp__btn mp__btn--primary" :disabled="ruleSaving" @click="saveRule(it.row, o)">Add rule and {{ it.row.action === 'ask' ? 'answer' : 'share' }}</button>
                                <button type="button" class="mp__btn mp__btn--plain" :disabled="ruleSaving" @click="confirming = ''">Cancel</button>
                              </div>
                            </template>
                            <button v-else type="button" class="mp__btn mp__btn--outline" :disabled="busyId === it.row.id" @click="openRule(`${it.row.id}:${i}`)">{{ o.label }}</button>
                          </div>
                          <div class="mp__n mp__n--plain mp__n--after">{{ it.row.formIfShared === 'identified' ? 'They see real names, because you invited them.' : 'Names are replaced before anything from your records leaves.' }}</div>
                        </template>
                        <div v-if="side === 'patient' && it.row.status === 'pending' && (it.row.document || !it.row.route)" class="mp__n mp__n--plain mp__n--after">Decide this one in the Requests tab.</div>
                        <div v-if="side === 'patient' && error && errorRow === it.row.id" class="mp__n mp__n--error">{{ error }}</div>

                        <!-- The physician's own waiting request can be taken back -->
                        <div v-if="side === 'physician' && mineByRow.get(it.row.id)?.status === 'waiting' && seen(it.row) === 'waiting'" class="mp__actions">
                          <button type="button" class="mp__btn mp__btn--plain" @click="withdrawMine(it.row)">Withdraw this {{ isMessage(it.row) ? 'message' : 'request' }}</button>
                        </div>
                      </template>
                    </template>
                  </div></section>
                  <!-- The three questions to ask: written by the patient's private AI; on the patient's phone kept only on this screen,
                       on a guest's kept for their record and shown to the patient (Phone_First_Setup.md §6.11) -->
                  <section v-if="qFor(side)" class="mp__page mp__qpage" aria-label="3 questions to ask"><div class="mp__page-in">
                    <div class="mp__qabout">
                      <q-icon name="tips_and_updates" size="18px" />
                      <span>{{ tq.text ? `About ${qAbout(tq.title)} · ${timeOf(tq.at)}` : `About ${qAbout(convTitle(qFor(side)))}` }}</span>
                    </div>
                    <div v-if="tq.text" class="mp__msg mp__msg--theirs">
                      <div class="mp__label"><q-icon name="smart_toy" size="15px" /><span>MAIA twin</span><span class="mp__tag">written by AI</span></div>
                      <div class="mp__bubble mp__bubble--model"><div v-html="richText(tq.text)"></div></div>
                      <div class="mp__cap">{{ qWords.caption }}</div>
                    </div>
                    <div v-else-if="tq.pending" class="mp__blank">
                      <q-spinner-dots size="30px" color="grey-6" />
                      <div>{{ qWords.thinking }}</div>
                      <div class="mp__n">{{ qWords.from }} · {{ elapsed(tq.since) }}</div>
                    </div>
                    <div v-else-if="tq.error" class="mp__blank">
                      <q-icon name="error_outline" size="30px" color="grey-6" />
                      <div>{{ tq.error }}</div>
                      <button type="button" class="mp__btn mp__btn--outline" @click="askQuestions">Try again</button>
                    </div>
                    <div v-if="tq.note" class="mp__n mp__n--plain">{{ tq.note }}</div>
                    <div v-if="keepQ" class="mp__n mp__n--wait"><q-spinner-dots size="16px" class="mp__n-icon" /><span>Asking again · {{ elapsed(tq.since) }}</span></div>
                  </div></section>
                </div>
                <!-- Further up than the latest: back to it (src/utils/followLatest.ts) -->
                <button v-if="belowOf(side) && !onQ[side]" type="button" class="mp__down" :class="{ 'mp__down--new': belowOf(side) === 'new', 'mp__down--up': fresh[side] && at[side] < pagesOf(side).length - 1 }"
                        :aria-label="belowOf(side) === 'new' ? 'New below: go to the latest' : 'Go to the latest'" @click="toLatest(side, true)">
                  <template v-if="belowOf(side) === 'new'">New below</template><q-icon name="arrow_downward" size="18px" />
                </button>
                <button v-if="fresh[side] && at[side] < pagesOf(side).length - 1" type="button" class="mp__fresh" @click="goTo(side, pagesOf(side).length - 1)">
                  {{ fresh[side] === 1 ? 'New conversation' : `${fresh[side]} new conversations` }} <q-icon name="chevron_right" size="16px" />
                </button>
              </div>

              <!-- The entry area: to the other person, or to MAIA, chosen on Send -->
              <div class="mp__composer">
                <!-- Who said this: a voice nobody has named, on both phones; what it says waits until either phone taps a name (spec §4.4, v0.22) -->
                <div v-for="w in whoSaid(side)" :key="w.s.id" class="mp__voice" role="group" aria-label="Who said this?">
                  <div class="mp__voice-head"><q-icon name="record_voice_over" size="17px" /><span>Who said this?</span></div>
                  <div class="mp__voice-text">“{{ w.s.text }}”</div>
                  <div v-if="w.s.more" class="mp__n mp__n--plain">{{ w.s.more === 1 ? 'One more thing this voice said waits' : `${w.s.more} more things this voice said wait` }} for a name.</div>
                  <template v-if="namingOther(w.s, side)">
                    <div class="mp__othername" role="group" aria-label="Their name">
                            <input :ref="focusOnce" v-model="othering.name" class="mp__othername-input" type="text" maxlength="60" autocomplete="off" placeholder="Their name" aria-label="Their name"
                                   @keydown.enter.prevent="othering.name.trim() && nameOther(w.c, w.s)" />
                            <div class="mp__pair mp__pair--wrap">
                              <button type="button" class="mp__btn mp__btn--primary" :disabled="!othering.name.trim() || mic.naming === w.s.id" @click="nameOther(w.c, w.s)">Save</button>
                              <button type="button" class="mp__btn mp__btn--outline" :disabled="mic.naming === w.s.id" @click="nameOther(w.c, w.s, false)">{{ w.s.speaker === 'other' && w.s.name ? 'No name' : 'Without a name' }}</button>
                              <button type="button" class="mp__btn mp__btn--plain" :disabled="mic.naming === w.s.id" @click="othering.id = ''">Back</button>
                            </div>
                            <div class="mp__n mp__n--plain">What they said here is relabelled, and what they say next.</div>
                          </div>
                  </template>
                  <div v-else class="mp__pair mp__pair--wrap">
                    <button v-for="o in whoOptions(w.c)" :key="o.speaker" type="button" class="mp__btn" :class="o.speaker === 'other' ? 'mp__btn--plain' : 'mp__btn--primary'"
                            :disabled="mic.naming === w.s.id" @click="o.speaker === 'other' ? askOtherName(w.s, side) : nameSpeaker(w.c, w.s, o.speaker)">{{ o.label }}</button>
                  </div>
                </div>
                <template v-if="onQ[side] && qFor(side)">
                  <button v-if="keepQ" type="button" class="mp__keep" @click="tq.wanted = false">Keep this screen</button>
                  <div v-else class="mp__n mp__n--plain mp__qhint">Swipe right to go back to the conversation. Come back here to ask again.</div>
                </template>
                <template v-else-if="side === 'physician' && mirrorOnly">
                  <div v-if="guest" class="mp__entry mp__entry--mirror">
                    <textarea class="mp__input" rows="1" disabled :placeholder="`${guest.name} writes from their own phone`" :aria-label="`${guest.name} writes from their own phone`"></textarea>
                    <button type="button" class="mp__send" disabled aria-label="Send"><q-icon name="arrow_upward" size="20px" /></button>
                  </div>
                </template>
                <template v-else-if="side === 'physician'">
                  <div v-if="ask.stage === 'review' && ask.draft" class="mp__n mp__n--prompt">
                    <span>MAIA will ask for <strong>{{ draftWords(ask.draft) }}</strong>. {{ ask.draft.action === 'ask' ? 'It reworded your question: check it, then send.' : 'Your words go along as a message. Send when ready.' }}</span>
                    <button type="button" class="mp__link" :disabled="ask.busy" @click="cancelReview">Start over</button>
                  </div>
                  <div v-if="ask.note" class="mp__n mp__n--warn">
                    <span>{{ ask.note }}</span>
                    <button v-if="ask.offerMessage" type="button" class="mp__link" :disabled="ask.busy" @click="sendToPatient">Send it to {{ patientLabel }}</button>
                  </div>
                  <div v-if="ask.error" class="mp__n mp__n--error">{{ ask.error }}</div>
                  <div class="mp__entry">
                    <textarea v-model="ask.text" class="mp__input" :rows="rowsFor(ask.text)" maxlength="1000" :disabled="!asId || gone" :readonly="ask.busy"
                              :placeholder="physicianPlaceholder" aria-label="Write to the patient or ask their MAIA twin"
                              @input="ask.note = ''; ask.offerMessage = false" @keydown.enter.exact="onEnter($event, () => onSend('physician'))"></textarea>
                    <button type="button" class="mp__send" :disabled="!ask.text.trim() || ask.busy || !asId || gone" :aria-label="ask.stage === 'review' ? 'Send the request to MAIA' : 'Send'" @click="onSend('physician')">
                      <q-spinner v-if="ask.busy" size="18px" color="white" />
                      <q-icon v-else name="arrow_upward" size="20px" />
                    </button>
                  </div>
                </template>
                <template v-else>
                  <div v-if="say.busy && say.asking" class="mp__n mp__n--wait"><q-spinner-dots size="16px" class="mp__n-icon" /><span>Your twin is writing the answer · {{ elapsed(say.since) }}</span></div>
                  <div v-if="say.error" class="mp__n mp__n--error">{{ say.error }}</div>
                  <div v-if="!patientChannel && !onMe('patient') && !onSolo('patient') && pagesOf('patient').length && !shown('patient')?.blank" class="mp__n mp__n--plain">{{ noChannelWords }}</div>
                  <div v-else-if="patientChannel && patientUnseen && !onMe('patient')" class="mp__n mp__n--warn" role="status">{{ unseenWords(patientChannel.row) }}</div>
                  <div class="mp__entry">
                    <textarea v-model="say.text" class="mp__input" :rows="rowsFor(say.text)" maxlength="1000" :disabled="!patientChannel && !onMe('patient') && !onSolo('patient')" :readonly="say.busy"
                              :placeholder="patientPlaceholder" :aria-label="onMe('patient') || onSolo('patient') ? 'Ask your MAIA' : 'Write to the physician or ask your MAIA twin'"
                              @keydown.enter.exact="onEnter($event, () => onSend('patient'))"></textarea>
                    <button type="button" class="mp__send" :disabled="!say.text.trim() || say.busy || (onMe('patient') || onSolo('patient') ? me.busy : !patientChannel)" aria-label="Send" @click="onSend('patient')">
                      <q-spinner v-if="say.busy" size="18px" color="white" />
                      <q-icon v-else name="arrow_upward" size="20px" />
                    </button>
                  </div>
                </template>
              </div>

              <!-- +: a new topic or conversation, a guest, or a way in for someone (Phone_First_Setup.md §6.10) -->
              <div v-if="side === 'patient' && plus.open" class="mp__sheet-back mp__sheet-back--dim" @click.self="plus.open = false">
                <!-- Earlier guests: when they were last seen, how they joined, whether their access was stopped; the trash is the only way off this list -->
                <div v-if="plus.history" class="mp__sheet mp__sheet--scroll" role="dialog" aria-label="Earlier guests">
                  <button type="button" class="mp__sheet-back-btn" @click="plus.history = false"><q-icon name="chevron_left" size="22px" />Back</button>
                  <div class="mp__sheet-title">History</div>
                  <div v-for="g in pastGuests" :key="g.name" class="mp__guest">
                    <button type="button" class="mp__guest-open" @click="openGuest(g.name)">
                      <span class="mp__sheet-text">
                        <span class="mp__sheet-label">{{ g.name }}</span>
                        <span class="mp__sheet-sub">{{ statusOf(g) }}</span>
                        <span class="mp__pills"><span v-for="t in tagsOf(g)" :key="t" class="mp__pill">{{ t }}</span></span>
                      </span>
                    </button>
                    <button type="button" class="mp__guest-remove" :aria-label="`Remove ${g.name}`" :disabled="inv.busy" @click="removeGuest(g)"><q-icon name="delete_outline" size="21px" /></button>
                  </div>
                  <div v-if="!pastGuests.length" class="mp__n mp__n--plain">No earlier guests.</div>
                  <button type="button" class="mp__sheet-cancel" @click="plus.open = false">Cancel</button>
                </div>
                <div v-else class="mp__sheet mp__sheet--scroll" role="dialog" aria-label="New, your guests and invitations">
                  <button v-if="onMe('patient') && canNewTopic" type="button" class="mp__sheet-opt" @click="plus.open = false; newTopic()">
                    <q-icon name="add_comment" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">New topic</span><span class="mp__sheet-sub">Your MAIA forgets what came before.</span></span>
                  </button>
                  <button v-else-if="physicianOf(shown('patient')) && !shown('patient')?.blank && canStart('patient')" type="button" class="mp__sheet-opt" @click="plusWith(physicianOf(shown('patient')))">
                    <q-icon name="add_comment" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">New conversation with {{ physicianOf(shown('patient')) }}</span><span class="mp__sheet-sub">A fresh page with the guest on screen.</span></span>
                  </button>
                  <!-- Just me going on: the patient ends it here -->
                  <div v-if="visit && visit.how === 'just-me'" class="mp__guest mp__guest--badge">
                    <button type="button" class="mp__guest-open" @click="plus.open = false; toVisit('patient')">
                      <q-icon name="record_voice_over" size="22px" class="mp__sheet-icon" />
                      <span class="mp__sheet-text"><span class="mp__sheet-label">Just me is on</span><span class="mp__sheet-sub">Since {{ timeOf(visit.openedAt) }} · no guest</span></span>
                    </button>
                    <span class="mp__guest-acts"><button type="button" class="mp__link mp__guest-end" @click="endVisit">End</button></span>
                  </div>
                  <template v-if="currentGuest || pastGuests.length">
                    <div class="mp__sheet-title">Your guests</div>
                    <!-- The current guest's badge: it stays a while after they leave, in case they come back -->
                    <div v-if="currentGuest" class="mp__guest mp__guest--badge">
                      <button type="button" class="mp__guest-open" @click="openGuest(currentGuest.name)">
                        <span class="mp__face" :class="{ 'mp__face--here': currentGuest.here }" aria-hidden="true">{{ initialsOf(currentGuest.name) }}</span>
                        <span class="mp__sheet-text">
                          <span class="mp__sheet-label">{{ currentGuest.name }}</span>
                          <span class="mp__sheet-sub" :class="{ 'mp__here': currentGuest.here }">{{ statusOf(currentGuest) }}</span>
                          <span class="mp__pills"><span v-for="t in tagsOf(currentGuest)" :key="t" class="mp__pill">{{ t }}</span></span>
                        </span>
                      </button>
                      <!-- Stop access moves them to History; only its trash takes them off the list -->
                      <span class="mp__guest-acts">
                        <button v-if="visit && visit.physicianName === currentGuest.name" type="button" class="mp__link mp__guest-end" @click="endVisit">End visit</button>
                        <button type="button" class="mp__link mp__link--danger mp__guest-end" :disabled="inv.busy" @click="stopGuest(currentGuest)">Stop access</button>
                      </span>
                    </div>
                    <button v-if="pastGuests.length" type="button" class="mp__sheet-opt mp__sheet-opt--row" @click="plus.history = true">
                      <q-icon name="history" size="22px" class="mp__sheet-icon" />
                      <span class="mp__sheet-text"><span class="mp__sheet-label">History</span><span class="mp__sheet-sub">{{ pastGuests.length === 1 ? '1 earlier guest' : `${pastGuests.length} earlier guests` }}</span></span>
                      <q-icon name="chevron_right" size="22px" class="mp__sheet-more" />
                    </button>
                  </template>
                  <div class="mp__sheet-title">Invite</div>
                  <button type="button" class="mp__sheet-opt" :disabled="soloStart.busy" @click="startJustMe">
                    <q-icon name="person" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">Just me</span><span class="mp__sheet-sub">No invitation. Help support the conversation in-person, on a phone call or Zoom.</span></span>
                  </button>
                  <div v-if="soloStart.error" class="mp__n mp__n--error">{{ soloStart.error }}</div>
                  <button type="button" class="mp__sheet-opt" @click="openCard('here')">
                    <q-icon name="qr_code_scanner" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">Someone here now</span><span class="mp__sheet-sub">A code they scan with their phone: one use, ten minutes, no email.</span></span>
                  </button>
                  <button type="button" class="mp__sheet-opt" @click="openCard('link')">
                    <q-icon name="link" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">Send an invitation link</span><span class="mp__sheet-sub">For a patient portal or a video call. It works once, and can be passed on.</span></span>
                  </button>
                  <button type="button" class="mp__sheet-opt" @click="openCard('qr')">
                    <q-icon name="qr_code_2" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">Your MAIA card</span><span class="mp__sheet-sub">Anyone can scan it to ask your MAIA. Add it to Wallet.</span></span>
                  </button>
                  <button type="button" class="mp__sheet-cancel" @click="plus.open = false">Cancel</button>
                </div>
              </div>

              <!-- The physician's +: a new conversation, or their record of this patient as a PDF in Files -->
              <div v-if="side === 'physician' && live && docSheet" class="mp__sheet-back mp__sheet-back--dim" @click.self="docSheet = false">
                <div class="mp__sheet" role="dialog" aria-label="New conversation, or save the patient record">
                  <button type="button" class="mp__sheet-opt" :disabled="!canStart(side)" @click="docSheet = false; startNew(side)">
                    <q-icon name="add_comment" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">New conversation</span><span class="mp__sheet-sub">A fresh page with {{ patientLabel }}.</span></span>
                  </button>
                  <button type="button" class="mp__sheet-opt" :disabled="!pagesOf('physician').some((c) => !c.blank)" @click="docSheet = false; makeRecord()">
                    <q-icon name="picture_as_pdf" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">Save the patient record in my Files</span><span class="mp__sheet-sub">A PDF of every conversation with {{ patientLabel }}, with the record pages MAIA cited to you.</span></span>
                  </button>
                  <!-- In a visit the way to the list is here, not beside the conversation where a stray tap finds it -->
                  <a v-if="visit" href="/c?list" class="mp__sheet-opt">
                    <q-icon name="groups" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">Your patients</span><span class="mp__sheet-sub">Every patient you can open here. The visit stays on.</span></span>
                  </a>
                  <button type="button" class="mp__sheet-cancel" @click="docSheet = false">Cancel</button>
                </div>
              </div>
              <div v-if="side === 'physician' && live && record.open" class="mp__sheet-back mp__sheet-back--top" @click.self="record.open = false">
                <div class="mp__card" role="dialog" aria-label="Your record of this patient">
                  <div class="mp__card-head">
                    <span>Your record of {{ patientLabel }}</span>
                    <button type="button" class="mp__nav" aria-label="Close" @click="record.open = false"><q-icon name="close" size="20px" /></button>
                  </div>
                  <div v-if="record.busy" class="mp__n mp__n--wait"><q-spinner-dots size="16px" class="mp__n-icon" /><span>Making the PDF{{ record.pages ? ` · ${record.pages} cited ${record.pages === 1 ? 'page' : 'pages'}` : '' }}</span></div>
                  <div v-else-if="record.error" class="mp__n mp__n--error">{{ record.error }}</div>
                  <template v-else-if="record.file">
                    <div class="mp__n mp__n--plain">
                      {{ record.conversations === 1 ? 'One conversation' : `${record.conversations} conversations` }}{{ record.pages ? `, and the ${record.pages === 1 ? 'page' : `${record.pages} pages`} MAIA cited to you` : '' }}, in {{ record.file.name }}.
                      {{ onApple ? 'In the share sheet, choose Save to Files.' : '' }}
                      {{ record.missing ? `${record.missing === 1 ? 'One answer' : `${record.missing} answers`} shown earlier ${record.missing === 1 ? 'is' : 'are'} not in it: MAIA keeps an answer for an hour.` : '' }}
                    </div>
                    <div class="mp__pair">
                      <button type="button" class="mp__btn mp__btn--primary" @click="saveRecord">{{ onApple ? 'Save to Files' : 'Download the PDF' }}</button>
                    </div>
                    <div v-if="record.saved" class="mp__n mp__n--ok"><q-icon name="check_circle" size="15px" class="mp__n-icon" /><span>Saved. It is yours to keep: MAIA keeps no copy of it.</span></div>
                  </template>
                </div>
              </div>

              <!-- The three ways in: someone here now, an invitation link, and the MAIA card (the request address;
                   S9, Phone_First_Setup.md §6.6, §6.10; server/routes/invitations.js) -->
              <!-- Over a blank screen: the conversation behind it may be with someone else -->
              <div v-if="side === 'patient' && inv.open" class="mp__sheet-back mp__sheet-back--top mp__sheet-back--blank" @click.self="inv.open = false">
                <div class="mp__card" role="dialog" :aria-label="cardTitle">
                  <div class="mp__card-head">
                    <span>{{ cardTitle }}</span>
                    <button type="button" class="mp__nav" aria-label="Close" @click="closeCard"><q-icon name="close" size="20px" /></button>
                  </div>
                  <!-- Someone here now: a one-time code, ten minutes, a name only (D13) -->
                  <template v-if="inv.view === 'here'">
                    <img v-if="inv.hereImg && hereLeft > 0" :src="inv.hereImg" class="mp__qr mp__qr--big" alt="QR code of a one-time invitation" />
                    <div v-else-if="!inv.error && hereLeft > 0" class="mp__qr mp__qr--big mp__qr--wait"><q-spinner size="28px" color="grey-7" /></div>
                    <div v-if="inv.error" class="mp__n mp__n--error">{{ inv.error }}</div>
                    <template v-else-if="inv.here && hereLeft > 0">
                      <div class="mp__qr-label"><div class="mp__qr-id">Works once · {{ clockOf(hereLeft) }} left</div></div>
                      <div class="mp__n mp__n--plain">
                        They scan it with their phone's camera and type their name, and they're in{{ inv.here.anything ? ': they may read your records and ask MAIA anything, with real names' : '; each of their questions waits for you' }}.
                        {{ inv.emailInPerson ? 'You ask for an email in person too, so they verify one first.' : 'No email.' }}
                      </div>
                      <div class="mp__inv-actions">
                        <button type="button" class="mp__chip" @click="closeCard">Done</button>
                        <button type="button" class="mp__chip" :disabled="inv.busy" @click="makeHere(!inv.here.anything)">{{ inv.here.anything ? 'Ask me first instead' : 'Let them ask anything' }}</button>
                      </div>
                    </template>
                    <template v-else-if="inv.here">
                      <div class="mp__n mp__n--plain">This code expired unused.</div>
                      <div class="mp__inv-actions"><button type="button" class="mp__chip" :disabled="inv.busy" @click="makeHere(inv.here.anything)">Make a new code</button></div>
                    </template>
                  </template>
                  <template v-else-if="inv.view === 'qr'">
                    <img v-if="inv.qrImg" :src="inv.qrImg" class="mp__qr mp__qr--big" alt="QR code of your request link" />
                    <div v-else-if="!inv.qrError" class="mp__qr mp__qr--big mp__qr--wait"><q-spinner size="28px" color="grey-7" /></div>
                    <div v-if="inv.qrImg && inv.qrLabel.length" class="mp__qr-label">
                      <div class="mp__qr-name">{{ inv.qrLabel[0] }}</div>
                      <div v-if="inv.qrLabel[1]" class="mp__qr-id">{{ inv.qrLabel[1] }}</div>
                    </div>
                    <div v-if="inv.qrError" class="mp__n mp__n--error">{{ inv.qrError }}</div>
                    <div class="mp__n mp__n--plain">Anyone can scan it to ask your MAIA. They verify an email unless they say they're with you; then their request waits here until you let them in.</div>
                    <div class="mp__inv-actions">
                      <button type="button" class="mp__chip" @click="closeCard">Done</button>
                      <button type="button" class="mp__chip" :disabled="!inv.qrSave" @click="saveQr"><q-icon name="download" size="16px" />{{ onApple ? 'Add to Photos and Wallet' : 'Save image' }}</button>
                    </div>
                    <!-- Wallet makes a pass from a photo of a code itself (iOS 27): no pass of MAIA's own is needed -->
                    <div v-if="onApple" class="mp__n mp__n--plain">Choose Save Image, which puts it in Photos. Then in Photos, swipe up on it and tap Add Pass to Wallet.</div>
                    <div v-if="inv.saved" class="mp__n mp__n--plain">{{ inv.saved }}</div>
                    <label class="mp__tick">
                      <input type="checkbox" :checked="inv.emailInPerson" :disabled="inv.busy" @change="saveEmailInPerson(($event.target as HTMLInputElement).checked)" />
                      <span>Ask for an email in person too</span>
                    </label>
                  </template>
                  <template v-else-if="inv.made">
                    <div class="mp__n mp__n--plain">Send this link to {{ inv.made.name }}. It works once: whoever opens it first and continues with a passkey holds it{{ inv.made.askEmail ? ', after verifying an email' : '' }}.</div>
                    <img v-if="inv.qr" :src="inv.qr" class="mp__qr" alt="QR code of the invitation link" />
                    <div class="mp__inv-link">{{ inv.made.url }}</div>
                    <div class="mp__inv-actions">
                      <button type="button" class="mp__chip" @click="copyInvite(inv.made.url || '')"><q-icon name="content_copy" size="16px" />{{ inv.copied ? 'Copied' : 'Copy' }}</button>
                      <button v-if="canShare" type="button" class="mp__chip" @click="shareInvite(inv.made.url || '')"><q-icon name="ios_share" size="16px" />Share</button>
                      <button type="button" class="mp__chip" @click="inv.made = null; inv.qr = ''">Done</button>
                    </div>
                  </template>
                  <template v-else>
                    <label class="mp__field"><span>Physician's name, as you know them</span>
                      <input v-model="inv.name" class="mp__line" maxlength="60" placeholder="Dr. Lee Park" @keydown.enter="makeInvite" />
                    </label>
                    <label class="mp__tick">
                      <input v-model="inv.anything" type="checkbox" />
                      <span>{{ inv.name.trim() || 'They' }} may read my records and ask MAIA anything about them, with real names.</span>
                    </label>
                    <div class="mp__n mp__n--plain">{{ inv.anything ? 'They get your records, or an answer written by AI from your whole record, without asking you. You can withdraw this any time.' : 'Each of their questions waits for you. Answers you share use real names.' }}</div>
                    <label class="mp__tick">
                      <input v-model="inv.askEmail" type="checkbox" />
                      <span>Ask for their email</span>
                    </label>
                    <label class="mp__field"><span>The link stays open for</span>
                      <select v-model.number="inv.days" class="mp__line"><option :value="1">1 day</option><option :value="7">7 days</option><option :value="30">30 days</option></select>
                    </label>
                    <div v-if="inv.anything && !sharingOn" class="mp__n mp__n--warn">Sharing is off in Sharing Policies, so their questions will wait for you until you turn it on.</div>
                    <div v-if="inv.error" class="mp__n mp__n--error">{{ inv.error }}</div>
                    <button type="button" class="mp__primary" :disabled="!inv.name.trim() || inv.busy" @click="makeInvite">{{ inv.busy ? 'Making the link…' : 'Make the invitation link' }}</button>
                  </template>
                  <div v-if="inv.view === 'link' && inv.list.length" class="mp__inv-list">
                    <div class="mp__inv-title">Links not used yet</div>
                    <div v-for="i in inv.list" :key="i.id" class="mp__inv-row">
                      <div class="mp__inv-who">
                        <span>{{ i.name }}</span>
                        <span class="mp__inv-state">{{ invState(i) }}</span>
                      </div>
                      <button v-if="i.url" type="button" class="mp__link" @click="copyInvite(i.url)">Copy link</button>
                      <button type="button" class="mp__link mp__link--danger" :disabled="inv.busy" @click="withdrawInvite(i)">Withdraw</button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Send: to the other person, or to MAIA -->
              <!-- A guest just arrived: listen to the visit? The microphone opens from this tap (v0.22) -->
              <div v-if="side === 'patient' && listenOffer" class="mp__sheet-back">
                <div class="mp__card" role="alertdialog" aria-label="Activate listening">
                  <div class="mp__card-head"><span>Activate listening</span></div>
                  <div v-if="visit?.how === 'just-me'" class="mp__n mp__n--plain">Your phone listens to the conversation, in the room or on speaker, and writes out what is said. The first time each voice speaks, tap who it is: you, or someone else with their name.</div>
                  <div v-else class="mp__n mp__n--plain">{{ listenOffer }} is your guest. Your phone listens to the visit and writes out what is said. The first time each voice speaks, either phone taps who it is.</div>
                  <div v-if="!speech.enabled" class="mp__n mp__n--warn">The audio goes to {{ speech.provider }} to be written out and isn’t kept. What was said is kept with the conversation until you delete it.</div>
                  <div class="mp__pair">
                    <button type="button" class="mp__btn mp__btn--primary" :disabled="hear.starting" @click="activateListening">Activate listening</button>
                    <button type="button" class="mp__btn mp__btn--plain" @click="declineListening">Not now</button>
                  </div>
                </div>
              </div>
              <!-- Before they go: a passkey to come back with, and their record as a PDF (Phone_First_Setup.md §6.10) -->
              <div v-if="side === 'physician' && live && leaving" class="mp__sheet-back" @click.self="leaving = false">
                <div class="mp__card" role="alertdialog" aria-label="Sign out?">
                  <div class="mp__card-head"><span>Sign out?</span></div>
                  <div class="mp__n mp__n--plain">{{ visit ? `This ends your visit with ${patientLabel}.` : '' }} What was said and asked stays on {{ patientLabel }}'s MAIA.</div>
                  <template v-if="noPasskey">
                    <div class="mp__n mp__n--warn">You haven't saved a passkey. Without one, you won't see what {{ patientLabel }} writes after you leave, and you may need a new invitation to come back.</div>
                    <div class="mp__pair">
                      <button type="button" class="mp__btn mp__btn--primary" :disabled="guestMe.busy" @click="savePasskey">{{ guestMe.busy ? 'Saving…' : 'Save a passkey' }}</button>
                    </div>
                  </template>
                  <div v-else-if="guestMe.saved" class="mp__n mp__n--ok"><q-icon name="check_circle" size="15px" class="mp__n-icon" /><span>Passkey saved. Sign in with it to come back, on this phone or another.</span></div>
                  <div v-if="guestMe.error" class="mp__n mp__n--error">{{ guestMe.error }}</div>
                  <template v-if="hasRecord">
                    <div class="mp__n mp__n--plain">Keep a copy: every conversation with {{ patientLabel }}, with the pages MAIA cited to you, as a PDF. MAIA keeps no copy of it.</div>
                    <div v-if="record.busy" class="mp__n mp__n--wait"><q-spinner-dots size="16px" class="mp__n-icon" /><span>Making the PDF</span></div>
                    <div v-else-if="record.error" class="mp__n mp__n--error">{{ record.error }}</div>
                    <div v-if="record.saved" class="mp__n mp__n--ok"><q-icon name="check_circle" size="15px" class="mp__n-icon" /><span>Saved.</span></div>
                    <div v-else class="mp__pair">
                      <button v-if="record.file" type="button" class="mp__btn mp__btn--outline" @click="saveRecord">{{ onApple ? 'Save the PDF to Files' : 'Download the PDF' }}</button>
                      <button v-else type="button" class="mp__btn mp__btn--outline" :disabled="record.busy" @click="makeRecord(false)">Make the PDF</button>
                    </div>
                  </template>
                  <div class="mp__pair">
                    <button type="button" class="mp__btn" :class="noPasskey ? 'mp__btn--plain' : 'mp__btn--primary'" @click="leaving = false; emit('sign-out')">Sign out</button>
                    <button type="button" class="mp__btn mp__btn--plain" @click="leaving = false">Not now</button>
                  </div>
                </div>
              </div>
              <!-- The patient stopped them, ended the visit or deleted the conversation: the phone stays where it was, and says so (Phone_First_Setup.md §6.10) -->
              <div v-if="side === 'physician' && live && cut.kind && !leaving" class="mp__sheet-back">
                <div class="mp__card" role="alertdialog" :aria-label="cutTitle">
                  <div class="mp__card-head"><span>{{ cutTitle }}</span></div>
                  <div class="mp__n mp__n--plain">{{ cutWords }}</div>
                  <div v-if="cut.asked && !cut.answer" class="mp__n mp__n--plain" role="status">
                    <q-spinner size="14px" /> You asked at {{ timeOf(cut.asked) }}. {{ patientLabel }}'s phone shows it; when they let you in, your conversation goes on here.
                  </div>
                  <div v-else-if="cut.answer === 'no'" class="mp__n mp__n--warn" role="status">
                    {{ patientLabel }} said not now.{{ againAt > now ? ` You can ask again at ${timeOf(new Date(againAt).toISOString())}.` : '' }}
                  </div>
                  <div v-if="cut.error" class="mp__n mp__n--error" role="alert">{{ cut.error }}</div>
                  <div class="mp__pair">
                    <button v-if="!cut.asked || cut.answer === 'no'" type="button" class="mp__btn mp__btn--primary" :disabled="cut.busy || againAt > now" @click="askRestart">Ask to Restart</button>
                    <button type="button" class="mp__btn mp__btn--plain" @click="closeConversation">Close Conversation</button>
                  </div>
                </div>
              </div>
              <!-- A command its person just said: done only with a tap, and gone once anyone says more (spec §4.4, v0.22) -->
              <div v-for="cmd in commandFor(side)" :key="cmd.s.id" class="mp__sheet-back" @click.self="dropCommand(cmd)">
                <div class="mp__card" role="alertdialog" :aria-label="COMMAND_WORDS[cmd.s.command!].title">
                  <div class="mp__card-head"><span>{{ COMMAND_WORDS[cmd.s.command!].title }}</span></div>
                  <div class="mp__n mp__n--plain">You said “{{ cmd.s.text }}”</div>
                  <div v-if="cmd.s.command === 'sign-out' && side === 'physician' && noPasskey" class="mp__n mp__n--warn">
                    You haven't saved a passkey, so after signing out you may need a new invitation to come back.
                  </div>
                  <div class="mp__pair">
                    <button type="button" class="mp__btn mp__btn--primary" @click="runCommand(side, cmd)">{{ COMMAND_WORDS[cmd.s.command!].go }}</button>
                    <button type="button" class="mp__btn mp__btn--plain" @click="dropCommand(cmd)">Not now</button>
                  </div>
                </div>
              </div>
              <div v-if="sheet[side]" class="mp__sheet-back" @click.self="sheet[side] = false">
                <div class="mp__sheet" role="dialog" :aria-label="`Send to`">
                  <div class="mp__sheet-title">Send to</div>
                  <button v-for="o in sheetOptions(side)" :key="o.key" type="button" class="mp__sheet-opt" :disabled="o.disabled" @click="choose(side, o.key)">
                    <q-icon :name="o.icon" size="22px" class="mp__sheet-icon" />
                    <span class="mp__sheet-text"><span class="mp__sheet-label">{{ o.label }}</span><span class="mp__sheet-sub">{{ o.sub }}</span></span>
                  </button>
                  <button type="button" class="mp__sheet-cancel" @click="sheet[side] = false">Cancel</button>
                </div>
              </div>
              <div class="mp__home"></div>
            </div>
          </div>
        </div>
        <div v-if="!live" class="mp__note">{{ noteOf(side) }}</div>
      </div>
    </div>
    <PdfViewerModal v-model="pdf.show" :file="pdf.file || undefined" :initial-page="pdf.page" />
  </div>
</template>

<script setup lang="ts">
/**
 * Mobile Preview (a Workbook tab the patient turns on in More features): two phone screens, the patient's and the physician's, showing a live three-way conversation between the physician, the patient's MAIA twin and the patient, as in an exam room.
 *
 * A conversation is a page: the requests one `maia_thread` names (spec
 * §3.2.3), what the twin answered, and what the patient sent, in time
 * order, each request's status lines and buttons right below it. Each phone
 * pages on its own; + starts a new conversation. Every Send asks where it
 * goes:
 *   physician → MAIA     a request drafted from the words (src/gnap), sent on a second tap
 *   physician → patient  a message: a `notify` request MAIA never answers
 *   patient → physician  their own words (POST …/requests/:id/reply)
 *   patient → MAIA       a private chat turn with their own private AI and whole record (POST …/requests/:id/ask);
 *                        only the patient sees the answer, then shares it or keeps it (POST …/requests/:id/ask/share);
 *                        a question the patient said aloud is asked the same way from a button under it (`said`)
 * The physician's phone shows what the server would tell the requester
 * (GET …/requests/:id/requester-view): a request the patient ignored still
 * looks like waiting there.
 *
 * A bubble is white when a person wrote it and light gray when the twin
 * did; status, alerts and prompts are small and never drawn as bubbles; a
 * rule MAIA suggests is in a square box. A page of the source file an
 * answer cites, "(p. 12)", opens in the PDF viewer on either phone.
 */
import { ref, computed, reactive, onMounted, onUnmounted, watch, nextTick, type ComponentPublicInstance, type Directive } from 'vue';
import { useQuasar } from 'quasar';
import PdfViewerModal from './PdfViewerModal.vue';
import { SCOPE_OPTIONS, PURPOSE_OPTIONS, type PolicyCard } from '../utils/policyCards';
import { answerToHtml, compactCitations, draftWords } from '../gnap/requestForm';
import { hear, openMic, startListening, stopListening, goOnNow, halt, followVisit, onListeningChange, DEVICE, type Visit, type ListenTarget } from '../speech/visitListening';
import { visitScreens, guestSignedOutSince } from '../composables/useVisitScreens';
import { isQuestion, withoutWake } from '../speech/question';
import {
  draftRequest, startRequest, loadRequests, loadInstance, saveRequest, poll, withdraw, readAnswer,
  type SavedRequest, type SavedInstance, type Draft, type Answer, type PatientEntry, claimLetInDevice
} from '../gnap/client';
import { followLatest, type Below, type Follower } from '../utils/followLatest';
import { syncRequestLog } from '../utils/requestLog';
import { useFolderPdfs } from '../composables/useFolderPdfs';
import QRCode from 'qrcode';
import { saveClinicianPasskey } from '../utils/clinicianPasskey';
import { onAppleMobile, saveImage, labelledQr, qrLabelLines } from '../utils/qrImage';
import { recordPdf, recordFileName, type RecordConversation, type RecordEntry, type RecordPage } from '../utils/recordPdf';

/**
 * `userId`: the patient's own preview of both phones. `clinicianAsId`: the
 * live page of a clinician the patient invited (ClinicianPage.vue): their
 * phone alone, full screen, drawn from what their own device is told
 * (GET /gnap/clinician/patients/:asId/conversations), never from the
 * patient's request list.
 */
const props = defineProps<{
  userId?: string;
  /** The invited clinician's own phone (/c/<asId>). */
  clinicianAsId?: string;
  /** The patient's own phone (step 4): their side at full screen, as a phone opens MAIA (PatientPhone.vue). */
  patientPhone?: boolean;
  /** Open with the + sheet showing: S8's Invite a doctor (Phone_First_Setup.md §6.6, §6.10). */
  startWithQr?: boolean;
}>();
const live = computed(() => !!props.clinicianAsId);
/** One person's own phone, at full screen: the clinician's or the patient's. */
const fullScreen = computed(() => live.value || !!props.patientPhone);
/** The clinician's invitation was withdrawn while their phone was open. */
const gone = ref(false);
/** The server no longer knows this browser's sign-in (it lasts a day): every read and send fails until a new one. */
const signedOut = ref(false);
const reloadPage = () => { window.location.reload(); };
/** A short status line under a phone's app bar ("… accepted your invitation"). */
const flash = reactive<Record<Side, string>>({ patient: '', physician: '' });
const flashTimers: Partial<Record<Side, ReturnType<typeof setTimeout>>> = {};
const showFlash = (side: Side, text: string) => {
  flash[side] = text;
  clearTimeout(flashTimers[side]);
  flashTimers[side] = setTimeout(() => { flash[side] = ''; }, 10000);
};
/** The pages of the patient's file this clinician may open: cited to them with real names (server/routes/invitations.js). */
const livePages = ref<Set<number>>(new Set());
const emit = defineEmits<{ changed: []; 'full-app': []; 'sign-out': []; closed: [kind: 'stopped' | 'ended' | 'deleted'] }>();
const { saveSharingPoliciesPdf } = useFolderPdfs();
const $q = useQuasar();

type Side = 'patient' | 'physician';
const SIDES: Side[] = ['patient', 'physician'];

interface ExplainOption { kind: 'once' | 'rule' | 'less' | 'edit-rule' | 'not-now'; label: string; sentence?: string; broad?: boolean; anything?: boolean; scopes?: string[]; card?: PolicyCard }
/** A question the patient asked their twin here, privately, and whether they shared the answer. */
interface TwinAsk {
  at: string; question: string; thread?: string; sharedAt?: string; keptAt?: string; form?: 'identified' | 'pseudonymized'; said?: string;
  /** Written by the patient's private AI (`generated`), or the records themselves, read under the patient's own policy (spec §3.2.4). */
  answer?: string; records?: RecordPart[]; unavailable?: string[]; generated?: boolean;
}
interface Row {
  id: string;
  fromAlias?: string | null;
  groupName?: string | null;
  requester?: { name?: string | null; email?: string | null; emailVerified?: boolean; invited?: boolean; withPatient?: boolean } | null;
  resource: string;
  action?: string;
  what?: string;
  question?: string | null;
  formIfShared?: 'identified' | 'pseudonymized';
  sharedWhat?: string;
  explain?: { reasons: Array<{ code: string; sentence: string }>; options: ExplainOption[] };
  purpose: string;
  payload?: unknown;
  /** The conversation the requester's client put it in (`maia_thread`). */
  thread?: string | null;
  receivedAt: string;
  decidedAt?: string | null;
  status: string;
  route?: string | null;
  autonomous?: boolean;
  decidedBySentence?: string | null;
  document?: { title: string } | null;
  /** What the patient sent: their own words, or a question they asked their twin. `replyOnly` when that was the whole answer. */
  replies?: PatientEntry[];
  replyOnly?: boolean;
  /** What the patient asked their twin here, privately; `twinForm` is how a shared answer leaves. */
  twinAsks?: TwinAsk[];
  twinForm?: 'identified' | 'pseudonymized';
  /** Drafted from what the physician said in the visit (spec §4.4): that statement. */
  spoken?: string | null;
}
interface RecordPart { datatype: string; label: string; count: number; text: string }
interface RequesterView {
  state: 'waiting' | 'ready' | 'declined' | 'stopped' | 'withdrawn' | 'expired';
  silent: boolean;
  response: null | {
    type: 'answer' | 'records' | 'document' | 'notice' | 'nothing' | 'document-added' | 'reply';
    answer?: string; text?: string; collected?: boolean; kept?: boolean; preparing?: boolean; failed?: boolean;
    form?: 'identified' | 'pseudonymized';
    basedOn?: Array<{ label: string; count?: number }>;
    records?: RecordPart[];
    replies?: PatientEntry[];
    attribution?: string;
  };
}
/** One conversation: its requests, what the patient sent into it (from any request of theirs), and what they asked their twin in it. */
interface Conv { id: string; rows: Row[]; entries: Array<{ row: Row; e: PatientEntry; i: number }>; asks: Array<{ row: Row; a: TwinAsk }>; start: number; blank?: boolean; physician?: string; spoken?: boolean; me?: boolean; solo?: boolean }
/** Me and my MAIA (Phone_First_Setup.md §6.9; server/gnap/my-maia.js): one exchange with the twin, or a topic line. */
interface MeEntry {
  id: string; kind: 'ask' | 'topic'; at: string; question?: string; status?: 'pending' | 'done' | 'error'; error?: string; answeredAt?: string;
  /** Written by the patient's private AI (`generated`), or the records themselves, read under their own policy (spec §3.2.4). */
  generated?: boolean; answer?: string; model?: string | null; records?: RecordPart[]; unavailable?: string[];
  /** Asked on a Just me page (§6.10), and the statement it was said in. */
  thread?: string; said?: string;
}
/** One message on a phone: who wrote it, to whom, and whether a person or the twin did. */
interface Bubble {
  mine: boolean; model: boolean; icon: string; label: string; tag?: string; at?: string | null;
  text?: string; html?: string; records?: RecordPart[]; caption?: string;
  /** Said aloud: heard, not something this phone's person has to read. */
  aloud?: boolean;
  /** Someone else who spoke: their label is a tap to give them a name. */
  rename?: { c: Conv; s: Statement };
}
/** A status line, alert or prompt: small. `since` adds a running time. */
interface Note { text: string; tone: 'plain' | 'wait' | 'ok' | 'warn' | 'off'; icon?: string; spin?: boolean; since?: string | null }
/** A page is these, in time order. `ask` is the Share-or-keep prompt under a twin's private answer. */
interface Item { key: string; t: number; rank: number; seq: number; bubble?: Bubble; row?: Row; note?: Note; ask?: { row: Row; a: TwinAsk }; said?: { c: Conv; s: Statement; naming: Naming }; saidEnd?: Conv; me?: MeEntry; topic?: MeEntry; meEnd?: boolean; guestQ?: QSet }
/** How a statement nobody has named is named here: its whole voice (the listening phone, once per voice), just it, or not here. */
type Naming = 'one' | null;

// What was said in a visit (spec §4.4; server/routes/encounters.js): each statement with who said it.
type Speaker = 'physician' | 'patient' | 'other';
interface Suggestion { action: 'read' | 'ask'; datatypes: string[]; period?: { start?: string | null; end?: string | null } | null; question?: string | null; words?: string; toMaia?: boolean }
/** toMaia: said with MAIA's name first (or just after it), so the physician's phone sends it without a tap (spec §4.4, v0.21). */
interface Statement {
  id: string; at: string; by: Side; speaker: Speaker | null; voice: string | null; text: string; session?: string; suggestion?: Suggestion; sent?: string; toMaia?: boolean;
  /** Unnamed (server/gnap/encounters.js encounterView): the first of a voice asks who it is, with how many more wait; the rest wait. */
  nameMe?: boolean; more?: number; held?: boolean;
  /** Someone else's name, when a phone gave one. */
  name?: string;
  /** A command to its person's own phone, asked before it is done. */
  command?: 'sign-out' | 'stop-listening' | 'new-conversation' | 'save-record';
}
interface Encounter { thread: string; physicianName: string; createdAt: string; listening: { by: Side; since: string } | null; visitAt?: string; solo?: boolean; statements: Statement[] }

/** The most requests kept: the newest ones. */
const MAX_ROWS = 80;
const LIVE_MS = 4000;
const MAX_REPLIES = 10;
/** A token is good for an hour: after that the requester can read nothing more of a request. */
const READ_MS = 60 * 60 * 1000;
/** The preview's own requests are kept apart from the request page's (`/r/<asId>`). */
const store = () => (live.value ? 'clinician' : 'preview');
const ROW_PREFIX = 'asreq_gnap_';

const rows = ref<Row[]>([]);
const patientName = ref('');
const patientLabel = computed(() => patientName.value || 'the patient');
const views = reactive<Record<string, RequesterView | undefined>>({});
const viewFor = new Map<string, string>(); // request id → what its view was loaded for
const busyId = ref('');
const error = ref('');
const errorRow = ref('');
const now = ref(Date.now());

const q = () => `userId=${encodeURIComponent(props.userId || '')}`;
const sides = computed<Side[]>(() => (live.value ? ['physician'] : props.patientPhone ? ['patient'] : SIDES));
const post = (url: string, body: Record<string, unknown> = {}) => fetch(url, {
  method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ userId: props.userId, ...body })
});
const ms = (iso?: string | null) => { const n = Date.parse(iso || ''); return Number.isFinite(n) ? n : 0; };
const newThread = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
};

// ── Conversations ───────────────────────────────────────────────────────
const isMessage = (r: Row) => r.resource === 'notification-only';
/** A request is in the conversation its client named; one sent without a name is a conversation of its own, named by its grant. */
const convOf = (r: Row) => r.thread || (r.id.startsWith(ROW_PREFIX) ? r.id.slice(ROW_PREFIX.length) : r.id);
// What was said in each visit (spec §4.4), on each phone; and whether listening is on and offered here.
const encs = reactive<Record<Side, Encounter[]>>({ patient: [], physician: [] });
const speech = reactive({ enabled: false, configured: false, provider: 'AssemblyAI', loaded: false });
/**
 * The visit going on (server/gnap/visit.js), the one thing every phone and
 * window agrees on: whose it is, its conversation, and whether it is being
 * listened to. Nothing here remembers a visit on its own.
 */
const visit = ref<Visit | null>(null);
/** Just me (§6.10): the patient's visit has no guest, so the Workbook's physician phone is off until it ends. */
const justMe = computed(() => !live.value && visit.value?.how === 'just-me');
/** The guest's phone: the last visit it saw, kept on screen once it ends. */
const lastVisit = ref<Visit | null>(null);
/** A visit's conversation with nothing in it stays this long once it is over. */
const EMPTY_VISIT_MS = 24 * 60 * 60 * 1000;
/** This phone's own view of a visit (the physician's has the suggestions), else the other's. */
const encFor = (side: Side, thread: string) => encs[side].find((e) => e.thread === thread) || null;
const encOf = (thread: string) => encFor('patient', thread) || encFor('physician', thread);
const convs = computed<Conv[]>(() => {
  const map = new Map<string, Conv>();
  const get = (id: string, t: number) => {
    let c = map.get(id);
    if (!c) { c = { id, rows: [], entries: [], asks: [], start: t }; map.set(id, c); } else c.start = Math.min(c.start, t);
    return c;
  };
  for (const r of rows.value) get(convOf(r), ms(r.receivedAt)).rows.push(r);
  // What the patient sent goes where they sent it: its request's conversation, or the one they named.
  for (const r of rows.value) (r.replies || []).forEach((e, i) => get(e.thread || convOf(r), ms(e.at)).entries.push({ row: r, e, i }));
  for (const r of rows.value) (r.twinAsks || []).forEach((a) => get(a.thread || convOf(r), ms(a.at)).asks.push({ row: r, a }));
  // What was said in a visit is a conversation too, with the requests made in it.
  for (const side of SIDES) for (const e of encs[side]) {
    if (e.statements.length || e.listening || (e.visitAt && now.value - ms(e.visitAt) < EMPTY_VISIT_MS)) get(e.thread, ms(e.createdAt)).spoken = true;
  }
  // The visit going on is a conversation from the moment it opens, said or asked in it or not;
  // on the guest's phone the last one stays once it ended, so the phone stays where it was (§6.10).
  const v = visit.value || (live.value ? lastVisit.value : null);
  if (v) { const c = get(v.thread, ms(v.openedAt)); c.spoken = true; c.physician = v.physicianName; if (v.how === 'just-me') c.solo = true; }
  // Just me (§6.10): the patient's own pages, with someone who isn't on MAIA; what they asked their twin there is on them.
  for (const e of encs.patient) if (e.solo && map.has(e.thread)) map.get(e.thread)!.solo = true;
  for (const x of me.entries) if (x.thread) { const c = get(x.thread, ms(x.at)); c.solo = true; c.spoken = true; }
  return [...map.values()].sort((a, b) => a.start - b.start);
});
const nameOf = (r: Row) => r.requester?.name || r.fromAlias || 'Someone';
/** How recent a request is still a conversation in progress, when the preview opens. */
const IN_PROGRESS_MS = 15 * 60 * 1000;
/**
 * The physician of a conversation: the guest the visit was with, or the
 * first invited requester in it, else whoever asked first. Someone else's
 * request in it (a stand-in's, from the Workbook) doesn't rename it.
 */
const physicianOf = (c: Conv | null) => {
  if (!c) return '';
  const invited = c.rows.find((r) => r.requester?.invited);
  return encOf(c.id)?.physicianName || c.physician || (invited ? nameOf(invited)
    : c.rows[0] ? nameOf(c.rows[0]) : c.entries[0] ? nameOf(c.entries[0].row) : c.asks[0] ? nameOf(c.asks[0].row) : '');
};

const isEmptyVisit = (c: Conv) => !!c.spoken && !c.blank && !c.rows.length && !c.entries.length && !c.asks.length && !encOf(c.id)?.statements.length
  && !(c.solo && me.entries.some((e) => e.thread === c.id));

/** A conversation + just started on one phone: empty until something is sent in it. */
const blank = reactive<Record<Side, { id: string; physician?: string; invitation?: string } | null>>({ patient: null, physician: null });
// The patient's phone always starts with their own conversation with their twin (Phone_First_Setup.md §6.9).
const ME = '~my-maia';
const ME_CONV: Conv = { id: ME, rows: [], entries: [], asks: [], start: -Infinity, me: true };
const ME_EXAMPLES = ['What are my current medications?', 'When was my last A1c?', 'Show me the patient summary'];
/** A guest's first screen (Phone_First_Setup.md §6.10): what they might ask. */
const GUEST_EXAMPLES = ['Show the patient summary', 'What medications are they taking?', 'What was their last A1c?'];
/** The guest signed in here: whether they have a passkey yet (D13). */
const guestMe = reactive({ loaded: false, hasPasskey: true, busy: false, saved: false, error: '' });
const loadGuestMe = async () => {
  const d = await fetch('/gnap/clinician/me', { credentials: 'include', cache: 'no-store' }).then((r) => r.json()).catch(() => null);
  if (d?.signedIn) { guestMe.hasPasskey = !!d.hasPasskey; guestMe.loaded = true; }
};
/** Offered once they have asked or written something, so the first screen stays simple. */
const passkeyOffer = computed(() => live.value && guestMe.loaded && (!guestMe.hasPasskey || guestMe.saved) && rows.value.length > 0);
const savePasskey = async () => {
  if (guestMe.busy) return;
  guestMe.busy = true;
  guestMe.error = '';
  try {
    await saveClinicianPasskey();
    guestMe.saved = true;
    guestMe.hasPasskey = true;
  } catch (e) {
    guestMe.error = e instanceof Error ? e.message : "The passkey couldn't be saved. Try again.";
  } finally { guestMe.busy = false; }
};
const hasMe = computed(() => !live.value && !!props.userId);
/** What an event says when My MAIA changed (server/gnap/events.js MY_MAIA_EVENT). */
const ME_EVENT = 'my-maia';
const me = reactive({ entries: [] as MeEntry[], busy: false, loaded: false });
const meBusyId = ref('');
const pagesOf = (side: Side): Conv[] => {
  const b = blank[side];
  // What the patient asked their twin privately is not on the physician's phone, nor a conversation that holds only that.
  // (A Just me page is the patient's alone, and while one is on the Workbook's physician phone is off.)
  const list = side === 'physician' ? (justMe.value ? [] : convs.value.filter((c) => !c.solo && (c.rows.length || c.entries.length || c.spoken) && onPhysicianPhone(c)))
    : hasMe.value ? [ME_CONV, ...convs.value] : convs.value;
  return b && !convs.value.some((c) => c.id === b.id)
    ? [...list, { id: b.id, rows: [], entries: [], asks: [], start: Infinity, blank: true, physician: b.physician }]
    : list;
};

// ── Each phone is on its own page ───────────────────────────────────────
const at = reactive<Record<Side, number>>({ patient: 0, physician: 0 });
/** On the three questions, the page past the last conversation (Phone_First_Setup.md §6.11). */
const onQ = reactive<Record<Side, boolean>>({ patient: false, physician: false });
/** Conversations that started while this phone was on an earlier page. */
const fresh = reactive<Record<Side, number>>({ patient: 0, physician: 0 });
const tracks: Record<Side, HTMLElement | null> = { patient: null, physician: null };
const trackRef: Record<Side, (el: Element | ComponentPublicInstance | null) => void> = {
  patient: (el) => { tracks.patient = el as HTMLElement | null; },
  physician: (el) => { tracks.physician = el as HTMLElement | null; }
};
const shown = (side: Side): Conv | null => pagesOf(side)[at[side]] || null;
/** Is this phone on My MAIA? */
const onMe = (side: Side) => side === 'patient' && !!shown('patient')?.me;
/** A Just me page on the patient's phone (§6.10): no guest; what they write asks their twin. */
const onSolo = (side: Side) => side === 'patient' && !!shown('patient')?.solo;
/** Each time a phone is turned: a refresh that was loading meanwhile leaves it where it was turned. */
const moved: Record<Side, number> = { patient: 0, physician: 0 };
/** A page a phone is sliding to: the pages it passes on the way are not where it is. */
const aiming: Record<Side, { n: number; until: number } | null> = { patient: null, physician: null };
/** The conversation each phone is on, by name: the list may change around it. */
const onPage: Record<Side, string> = { patient: '', physician: '' };
/** When its person last turned a phone away from the visit, or touched it there (0: it is where it should be). */
const awayAt = reactive<Record<Side, number>>({ patient: 0, physician: 0 });
const place = (side: Side, i: number, smooth = true) => {
  moved[side]++;
  const count = pagesOf(side).length;
  const n = Math.min(Math.max(0, i), Math.max(0, count - 1));
  onPage[side] = pagesOf(side)[n]?.id || '';
  const sliding = smooth && !reducedMotion;
  aiming[side] = sliding && n !== at[side] ? { n, until: Date.now() + 1500 } : null;
  onQ[side] = false;
  at[side] = n;
  if (n >= count - 1) fresh[side] = 0;
  const el = tracks[side];
  if (el) el.scrollTo({ left: n * el.clientWidth, behavior: sliding ? 'smooth' : 'auto' });
};
const goTo = (side: Side, i: number) => { awayAt[side] = Date.now(); place(side, i); };
const onScroll = (side: Side) => {
  const el = tracks[side];
  if (!el || !el.clientWidth) return;
  const n = Math.round(el.scrollLeft / el.clientWidth);
  const count = pagesOf(side).length;
  const a = aiming[side];
  if (a) {
    if (n !== a.n && Date.now() < a.until) return;
    aiming[side] = null;
  }
  if (n >= count && qFor(side)) { if (!onQ[side]) enterQ(side); return; }
  // Back from the three questions: they stay as they were.
  if (onQ[side]) onQ[side] = false;
  if (n === at[side] || n < 0 || n >= count) return;
  at[side] = n;
  onPage[side] = pagesOf(side)[n]?.id || '';
  awayAt[side] = Date.now();
  if (n >= count - 1) fresh[side] = 0;
};
const reducedMotion = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// A mouse has no swipe: dragging the page's background scrolls it (text in a bubble stays selectable).
let drag: { side: Side; x: number; left: number; moved: boolean } | null = null;
const onDown = (side: Side, e: PointerEvent) => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || !tracks[side]) return;
  if ((e.target as HTMLElement).closest('button, a, textarea, input, .mp__bubble')) return;
  drag = { side, x: e.clientX, left: tracks[side]!.scrollLeft, moved: false };
};
const onMove = (e: PointerEvent) => {
  const el = drag && tracks[drag.side];
  if (!drag || !el) return;
  const dx = (e.clientX - drag.x) / scale.value;
  if (!drag.moved && Math.abs(dx) < 8) return;
  drag.moved = true;
  el.classList.add('mp__track--drag');
  el.scrollLeft = drag.left - dx;
};
const onUp = () => {
  const d = drag;
  drag = null;
  const el = d && tracks[d.side];
  if (!d || !el || !d.moved) return;
  const pages = (el.scrollLeft - d.left) / el.clientWidth;
  // A fifth of the way is enough to turn the page.
  const start = Math.round(d.left / el.clientWidth);
  const n = Math.abs(pages) > 0.2 ? start + Math.sign(pages) * Math.max(1, Math.round(Math.abs(pages))) : start;
  el.classList.remove('mp__track--drag');
  if (n >= pagesOf(d.side).length && qFor(d.side)) toQ(d.side);
  else goTo(d.side, n);
};
/**
 * Whatever changes the list (a conversation starts, ends, is deleted), a
 * phone stays on the conversation it was on, not on its place in the list.
 */
watch(() => SIDES.map((s) => pagesOf(s).map((c) => c.id).join(' ')), () => {
  for (const side of SIDES) {
    const ids = pagesOf(side).map((c) => c.id);
    if (onQ[side] && qFor(side)) {
      at[side] = ids.length - 1;
      onPage[side] = ids[ids.length - 1] || '';
      aiming[side] = null;
      const el = tracks[side];
      if (el) el.scrollTo({ left: ids.length * el.clientWidth, behavior: 'auto' });
      continue;
    }
    onQ[side] = false;
    const i = ids.indexOf(onPage[side]);
    if (i < 0 || (i === at[side] && ids[at[side]] === onPage[side])) continue;
    at[side] = i;
    aiming[side] = null;
    const el = tracks[side];
    if (el) el.scrollTo({ left: i * el.clientWidth, behavior: 'auto' });
  }
}, { flush: 'post' });

// ── Three questions to ask (Phone_First_Setup.md §6.11) ──────────────────
/**
 * Past the last conversation on the patient's phone, their private AI
 * suggests the three most important questions to ask in it (POST
 * …/my-maia/questions). Nothing is saved, and the conversation is untouched.
 * The screen stays as it is while the phone is back on a conversation; on
 * each return it is asked again, and the new answers replace it unless
 * "Keep this screen" is tapped first.
 *
 * A guest's own phone (`live`, /c/<asId>) has the same page while a rule
 * lets them ask MAIA anything (POST /gnap/clinician/patients/:asId/questions).
 * Each answer they get is kept and the patient sees it in that conversation
 * (`guestSets`); it enters their record (`qKept`, the PDF) only once it is on
 * their screen (`confirmShown`), since the record is what they saw.
 */
/** The one phone here with the questions page: the guest's own, or the patient's. */
const qSide = computed<Side>(() => (live.value ? 'physician' : 'patient'));
/** The guest's phone: a rule lets them ask MAIA anything now (the conversations route says). */
const guestMayAsk = ref(false);
/** One set of three questions a guest was given (server/gnap/questions.js). */
interface QSet { id: string; thread: string; at: string; text: string; subject?: string; name?: string; shownAt?: string | null }
/** The guest's own that their phone showed: their record. */
const qKept = ref<QSet[]>([]);
/** On the patient's phone: those their guests were given, each shown in its conversation; `qOpen`, the ones opened. */
const guestSets = ref<QSet[]>([]);
const qOpen = reactive<Record<string, boolean>>({});
const tq = reactive({
  /** The conversation the answers on screen are about, its title, and when they came; `id` the guest's kept answer. */
  thread: '', title: '', at: '', text: '', id: '',
  /** An ask is running; `wanted`: its answers replace the screen. */
  pending: false, wanted: false, since: '',
  error: '', note: ''
});
/** The conversation the questions page follows: the last page, if it is a conversation. */
const qFor = (side: Side): Conv | null => {
  if (side !== qSide.value) return null;
  if (live.value && (!guestMayAsk.value || gone.value || signedOut.value)) return null;
  const pages = pagesOf(side);
  const last = pages[pages.length - 1];
  return last && !last.me && !last.blank ? last : null;
};
const convTitle = (c: Conv | null) => (!c ? '' : c.solo ? 'Just me' : physicianOf(c) || 'this conversation');
/** Kept: the answers on screen stay, whatever comes back. */
const keepQ = computed(() => tq.pending && tq.wanted && !!tq.text);
const questionsError = (code: string): string => {
  const ai = live.value ? `${patientLabel.value}'s private AI` : 'Your private AI';
  const twin = live.value ? 'MAIA' : 'Your twin';
  return ({
    NO_AGENT: `${ai} isn't set up yet.`,
    NO_ANSWERS: `${ai} can't be reached from this server.`,
    BUSY: `${twin} is already thinking of questions. Try again in a moment.`,
    TOO_MANY: 'That was a lot of asking. Try again later.',
    TIMEOUT: `${twin} took too long to answer.`,
    NOT_FOUND: 'This conversation is no longer here.',
    NOT_ALLOWED: `${patientLabel.value}'s rules no longer let you ask MAIA anything.`,
    NOT_INVITED: `${patientLabel.value} stopped your access.`,
    SIGN_IN: 'Your sign-in has ended.'
  } as Record<string, string>)[code] || '';
};
/** What the questions page says, on the patient's phone or the guest's. */
const qWords = computed(() => (live.value ? {
  thinking: 'MAIA is thinking of the 3 most important questions to ask',
  from: `From ${patientLabel.value}'s summary, records and this conversation`,
  caption: `${patientName.value || 'The patient'} sees that you asked. It isn't added to the conversation, and it's saved in your record.`,
  failed: "MAIA couldn't write the questions."
} : {
  thinking: 'Your twin is thinking of the 3 most important questions to ask',
  from: 'From your summary, your records and this conversation',
  caption: "Only you see this. It isn't added to the conversation.",
  failed: "Your twin couldn't write the questions."
}));
const qAbout = (title: string) => (live.value ? `your conversation with ${patientLabel.value}`
  : title === 'Just me' ? 'your Just me conversation' : `your conversation with ${title}`);
const askQuestions = async () => {
  const c = qFor(qSide.value);
  if (!c || tq.pending) return;
  tq.pending = true;
  tq.wanted = true;
  tq.since = new Date().toISOString();
  tq.note = '';
  if (!tq.text) tq.error = '';
  const res = await (live.value
    ? fetch(`/gnap/clinician/patients/${encodeURIComponent(props.clinicianAsId || '')}/questions`, {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ thread: c.id })
    })
    : post('/api/user-groups/my-maia/questions', { thread: c.id })).catch(() => null);
  const data = res ? await res.json().catch(() => ({})) : {};
  tq.pending = false;
  if (live.value && data.error === 'NOT_ALLOWED') guestMayAsk.value = false;
  // Kept on screen ("Keep this screen"): what came back is dropped, and stays out of a guest's record.
  if (!tq.wanted) return;
  tq.wanted = false;
  if (res?.ok && data.text) {
    Object.assign(tq, { text: String(data.text), id: String(data.id || ''), thread: c.id, title: convTitle(c), at: data.at || new Date().toISOString(), error: '' });
    return;
  }
  // Asking again while one runs elsewhere (the Workbook and the phone) leaves the screen as it is.
  if (tq.text && data.error === 'BUSY') return;
  const why = questionsError(data.error) || (res ? qWords.value.failed : "Couldn't reach MAIA.");
  if (tq.text) tq.note = `Couldn't ask again: ${why}`;
  else tq.error = why;
};
/**
 * The guest's: the answer is on their screen (their phone on the questions
 * page, in sight), so it goes into their record (§6.11). One that came while
 * they were on the conversation goes in when they come back to it.
 */
const shownSent = new Set<string>();
const confirmShown = async () => {
  if (!live.value || !onQ.physician || !tq.id || !tq.text || document.visibilityState !== 'visible') return;
  const id = tq.id;
  if (shownSent.has(id)) return;
  shownSent.add(id);
  const res = await fetch(`/gnap/clinician/patients/${encodeURIComponent(props.clinicianAsId || '')}/questions/${encodeURIComponent(id)}/shown`, {
    method: 'POST', credentials: 'include'
  }).catch(() => null);
  const d = res ? await res.json().catch(() => ({})) : {};
  if (res?.ok && d.question) {
    if (!qKept.value.some((x) => x.id === id)) qKept.value = [...qKept.value, d.question as QSet];
  } else shownSent.delete(id); // tried again the next time it is in sight
};
watch(() => [onQ.physician, tq.id], () => { void confirmShown(); }, { flush: 'post' });
/** The phone arrives on the questions page: ask, or ask again (an ask still running is adopted). */
const enterQ = (side: Side) => {
  onQ[side] = true;
  if (tq.pending) { tq.wanted = true; return; }
  void askQuestions();
};
/** The › of the last page, or a drag past it. */
const toQ = (side: Side) => {
  const el = tracks[side];
  const count = pagesOf(side).length;
  if (!qFor(side)) return;
  awayAt[side] = Date.now();
  aiming[side] = !reducedMotion ? { n: count, until: Date.now() + 1500 } : null;
  enterQ(side);
  if (el) el.scrollTo({ left: count * el.clientWidth, behavior: reducedMotion ? 'auto' : 'smooth' });
};
const leaveQ = (side: Side) => place(side, pagesOf(side).length - 1);

/** The guest's phone: the conversation it was on, with something in it, went from the list, which only the patient's delete does. */
const hasWords = (c: Conv) => !c.blank && !!(c.rows.length || c.entries.length || encOf(c.id)?.statements.length);
/** The page on the guest's screen as last drawn (kept after the list changes, which this watcher runs before). */
let onScreen = '';
watch(() => (live.value ? shown('physician')?.id || '' : ''), (id) => { onScreen = id; }, { flush: 'post' });
watch(() => (live.value ? pagesOf('physician').filter(hasWords).map((c) => c.id) : []), (ids, before) => {
  const was = onScreen || onPage.physician;
  // (What was said, deleted from the visit going on, leaves the visit where it is.)
  if (live.value && !gone.value && was && before?.includes(was) && !ids.includes(was) && visit.value?.thread !== was) interrupt('deleted', was);
});

// ── During a visit, a phone rests on the visit ──────────────────────────
/** A phone looking elsewhere goes back to the visit once nobody has touched it for this long. */
const AWAY_MS = 60 * 1000;
/** Is there a visit on this phone? (The Workbook's physician phone has one when it shows that guest.) */
const inVisit = (side: Side) => !!visit.value && (side === 'patient' || live.value || (!demo.value && guest.value?.name === visit.value.physicianName));
const offVisit = (side: Side) => inVisit(side) && !!pagesOf(side).length && shown(side)?.id !== visit.value!.thread && !(side === 'physician' && mirrorOnly.value);
const typing = (side: Side) => !!(side === 'patient' ? say.text.trim() || say.busy : ask.text.trim() || ask.busy);
const touched = (side: Side) => { if (awayAt[side]) awayAt[side] = Date.now(); };
const toVisit = (side: Side, smooth = true) => {
  const i = visit.value ? pagesOf(side).findIndex((c) => c.id === visit.value!.thread) : -1;
  if (i < 0) return;
  awayAt[side] = 0;
  if (shown(side)?.id !== visit.value!.thread) place(side, i, smooth);
};
/**
 * Back to the visit: when the phone wakes, reloads or the visit moves to a
 * fresh page (`atOnce`), and by itself a minute after its person looked
 * elsewhere. Never from under words being written, which would go to
 * someone else.
 */
const rest = (side: Side, atOnce = false) => {
  if (!inVisit(side) || typing(side)) return;
  if (shown(side)?.id === visit.value!.thread) { awayAt[side] = 0; return; }
  if (atOnce || Date.now() - awayAt[side] > AWAY_MS) toVisit(side, !atOnce);
};

/** + : a new conversation on this phone. The patient's goes to the physician of the conversation they are on. */
const canStart = (side: Side) => (side === 'physician' ? !!asId.value : !!channelFor(blankFor('patient')));
const blankFor = (side: Side): Conv => ({ id: '', rows: [], entries: [], asks: [], start: Infinity, blank: true, physician: side === 'patient' ? physicianOf(shown('patient')) : '' });
const startNew = async (side: Side) => {
  if (shown(side)?.blank) return;
  // In a visit, a fresh page is the visit's: both phones go to it, and listening goes on there.
  if (inVisit(side) && !demo.value && await freshPage(side)) return;
  blank[side] = { id: newThread(), ...(side === 'patient' ? { physician: physicianOf(shown('patient')) } : {}) };
  if (side === 'physician') standIn.add(blank[side]!.id);
  if (side === 'physician') { cancelReview(); ask.note = ''; ask.error = ''; } else { say.error = ''; }
  await nextTick();
  place(side, pagesOf(side).length - 1);
};

const freshPage = async (side: Side) => {
  const v = visit.value;
  if (!v) return false;
  const r = await post(stepUrl(v.thread, 'page'), { to: newThread() }).catch(() => null);
  if (!r?.ok) return false;
  if (side === 'physician') { cancelReview(); ask.note = ''; ask.error = ''; } else say.error = '';
  await loadEncounters();
  await nextTick();
  toVisit(side);
  return true;
};

// ── Words ───────────────────────────────────────────────────────────────
const scopeLabel = (v: string) => SCOPE_OPTIONS.find((o) => o.value === v)?.label || v;
const purposeLabel = (v: string) => {
  const label = (PURPOSE_OPTIONS.find((o) => o.value === v)?.label || v).toLowerCase();
  return /care|support|research|health|marketing/.test(label) ? label : `${label} use`;
};
const timeOf = (iso: string) => {
  try {
    const d = new Date(iso);
    const day = d.toDateString() === new Date(now.value).toDateString() ? '' : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, `;
    return `${day}${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  } catch { return ''; }
};
/** How long something has been pending, counting up each second. */
const elapsed = (iso?: string | null) => {
  const s = Math.max(0, Math.floor((now.value - ms(iso)) / 1000));
  if (!iso || !Number.isFinite(s)) return '';
  const two = (n: number) => String(n).padStart(2, '0');
  if (s < 3600) return `${Math.floor(s / 60)}:${two(s % 60)}`;
  if (s < 86400) return `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
  const days = Math.floor(s / 86400);
  return `${days} ${days === 1 ? 'day' : 'days'}`;
};
const optionsOf = (r: Row, kind: ExplainOption['kind']) => (r.explain?.options || []).filter((o) => o.kind === kind);
const onceLabel = (r: Row) => optionsOf(r, 'once')[0]?.label || (r.what && r.action === 'ask' ? 'Answer once' : 'Share once');
const listWords = (parts: string[]) => (parts.length <= 1 ? (parts[0] || '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
const whatOf = (r: Row) => r.what || scopeLabel(r.resource);
const messageOf = (r: Row) => (typeof r.payload === 'string' ? r.payload.trim() : '');
/** The request as its bubble: the question, else the requester's own message, else what they asked for. */
const requestText = (r: Row) => {
  if (r.document) return `I'd like to add a document${r.document.title ? `: ${r.document.title}` : ''}.`;
  const message = messageOf(r);
  if (r.question) return message && message !== r.question ? `${r.question}\n\n${message}` : r.question;
  if (message) return message;
  return isMessage(r) ? "I'd like to be in touch." : `Please share ${whatOf(r)}.`;
};
const requestCaption = (r: Row) => {
  if (isMessage(r)) return '';
  if (r.document) return `For ${purposeLabel(r.purpose)}`;
  return `${r.action === 'ask' ? 'A question about' : 'Asks for'} ${whatOf(r)} · for ${purposeLabel(r.purpose)}${r.spoken ? ' · from what was said' : ''}`;
};
/** What an answer rests on: each category with its count, or the whole record. */
const basedOnWords = (list?: Array<{ label: string; count?: number }>) => (list?.length
  ? `From ${listWords(list.map((b) => (typeof b.count === 'number' ? `${b.label} (${b.count})` : b.label.toLowerCase())))} · ` : '');
const namesNote = (form?: string) => (form === 'identified' ? 'real names' : 'names replaced with made-up ones');
/** An answer or list as HTML, with each page of the source file it cites as a link: "(p. 12)". */
// A page of the patient's file opens only on the patient's own screen; a clinician's phone shows the page number.
const PAGE_RE = /\bp\.\s?(\d{1,5})\b/g;
const pageHref = (n: string) => `/gnap/clinician/patients/${encodeURIComponent(props.clinicianAsId || '')}/page/${n}`;
// The summary's "[File 1 p.96]" is shown as "(p. 96)" first (compactCitations).
const richText = (text: string) => (live.value
  // The clinician's own phone: a page cited to them opens by itself (one page, from the server).
  ? answerToHtml(compactCitations(text)).replace(PAGE_RE, (m, n) => (livePages.value.has(Number(n)) ? `<a href="${pageHref(n)}" target="_blank" rel="noopener" class="mp__pg">p.&nbsp;${n}</a>` : m))
  : answerToHtml(compactCitations(text)).replace(PAGE_RE, (_m, n) => `<a href="#" class="mp__pg" data-page="${n}">p.&nbsp;${n}</a>`));

// ── What the other phone shows ──────────────────────────────────────────
/** The state on the requester's screen. Before the server says, a decided request is read from its status. */
const seen = (r: Row): RequesterView['state'] => views[r.id]?.state
  || (r.status === 'accepted' ? 'ready' : r.status === 'declined' ? 'declined' : r.status === 'stopped' ? 'stopped'
    : r.status === 'withdrawn' ? 'withdrawn' : r.status === 'expired' ? 'expired' : 'waiting');
const viewKey = (r: Row) => `${r.status}:${r.replies?.length || 0}`;
const loadView = async (r: Row | null, again = false) => {
  if (!r || !r.route) return;
  // A clinician's page gets every view with the list.
  if (live.value) { if (again) void load(); return; }
  const had = views[r.id]?.response;
  // An answer can still arrive until their phone has it or MAIA no longer holds it; so can the twin's answer to the patient.
  const answerDue = had?.type === 'answer' && !had.kept && (!had.collected || !!had.preparing || !!had.failed);
  const twinDue = (r.replies || []).some((e) => e.kind === 'twin' && !(had?.replies || []).some((x) => x.at === e.at));
  if (!again && viewFor.get(r.id) === viewKey(r) && !answerDue && !twinDue) return;
  try {
    const res = await fetch(`/api/user-groups/requests/${encodeURIComponent(r.id)}/requester-view?${q()}`, { credentials: 'include' });
    const d = await res.json();
    if (res.ok && d.success && d.view) { views[r.id] = d.view; viewFor.set(r.id, viewKey(r)); }
  } catch { /* the next refresh tries again */ }
};
/** The requests on the pages in view on either phone, and a swipe away, and the ones whose entries are there. */
const loadViews = () => {
  if (live.value) return;
  const want = new Set<Row>();
  for (const side of SIDES) {
    const pages = pagesOf(side);
    for (const i of [at[side] - 1, at[side], at[side] + 1]) {
      const c = pages[i];
      if (!c) continue;
      c.rows.forEach((r) => want.add(r));
      c.entries.forEach(({ row }) => want.add(row));
    }
  }
  for (const r of want) void loadView(r);
};
/** An answer this browser read for its own request: its phone has it even after MAIA lets go of it. Kept in memory only. */
const got = reactive<Record<string, Answer | undefined>>({});
const answerText = (r: Row) => views[r.id]?.response?.answer || got[r.id]?.text || '';

// ── A page: messages, and each request's notes right below it ───────────
const RANK = { request: 0, response: 1, entry: 2, twin: 3, block: 4, prompt: 5 } as const;
const requestBubble = (r: Row, side: Side): Bubble => {
  const mine = side === 'physician';
  const to = isMessage(r) ? (mine ? patientLabel.value : 'you') : (mine ? 'MAIA twin' : 'your MAIA twin');
  return {
    mine, model: false, icon: 'person', label: mine ? 'You' : nameOf(r), tag: `physician, to ${to}`,
    at: r.receivedAt, text: requestText(r), caption: requestCaption(r)
  };
};
const responseBubble = (r: Row, side: Side): Bubble | null => {
  const asker = side === 'physician';
  const v = r.route ? views[r.id] : undefined;
  const resp = v?.state === 'ready' ? v.response : null;
  if (resp?.type === 'answer' && answerText(r)) {
    return {
      mine: false, model: true, icon: 'smart_toy', label: 'MAIA twin', tag: 'written by AI', at: r.decidedAt,
      html: richText(answerText(r)),
      caption: `${basedOnWords(resp.basedOn)}${namesNote(resp.form)}`
    };
  }
  if (resp?.type === 'records') {
    return {
      mine: false, model: true, icon: 'folder_shared', label: 'MAIA twin', tag: asker ? 'from the records' : 'from your records',
      at: r.decidedAt, records: resp.records || [], caption: `Copied from the records, not written by AI · ${namesNote(resp.form)}`
    };
  }
  if (resp?.type === 'document') {
    return {
      mine: false, model: true, icon: 'folder_shared', label: 'MAIA twin', tag: asker ? 'from the records' : 'from your records',
      at: r.decidedAt, html: richText(resp.text || ''), caption: namesNote('pseudonymized')
    };
  }
  return null;
};
/** An entry as this phone has it: the patient's own list on theirs; on the physician's, only what a read would give them now. */
const entryFor = (r: Row, e: PatientEntry, side: Side): PatientEntry | null => {
  const fromView = views[r.id]?.state === 'ready' ? (views[r.id]?.response?.replies || []).find((x) => x.at === e.at) : undefined;
  if (side === 'physician') return fromView || null;
  if (e.kind !== 'twin') return e;
  // A twin's answer the patient shared is on their phone already, where they asked it.
  if ((r.twinAsks || []).some((a) => a.sharedAt === e.at)) return null;
  return { ...e, answer: fromView?.answer ?? null, records: fromView?.records, form: fromView?.form };
};
const entryItems = (r: Row, e: PatientEntry, i: number, side: Side, seq: number): Item[] => {
  const mine = side === 'patient';
  const twin = e.kind === 'twin';
  const to = twin ? (mine ? 'your MAIA twin' : 'their MAIA twin') : (mine ? nameOf(r) : 'you');
  const t = ms(e.at);
  const out: Item[] = [{
    key: `${r.id}:e${i}`, t, rank: RANK.entry, seq,
    bubble: {
      mine, model: false, icon: 'person', label: mine ? 'You' : (patientName.value || 'Patient'), tag: `patient, to ${to}`, at: e.at,
      text: twin ? e.question : e.text
    }
  }];
  if (!twin) return out;
  if (e.records) {
    out.push({
      key: `${r.id}:e${i}:a`, t, rank: RANK.twin, seq,
      bubble: {
        mine: false, model: true, icon: 'folder_shared', label: 'MAIA twin', tag: mine ? 'from your records' : 'from the records', at: e.at, records: e.records,
        caption: `Shared by ${mine ? 'you' : 'the patient'} · Copied from the records, not written by AI · ${namesNote(e.form)}`
      }
    });
  } else if (e.answer) {
    out.push({
      key: `${r.id}:e${i}:a`, t, rank: RANK.twin, seq,
      bubble: {
        mine: false, model: true, icon: 'smart_toy', label: 'MAIA twin', tag: 'written by AI', at: e.at, html: richText(e.answer),
        caption: `Shared by ${mine ? 'you' : 'the patient'} · From their whole record · ${namesNote(e.form)}`
      }
    });
  } else {
    // Shared before answers were kept with the request.
    out.push({ key: `${r.id}:e${i}:gone`, t, rank: RANK.twin, seq, note: { tone: 'off', icon: 'info', text: "The twin's answer was shown when it was written. MAIA keeps no copy." } });
  }
  return out;
};
/** My MAIA, in the order it was asked: each question, then the records or a model's answer, then what can be done with it. */
/**
 * The patient's exchanges with their twin: on My MAIA (`thread` null), or on
 * a Just me page, where one said aloud has its statement for its question
 * and the answer goes right under it.
 */
const meItems = (thread: string | null = null): Item[] => {
  const out: Item[] = [];
  const said = thread ? encFor('patient', thread)?.statements || [] : [];
  me.entries.forEach((e, seq) => {
    if ((e.thread || null) !== thread) return;
    const from = e.said ? said.find((s) => s.id === e.said && ms(s.at) <= ms(e.at)) : null;
    const t = from ? ms(from.at) : ms(e.at);
    if (e.kind === 'topic') { out.push({ key: `me:${e.id}`, t, rank: RANK.request, seq, topic: e }); return; }
    if (!from) out.push({ key: `me:${e.id}:q`, t, rank: RANK.entry, seq, bubble: { mine: true, model: false, icon: 'person', label: 'You', tag: thread ? 'to your MAIA twin' : 'to your MAIA', at: e.at, text: e.question || '' } });
    if (e.status === 'done') {
      const at = e.answeredAt || e.at;
      out.push({
        key: `me:${e.id}:a`, t, rank: RANK.twin, seq,
        bubble: e.records
          // A read: the records themselves, copied under the patient's own policy; no model wrote them.
          ? {
            mine: false, model: true, icon: 'folder_shared', label: 'MAIA twin', tag: 'from your records', at, records: e.records,
            caption: `Copied from your records, not written by AI${e.unavailable?.length ? ` · Nothing on file for ${e.unavailable.length === 1 ? 'one of them' : `${e.unavailable.length} of them`}` : ''}`
          }
          : {
            mine: false, model: true, icon: 'smart_toy', label: 'MAIA twin', tag: 'written by AI', at, html: richText(e.answer || ''),
            caption: `Written by AI from your whole record${e.model ? ` · ${e.model}` : ''}`
          }
      });
    }
    out.push({ key: `me:${e.id}:n`, t, rank: RANK.prompt, seq, me: e });
  });
  if (!thread && meOwn.value.some((e) => e.kind === 'ask')) out.push({ key: 'me:end', t: Infinity, rank: RANK.prompt, seq: me.entries.length, meEnd: true });
  return out;
};
/**
 * A question the patient asked their twin, on their own phone: the answer only they see, then Share or Keep private.
 * Said aloud, the statement shows the question, and the answer goes right under it (`from`).
 */
const askItems = (r: Row, a: TwinAsk, seq: number, from: Statement | null = null): Item[] => {
  const t = from ? ms(from.at) : ms(a.at);
  const who = nameOf(r);
  return [
    ...(from ? [] : [{ key: `${r.id}:q${a.at}`, t, rank: RANK.entry, seq, bubble: { mine: true, model: false, icon: 'person', label: 'You', tag: 'patient, to your MAIA twin', at: a.at, text: a.question } }]),
    {
      key: `${r.id}:qa${a.at}`, t, rank: RANK.twin, seq,
      bubble: a.records
        // A read: the records themselves, copied under the patient's own policy; no model wrote them.
        ? {
          mine: false, model: true, icon: 'folder_shared', label: 'MAIA twin', tag: 'from your records', at: a.at, records: a.records,
          caption: `Copied from your records, not written by AI${a.unavailable?.length ? ` · Nothing on file for ${a.unavailable.length === 1 ? 'one of them' : `${a.unavailable.length} of them`}` : ''} · ${
            a.sharedAt ? `${who} sees it with ${namesNote(a.form)}` : 'only you can see this'}`
        }
        : {
          mine: false, model: true, icon: 'smart_toy', label: 'MAIA twin', tag: 'written by AI', at: a.at, html: richText(a.answer || ''),
          caption: a.sharedAt ? `Written by AI from your whole record · ${who} sees it with ${namesNote(a.form)}` : 'Written by AI from your whole record · only you can see this'
        }
    },
    { key: `${r.id}:qp${a.at}`, t, rank: RANK.prompt, seq, ask: { row: r, a } }
  ];
};
const itemsOf = (c: Conv, side: Side): Item[] => {
  if (c.me) return meItems();
  const out: Item[] = [];
  c.rows.filter((r) => side === 'patient' || rowOnPhysicianPhone(r)).forEach((r, seq) => {
    const tr = ms(r.receivedAt);
    const td = r.decidedAt ? Math.max(tr, ms(r.decidedAt)) : tr;
    out.push({ key: `${r.id}:ask`, t: tr, rank: RANK.request, seq, bubble: requestBubble(r, side) });
    const resp = responseBubble(r, side);
    if (resp) out.push({ key: `${r.id}:resp`, t: td, rank: RANK.response, seq, bubble: resp });
    // Its notes and buttons stay with it: after the request while it waits, after the answer once there is one.
    out.push({ key: `${r.id}:block`, t: r.status === 'pending' ? tr : td, rank: RANK.block, seq, row: r });
  });
  c.entries.forEach(({ row, e, i }, n) => {
    if (side === 'physician' && !rowOnPhysicianPhone(row)) return;
    const shownE = entryFor(row, e, side);
    if (shownE) out.push(...entryItems(row, shownE, i, side, 1000 + n));
  });
  const enc = encFor(side, c.id);
  const said = enc?.statements || [];
  if (side === 'patient' && c.solo) out.push(...meItems(c.id));
  if (side === 'patient') c.asks.forEach(({ row, a }, n) => out.push(...askItems(row, a, 2000 + n, said.find((s) => askedFrom(a, s)) || null)));
  // A voice nobody has named waits: its first statement asks above the entry box, on both phones (whoSaid).
  // One the service gave no voice asks under itself.
  said.forEach((s, n) => {
    if (!s.speaker && s.voice) return;
    out.push(...saidItems(c, s, side, 3000 + n, s.speaker ? null : 'one'));
  });
  if (side === 'patient' && said.length) out.push({ key: `${c.id}:saidEnd`, t: ms(said[said.length - 1].at) + 1, rank: RANK.prompt, seq: 9999, saidEnd: c });
  // The three questions a guest asked MAIA for from their phone (§6.11): the patient sees each, folded.
  if (side === 'patient') guestSets.value.filter((x) => x.thread === c.id).forEach((x, n) => out.push({ key: `gq:${x.id}`, t: ms(x.at), rank: RANK.entry, seq: 4000 + n, guestQ: x }));
  return out.sort((a, b) => a.t - b.t || a.rank - b.rank || a.seq - b.seq);
};
/** Who said it, as this phone puts it. */
const speakerName = (c: Conv, s: Statement, side: Side) => {
  if (s.speaker === 'physician') return side === 'physician' ? 'You' : physicianOf(c) || 'Physician';
  if (s.speaker === 'patient') return side === 'patient' ? 'You' : patientName.value || 'Patient';
  return s.speaker === 'other' ? s.name || 'Someone else' : 'Not known yet';
};
const saidItems = (c: Conv, s: Statement, side: Side, seq: number, naming: Naming): Item[] => {
  const t = ms(s.at);
  const mine = (s.speaker === 'physician' && side === 'physician') || (s.speaker === 'patient' && side === 'patient');
  return [
    {
      key: `${c.id}:${s.id}`, t, rank: RANK.entry, seq,
      bubble: {
        mine, model: false, icon: s.speaker ? 'record_voice_over' : 'hearing', label: speakerName(c, s, side),
        tag: `${s.speaker === 'physician' ? 'physician, ' : s.speaker === 'patient' ? 'patient, ' : ''}said aloud${s.toMaia && s.speaker !== 'other' ? ' to MAIA' : ''}`, at: s.at, text: s.text, aloud: true,
        // Someone else: a tap on who it was gives them a name, on everything that voice said (either person's own phone).
        ...(s.speaker === 'other' && (side === 'patient' || live.value) ? { rename: { c, s } } : {})
      }
    },
    // Right under it, and only when there is something to say: who said it, the physician's Ask MAIA
    // (drafted, or under any question they said, or being sent because they said MAIA's name),
    // or, under a question the patient said, Ask your MAIA twin.
    ...(naming || naming_(s, side) || (s.speaker === 'physician' && side === 'physician' && (s.sent || s.suggestion || s.toMaia || isQuestion(s.text)))
      || (s.speaker === 'patient' && side === 'patient' && (!!spokenAskOf(c, s) || !!s.toMaia || isQuestion(s.text)))
      ? [{ key: `${c.id}:${s.id}:p`, t, rank: RANK.entry, seq: seq + 0.5, said: { c, s, naming } }] : [])
  ];
};

const notesOf = (r: Row, side: Side): Note[] => {
  const v = r.route ? views[r.id] : undefined;
  const resp = v?.state === 'ready' ? v.response : null;
  const writing: Note = { tone: 'wait', spin: true, text: side === 'patient' ? 'Your twin is writing the answer' : 'MAIA twin is writing the answer', since: r.decidedAt || r.receivedAt };
  if (!r.route) return [{ tone: 'off', icon: 'groups', text: 'Sent through a group. The preview follows direct requests only.' }];

  if (side === 'physician') {
    const state = seen(r);
    if (state === 'waiting') return [{ tone: 'wait', spin: true, text: `Waiting for ${patientLabel.value}`, since: r.receivedAt }];
    if (state === 'declined') return [{ tone: 'off', icon: 'block', text: `${isMessage(r) ? 'The patient declined this message.' : 'The patient declined this request.'}` }];
    if (state === 'stopped') return [{ tone: 'off', icon: 'info', text: 'No longer available: the patient stopped sharing it.' }];
    if (state === 'withdrawn') return [{ tone: 'off', icon: 'undo', text: `You withdrew this ${isMessage(r) ? 'message' : 'request'}.` }];
    if (state === 'expired') return [{ tone: 'off', icon: 'info', text: 'This request is no longer open.' }];
    if (!resp) return [];
    if (resp.type === 'reply') return isMessage(r) ? [] : [{ tone: 'ok', icon: 'check_circle', text: 'The patient answered with what they sent here, not what you asked for. Nothing else from the records was sent.' }];
    if (resp.type === 'notice') return [{ tone: 'ok', icon: 'check_circle', text: isMessage(r) ? `Delivered to ${patientLabel.value}.` : "Their MAIA let them know you'd like to be in touch." }];
    if (resp.type === 'nothing') return [{ tone: 'off', icon: 'info', text: 'The patient has nothing of this kind to share yet.' }];
    if (resp.type === 'document-added') return [{ tone: 'ok', icon: 'check_circle', text: 'Your document was accepted.' }];
    if (resp.type === 'answer' && !answerText(r)) {
      if (resp.preparing) return [writing];
      if (resp.failed) return [{ tone: 'warn', icon: 'error_outline', text: "MAIA couldn't write the answer. Asking again tries once more." }];
      return [resp.collected
        ? { tone: 'off', icon: 'info', text: 'The answer was shown here. MAIA keeps no copy of it.' }
        : { tone: 'plain', icon: 'schedule', text: 'The answer is written when this phone asks for it.' }];
    }
    return [];
  }

  const out: Note[] = [];
  if (r.status === 'pending') {
    if (isMessage(r)) return [{ tone: 'wait', icon: 'schedule', text: 'Waiting for your reply', since: r.receivedAt }];
    out.push({ tone: 'wait', icon: 'schedule', text: 'Waiting for you', since: r.receivedAt });
    for (const reason of r.explain?.reasons || []) out.push({ tone: 'warn', icon: 'info', text: reason.sentence });
  } else if (r.status === 'accepted') {
    if (r.replyOnly) {
      if (!isMessage(r)) out.push({ tone: 'ok', icon: 'check_circle', text: 'You answered with what you sent here, not what they asked for. Nothing else from your records was sent.' });
    } else if (r.autonomous) {
      out.push({ tone: 'ok', icon: 'bolt', text: isMessage(r) ? 'Your rules let this message through.' : r.decidedBySentence ? `Your rule answered: “${r.decidedBySentence}”` : 'Your rules answered this without asking you.' });
    } else out.push({ tone: 'ok', icon: 'check_circle', text: r.document ? 'You accepted this document.' : r.sharedWhat ? `You shared only ${r.sharedWhat}.` : r.action === 'ask' && r.what ? 'You let your twin answer this.' : 'You shared this.' });
    if (resp?.type === 'answer' && !answerText(r)) {
      if (resp.preparing) out.push(writing);
      else if (resp.failed) out.push({ tone: 'warn', icon: 'error_outline', text: "Your twin couldn't write the answer. Your private AI may not be set up or reachable." });
      else out.push(resp.collected
        ? { tone: 'off', icon: 'info', text: 'The answer was delivered. MAIA keeps no copy, so it can no longer be shown here.' }
        : { tone: 'plain', icon: 'schedule', text: 'Your twin writes the answer when their phone asks for it.' });
    } else if (resp?.type === 'nothing') out.push({ tone: 'off', icon: 'info', text: 'You have nothing of this kind to share yet.' });
    else if (v?.state === 'stopped') out.push({ tone: 'off', icon: 'info', text: 'Your rules no longer allow this, so they can no longer read it.' });
  } else {
    const said: Record<string, string> = {
      declined: 'You declined this. They were told.',
      blocked: 'You ignored this. They are not told.',
      withdrawn: `They withdrew this ${isMessage(r) ? 'message' : 'request'}.`,
      stopped: 'You stopped sharing this.',
      expired: 'This request ran out before it was decided.'
    };
    out.push({ tone: 'off', icon: r.status === 'blocked' || r.status === 'declined' ? 'block' : 'info', text: said[r.status] || r.status });
  }
  return out;
};
/** A waiting request the patient decides with buttons: a message is answered by writing back. */
const decidable = (r: Row) => r.status === 'pending' && !!r.route && !r.document && !isMessage(r);

const titleOf = (side: Side) => (side === 'physician'
  ? (idle.value ? '' : onQ.physician && live.value ? '3 questions to ask' : patientName.value || 'Patient')
  : onQ.patient ? '3 questions to ask' : onMe('patient') ? 'My MAIA' : shown('patient')?.solo ? 'Just me' : physicianOf(shown('patient')) || 'MAIA');
const subtitleOf = (side: Side) => {
  if (side === 'physician') return idle.value ? '' : onQ.physician && live.value ? 'Saved in your record' : 'Patient, with their MAIA twin';
  if (onQ.patient) return 'Only you see this';
  const c = shown('patient');
  if (!c) return 'Your digital twin';
  if (c.me) return 'Only you see this';
  if (c.solo) return 'Only you see this';
  if (c.blank) return 'New conversation';
  const r = c.rows.find((x) => nameOf(x) === physicianOf(c)) || c.rows[0] || c.entries[0]?.row || c.asks[0]?.row;
  if (!r) return guestOf(physicianOf(c))?.note || (c.spoken ? 'What was said in your visit' : '');
  if (r.route === 'gnap-group' && r.groupName) return `Through ${r.groupName}`;
  // How a guest came in (Phone_First_Setup.md §6.6, §6.10): let in, in person, or by a link.
  if (r.requester?.invited) {
    const g = guestOf(nameOf(r));
    if (g) return g.note;
    if (r.requester.emailVerified && r.requester.email) return `You let them in · ${r.requester.email}`;
    return r.requester.withPatient ? 'You let them in · in person' : 'You invited them';
  }
  if (r.requester?.withPatient && !r.requester.emailVerified) return "Says they're with you · no email";
  return r.requester?.emailVerified ? `Email verified · ${r.requester.email || ''}` : 'Email not verified';
};
/** Under each phone: what the other side is and isn't told. */
const noteOf = (side: Side) => {
  const c = shown(side);
  if (!c || c.blank) return '';
  if (side === 'patient') return c.rows.some((r) => r.status !== 'pending' && r.autonomous && !isMessage(r)) ? 'Your rules answered some of this. Your phone only shows what happened.' : '';
  const quiet = c.rows.find((r) => views[r.id]?.silent);
  if (!quiet) return '';
  return quiet.status === 'blocked' ? 'They are not told you ignored a request. Their screen keeps waiting.' : 'Your rule declined a request without telling them. Their screen keeps waiting.';
};

// ── Loading, live ───────────────────────────────────────────────────────
let first = true;
/** The conversation a phone should turn to once it is listed (what it just sent into). */
const turnTo = reactive<Record<Side, string>>({ patient: '', physician: '' });
/** Turn to the next conversation that arrives on this phone, wherever it is (after an invitation is accepted). */
const follow = reactive<Record<Side, boolean>>({ patient: false, physician: false });
const firstPage = (pages: Conv[]) => {
  for (let i = pages.length - 1; i >= 0; i--) if (pages[i].rows.some((r) => r.status === 'pending')) return i;
  return Math.max(0, pages.length - 1);
};
let lastLoadAt = 0;
const load = async () => {
  if (!props.userId && !live.value) return;
  lastLoadAt = Date.now();
  void loadEncounters();
  void loadMe();
  try {
    const res = live.value
      ? await fetch(`/gnap/clinician/patients/${encodeURIComponent(props.clinicianAsId || '')}/conversations`, { credentials: 'include', cache: 'no-store' })
      : await fetch(`/api/user-groups/requests?${q()}`, { credentials: 'include' });
    if (res.status === 401) {
      // A guest in the room with no passkey is signed in again by the device they asked from, with nothing to do.
      // Not when they signed out in another tab.
      if (live.value && !signedOut.value && !guestSignedOutSince(openedAt) && await claimLetInDevice(props.clinicianAsId || '').catch(() => null)) { void load(); return; }
      signedOut.value = true;
      return;
    }
    if (live.value && res.status === 404) {
      gone.value = true;
      visit.value = null;
      interrupt('stopped', shown('physician')?.id || '');
      return;
    }
    const d = await res.json();
    if (!res.ok || !d.success) return;
    signedOut.value = false;
    if (live.value) {
      livePages.value = new Set(Array.isArray(d.pages) ? d.pages.map(Number) : []);
      // What their own device is told about each request, with the list.
      for (const id of Object.keys(views)) if (!d.views?.[id]) delete views[id];
      for (const [id, v] of Object.entries(d.views || {})) views[id] = v as RequesterView;
      if (typeof d.name === 'string') clinicianName.value = d.name;
      d.requests = d.rows;
      // Three questions to ask (§6.11): whether they may, and the ones they were given, for their record.
      guestMayAsk.value = d.askAnything === true;
      if (Array.isArray(d.questions)) qKept.value = d.questions as QSet[];
    } else if (Array.isArray(d.guestQuestions)) {
      guestSets.value = d.guestQuestions as QSet[];
    }
    const list: Row[] = ((d.requests || []) as Row[])
      .sort((a, b) => String(a.receivedAt).localeCompare(String(b.receivedAt)))
      .slice(-MAX_ROWS);
    const before = { patient: pagesOf('patient').map((c) => c.id), physician: pagesOf('physician').map((c) => c.id) };
    const stay = { patient: shown('patient')?.id, physician: shown('physician')?.id };
    const onLast = { patient: at.patient >= before.patient.length - 1, physician: at.physician >= before.physician.length - 1 };
    const movesBefore = { ...moved };
    patientName.value = typeof d.patientName === 'string' ? d.patientName : '';
    const rowsBefore = new Set(rows.value.map((r) => r.id));
    rows.value = list;
    if (!live.value && !demo.value) {
      const theirs = list.filter((r) => r.requester?.name && !mineByRow.value.has(r.id) && r.requester.name !== askingAs.value && !knownOut?.has(r.requester.name));
      // Someone asking now when the preview opens (the last few minutes); later, whoever asks next.
      const pick = first ? theirs.filter((r) => Date.now() - ms(r.receivedAt) < IN_PROGRESS_MS).pop() : theirs.filter((r) => !rowsBefore.has(r.id)).pop();
      if (pick && nameOf(pick) !== guest.value?.name) showGuest(nameOf(pick));
    }
    // S10: the doctor scanned the code and asked; their request replaces the code on the screen.
    if (!live.value && inv.open && inv.view === 'qr') {
      const asking = list.find((r) => !inv.seen.includes(r.id) && r.status === 'pending' && r.route === 'gnap-direct' && !isMessage(r));
      if (asking) {
        inv.open = false;
        follow.patient = true;
        showFlash('patient', `${asking.requester?.name || 'Someone'} is asking your MAIA.`);
      }
    }
    // A conversation + started is no longer blank once something was sent in it.
    for (const side of SIDES) if (blank[side] && convs.value.some((c) => c.id === blank[side]!.id)) blank[side] = null;
    // A guest's arrival page gives way to their first question or message, which opens their own conversation (§6.10).
    const guestPage = blank.patient;
    if (guestPage?.physician && arrivals[guestPage.physician] && !say.text.trim()
      && list.some((r) => !before.patient.includes(convOf(r)) && nameOf(r) === guestPage.physician)) {
      blank.patient = null;
      follow.patient = true;
    }
    await nextTick();
    for (const side of SIDES) {
      const ids = pagesOf(side).map((c) => c.id);
      const arrived = ids.filter((id) => !before[side].includes(id)).length;
      if (first) { place(side, side === 'patient' ? firstPage(pagesOf(side)) : ids.length - 1, false); rest(side, true); }
      else if (turnTo[side] && ids.includes(turnTo[side])) { place(side, ids.indexOf(turnTo[side])); turnTo[side] = ''; }
      // Turned while this loaded (a guest arrived, + was tapped): it stays where it was turned.
      else if (moved[side] !== movesBefore[side]) { if (arrived && !shown(side)?.blank) fresh[side] += arrived; }
      // A conversation that just started slides in, unless this phone is in the middle of writing.
      // (In a visit, the phone stays with it.)
      else if (arrived && !inVisit(side) && (onLast[side] || follow[side]) && !shown(side)?.blank && !(side === 'patient' ? say.text.trim() : ask.text.trim())) {
        place(side, ids.length - 1);
        follow[side] = false;
      }
      else {
        const i = ids.indexOf(stay[side] || '');
        // On the three questions, past the last conversation, it stays there (§6.11).
        if (i >= 0 && !(onQ[side] && qFor(side))) place(side, i, false);
        if (arrived) fresh[side] += arrived;
      }
    }
    first = false;
    loadViews();
  } catch { /* the next refresh tries again */ }
};
watch(() => [at.patient, at.physician], loadViews);

// ── Each page follows its conversation (src/utils/followLatest.ts) ──────
/** What is below the part a phone shows, by page. */
const below = reactive<Record<string, Below>>({});
const followers = new Map<string, Follower>();
const pageKey = (p: { side: Side; id: string }) => `${p.side}|${p.id}`;
const vFollow: Directive<HTMLElement, { side: Side; id: string }> = {
  mounted(el, { value }) {
    const key = pageKey(value);
    followers.set(key, followLatest(el, { content: el.firstElementChild as HTMLElement, onBelow: (b) => { below[key] = b; }, smooth: !reducedMotion }));
  },
  unmounted(_el, { value }) {
    const key = pageKey(value);
    followers.get(key)?.stop();
    followers.delete(key);
    delete below[key];
  }
};
const followerOf = (side: Side) => followers.get(pageKey({ side, id: shown(side)?.id || '' }));
const belowOf = (side: Side): Below => below[pageKey({ side, id: shown(side)?.id || '' })] || '';
/** To the latest on this phone's page: its person tapped the arrow (`end`), or just sent something. */
const toLatest = (side: Side, end = false) => followerOf(side)?.resume(end);

// ── The patient's buttons ───────────────────────────────────────────────
const decide = async (r: Row, decision: 'accept' | 'decline' | 'block', only?: string[]) => {
  busyId.value = r.id;
  error.value = '';
  try {
    const res = await post(`/api/user-groups/requests/${encodeURIComponent(r.id)}/decision`, { decision, ...(only ? { only } : {}) });
    if (!res.ok) throw new Error();
    nudge(r.id);
    await load();
    emit('changed');
    void syncRequestLog(props.userId || '').catch(() => null);
  } catch { error.value = "That decision couldn't be saved. Try again."; errorRow.value = r.id; } finally { busyId.value = ''; }
};

/** The suggested rule being confirmed: `<request id>:<option>`. */
const confirming = ref('');
const ruleSaving = ref(false);
const ruleError = ref('');
const sharingOff = ref(false);
const openRule = async (key: string) => {
  confirming.value = key;
  ruleError.value = '';
  try {
    const d = await (await fetch(`/api/user-policies?${q()}`, { credentials: 'include' })).json();
    if (d.success) sharingOff.value = d.asState !== 'active';
  } catch { /* the note just stays as it was */ }
};
/** Add the rule, then share this request: the rule alone would only cover the next one. */
const saveRule = async (r: Row, o: ExplainOption) => {
  if (!o.card) return;
  ruleSaving.value = true;
  ruleError.value = '';
  try {
    const { id: _draft, ...policy } = o.card;
    void _draft;
    const res = await post('/api/user-policies', { policy });
    const d = await res.json();
    if (!res.ok || !d.success) throw new Error(d.error || 'save failed');
    confirming.value = '';
    await decide(r, 'accept');
    const list = await (await fetch(`/api/user-policies?${q()}`, { credentials: 'include' })).json();
    if (list.success) void saveSharingPoliciesPdf(props.userId || '', { cards: list.policies, asState: list.asState });
  } catch (e) {
    ruleError.value = e instanceof Error && e.message.startsWith('Policy limit') ? e.message : 'The rule couldn’t be added. Try again.';
  } finally { ruleSaving.value = false; }
};

// ── Send: to the other person, or to MAIA ───────────────────────────────
const sheet = reactive<Record<Side, boolean>>({ patient: false, physician: false });

// ── Inviting a physician (server/routes/invitations.js) ─────────────────
interface Invitation {
  id: string; name: string; anything: boolean; state: 'open' | 'redeemed' | 'expired' | 'withdrawn'; createdAt: string; expiresAt: string;
  redeemedAt: string | null; redeemerName: string | null; letIn?: boolean; inPerson?: boolean; askEmail?: boolean; redeemerEmail?: string | null; url?: string;
  signedOutAt?: string | null;
  /** A guest: when they last had the patient's page open, when they last arrived or came back, how they joined. */
  lastSeenAt?: string | null; arrivedAt?: string | null; remote?: boolean; hasPasskey?: boolean; here?: boolean;
  /** Withdrawn: when; taken off the list by the trash under History; a guest's ask to restart and the patient's answer. */
  withdrawnAt?: string | null; offList?: boolean; restart?: { askedAt: string; answer: 'yes' | 'no' | null; answeredAt: string | null } | null
}
const inv = reactive({
  open: false, name: '', anything: true, days: 7, askEmail: false, busy: false, error: '', copied: false, qr: '',
  made: null as Invitation | null, list: [] as Invitation[], all: [] as Invitation[],
  // The three ways in (§6.10): someone here now, an invitation link, the MAIA card (S9, the request address).
  view: 'qr' as 'qr' | 'link' | 'here', qrImg: '', qrError: '',
  // Someone here now: a one-time code for ten minutes.
  here: null as { id: string; url: string; expiresAt: string; anything: boolean } | null, hereImg: '',
  // The patient's rule for visitors with them: ask for an email too (D11).
  emailInPerson: false,
  // The image Save image saves: the code, larger, with "MAIA" under it. Made ahead, so the tap can share it at once.
  qrSave: '', qrLabel: [] as string[], saved: '',
  // The requests already here when the code was shown: a new one is the doctor in the room asking (S10).
  seen: [] as string[]
});
const sharingOn = ref(true);
const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
const dayOf = (iso: string | null) => { try { return iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : ''; } catch { return ''; } };
const invState = (i: Invitation) => `Until ${dayOf(i.expiresAt)}`;
// ── The + sheet, guests and their arrival (Phone_First_Setup.md §6.10) ──
const plus = reactive({ open: false, history: false });
const openPlus = () => { plus.history = false; plus.open = true; void loadInvites(); };
const guestName = (i: Invitation) => i.redeemerName || i.name;
/** What the patient is told of each guest: how they came in. */
const noteOfGuest = (i: Invitation) => {
  const email = i.redeemerEmail ? ` · ${i.redeemerEmail}` : '';
  const how = i.letIn ? `You let them in${email || ' · in person'}` : i.inPerson ? `Joined in person${email}` : `You invited them${email}`;
  return i.signedOutAt ? `${how} · signed out` : how;
};
const guestOf = (name: string) => {
  const i = inv.all.find((x) => x.state === 'redeemed' && guestName(x) === name);
  if (i) return { name, note: noteOfGuest(i) };
  return removedGuest(name) ? { name, note: 'Access stopped' } : null;
};
/** Someone the patient removed (or whose invitation they withdrew), and who hasn't joined again. */
const removedGuest = (name: string) => inv.all.some((x) => x.state === 'withdrawn' && !!x.redeemedAt && guestName(x) === name)
  && !inv.all.some((x) => x.state === 'redeemed' && guestName(x) === name);
interface Guest {
  name: string; ids: string[]; here: boolean; signedOut: boolean; remote: boolean; passkey: boolean; lastSeenAt: string; arrivedAt: string;
  /** Every invitation of theirs was withdrawn (Stop access): still listed, until the trash under History. */
  stopped: boolean
}
/** Everyone who was a guest, one entry a name (a name joins again with each in-person code), latest to arrive first: off the list only by its trash. */
const allGuests = computed<Guest[]>(() => {
  const out = new Map<string, Guest>();
  for (const i of inv.all) {
    const name = guestName(i);
    const listed = i.state === 'redeemed' || (i.state === 'withdrawn' && !!i.redeemedAt && !i.offList);
    if (!listed || !name) continue;
    const stopped = i.state === 'withdrawn';
    const arrivedAt = i.arrivedAt || i.redeemedAt || '';
    const lastSeenAt = i.lastSeenAt || i.redeemedAt || '';
    const g = out.get(name);
    if (!g) { out.set(name, { name, ids: [i.id], here: !stopped && !!i.here, signedOut: !!i.signedOutAt, remote: !!i.remote, passkey: !!i.hasPasskey, lastSeenAt, arrivedAt, stopped }); continue; }
    g.ids.push(i.id);
    g.here = g.here || (!stopped && !!i.here);
    g.signedOut = g.signedOut && (stopped || !!i.signedOutAt);
    g.passkey = g.passkey || !!i.hasPasskey;
    g.stopped = g.stopped && stopped;
    if (ms(lastSeenAt) > ms(g.lastSeenAt)) g.lastSeenAt = lastSeenAt;
    if (ms(arrivedAt) > ms(g.arrivedAt)) { g.arrivedAt = arrivedAt; g.remote = !!i.remote; }
  }
  return [...out.values()].sort((a, b) => ms(b.arrivedAt) - ms(a.arrivedAt));
});
/** The badge stays this long after its guest was last seen, unless someone else arrives first. */
const CURRENT_GUEST_MS = 24 * 60 * 60 * 1000;
/** The last to arrive, or to come back: their badge, until the next one, a day after they were last seen, or Stop access. */
const currentGuest = computed<Guest | null>(() => {
  const g = allGuests.value[0];
  return g && !g.stopped && (g.here || now.value - ms(g.lastSeenAt) < CURRENT_GUEST_MS) ? g : null;
});
const pastGuests = computed(() => allGuests.value.filter((g) => g.name !== currentGuest.value?.name).sort((a, b) => ms(b.lastSeenAt) - ms(a.lastSeenAt)));
const tagsOf = (g: Guest) => [g.remote ? 'Remote' : 'In person', g.passkey ? 'Has passkey' : 'No passkey'];
const seenWords = (iso: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Last seen: not known';
  const today = new Date(now.value);
  if (d.toDateString() === today.toDateString()) return `Last seen today at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
  return `Last seen on ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })}`;
};
const statusOf = (g: Guest) => (g.here ? 'Here now' : g.stopped ? `Access stopped · ${seenWords(g.lastSeenAt).replace(/^L/, 'l')}`
  : g.signedOut ? `Signed out · ${seenWords(g.lastSeenAt).replace(/^L/, 'l')}` : seenWords(g.lastSeenAt));
const initialsOf = (name: string) => {
  const w = name.replace(/^(dr|mr|mrs|ms|prof)\b\.?\s*/i, '').split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] || name[0] || '?') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
};
/** A guest's latest conversation, or a new page with them when there is none. */
const openGuest = async (name: string) => {
  const pages = pagesOf('patient');
  for (let i = pages.length - 1; i >= 0; i--) {
    if (pages[i].me || physicianOf(pages[i]) !== name) continue;
    plus.open = false;
    goTo('patient', i);
    return;
  }
  await plusWith(name);
};
/** Withdraw each of a guest's invitations; `offList`, also take them off the list. → whether all went through. */
const withdrawGuest = async (g: Guest, offList: boolean) => {
  let failed = false;
  for (const id of g.ids) {
    const res = await post(`/api/invitations/${encodeURIComponent(id)}/withdraw`, offList ? { offList: true } : {}).catch(() => null);
    if (res?.status === 401) { signedOut.value = true; return false; }
    if (!res?.ok) failed = true;
  }
  await loadInvites();
  void load();
  return !failed;
};
/** Stop access (the badge): MAIA stops answering them and the visit ends; they stay under History, and may ask to come back. */
const stopGuest = (g: Guest) => {
  $q.dialog({
    title: `Stop ${g.name}'s access?`,
    message: `MAIA stops answering them${visit.value?.physicianName === g.name ? ', and your visit ends' : ''}. They move to History, where its trash takes them off your list. They can ask you to let them back in.`,
    cancel: true, ok: { label: 'Stop access', color: 'negative', flat: true }
  }).onOk(async () => {
    inv.busy = true;
    try {
      if (!await withdrawGuest(g, false) && !signedOut.value) $q.dialog({ title: `${g.name}'s access wasn't stopped`, message: 'They can still ask your MAIA. Try again.', ok: { label: 'OK', flat: true } });
    } finally { inv.busy = false; }
  });
};
/** The trash under History, the only way off the list: out for good, and no asking to come back. */
const removeGuest = (g: Guest) => {
  $q.dialog({
    title: `Remove ${g.name}?`,
    message: `They come off your list for good${g.stopped ? '' : ' and can no longer ask your MAIA'}, and can't ask you to let them back in. Your conversations with them stay until you delete them, and what they already received stays with them.`,
    cancel: true, ok: { label: 'Remove', color: 'negative', flat: true }
  }).onOk(async () => {
    inv.busy = true;
    try {
      if (!await withdrawGuest(g, true)) { if (!signedOut.value) $q.dialog({ title: `${g.name} wasn't removed`, message: 'Try again.', ok: { label: 'OK', flat: true } }); }
      else if (!pastGuests.value.length) plus.history = false;
    } finally { inv.busy = false; }
  });
};
/** Guests asking to restart (Phone_First_Setup.md §6.10): Let them in puts the same invitation back, Not now leaves them out. */
const restartAsks = computed(() => inv.all.filter((i) => !!i.redeemedAt && !i.offList && !!i.restart && !i.restart.answer));
const restarting = reactive({ busy: '', error: '' });
const answerRestart = async (i: Invitation, yes: boolean) => {
  restarting.busy = i.id;
  restarting.error = '';
  try {
    const res = await post(`/api/invitations/${encodeURIComponent(i.id)}/restart`, { answer: yes ? 'yes' : 'no' }).catch(() => null);
    if (res?.status === 401) { signedOut.value = true; return; }
    const d = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok && d.error !== 'NOT_ASKED') {
      restarting.error = d.error === 'TOO_MANY' ? 'You have too many guests and links. Remove a guest (+, then History) or withdraw a link first.' : "That didn't go through. Try again.";
    }
    await loadInvites();
    if (yes && res?.ok) {
      await loadEncounters();
      void load();
      showFlash('patient', `${guestName(i)} is back.`);
    }
  } finally { restarting.busy = ''; }
};
/** A new page with this guest: their latest conversation's reply channel carries what the patient sends. */
const plusWith = async (name: string, invitation?: string) => {
  plus.open = false;
  say.error = '';
  // The guest the visit is with: a fresh page for both.
  if (visit.value && visit.value.physicianName === name && await freshPage('patient')) return;
  blank.patient = { id: newThread(), physician: name, ...(invitation ? { invitation } : {}) };
  await nextTick();
  goTo('patient', pagesOf('patient').length - 1);
};
const openCard = (view: 'qr' | 'link' | 'here') => {
  plus.open = false;
  inv.open = true;
  inv.view = view;
  inv.error = '';
  inv.saved = '';
  inv.seen = rows.value.map((r) => r.id);
  if (view === 'qr') void loadQr();
  if (view === 'here' && !(inv.here && hereLeft.value > 0)) void makeHere(inv.anything);
  void loadInvites();
};
const closeCard = () => { inv.open = false; };
const cardTitle = computed(() => (inv.view === 'here' ? 'Show this to the person with you' : inv.view === 'link' ? 'Send an invitation link' : 'Your MAIA card'));
/** Seconds left on the in-person code. */
const hereLeft = computed(() => (inv.here ? Math.max(0, Math.floor((ms(inv.here.expiresAt) - now.value) / 1000)) : 0));
const clockOf = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
/** A one-time code for someone here now; changing "may ask anything" withdraws the unused one and makes another. */
const makeHere = async (anything: boolean) => {
  if (inv.busy) return;
  inv.busy = true;
  inv.error = '';
  try {
    const old = inv.here;
    if (old && hereLeft.value > 0) await post(`/api/invitations/${encodeURIComponent(old.id)}/withdraw`).catch(() => null);
    inv.here = null;
    inv.hereImg = '';
    const res = await post('/api/invitations', { inPerson: true, anything });
    if (res.status === 401) { signedOut.value = true; inv.error = 'Your sign-in has ended. Sign in again.'; return; }
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) {
      inv.error = d.error === 'NO_REQUEST_LINK' ? 'Make your request link first (Requests tab).'
        : d.error === 'TOO_MANY' ? 'You have too many guests and links. Remove a guest (+, then History) or withdraw a link first.' : "The code couldn't be made. Try again.";
      return;
    }
    inv.here = { id: d.invitation.id, url: d.invitation.url, expiresAt: d.invitation.expiresAt, anything: !!d.invitation.anything };
    inv.hereImg = await qrToScan(d.invitation.url);
  } catch {
    inv.error = "The code couldn't be made. Try again.";
  } finally { inv.busy = false; }
};
const saveEmailInPerson = async (want: boolean) => {
  const before = inv.emailInPerson;
  inv.emailInPerson = want;
  try {
    const res = await post('/api/invitations/settings', { emailInPerson: want });
    if (!res.ok) throw new Error();
  } catch { inv.emailInPerson = before; }
};
/** Guests who arrived since this phone started: said on their page, and their page comes into view. */
const arrivals = reactive<Record<string, string>>({});
let knownRedeemed: Set<string> | null = null;
/** Guests signed out of MAIA on their own phone, by name (§6.10): the physician phone waits for a physician again. */
let knownOut: Set<string> | null = null;
const arrived = async (i: Invitation) => {
  const name = i.redeemerName || i.name || 'Your guest';
  const how = i.letIn ? 'is in: you let them in' : i.inPerson ? 'joined with the code on your phone' : 'accepted your invitation';
  arrivals[name] = `${name} ${how}. ${i.anything ? 'They may ask anything, and see real names.' : 'Each of their questions waits for you.'}`;
  if (inv.open && (inv.view === 'here' || (inv.made && inv.made.id === i.id))) inv.open = false;
  if (inv.here?.id === i.id) { inv.here = null; inv.hereImg = ''; }
  showGuest(name);
  // In the room: their visit is open on MAIA (server/gnap/visit.js), and the phones go to it.
  if (!i.remote) { if (i.letIn) showFlash('patient', `${name} is in.`); await loadEncounters(); return; }
  // Let in: their request is already a conversation, which comes into view as it updates.
  if (i.letIn) { follow.patient = true; showFlash('patient', `${name} is in.`); return; }
  // From anywhere, by a link: a page for them, unless someone is here now.
  if (visit.value) { showFlash('patient', `${name} accepted your invitation.`); return; }
  await plusWith(name, i.id);
};
/** How this page's guest came in: said when they arrive, and from the visit itself on a page that was reloaded. */
const arrivalWords = (c: Conv) => {
  if (c.me || c.solo) return '';
  const name = physicianOf(c);
  if (arrivals[name]) return arrivals[name];
  const v = visit.value;
  if (!v || v.thread !== c.id || v.how === 'listening' || !isEmptyVisit(c)) return '';
  return `${name} ${v.how === 'let-in' ? 'is in: you let them in' : 'joined with the code on your phone'}. ${v.anything ? 'They may ask anything, and see real names.' : 'Each of their questions waits for you.'}`;
};
/** The patient ends the visit: listening stops, and the guest stays a guest. */
const endVisit = async () => {
  const v = visit.value;
  if (!v) return;
  plus.open = false;
  if (hear.session || hear.paused) await stopListening();
  await post(stepUrl(v.thread, 'end')).catch(() => null);
  await loadEncounters();
  showFlash('patient', v.how === 'just-me' ? 'Just me is over.' : `Your visit${v.physicianName ? ` with ${v.physicianName}` : ''} is over.`);
};

/**
 * Just me (+, Phone_First_Setup.md §6.10): no invitation. A fresh page of
 * the patient's own becomes the visit, for a conversation with someone who
 * isn't on MAIA: in the room, on a phone call or Zoom. Their phone may
 * listen there; what they ask their twin stays on that page.
 */
const soloStart = reactive({ busy: false, error: '' });
const clearPhysicianPhone = () => { guest.value = null; if (demo.value) endDemo(); };
const startJustMe = async () => {
  if (soloStart.busy) return;
  soloStart.busy = true;
  soloStart.error = '';
  try {
    const r = await post(stepUrl(newThread(), 'just-me')).catch(() => null);
    if (r?.status === 401) { signedOut.value = true; return; }
    if (!r?.ok) { soloStart.error = "Just me didn't start. Try again."; return; }
    plus.open = false;
    blank.patient = null;
    if (!live.value) clearPhysicianPhone();
    await loadEncounters();
    await nextTick();
    toVisit('patient', false);
  } finally { soloStart.busy = false; }
};

const loadInvites = async () => {
  try {
    const [l, p] = await Promise.all([
      fetch(`/api/invitations?${q()}`, { credentials: 'include', cache: 'no-store' }).then((r) => r.json()),
      fetch(`/api/user-policies?${q()}`, { credentials: 'include' }).then((r) => r.json()).catch(() => null)
    ]);
    if (l?.success) {
      const all: Invitation[] = l.invitations || [];
      inv.all = all;
      inv.emailInPerson = !!l.settings?.emailInPerson;
      // Links still open; whoever used one is a guest (+, or its History).
      inv.list = all.filter((i) => i.state === 'open' && !i.inPerson);
      // Guests who arrived since the last look (the first look only notes who is already here).
      const redeemed = all.filter((i) => i.state === 'redeemed');
      if (knownRedeemed) for (const i of redeemed) if (!knownRedeemed.has(i.id)) { knownRedeemed.add(i.id); void arrived(i); }
      knownRedeemed = knownRedeemed || new Set(redeemed.map((i) => i.id));
      // The guest on the physician phone signed out, or was removed: it waits again, until they (or another) sign in or ask.
      const signedIn = new Map<string, boolean>();
      for (const i of redeemed) { const n = i.redeemerName || i.name; signedIn.set(n, !!signedIn.get(n) || !i.signedOutAt); }
      const out = new Set([...signedIn].filter(([, yes]) => !yes).map(([n]) => n));
      for (const i of all) if (removedGuest(guestName(i))) out.add(guestName(i));
      if (!live.value && guest.value && out.has(guest.value.name) && guest.value.name !== visit.value?.physicianName) {
        if (knownOut && !removedGuest(guest.value.name)) showFlash('patient', `${guest.value.name} signed out.`);
        guest.value = null;
      } else if (knownOut && !live.value && !demo.value && !guest.value) {
        const back = [...knownOut].find((n) => signedIn.get(n));
        if (back) showGuest(back);
      }
      knownOut = out;
      // The link just made was accepted (or ended) while the sheet was open.
      const ended = inv.made ? all.find((i) => i.id === inv.made?.id && i.state !== 'open') : undefined;
      if (ended) {
        inv.made = null;
        inv.qr = '';
        // Accepted: the sheet gets out of the way, and their first conversation comes into view when it arrives.
        if (ended.state === 'redeemed') {
          inv.open = false;
          follow.patient = true;
          showFlash('patient', `${ended.name} accepted your invitation.`);
        }
      }
    }
    if (p?.success) sharingOn.value = !!p.asState?.enabled;
  } catch { /* the list is a convenience */ }
};
/** A QR code to save as a picture (PNG, at this width). */
const qrOf = async (url: string, width = 220) => { try { return await QRCode.toDataURL(url, { margin: 1, width }); } catch { return ''; } };
/**
 * A QR code to scan from the screen: drawn as SVG, so its squares stay sharp
 * however the phone is scaled (the Mac fits the phone to the window, an
 * iPhone draws at three pixels a point), with the standard four-square white
 * border a camera looks for. A soft-edged code makes the camera's link come
 * and go, and a tap on it can miss.
 */
const qrToScan = async (url: string) => {
  try { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(await QRCode.toString(url, { type: 'svg', margin: 4 })); } catch { return ''; }
};
/** S9: the patient's request link as a QR code; a doctor who scans it lands on the request page (D1). */
const loadQr = async () => {
  inv.qrError = '';
  try {
    const d = await (await fetch(`/api/gnap/request-link?${q()}`, { credentials: 'include', cache: 'no-store' })).json();
    if (!d?.success || !d.pageUrl) throw new Error();
    inv.qrImg = await qrToScan(d.pageUrl);
    if (!inv.qrImg) throw new Error();
    // Named as the Patient Summary names them, with their MAIA ID: on the card and on the saved image.
    const label = { name: typeof d.patientName === 'string' ? d.patientName : patientName.value, id: d.userId || props.userId };
    inv.qrLabel = label.id ? qrLabelLines(label) : [];
    const big = await qrOf(d.pageUrl, 640);
    inv.qrSave = big ? await labelledQr(big, label) : '';
    if (!inv.qrSave) inv.saved = "This phone couldn't make the image. Take a screenshot of this card instead.";
  } catch {
    inv.qrError = "Your QR code couldn't be made. Close this and try again.";
  }
};
const onApple = onAppleMobile();
/** Save image: the share sheet on a phone (Save Image puts it in Photos), a download elsewhere. */
const saveQr = async () => {
  if (!inv.qrSave) return;
  inv.saved = '';
  try {
    const how = await saveImage(inv.qrSave, 'MAIA QR code.png');
    if (how === 'downloaded') inv.saved = 'Saved as "MAIA QR code.png" in your downloads.';
  } catch {
    inv.saved = "The image couldn't be saved. Take a screenshot instead.";
  }
};


// ── Let them in (S10, Phone_First_Setup.md §6.6; server/routes/invitations.js) ──
/** A waiting request from someone who verified an email, asking at the request link: the patient may make them their doctor. */
const letInable = (r: Row) => !live.value && r.status === 'pending' && r.route === 'gnap-direct' && !r.document
  && !r.requester?.invited && r.action !== 'add'
  // A verified email (D2), or "I'm with you" unless the patient asks for an email in person too (D11).
  && ((!!r.requester?.emailVerified && !!r.requester?.email) || (!!r.requester?.withPatient && !inv.emailInPerson));
/** "Decide this request only": today's choices, for this request. */
const onlyThis = reactive<Record<string, boolean>>({});
const letInError = reactive<Record<string, string>>({});
const letIn = async (r: Row) => {
  if (busyId.value) return;
  busyId.value = r.id;
  letInError[r.id] = '';
  try {
    const res = await fetch('/api/invitations/let-in', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: props.userId, requestId: r.id })
    });
    if (res.status === 401) { signedOut.value = true; return; }
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) {
      letInError[r.id] = d.error === 'TOO_MANY' ? 'You have too many guests and links. Remove a guest (+, then History) or withdraw a link first.'
        : d.error === 'ALREADY_IN' ? 'They are already your doctor.'
        : d.error === 'DECIDED' || d.error === 'NOT_AVAILABLE' ? 'This request was decided or withdrawn meanwhile.'
        : "They couldn't be let in. Try again.";
      return;
    }
    showFlash('patient', `${d.invitation?.name || r.requester?.name || 'They'} ${d.invitation?.name ? 'is' : 'are'} now your doctor.`);
    await load();
  } catch {
    letInError[r.id] = "They couldn't be let in. Try again.";
  } finally { busyId.value = ''; }
};
const makeInvite = async () => {
  if (!inv.name.trim() || inv.busy) return;
  inv.busy = true;
  inv.error = '';
  try {
    const res = await fetch('/api/invitations', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: props.userId, name: inv.name.trim(), anything: inv.anything, days: inv.days, askEmail: inv.askEmail })
    });
    if (res.status === 401) {
      signedOut.value = true;
      inv.error = 'Your sign-in has ended. Reload the page and sign in again.';
      return;
    }
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) {
      inv.error = d.error === 'NO_REQUEST_LINK' ? 'Make your request link first (Requests tab).'
        : d.error === 'TOO_MANY' ? 'You have too many guests and links. Remove a guest (+, then History) or withdraw a link first.' : "The invitation couldn't be made. Try again.";
      return;
    }
    inv.made = d.invitation;
    inv.qr = await qrToScan(d.invitation.url);
    inv.name = '';
    inv.anything = true;
    inv.askEmail = false;
    void loadInvites();
  } catch {
    inv.error = "The invitation couldn't be made. Try again.";
  } finally { inv.busy = false; }
};
const copyInvite = async (url: string) => {
  try { await navigator.clipboard.writeText(url); inv.copied = true; setTimeout(() => { inv.copied = false; }, 2000); } catch { /* the link is on screen */ }
};
const shareInvite = async (url: string) => { try { await navigator.share({ title: 'MAIA invitation', url }); } catch { /* cancelled */ } };
const withdrawInvite = (i: Invitation) => {
  $q.dialog({
    title: `Withdraw the invitation to ${i.name}?`,
    message: 'The link stops working.',
    cancel: true, ok: { label: 'Withdraw', color: 'negative', flat: true }
  }).onOk(async () => {
    inv.busy = true;
    try {
      await fetch(`/api/invitations/${encodeURIComponent(i.id)}/withdraw?${q()}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: props.userId }) });
      if (inv.made?.id === i.id) { inv.made = null; inv.qr = ''; }
      await loadInvites();
      void load();
    } finally { inv.busy = false; }
  });
};
interface SheetOption { key: 'person' | 'maia'; icon: string; label: string; sub: string; disabled?: boolean }
const sheetOptions = (side: Side): SheetOption[] => {
  if (side === 'physician') {
    return [
      { key: 'maia', icon: 'smart_toy', label: 'Ask their MAIA twin', sub: 'MAIA drafts a request from your words. You check it, then send.' },
      { key: 'person', icon: 'person', label: `Send to ${patientName.value || 'the patient'}`, sub: 'Your words only. MAIA doesn’t answer it.' }
    ];
  }
  const ch = patientChannel.value;
  const to = ch?.to || 'the physician';
  const instead = ch?.decides && !isMessage(ch.row) ? ' This answers their waiting request instead of sharing what they asked for.' : '';
  // They won't see it: it is only added to the conversation, and the patient is told so first.
  if (ch && patientUnseen.value) return [
    { key: 'person', icon: 'note_add', label: 'Add to this conversation only', sub: unseenWords(ch.row) },
    { key: 'maia', icon: 'smart_toy', label: 'Ask your MAIA twin', sub: 'Asking for records gets the records themselves. A question is answered by your private AI from your whole record. Only you see it.' }
  ];
  return [
    { key: 'person', icon: 'person', label: `Send to ${to}`, sub: `Your words only. Nothing from your records is sent.${instead}`, disabled: !ch },
    { key: 'maia', icon: 'smart_toy', label: 'Ask your MAIA twin', sub: `Asking for records gets the records themselves. A question is answered by your private AI from your whole record. Only you see it; then you choose whether ${to} sees it.`, disabled: !ch }
  ];
};
const onSend = (side: Side) => {
  if (side === 'physician') {
    if (!ask.text.trim() || ask.busy || !asId.value || mirrorOnly.value) return;
    // A drafted request being checked: this tap sends it.
    if (ask.stage === 'review') { void sendAsk(); return; }
  } else if (onMe('patient')) { void askMe(); return; }
  else if (onSolo('patient')) { void askMe(undefined, shown('patient')!.id); return; }
  else if (!say.text.trim() || say.busy || !patientChannel.value) return;
  sheet[side] = true;
};
const choose = (side: Side, key: SheetOption['key']) => {
  sheet[side] = false;
  if (side === 'physician') void (key === 'maia' ? sendAsk() : sendToPatient());
  else void (key === 'maia' ? askTwin() : sendWords());
};
const onEnter = (e: KeyboardEvent, send: () => void) => {
  if (e.isComposing) return;
  e.preventDefault();
  send();
};
const rowsFor = (text: string) => Math.min(4, Math.max(1, text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 30)), 0)));

// ── The patient's side: their own words, or a question to their twin ───
/**
 * Where what the patient sends in a conversation goes: a request of that
 * physician's the patient can still send on, and the conversation it
 * belongs to. A waiting message first (writing back answers it), then one
 * already shared that they can still read, then a waiting request (what is
 * sent then answers it instead). A conversation the patient started, or one
 * whose requests are closed, goes through that physician's newest request
 * they can still read, named as this conversation.
 */
interface Channel { row: Row; decides: boolean; thread: string | null; to: string }
const open = (r: Row) => r.route === 'gnap-direct' && !r.document && (r.replies?.length || 0) < MAX_REPLIES;
// Someone the patient invited reads with their own sign-in, so they can be written to as long as the invitation stands;
// anyone else only within the hour their token lasts.
const readable = (r: Row) => r.status === 'accepted' && (!!r.requester?.invited || now.value - ms(r.decidedAt || r.receivedAt) < READ_MS);
const channelFor = (c: Conv | null): Channel | null => {
  // My MAIA and a Just me page send to nobody: they ask the twin (askMe).
  if (!c || c.me || c.solo) return null;
  const last = (list: Row[]) => list[list.length - 1];
  const pick = (r: Row | undefined, decides: boolean): Channel | null => (r ? { row: r, decides, thread: convOf(r) === c.id ? null : c.id || null, to: nameOf(r) } : null);
  const here = c.rows.filter(open);
  const found = pick(last(here.filter((r) => r.status === 'pending' && isMessage(r))), true)
    || pick(last(here.filter(readable)), false)
    || pick(last(here.filter((r) => r.status === 'pending')), true);
  if (found) return found;
  const who = physicianOf(c);
  return pick(last(rows.value.filter((r) => open(r) && readable(r) && (!who || nameOf(r) === who))), false);
};
const patientChannel = computed(() => {
  const c = shown('patient');
  return c ? channelFor(c) : null;
});
/** A visit in which they haven't asked MAIA anything: what the patient writes is carried by a request of theirs, so there is none yet. */
const notAsked = computed(() => { const c = shown('patient'); return !!c?.spoken && !c.rows.length; });
const noChannelWords = computed(() => {
  const who = physicianOf(shown('patient')) || 'They';
  if (notAsked.value) return `${who === 'They' ? 'They haven’t' : `${who} hasn’t`} asked MAIA anything here yet. You can write to them once they do.`;
  return `${who} can't get anything new in this conversation: it was closed, or their hour to read has passed. They can write again.`;
});
/**
 * A guest who won't see what the patient writes now (Phone_First_Setup.md
 * §6.10): their access stopped, or they signed out with no passkey to come
 * back with. What the patient writes is still added to the conversation.
 */
const unseenBy = (r: Row | null | undefined): '' | 'stopped' | 'signed-out' => {
  if (!r?.requester?.invited) return '';
  const g = allGuests.value.find((x) => x.name === nameOf(r));
  if (!g) return '';
  if (g.stopped) return 'stopped';
  return g.signedOut && !g.passkey ? 'signed-out' : '';
};
const unseenWords = (r: Row) => {
  const why = unseenBy(r);
  if (!why) return '';
  const who = nameOf(r);
  return `${why === 'stopped' ? `You stopped ${who}'s access` : `${who} signed out and has no passkey`}, so they won't see it. It is only added to this conversation.`;
};
const patientUnseen = computed(() => (patientChannel.value ? unseenBy(patientChannel.value.row) : ''));
const patientPlaceholder = computed(() => {
  if (onMe('patient')) return 'Ask your MAIA';
  if (onSolo('patient')) return 'Ask your MAIA twin';
  const ch = patientChannel.value;
  if (ch && patientUnseen.value) return 'Add to this conversation or ask your twin';
  return ch ? `Write to ${ch.to} or ask your twin` : notAsked.value ? 'Nothing to answer yet' : 'Nobody to send to here';
});
const say = reactive({ text: '', busy: false, asking: false, since: '', error: '' });
const afterSent = async (ch: Channel) => {
  say.text = '';
  nudge(ch.row.id);
  viewFor.delete(ch.row.id);
  if (ch.thread) turnTo.patient = ch.thread;
  await load();
  toLatest('patient');
  emit('changed');
  void syncRequestLog(props.userId || '').catch(() => null);
};
const sentError = (code: string) => (
  code === 'TOO_LATE' ? 'Their hour to read has passed, so it would not reach them.'
    : code === 'NOT_OPEN' ? 'This conversation is closed.'
      : code === 'TOO_MANY' ? 'This request has as many messages as it can take. They can write again.'
        : code === 'NO_AGENT' ? "Your private AI isn't set up yet, so your twin can't answer."
          : code === 'NO_ANSWERS' ? "Your twin can't answer questions on this server right now."
            : code === 'ANSWER_FAILED' ? "Your twin couldn't write an answer. Try again."
              : code === 'DECIDED' ? 'You already decided about this answer.'
                : "That couldn't be sent. Try again.");
const sendWords = async () => {
  const ch = patientChannel.value;
  const text = say.text.trim();
  if (!ch || !text || say.busy) return;
  say.busy = true;
  say.error = '';
  try {
    const res = await post(`/api/user-groups/requests/${encodeURIComponent(ch.row.id)}/reply`, { text, ...(ch.thread ? { thread: ch.thread } : {}) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) throw new Error(String(d.error || ''));
    await afterSent(ch);
  } catch (e) {
    say.error = sentError(e instanceof Error ? e.message : '');
  } finally { say.busy = false; }
};
const askTwin = async () => {
  const ch = patientChannel.value;
  const text = say.text.trim();
  if (!ch || !text || say.busy) return;
  say.busy = true;
  say.asking = true;
  say.since = new Date().toISOString();
  say.error = '';
  try {
    const res = await post(`/api/user-groups/requests/${encodeURIComponent(ch.row.id)}/ask`, { text, ...(ch.thread ? { thread: ch.thread } : {}) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) { say.error = sentError(String(d.error || '')); return; }
    await afterSent(ch);
  } catch {
    say.error = sentError('');
  } finally { say.busy = false; say.asking = false; }
};
// ── My MAIA: the patient's own conversation with their twin (Phone_First_Setup.md §6.9) ──
const meUrl = (path = '') => `/api/user-groups/my-maia${path}?${q()}`;
const takeMe = (d: { entries?: unknown; busy?: unknown }) => {
  me.entries = Array.isArray(d.entries) ? (d.entries as MeEntry[]) : [];
  me.busy = !!d.busy;
  me.loaded = true;
};
const loadMe = async () => {
  if (!hasMe.value) return;
  try {
    const res = await fetch(meUrl(), { credentials: 'include', cache: 'no-store' });
    if (res.status === 401) { signedOut.value = true; return; }
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.success) takeMe(d);
  } catch { /* the next refresh tries again */ }
};
/** My MAIA's own exchanges: those asked on a Just me page are on that page. */
const meOwn = computed(() => me.entries.filter((e) => !e.thread));
const canNewTopic = computed(() => !me.busy && meOwn.value.length > 0 && meOwn.value[meOwn.value.length - 1].kind !== 'topic');
const meErrorWords = (code?: string) => (
  code === 'NO_AGENT' ? "Your private AI isn't ready yet, so your twin can't answer questions. Asking for your records works now."
    : code === 'NO_ANSWERS' ? "Your twin can't answer questions on this server right now. Asking for your records still works."
      : code === 'STALLED' ? "This wasn't finished. Try again."
        : code === 'TIMEOUT' ? 'Your twin took too long to answer. Try again.'
          : code === 'BUSY' ? 'Your twin is still answering your last question.'
            : "Your twin couldn't answer. Try again.");
/** Ask the twin from My MAIA: the box's words, or an example's. Shown at once as waiting; the server's copy replaces it. */
/** Ask the twin: on My MAIA, or on a Just me page (`thread`), where only the patient sees it too. */
const askMe = async (words?: string, thread?: string) => {
  const fromBox = words === undefined;
  const text = (fromBox ? say.text : words).trim();
  if (!text || say.busy || me.busy) return;
  say.busy = true;
  say.error = '';
  if (fromBox) say.text = '';
  toLatest('patient');
  me.entries = [...me.entries, { id: `local-${Date.now()}`, kind: 'ask', at: new Date().toISOString(), question: text, status: 'pending', ...(thread ? { thread } : {}) }];
  me.busy = true;
  try {
    const res = await post('/api/user-groups/my-maia/ask', { text, ...(thread ? { thread } : {}) });
    const d = await res.json().catch(() => ({}));
    // A failed answer is kept under the question; anything else puts the words back.
    if (!d.entry && (!res.ok || !d.success)) {
      say.error = meErrorWords(String(d.error || ''));
      if (fromBox && !say.text) say.text = text;
    }
  } catch {
    say.error = meErrorWords('');
    if (fromBox && !say.text) say.text = text;
  } finally {
    say.busy = false;
    me.busy = false;
    await loadMe();
  }
};
const meChange = async (method: 'POST' | 'DELETE', path: string, busyId = '') => {
  meBusyId.value = busyId;
  say.error = '';
  try {
    const res = method === 'POST' ? await post(`/api/user-groups/my-maia${path}`) : await fetch(meUrl(path), { method, credentials: 'include' });
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.success) takeMe(d); else await loadMe();
    return res.ok;
  } catch { return false; } finally { meBusyId.value = ''; }
};
const deleteMe = (id: string) => meChange('DELETE', `/${encodeURIComponent(id)}`, id);
const retryMe = async (e: MeEntry) => {
  if (await meChange('DELETE', `/${encodeURIComponent(e.id)}`, e.id)) await askMe(e.question || '', e.thread);
};
const newTopic = () => { if (canNewTopic.value) void meChange('POST', '/topic'); };
const clearMe = () => {
  $q.dialog({
    title: 'Delete all of My MAIA?',
    message: 'Everything you asked here, and the answers, is deleted from your MAIA. Your records and your conversations with physicians stay.',
    cancel: true, persistent: false, ok: { label: 'Delete', color: 'negative', flat: true }
  }).onOk(async () => {
    if (await meChange('DELETE', '')) showFlash('patient', 'My MAIA is cleared.');
  });
};

/** Under a twin's private answer: what sharing it sends. */
const sharePrompt = (r: Row, a?: TwinAsk) => `Share this with ${nameOf(r)}? They see your question and ${a?.records ? 'these records' : 'this answer, marked as written by AI'}${r.twinForm === 'identified' ? '' : ', with names replaced'}.${
  r.status === 'pending' && !isMessage(r) ? ' It answers their waiting request in place of what they asked for.' : ''}`;
const sharing = ref('');
const shareError = ref('');
const shareErrorKey = ref('');
const askKey = (x: { row: Row; a: TwinAsk }) => `${x.row.id}|${x.a.at}`;
/** Share the twin's answer with the physician, or keep it private. */
const shareTwin = async (x: { row: Row; a: TwinAsk }, share: boolean) => {
  sharing.value = askKey(x);
  shareError.value = '';
  try {
    const res = await post(`/api/user-groups/requests/${encodeURIComponent(x.row.id)}/ask/share`, { at: x.a.at, share });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) throw new Error(String(d.error || ''));
    nudge(x.row.id);
    viewFor.delete(x.row.id);
    await load();
    emit('changed');
    if (share) void syncRequestLog(props.userId || '').catch(() => null);
  } catch (e) {
    shareError.value = sentError(e instanceof Error ? e.message : '');
    shareErrorKey.value = askKey(x);
  } finally { sharing.value = ''; }
};
// What is typed belongs to the conversation it was typed in.
watch(() => shown('patient')?.id, () => { say.text = ''; say.error = ''; sheet.patient = false; });

// ── The physician's side: this browser asks for real ───────────────────
const asId = ref('');
const known = ref<SavedInstance | null>(null);
const NAME_KEY = 'maia.preview.clinician';
const clinician = ref('Dr. Preview');
try { clinician.value = localStorage.getItem(NAME_KEY) || 'Dr. Preview'; } catch { /* private mode */ }
const saveClinician = () => { try { localStorage.setItem(NAME_KEY, clinician.value.trim()); } catch { /* private mode */ } };
const clinicianName = ref('');
const askingAs = computed(() => known.value?.displayName || (live.value ? clinicianName.value : clinician.value.trim()) || 'Dr. Preview');
/**
 * The Workbook's preview writes as its stand-in only in the stand-in's own
 * conversations (a new one, or one this browser asked in). Anyone else's,
 * a guest on their own phone, is shown as their phone shows it.
 */
const previewOwns = (c: Conv | null) => live.value || !c || !!c.blank || standIn.has(c.id) || c.rows.some((r) => mineByRow.value.has(r.id));
/**
 * The preview's physician phone is one physician's at a time: nobody's
 * until one joins (or asks), then that guest's, as their own phone shows
 * it; or the stand-in's, while the patient demos it.
 */
const demo = ref(false);
const guest = ref<{ name: string } | null>(null);
/** Conversations the stand-in started here. */
const standIn = reactive(new Set<string>());
const idle = computed(() => !live.value && (justMe.value || (!demo.value && !guest.value)));
const mirrorOnly = computed(() => !live.value && !demo.value);
/** A request on the preview's physician phone: that physician's own, as their phone shows only theirs. */
const rowOnPhysicianPhone = (r: Row) => live.value
  || (demo.value ? mineByRow.value.has(r.id) : !!guest.value && !mineByRow.value.has(r.id) && nameOf(r) === guest.value.name);
const onPhysicianPhone = (c: Conv) => live.value || (demo.value ? previewOwns(c)
  : !!guest.value && (c.rows.some(rowOnPhysicianPhone) || physicianOf(c) === guest.value.name));
const physicianOnPhone = computed(() => (live.value || demo.value ? askingAs.value : guest.value?.name || ''));
const showGuest = (name: string) => {
  if (demo.value) endDemo();
  guest.value = { name };
  follow.physician = true;
};
/** Is it a conversation with the stand-in (Demo as Dr. Preview)? Nobody's phone is behind that one. */
const isStandIn = (thread: string) => standIn.has(thread) || !!convs.value.find((c) => c.id === thread)?.rows.some((r) => mineByRow.value.has(r.id));
const startDemo = async () => {
  // A guest's phone it was showing comes back when the demo ends.
  demo.value = true;
  await nextTick();
  place('physician', pagesOf('physician').length - 1, false);
};
const endDemo = () => {
  cancelReview();
  ask.text = ''; ask.note = ''; ask.error = '';
  blank.physician = null;
  demo.value = false;
};
/** This browser's own requests, with the patient's row for each where it can tell. */
const mine = ref<SavedRequest[]>([]);
const rowIdOf = (m: SavedRequest) => (m.continueUri ? `${ROW_PREFIX}${m.continueUri.split('/').pop()}` : (m.row || ''));
const mineByRow = computed(() => {
  const map = new Map<string, SavedRequest>();
  for (const m of mine.value) { const id = rowIdOf(m); if (id) map.set(id, m); }
  return map;
});
const keep = (next: SavedRequest) => {
  const i = mine.value.findIndex((m) => m.id === next.id);
  if (i >= 0) mine.value[i] = next; else mine.value.push(next);
};
const setUpAsking = async () => {
  if (live.value) {
    // A clinician asks at the address they were invited to, with the instance their device was given.
    asId.value = props.clinicianAsId || '';
    known.value = await loadInstance(asId.value).catch(() => null);
    mine.value = await loadRequests(asId.value, store()).catch(() => []);
    return;
  }
  try {
    const d = await (await fetch(`/api/gnap/request-link?${q()}`, { credentials: 'include' })).json();
    if (!d.success || !d.asId) return;
    asId.value = d.asId;
    known.value = await loadInstance(d.asId).catch(() => null);
    mine.value = await loadRequests(d.asId, store()).catch(() => []);
  } catch { /* asking stays off */ }
};
const physicianPlaceholder = computed(() => {
  if (!asId.value) return 'Asking needs your request link (Requests tab)';
  return shown('physician')?.blank || !pagesOf('physician').length
    ? `Start a conversation with ${patientLabel.value}` : `Write to ${patientLabel.value} or ask their twin`;
});
/** The conversation the physician is writing in: the one on their screen, or a new one. */
const threadFor = () => {
  const c = shown('physician');
  if (c?.id) return c.id;
  blank.physician = { id: newThread() };
  standIn.add(blank.physician.id);
  return blank.physician.id;
};

const ask = reactive({ text: '', typed: '', stage: 'write' as 'write' | 'review', draft: null as Draft | null, busy: false, error: '', note: '', offerMessage: false });
const cancelReview = () => { if (ask.stage === 'review') ask.text = ask.typed; ask.stage = 'write'; ask.draft = null; ask.error = ''; };
/** After sending: the request is this browser's to follow, and its phone turns to the conversation. */
const afterAsked = async (saved: SavedRequest, thread: string, before: Set<string>) => {
  keep(saved);
  turnTo.physician = thread;
  await load();
  toLatest('physician');
  if (!saved.continueUri) {
    // Answered at once by a rule: no continuation names the request, so it is the one that just arrived.
    const row = rows.value.filter((r) => !before.has(r.id)).pop();
    if (row) {
      const linked = { ...saved, row: row.id };
      keep(linked);
      await saveRequest(linked).catch(() => null);
    }
  }
  void step();
};
/** "Ask their MAIA twin": first MAIA drafts a request from the words, then the physician sends what they read. */
const sendAsk = async () => {
  const text = ask.text.trim();
  if (!text || ask.busy || !asId.value) return;
  ask.busy = true;
  ask.error = '';
  ask.note = '';
  ask.offerMessage = false;
  try {
    if (ask.stage === 'write') {
      // They chose Ask MAIA: a question that names no record category is asked of the whole picture.
      const d = await draftRequest(asId.value, text, { toMaia: true });
      if (!d.draft) {
        ask.note = "MAIA didn't find a request in those words.";
        ask.offerMessage = true;
        return;
      }
      ask.typed = text;
      ask.draft = d.draft;
      ask.stage = 'review';
      if (d.draft.action === 'ask') ask.text = String(d.draft.question || text);
      return;
    }
    const draft: Draft = JSON.parse(JSON.stringify(ask.draft));
    if (draft.action === 'ask') draft.question = text.slice(0, 500); else delete draft.question;
    if (!draft.period?.start && !draft.period?.end) delete draft.period;
    const before = new Set(rows.value.map((r) => r.id));
    const thread = threadFor();
    const saved = await startRequest(asId.value, {
      name: askingAs.value, organization: '', datatype: '', purpose: 'clinical',
      message: draft.action === 'read' ? ask.typed || text : '', draft, what: draftWords(draft)
    }, window.location.href, { verify: false, store: store(), thread });
    ask.text = '';
    ask.typed = '';
    ask.draft = null;
    ask.stage = 'write';
    await afterAsked(saved, thread, before);
  } catch (e) {
    ask.error = e instanceof Error && e.message ? e.message : "That couldn't be sent. Try again.";
  } finally { ask.busy = false; }
};
/** "Send to the patient": a message MAIA delivers and never answers (a `notify` request). */
const sendToPatient = async () => {
  const text = (ask.stage === 'review' ? ask.typed : ask.text).trim();
  if (!text || ask.busy || !asId.value) return;
  ask.busy = true;
  ask.error = '';
  ask.note = '';
  ask.offerMessage = false;
  try {
    const before = new Set(rows.value.map((r) => r.id));
    const thread = threadFor();
    const saved = await startRequest(asId.value, {
      name: askingAs.value, organization: '', datatype: 'notification-only', purpose: 'clinical', message: text.slice(0, 1000)
    }, window.location.href, { verify: false, store: store(), thread });
    ask.text = '';
    ask.typed = '';
    ask.draft = null;
    ask.stage = 'write';
    await afterAsked(saved, thread, before);
  } catch (e) {
    ask.error = e instanceof Error && e.message ? e.message : "That couldn't be sent. Try again.";
  } finally { ask.busy = false; }
};
// A draft belongs to the conversation it was typed in.
watch(() => shown('physician')?.id, () => { if (ask.stage === 'review') cancelReview(); ask.note = ''; ask.offerMessage = false; sheet.physician = false; });

// This browser keeps asking for its own requests, as the request page does, and reads each answer once.
const inFlight = new Set<string>();
const gaveUp = new Set<string>();
/** The patient just decided or sent something: ask again now, not at the next scheduled time. */
const nudge = (rowId: string) => {
  const m = mineByRow.value.get(rowId);
  if (m && m.status === 'waiting') keep({ ...m, nextPollAt: 0 });
};
// ── Changes pushed by the server (server/gnap/events.js) ─────────────────
/** How often a phone still checks while its event stream is up. */
const STREAM_CHECK_MS = 15000;
let events: EventSource | null = null;
let streamUp = false;
let changeTimer: ReturnType<typeof setTimeout> | undefined;
let encTimer: ReturnType<typeof setTimeout> | undefined;
let meTimer: ReturnType<typeof setTimeout> | undefined;
const changedIds = new Set<string>();
let invTimer: ReturnType<typeof setTimeout> | undefined;
const onChanged = (e: MessageEvent) => {
  let id = '';
  try { id = String(JSON.parse(String(e.data || '{}')).id || ''); } catch { /* a change without a request */ }
  if (id === 'visit' || id.startsWith('encounter:')) { clearTimeout(encTimer); encTimer = setTimeout(() => { void loadEncounters(); }, 100); return; }
  if (id === ME_EVENT) { clearTimeout(meTimer); meTimer = setTimeout(() => { void loadMe(); }, 100); return; }
  if (id) { changedIds.add(id); nudge(id); } else for (const m of mine.value) if (m.status === 'waiting') keep({ ...m, nextPollAt: 0 });
  // An invitation changed (used, withdrawn): the patient's phone looks for a guest who arrived.
  if (!id && !live.value) { clearTimeout(invTimer); invTimer = setTimeout(() => { void loadInvites(); }, 150); }
  // Several changes at once make one reload.
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    void load().then(() => {
      for (const rid of changedIds) { const r = rows.value.find((x) => x.id === rid); if (r && !live.value) void loadView(r, true); }
      changedIds.clear();
    });
    void step();
  }, 150);
};
const connectEvents = () => {
  if (typeof EventSource === 'undefined' || events) return;
  const url = live.value ? `/gnap/clinician/patients/${encodeURIComponent(props.clinicianAsId || '')}/events`
    : props.userId ? `/api/user-groups/requests/events?${q()}` : '';
  if (!url) return;
  events = new EventSource(url, { withCredentials: true });
  events.addEventListener('ready', () => { streamUp = true; });
  events.addEventListener('changed', onChanged as EventListener);
  // The browser reconnects by itself, unless the answer was a refusal (a restart of the host, signed out): then it is asked again in a while. Checking goes on meanwhile.
  const mine = events;
  events.onerror = () => {
    streamUp = false;
    if (mine.readyState !== EventSource.CLOSED || events !== mine) return;
    events = null;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => { if (!signedOut.value && !gone.value) connectEvents(); }, 10000);
  };
};
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
const openedAt = Date.now();
/** Back on screen (a locked phone, another desktop, another app): what changed meanwhile, and the visit, at once. */
let hiddenAt = 0;
const onWake = () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  void confirmShown();
  const slept = hiddenAt ? Date.now() - hiddenAt : 0;
  hiddenAt = 0;
  now.value = Date.now();
  if (events?.readyState === EventSource.CLOSED) { events = null; }
  connectEvents();
  void load();
  if (!live.value && props.userId) void loadInvites();
  if (slept > 5000) for (const side of SIDES) rest(side, true);
};
const closeEvents = () => { events?.close(); events = null; streamUp = false; clearTimeout(reconnectTimer); clearTimeout(changeTimer); clearTimeout(encTimer); };

const collect = async (m: SavedRequest) => {
  const row = rows.value.find((r) => r.id === rowIdOf(m)) || null;
  try {
    const reading = readAnswer(m);
    // Asked for: the phones show "writing the answer" while it is.
    setTimeout(() => { void loadView(row, true); }, 700);
    const a = await reading;
    if (row) got[row.id] = a;
    const next = { ...m, collectedAt: Date.now() };
    keep(next);
    await saveRequest(next).catch(() => null);
  } catch { gaveUp.add(m.id); }
  void loadView(row, true);
};
const step = async () => {
  for (const m of mine.value) {
    if (inFlight.has(m.id)) continue;
    if (m.status === 'waiting' && m.continueToken && (m.nextPollAt || 0) <= Date.now()) {
      inFlight.add(m.id);
      void poll(m).then((next) => {
        // Too soon, or a passing error: wait a little, not a second.
        keep(next.status === 'waiting' && (next.nextPollAt || 0) <= Date.now() ? { ...next, nextPollAt: Date.now() + 5000 } : next);
        if (next.status !== 'waiting') void load();
      }).catch(() => keep({ ...m, nextPollAt: Date.now() + 5000 })).finally(() => inFlight.delete(m.id));
    } else if (m.status === 'ready' && !m.collectedAt && !gaveUp.has(m.id) && m.token?.location && m.token.expiresAt > Date.now()) {
      inFlight.add(m.id);
      void collect(m).finally(() => inFlight.delete(m.id));
    }
  }
};
const withdrawMine = async (r: Row) => {
  const m = mineByRow.value.get(r.id);
  if (!m) return;
  keep(await withdraw(m));
  viewFor.delete(r.id);
  await load();
  emit('changed');
};

// ── Listening in a visit (spec §4.4; server/routes/encounters.js) ──────
const encBase = () => (live.value ? `/gnap/clinician/patients/${encodeURIComponent(props.clinicianAsId || '')}/encounters` : '/api/user-groups/encounters');
const encQuery = () => (live.value ? '' : `?${q()}`);
/** The phone that listens: the patient's (spec v0.22), so the physician has one thing fewer to work out. */
const canListen = (side: Side) => !live.value && side === 'patient';
const loadEncounters = async () => {
  if (!props.userId && !live.value) return;
  try {
    const preview = !live.value && !props.patientPhone;
    const res = await fetch(`${encBase()}${encQuery()}${preview ? '&preview=1' : ''}`, { credentials: 'include', cache: 'no-store' });
    // Out (the patient stopped them): no visit any more, whatever this phone last knew.
    if (live.value && res.status === 404) { visit.value = null; return; }
    if (!res.ok) return;
    const d = await res.json();
    if (!d.success) return;
    speech.enabled = !!d.enabled;
    speech.configured = !!d.configured;
    speech.loaded = true;
    if (typeof d.provider === 'string') speech.provider = d.provider;
    const list = (d.encounters || []) as Encounter[];
    const v = (d.visit || null) as Visit | null;
    const movedTo = v && v.thread !== visit.value?.thread ? v : null;
    visit.value = v;
    // The guest's phone: a visit it saw going on that the patient ended.
    if (live.value && v) { seenVisits.add(v.thread); lastVisit.value = v; }
    if (live.value && !v && d.ended?.thread && seenVisits.has(d.ended.thread)) interrupt('ended', d.ended.thread);
    // The Workbook's physician phone shows the guest the visit is with, also after a reload.
    if (movedTo && !live.value && movedTo.physicianName && guest.value?.name !== movedTo.physicianName && !isStandIn(movedTo.thread)) showGuest(movedTo.physicianName);
    if (movedTo && !live.value && movedTo.how === 'just-me') clearPhysicianPhone();
    if (live.value) encs.physician = list;
    else { encs.patient = list; encs.physician = preview ? ((d.physician || []) as Encounter[]) : []; }
    for (const side of SIDES) if (blank[side] && convs.value.some((c) => c.id === blank[side]!.id && c.spoken)) blank[side] = null;
    // Listening on this device follows the visit, and goes on by itself where it was interrupted.
    if (!live.value && props.userId) followVisit(props.userId, v);
    if (movedTo) { await nextTick(); for (const side of SIDES) rest(side, true); }
    await nextTick();
    turnToVoices();
  } catch { /* the next refresh tries again */ }
  void autoSend();
  void autoAsk();
};
/** A voice to name: each phone turns to that conversation once, unless its person is writing. Only a recent one. */
const whoTurned = new Set<string>();
const turnToVoices = () => {
  for (const side of SIDES) {
    for (const e of encs[side]) {
      const s = e.statements.find((x) => x.nameMe && x.voice && !x.speaker);
      if (!s || now.value - ms(s.at) > 10 * 60 * 1000) continue;
      const key = `${side}:${e.thread}:${s.id}:${s.at}`;
      if (whoTurned.has(key)) continue;
      whoTurned.add(key);
      if (shown(side)?.id === e.thread || (side === 'patient' ? say.text.trim() : ask.text.trim())) continue;
      const i = pagesOf(side).findIndex((x) => x.id === e.thread);
      if (i >= 0) place(side, i);
    }
  }
};
/** The voice to name on this phone's page: the oldest one nobody has named (none on a page with no conversation). */
const whoSaid = (side: Side): { c: Conv; s: Statement }[] => {
  const c = shown(side);
  if (!c || c.me) return [];
  const s = encFor(side, c.id)?.statements.find((x) => x.nameMe && x.voice && !x.speaker);
  return s ? [{ c, s }] : [];
};
/** The names to tap: the physician's and the patient's, never "Me", then someone else. */
const whoOptions = (c: Conv): { speaker: Speaker; label: string }[] => [
  // A Just me page has no physician on MAIA: the patient, or someone else (with their name if the patient gives one).
  ...(c.solo ? [] : [{ speaker: 'physician' as Speaker, label: physicianOf(c) || encFor('patient', c.id)?.physicianName || encFor('physician', c.id)?.physicianName || 'The physician' }]),
  { speaker: 'patient', label: patientName.value || 'The patient' },
  { speaker: 'other', label: 'Someone else' }
];
/**
 * Someone else: a tap asks for their name, which the server puts on every
 * statement of that voice in the session, earlier ones too (nameStatement).
 * Open on one phone at a time, under one statement.
 */
const othering = reactive({ id: '', side: '' as Side | '', name: '' });
const namingOther = (s: Statement, side: Side) => othering.id === s.id && othering.side === side;
/** A statement already named someone else gets its name entry under it while it's open. */
const naming_ = (s: Statement, side: Side) => s.speaker === 'other' && namingOther(s, side);
const askOtherName = (s: Statement, side: Side) => { othering.id = s.id; othering.side = side; othering.name = s.name || ''; };
let focused: Element | null = null;
/** The name entry takes the cursor once it is on the page (a ref is set before its parent is put there). */
const focusOnce = (el: unknown) => { if (el instanceof HTMLInputElement && el !== focused) { focused = el; void nextTick(() => el.focus()); } };
const nameOther = async (c: Conv, s: Statement, withName = true) => {
  const name = withName ? othering.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  await nameSpeaker(c, s, 'other', name);
  othering.id = '';
};

const mic = reactive({ offer: false, naming: '' });
const hearing = (side: Side) => canListen(side) && !!hear.session && hear.userId === props.userId;
const paused = (side: Side) => canListen(side) && hear.paused && hear.userId === props.userId;
const sayListen = (text: string) => { hear.error = text; };
const stepUrl = (thread: string, op: string) => `${encBase()}/${encodeURIComponent(thread)}/${op}${encQuery()}`;
/** The visit's listening was interrupted on another phone, which goes on by itself when it can. */
const pausedElsewhere = (side: Side) => {
  if (visit.value?.listening !== 'paused' || !inVisit(side)) return '';
  if (side === 'patient') return visit.value.device === DEVICE ? '' : 'Listening is paused on your other device.';
  return `${patientLabel.value}’s phone paused listening.`;
};
/** The Workbook's physician phone shows what the guest's shows; when theirs isn't on it, it says so. */
const mirrorAway = computed(() => (mirrorOnly.value && visit.value && guest.value?.name === visit.value.physicianName && visit.value.here === false
  ? `${guest.value.name}’s phone is asleep or on another page.` : ''));
/** Another phone listening now, in any conversation. */
const whoListens = (side: Side) => {
  // (A guest the patient stopped, or whose visit ended, is told by the card instead: nothing is listening for them.)
  if (side === 'physician' && (idle.value || (live.value && (gone.value || !!cut.kind)))) return '';
  const e = [...encs.patient, ...encs.physician].find((x) => x.listening);
  const l = e?.listening;
  if (!l) return '';
  if (l.by === side) return canListen(side) ? 'Your other device is listening.' : '';
  const physician = e.physicianName || physicianOf(convs.value.find((c) => c.id === e.thread) || null) || 'The physician';
  return l.by === 'physician' ? `${physician}’s phone is listening.` : `${patientLabel.value}’s phone is listening.`;
};
/**
 * Where this phone listens: in the visit, whatever page it is on, so what is
 * said never lands in another physician's conversation. With no visit (or
 * on a page just started with someone else), the conversation on screen,
 * which becomes the visit; or why it can't.
 */
const listenTarget = (): ListenTarget | { error: string } => {
  const c = shown('patient');
  const userId = props.userId || '';
  const v = visit.value;
  if (v && !(c?.blank && c.physician && c.physician !== v.physicianName)) return { userId, thread: v.thread, who: v.physicianName };
  const invitation = c?.blank && blank.patient?.id === c.id ? blank.patient.invitation : undefined;
  if (!c || c.me || (c.blank && !channelFor(c) && !invitation)) return { error: 'Listening starts in a conversation with your physician.' };
  return { userId, thread: c.id, who: physicianOf(c), row: c.rows[c.rows.length - 1]?.id || channelFor(c)?.row.id || '', ...(invitation ? { invitation } : {}) };
};
/** Listen there (the microphone was opened by the tap), and show it. */
const listen = async (target: ListenTarget, opened: ReturnType<typeof openMic>, takeOver = false) => {
  if (!(await startListening(target, opened, { takeOver }))) return;
  await loadEncounters();
  await nextTick();
  toVisit('patient');
};
/** The microphone on the patient's top bar. */
const onMic = (side: Side) => {
  hear.error = '';
  if (hearing(side)) { void stopListening(); return; }
  if (paused(side)) { goOnNow(); return; } // Stop is beside it
  if (hear.starting) return;
  if (!speech.configured) { sayListen('Listening isn’t set up on this MAIA host.'); return; }
  if (!speech.enabled) { mic.offer = true; return; }
  const target = listenTarget();
  if ('error' in target) { sayListen(target.error); return; }
  void listen(target, openMic());
};
/** "Listen here": this device takes over from the one that is listening, or was. */
const takeOverListening = () => {
  hear.error = '';
  if (hear.starting) return;
  const target = listenTarget();
  if ('error' in target) { sayListen(target.error); return; }
  void listen(target, openMic(), true);
};
const listenHere = () => (speech.enabled ? takeOverListening() : onMic('patient'));
/** The patient turns listening on, from their own phone (POST /api/user-features: only their click does). → whether it is on. */
const enableListening = async () => {
  try {
    const r = await post(`/api/user-features?${q()}`, { feature: 'encounter-listening', on: true });
    if (r.status === 401) { signedOut.value = true; return false; }
    if (!r.ok) throw new Error();
    speech.enabled = true;
    mic.offer = false;
    return true;
  } catch {
    sayListen('Listening couldn’t be turned on. Try again.');
    return false;
  }
};
/** Turn listening on, if it isn't yet, and listen: the microphone first, within the tap (iPhone browsers allow it only there). */
const turnOnListening = async () => {
  if (hear.starting) return;
  const target = listenTarget();
  if ('error' in target) { mic.offer = false; sayListen(target.error); return; }
  const opened = openMic();
  if (!speech.enabled && !(await enableListening())) { opened.cancel(); return; }
  await listen(target, opened);
};
/**
 * A visit began (a guest in the room, or Just me), or a guest came back: the
 * patient's phones ask whether to listen to it (v0.22), and go on asking until
 * one of them gets an answer, Activate listening or Not now (Phone_First_Setup.md
 * §6.10). From the visit, so a phone that was asleep or reloaded asks too; a tap
 * beside the box isn't an answer. Not now is kept on the visit, for every phone.
 */
const declined = reactive(new Set<string>());
const offerKey = () => `${visit.value?.thread}:${visit.value?.returnedAt || visit.value?.openedAt}`;
const listenOffer = computed(() => {
  const v = visit.value;
  if (!v || live.value || !speech.configured || v.listening !== 'off' || v.listened || v.declined || hear.session || hear.starting || hear.paused || declined.has(offerKey())) return '';
  return v.physicianName || 'Your physician';
});
const declineListening = () => {
  const thread = visit.value?.thread;
  declined.add(offerKey());
  if (thread) void post(stepUrl(thread, 'not-now'), {}).catch(() => null);
};
const activateListening = () => { const key = offerKey(); void turnOnListening().finally(() => { if (hear.error) declined.add(key); }); };
/** Who said it, from either phone: one of a voice's statements names the whole voice (the server's nameStatement). */
const nameSpeaker = async (c: Conv, s: Statement, speaker: Speaker, name = '') => {
  mic.naming = s.id;
  try {
    const r = await post(stepUrl(c.id, 'voice'), { statement: s.id, speaker, ...(name ? { name } : {}) });
    if (r.status === 401) signedOut.value = true;
    await loadEncounters();
  } finally { mic.naming = ''; }
};
const deleteSaid = (c: Conv) => {
  $q.dialog({
    title: 'Delete what was said?',
    message: 'Every statement in this conversation is deleted from your MAIA. The requests and answers in it stay.',
    cancel: true, persistent: false, ok: { label: 'Delete', color: 'negative', flat: true }
  }).onOk(async () => {
    const r = await fetch(`${encBase()}/${encodeURIComponent(c.id)}${encQuery()}`, { method: 'DELETE', credentials: 'include' });
    if (r.ok) showFlash('patient', 'What was said is deleted.');
    await loadEncounters();
  });
};
// ── Deleting a conversation (Phone_First_Setup.md §6.10) ──
/** The page on the patient's phone can be deleted: any conversation but their own with their twin (its topics have their own Delete). */
const canDelete = (side: Side) => side === 'patient' && !live.value && !!shown('patient') && !shown('patient')?.me;
const deleteConv = (c: Conv | null) => {
  if (!c || c.me) return;
  if (c.blank) { blank.patient = null; return; }
  const who = physicianOf(c);
  if (c.rows.some((r) => r.status === 'pending' && !isMessage(r))) {
    $q.dialog({ title: 'A request in it is waiting', message: `Share or decline what ${who || 'they'} asked first, then delete the conversation.`, ok: { label: 'OK', flat: true } });
    return;
  }
  $q.dialog({
    title: 'Delete this conversation?',
    message: c.solo ? 'Everything in it is deleted from your MAIA: what was said, and what you asked your twin with its answers.'
      : `Everything in it is deleted from your MAIA: the requests, the answers${c.spoken ? ', what was said' : ''} and what you wrote.`
      + `${who ? ` It is gone from ${who}'s phone too, and MAIA stops anything it still shares with them; what they already saved stays with them.` : ''} Your rules stay.`,
    cancel: true, persistent: false, ok: { label: 'Delete', color: 'negative', flat: true }
  }).onOk(async () => {
    if ((hear.session || hear.paused) && hear.thread === c.id) await stopListening();
    const res = await fetch(`/api/user-groups/requests/conversations/${encodeURIComponent(c.id)}?${q()}`, { method: 'DELETE', credentials: 'include' }).catch(() => null);
    if (res?.status === 401) { signedOut.value = true; return; }
    const d = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok && d.error !== 'NOT_FOUND') {
      $q.dialog({ title: "It wasn't deleted", message: d.error === 'WAITING' ? 'A request in it is waiting for you. Decide it first.' : 'Try again.', ok: { label: 'OK', flat: true } });
      return;
    }
    await Promise.all([load(), loadEncounters(), ...(c.solo ? [loadMe()] : [])]);
    await nextTick();
    place('patient', Math.min(at.patient, Math.max(0, pagesOf('patient').length - 1)), false);
    showFlash('patient', 'The conversation is deleted.');
  });
};

/** "Ask MAIA" under what the physician said: the drafted request, sent from their phone, in that conversation. */
const spokenBusy = ref('');
const spokenError = reactive({ id: '', text: '' });

/** A question to the twin that came from this statement: statement ids start again after a delete, so it was asked after it was said. */
const askedFrom = (a: TwinAsk, s: Statement) => !!a.said && a.said === s.id && ms(a.at) >= ms(s.at);
const spokenAskOf = (c: Conv, s: Statement): TwinAsk | MeEntry | null => (c.solo
  ? me.entries.find((e) => e.thread === c.id && e.said === s.id && ms(e.at) >= ms(s.at)) || null
  : c.asks.find((x) => askedFrom(x.a, s))?.a || null);
/** "Ask your MAIA twin" under a question the patient said aloud: the private ask a typed one makes, naming the statement. */
const spokenAsk = reactive({ id: '', since: '', error: '', errorId: '' });
const askSpoken = async (c: Conv, s: Statement) => {
  if (c.solo) { await askSoloSpoken(c, s); return; }
  const ch = channelFor(c);
  if (!ch || spokenAsk.id || say.busy) return;
  spokenAsk.id = s.id;
  spokenAsk.since = new Date().toISOString();
  spokenAsk.error = '';
  spokenAsk.errorId = '';
  try {
    const res = await post(`/api/user-groups/requests/${encodeURIComponent(ch.row.id)}/ask`, { text: withoutWake(s.text), said: s.id, ...(ch.thread ? { thread: ch.thread } : {}) });
    const d = await res.json().catch(() => ({}));
    if (res.status === 401) { signedOut.value = true; return; }
    if (!res.ok || !d.success) { spokenAsk.error = sentError(String(d.error || '')); spokenAsk.errorId = s.id; return; }
    nudge(ch.row.id);
    viewFor.delete(ch.row.id);
    await load();
    emit('changed');
    void syncRequestLog(props.userId || '').catch(() => null);
  } catch {
    spokenAsk.error = sentError('');
    spokenAsk.errorId = s.id;
  } finally { spokenAsk.id = ''; }
};
/** On a Just me page, the spoken question goes to the twin as a typed one there does (askMe), naming its statement. */
const askSoloSpoken = async (c: Conv, s: Statement) => {
  if (spokenAsk.id || say.busy || me.busy) return;
  spokenAsk.id = s.id;
  spokenAsk.since = new Date().toISOString();
  spokenAsk.error = '';
  spokenAsk.errorId = '';
  me.busy = true;
  try {
    const res = await post('/api/user-groups/my-maia/ask', { text: withoutWake(s.text), thread: c.id, said: s.id });
    if (res.status === 401) { signedOut.value = true; return; }
    const d = await res.json().catch(() => ({}));
    if (!d.entry && (!res.ok || !d.success)) { spokenAsk.error = meErrorWords(String(d.error || '')); spokenAsk.errorId = s.id; }
  } catch {
    spokenAsk.error = meErrorWords('');
    spokenAsk.errorId = s.id;
  } finally {
    spokenAsk.id = '';
    me.busy = false;
    await loadMe();
  }
};
const sendSpoken = async (c: Conv, s: Statement, given?: Suggestion | Draft) => {
  const d = given || s.suggestion;
  // The Workbook's preview sends only as its stand-in, in the demo: a guest's words are theirs to send, from their phone.
  if (!d || !asId.value || spokenBusy.value || mirrorOnly.value) return;
  spokenBusy.value = s.id;
  spokenError.id = '';
  try {
    const draft: Draft = {
      action: d.action, datatypes: [...d.datatypes],
      ...(d.period && (d.period.start || d.period.end) ? { period: { ...d.period } } : {}),
      ...(d.action === 'ask' ? { question: String(d.question || s.text).slice(0, 500) } : {})
    } as Draft;
    const before = new Set(rows.value.map((r) => r.id));
    const saved = await startRequest(asId.value, {
      name: askingAs.value, organization: '', datatype: '', purpose: 'clinical',
      message: d.action === 'read' ? s.text.slice(0, 1000) : '', draft, what: draftWords(draft)
    }, window.location.href, { verify: false, store: store(), thread: c.id, spoken: s.id });
    await afterAsked(saved, c.id, before);
    await loadEncounters();
  } catch (e) {
    spokenError.id = s.id;
    spokenError.text = e instanceof Error && e.message ? e.message : "That couldn't be sent. Try again.";
  } finally { spokenBusy.value = ''; }
};
/** "Ask MAIA this" under something the physician said that MAIA didn't take for a request: drafted as put to MAIA, then sent. */
const askSpokenAnyway = async (c: Conv, s: Statement) => {
  if (!asId.value || spokenBusy.value || mirrorOnly.value) return;
  spokenError.id = '';
  try {
    const d = await draftRequest(asId.value, s.text, { toMaia: true });
    if (!d.draft) throw new Error("MAIA couldn't make a question of that. Type it below instead.");
    await sendSpoken(c, s, d.draft);
  } catch (e) {
    spokenError.id = s.id;
    spokenError.text = e instanceof Error && e.message ? e.message : "That couldn't be sent. Try again.";
  }
};

// ── The physician's record of this patient, as a PDF in Files (Phone_First_Setup.md §6.7) ──
const docSheet = ref(false);
/** Sign out was tapped on the physician's phone: asked once, as when they say it. */
const leaving = ref(false);
const noPasskey = computed(() => guestMe.loaded && !guestMe.hasPasskey && !guestMe.saved);
/** Something to keep: a conversation with words in it. */
const hasRecord = computed(() => pagesOf('physician').some((c) => !c.blank));
// The PDF is made as the card opens, so one tap saves it (the share sheet needs the tap itself).
watch(leaving, (on) => {
  guestMe.error = '';
  if (on && hasRecord.value && !record.busy) void makeRecord(false);
});

// ── Interrupted by the patient (Phone_First_Setup.md §6.10) ─────────────
/**
 * On the guest's own phone: the patient stopped their access, ended the
 * visit, or deleted the conversation on screen. The phone stays where it
 * was, says what the patient did, and offers Ask to Restart (shown on the
 * patient's phones with Let them in) or Close Conversation.
 */
type Cut = '' | 'stopped' | 'ended' | 'deleted';
const CUT_RANK: Record<Cut, number> = { '': 0, ended: 1, deleted: 2, stopped: 3 };
const cut = reactive({ kind: '' as Cut, thread: '', asked: '', answer: '' as '' | 'yes' | 'no', answeredAt: '', busy: false, error: '', checkedAt: 0 });
/** The visits this phone saw going on: one of them ended by the patient is news, an old one isn't. */
const seenVisits = new Set<string>();
const interrupt = (kind: Exclude<Cut, ''>, thread = '') => {
  if (!live.value || CUT_RANK[kind] <= CUT_RANK[cut.kind]) return;
  cut.kind = kind;
  if (thread) cut.thread = thread;
  cut.error = '';
  docSheet.value = false;
};
const cutTitle = computed(() => (cut.kind === 'stopped' ? `${patientLabel.value} stopped your access`
  : cut.kind === 'deleted' ? `${patientLabel.value} deleted this conversation` : `${patientLabel.value} ended the visit`));
const cutWords = computed(() => (cut.kind === 'stopped' ? 'MAIA no longer answers you for them. What was said stays on your screen until you close it.'
  : cut.kind === 'deleted' ? 'It is gone from both phones.' : 'Listening has stopped. What was said stays on your screen.'));
/** After a "Not now", when they may ask again (as the server allows). */
const AGAIN_MS = 10 * 60 * 1000;
const againAt = computed(() => (cut.answer === 'no' ? ms(cut.answeredAt) + AGAIN_MS : 0));
const applyRestart = (r?: { askedAt?: string; answer?: string | null; answeredAt?: string | null } | null) => {
  if (!r?.askedAt) return;
  cut.asked = r.askedAt;
  cut.answer = r.answer === 'yes' || r.answer === 'no' ? r.answer : '';
  cut.answeredAt = r.answeredAt || '';
};
const askRestart = async () => {
  cut.busy = true;
  cut.error = '';
  try {
    const res = await fetch(`/gnap/clinician/patients/${encodeURIComponent(props.clinicianAsId || '')}/restart`, {
      method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cut.thread ? { thread: cut.thread } : {})
    }).catch(() => null);
    if (res?.status === 401) { signedOut.value = true; return; }
    const d = res ? await res.json().catch(() => ({})) : {};
    applyRestart(d.restart);
    if (!res?.ok && d.error !== 'TOO_SOON') {
      cut.error = d.error === 'NOT_INVITED' ? `${patientLabel.value} took you off their list of guests.` : "Your ask didn't go through. Try again.";
    }
  } finally { cut.busy = false; }
};
/** Waiting for the patient's answer: their yes puts this phone back in the conversation. */
const checkRestart = async () => {
  cut.checkedAt = Date.now();
  const d = await fetch('/gnap/clinician/me', { credentials: 'include', cache: 'no-store' }).then((r) => r.json()).catch(() => null);
  if (!d?.signedIn || !cut.kind) return;
  const asIdNow = props.clinicianAsId || '';
  const standing = (d.patients || []).find((p: { asId: string }) => p.asId === asIdNow);
  const stopped = (d.past || []).find((p: { asId: string }) => p.asId === asIdNow);
  applyRestart((standing || stopped)?.restart);
  if (standing && (cut.kind === 'stopped' || cut.answer === 'yes')) await resumed();
};
const resumed = async () => {
  Object.assign(cut, { kind: '', thread: '', asked: '', answer: '', answeredAt: '', error: '' });
  gone.value = false;
  await load();
  await loadEncounters();
  if (events?.readyState === EventSource.CLOSED) events = null;
  connectEvents();
  rest('physician', true);
};
/** Close Conversation: stopped, to what their page says of this patient; otherwise to their patients. */
const closeConversation = () => {
  const kind = cut.kind || 'stopped';
  emit('closed', kind);
};
const record = reactive({ open: false, busy: false, error: '', file: null as File | null, pages: 0, conversations: 0, missing: 0, saved: false });
/** The most cited pages one record carries. */
const MAX_RECORD_PAGES = 60;
const NO_COPY = 'The answer was shown here. MAIA keeps no copy of it.';
const htmlToPlain = (html: string) => {
  const d = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d)>/gi, '\n').replace(/<li[^>]*>/gi, '- ').replace(/<\/li>/gi, '\n'), 'text/html');
  return (d.body.textContent || '').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
};
/** Every conversation on this phone, as it shows them, and the pages cited to the physician with real names. */
const recordOf = () => {
  const conversations: RecordConversation[] = [];
  const cited = new Set<number>();
  let missing = 0;
  for (const c of pagesOf('physician')) {
    if (c.blank) continue;
    const entries: RecordEntry[] = [];
    for (const it of itemsOf(c, 'physician')) {
      const b = it.bubble;
      if (b) {
        const text = b.text ?? (b.html ? htmlToPlain(b.html) : '');
        const records = (b.records || []).map((p) => `${p.label} (${p.count})\n${compactCitations(p.text)}`).join('\n\n');
        const body = [text, records].filter(Boolean).join('\n\n');
        for (const m of body.matchAll(/\bp\.\s?(\d{1,5})\b/g)) if (livePages.value.has(Number(m[1]))) cited.add(Number(m[1]));
        // Their own entries are "You" on their phone; the record names them.
        entries.push({ at: b.at || null, who: b.label === 'You' ? askingAs.value : b.label, tag: b.tag, text: body, caption: b.caption, ai: b.model });
      } else if (it.row) {
        for (const n of notesOf(it.row, 'physician')) {
          if (n.spin) continue;
          if (n.text === NO_COPY) missing += 1;
          entries.push({ at: null, who: '', text: n.text, note: true });
        }
      }
    }
    // The three questions to ask they were given about it (§6.11), each where it falls in time.
    const sets = qKept.value.filter((x) => x.thread === c.id).sort((a, b) => ms(a.at) - ms(b.at));
    for (const x of sets) for (const m of x.text.matchAll(/\bp\.\s?(\d{1,5})\b/g)) if (livePages.value.has(Number(m[1]))) cited.add(Number(m[1]));
    const asked = (x: QSet): RecordEntry => ({
      at: x.at, who: 'MAIA twin', tag: '3 questions to ask, written by AI', text: x.text, ai: true,
      caption: `Asked from your phone, past this conversation, and shown there${x.shownAt ? ` at ${new Date(x.shownAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : ''}. ${patientName.value || 'The patient'} saw that you asked; it wasn't added to the conversation.`
    });
    const merged: RecordEntry[] = [];
    let k = 0;
    for (const e of entries) {
      while (k < sets.length && e.at && ms(sets[k].at) < ms(e.at)) merged.push(asked(sets[k++]));
      merged.push(e);
    }
    while (k < sets.length) merged.push(asked(sets[k++]));
    if (merged.length) conversations.push({ startedAt: merged.find((e) => e.at)?.at || null, entries: merged });
  }
  return { conversations, pageNumbers: [...cited].sort((a, b) => a - b), missing };
};
/** Their record of this patient as a PDF: opened in its own card from +, or made in the sign-out card (open false). */
const makeRecord = async (open = true) => {
  Object.assign(record, { open, busy: true, error: '', file: null, pages: 0, conversations: 0, missing: 0, saved: false });
  try {
    const r = recordOf();
    record.pages = Math.min(r.pageNumbers.length, MAX_RECORD_PAGES);
    const pages: RecordPage[] = [];
    for (const n of r.pageNumbers.slice(0, MAX_RECORD_PAGES)) {
      try {
        const res = await fetch(pageHref(String(n)), { credentials: 'include', cache: 'no-store' });
        if (res.ok) pages.push({ n, pdf: await res.arrayBuffer() });
      } catch { /* a page that can't be had is left out */ }
    }
    const savedAt = new Date().toISOString();
    const blob = await recordPdf({
      patient: patientLabel.value, physician: askingAs.value, host: window.location.host, savedAt,
      conversations: r.conversations, pages, missing: r.missing
    });
    record.file = new File([blob], recordFileName(patientLabel.value, savedAt), { type: 'application/pdf' });
    record.pages = pages.length;
    record.conversations = r.conversations.length;
    record.missing = r.missing;
  } catch {
    record.error = "The PDF couldn't be made. Try again.";
  } finally { record.busy = false; }
};
/** On an iPhone, the share sheet (Save to Files); elsewhere, a download. It runs from the tap, before anything is awaited. */
const saveRecord = async () => {
  const f = record.file;
  if (!f) return;
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (onApple && nav.canShare?.({ files: [f] })) {
    try { await navigator.share({ files: [f], title: f.name }); record.saved = true; return; } catch (e) {
      if ((e as Error)?.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(f);
  const a = document.createElement('a');
  a.href = url;
  a.download = f.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  record.saved = true;
};

// ── Said to MAIA by name: sent without a tap (spec §4.4, v0.21) ─────────
/** This page load, as the phone that takes a statement to send it (only one of the physician's phones sends each). */
const CLAIMER = `${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
/** Only what was said in the last few minutes is sent by itself: an older one keeps its Ask MAIA button. */
const AUTO_MS = 5 * 60 * 1000;
const autoTried = new Set<string>();
const autoFailed = reactive(new Set<string>());
// Only on the physician's own phone (/c): the Workbook's preview never sends for a real guest.
const autoPending = (s: Statement) => live.value && !!s.toMaia && !s.sent && !autoFailed.has(s.id) && spokenError.id !== s.id
  && now.value - ms(s.at) < AUTO_MS;
const autoSend = async () => {
  if (!live.value || props.patientPhone || !asId.value || spokenBusy.value || signedOut.value) return;
  for (const c of pagesOf('physician')) {
    for (const s of encFor('physician', c.id)?.statements || []) {
      if (s.speaker !== 'physician' || !s.suggestion?.toMaia || s.sent) continue;
      const key = `${c.id}:${s.id}:${s.at}`;
      if (autoTried.has(key) || Date.now() - ms(s.at) > AUTO_MS) continue;
      autoTried.add(key);
      const r = await post(stepUrl(c.id, 'claim'), { statement: s.id, by: CLAIMER }).catch(() => null);
      // Another of their phones has it, or it was sent: this phone shows it once it is.
      if (!r || !r.ok) continue;
      await sendSpoken(c, s);
      if (spokenError.id === s.id) autoFailed.add(s.id);
      return;
    }
  }
};

/**
 * The patient said MAIA's name first: their own phone asks their twin with
 * no tap (spec §4.4, v0.22), privately as a tap would, then offers to share
 * the answer. Only on their phone screen, and only the first of their
 * phones to take the statement.
 */
const autoAsk = async () => {
  if (!props.patientPhone || live.value || spokenAsk.id || say.busy || signedOut.value) return;
  for (const c of pagesOf('patient')) {
    for (const s of encFor('patient', c.id)?.statements || []) {
      if (s.speaker !== 'patient' || !s.toMaia || spokenAskOf(c, s) || (!c.solo && !channelFor(c))) continue;
      const key = `${c.id}:${s.id}:${s.at}`;
      if (autoTried.has(key) || Date.now() - ms(s.at) > AUTO_MS) continue;
      autoTried.add(key);
      const r = await post(stepUrl(c.id, 'claim'), { statement: s.id, by: CLAIMER }).catch(() => null);
      if (!r || !r.ok) continue;
      await askSpoken(c, s);
      return;
    }
  }
};

// ── Commands said aloud (spec §4.4, v0.22) ─────────────────────────────
type Command = NonNullable<Statement['command']>;
const COMMAND_WORDS: Record<Command, { title: string; go: string }> = {
  'sign-out': { title: 'Sign out?', go: 'Sign out' },
  'stop-listening': { title: 'Stop listening?', go: 'Stop listening' },
  'new-conversation': { title: 'Start a new conversation?', go: 'New conversation' },
  'save-record': { title: 'Save the patient record in your Files?', go: 'Save it' }
};
/** How long after it was said a command is still offered. */
const COMMAND_MS = 2 * 60 * 1000;
const commandDone = reactive(new Set<string>());
const commandKey = (thread: string, s: Statement) => `${thread}:${s.id}:${s.at}`;
/**
 * A command this phone's person just said, for this phone to offer: the
 * last thing said in its conversation. Once anyone says more, it was
 * ordinary words, and the offer goes. Only on each person's own phone.
 */
const commandFor = (side: Side): { thread: string; s: Statement }[] => {
  if (side === 'physician' ? !live.value : !props.patientPhone) return [];
  for (const e of encs[side]) {
    const s = e.statements[e.statements.length - 1];
    if (!s?.command || s.speaker !== side || (side === 'patient' && s.command === 'save-record')) continue;
    if (commandDone.has(commandKey(e.thread, s)) || now.value - ms(s.at) > COMMAND_MS) continue;
    return [{ thread: e.thread, s }];
  }
  return [];
};
const dropCommand = (cmd: { thread: string; s: Statement }) => { commandDone.add(commandKey(cmd.thread, cmd.s)); };
const runCommand = async (side: Side, cmd: { thread: string; s: Statement }) => {
  dropCommand(cmd);
  if (cmd.s.command === 'sign-out') { emit('sign-out'); return; }
  if (cmd.s.command === 'stop-listening') {
    if (hearing(side)) { void stopListening(); return; }
    // The other phone listens: MAIA tells it to stop.
    await post(stepUrl(cmd.thread, 'stop'), { statement: cmd.s.id }).catch(() => null);
    await loadEncounters();
    return;
  }
  if (cmd.s.command === 'new-conversation') {
    if (side === 'physician') { await startNew('physician'); return; }
    const name = physicianOf(pagesOf('patient').find((c) => c.id === cmd.thread) || null);
    if (name) await plusWith(name);
    return;
  }
  if (cmd.s.command === 'save-record' && side === 'physician') await makeRecord();
};

// ── A page of the source file, from either phone ───────────────────────
const pdf = reactive({ show: false, file: null as null | { bucketKey: string; name: string }, page: undefined as number | undefined });
let sourceFile: { bucketKey: string; name: string } | null = null;
const openPage = async (page: number) => {
  if (!sourceFile) {
    try {
      const d = await (await fetch(`/api/user-status?${q()}`, { credentials: 'include' })).json();
      const f = d?.initialFile;
      if (f?.bucketKey) {
        const name = String(f.fileName || 'Records');
        sourceFile = { bucketKey: f.bucketKey, name: name.toLowerCase().endsWith('.pdf') ? name : `${name}.pdf` };
      }
    } catch { /* said below */ }
  }
  if (!sourceFile) {
    if (typeof $q.notify === 'function') $q.notify({ type: 'warning', message: "The file these pages come from isn't available.", timeout: 3000 });
    return;
  }
  pdf.file = sourceFile;
  pdf.page = page;
  pdf.show = true;
};
const onPageLink = (e: MouseEvent) => {
  const a = (e.target as HTMLElement).closest<HTMLElement>('a[data-page]');
  if (!a) return;
  e.preventDefault();
  void openPage(Number(a.dataset.page));
};

// ── The phones: an iPhone 17 screen is 402 × 874 points ────────────────
const SCREEN_W = 402;
const SCREEN_H = 874;
const BEZEL = 11;
const PHONE_W = SCREEN_W + 2 * BEZEL;
const PHONE_H = SCREEN_H + 2 * BEZEL;
/** Room taken above and below each phone by its label and its note. */
const AROUND = 74;
const stage = ref<HTMLElement | null>(null);
const scale = ref(0.7);
const stageHeight = ref(600);
/** The phones take the room left below the heading, down to the bottom of the window (the Workbook panel is as tall as its content, so it can't say). */
const fit = () => {
  const el = stage.value;
  if (!el) return;
  const height = Math.max(380, window.innerHeight - el.getBoundingClientRect().top - 12);
  stageHeight.value = height;
  const s = Math.min((height - AROUND) / PHONE_H, (el.clientWidth - 56) / (2 * PHONE_W), 1);
  scale.value = Math.max(0.3, s);
};
const fitStyle = computed(() => ({ width: `${PHONE_W * scale.value}px`, height: `${PHONE_H * scale.value}px` }));
const phoneStyle = computed(() => ({ transform: `scale(${scale.value})` }));

const timeNow = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
const clock = ref(timeNow());

let timer: ReturnType<typeof setInterval> | null = null;
let second: ReturnType<typeof setInterval> | null = null;
let sizes: ResizeObserver | null = null;
let offListening: (() => void) | null = null;
onMounted(() => {
  void load();
  void setUpAsking();
  connectEvents();
  // "Invite a doctor" after setup (S8): the + sheet's choices, not a guess.
  if (props.patientPhone && props.startWithQr) openPlus();
  if (!live.value && props.userId) void loadInvites();
  if (live.value) void loadGuestMe();
  timer = setInterval(() => {
    // While the event stream is up, a change is pushed; checking now and then still catches a missed one.
    const due = !streamUp || Date.now() - lastLoadAt >= STREAM_CHECK_MS;
    if (due && document.visibilityState === 'visible' && !busyId.value && !ruleSaving.value && !say.busy) void load();
    if (document.visibilityState === 'visible' && !live.value && !inv.busy) void loadInvites();
  }, LIVE_MS);
  second = setInterval(() => {
    now.value = Date.now();
    clock.value = timeNow();
    void step();
    for (const side of SIDES) { rest(side); followerOf(side)?.tick(inVisit(side)); }
    if (live.value && cut.kind && cut.asked && !cut.answer && Date.now() - cut.checkedAt > 3000) void checkRestart();
  }, 1000);
  visitScreens.value++;
  offListening = onListeningChange(() => { void loadEncounters(); });
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('pageshow', onWake);
  if (!fullScreen.value) { fit(); window.addEventListener('resize', fit); }
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  // The width changes without the window's when the Workbook opens or closes beside the chat.
  if (!fullScreen.value && stage.value?.parentElement && typeof ResizeObserver !== 'undefined') {
    sizes = new ResizeObserver(fit);
    sizes.observe(stage.value.parentElement);
  }
});
onUnmounted(() => {
  // Listening goes on without this page (ListeningPill.vue says so): the visit isn't over.
  visitScreens.value--;
  offListening?.();
  document.removeEventListener('visibilitychange', onWake);
  window.removeEventListener('pageshow', onWake);
  if (timer) clearInterval(timer);
  closeEvents();
  if (second) clearInterval(second);
  for (const s of SIDES) clearTimeout(flashTimers[s]);
  window.removeEventListener('resize', fit);
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  sizes?.disconnect();
});
watch(() => [props.userId, props.clinicianAsId], () => {
  first = true; rows.value = []; asId.value = ''; mine.value = []; blank.patient = null; blank.physician = null; sourceFile = null;
  // Another person's MAIA on this screen: the microphone was for the last one's visit.
  if (hear.userId && hear.userId !== props.userId) halt();
  encs.patient = []; encs.physician = []; visit.value = null; lastVisit.value = null; seenVisits.clear();
  gone.value = false;
  Object.assign(cut, { kind: '', thread: '', asked: '', answer: '', answeredAt: '', error: '' });
  closeEvents();
  void load(); void setUpAsking();
  connectEvents();
});
</script>
<style scoped>
.mp { display: flex; flex-direction: column; padding: 16px 16px 0; }
/* One person's own phone (ClinicianPage.vue, PatientPhone.vue): the screen is the page. */
.mp--live { padding: 0; height: 100dvh; }
.mp--live .mp__stage { display: block; padding: 0; height: 100%; }
.mp--live .mp__col, .mp--live .mp__fit { display: block; height: 100%; width: 100%; }
.mp--live .mp__phone { position: static; width: 100%; height: 100%; padding: 0; border-radius: 0; box-shadow: none; background: none; transform: none; }
.mp--live .mp__screen { width: 100%; height: 100%; border-radius: 0; }
.mp--live .mp__island, .mp--live .mp__status, .mp--live .mp__home { display: none; }
.mp--live .mp__appbar { padding-top: max(10px, env(safe-area-inset-top)); }
.mp__back { margin-left: -12px; text-decoration: none; }
.mp__bar { display: flex; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
.mp__name { flex: none; width: 210px; }
.mp__demo { flex: none; display: flex; align-items: center; gap: 10px; }
.mp__phone--idle .mp__screen { filter: grayscale(1); opacity: 0.55; }
.mp__entry--mirror .mp__input { background: #f1f2f4; }
.mp__stage { flex: none; display: flex; justify-content: center; align-items: flex-start; gap: 40px; padding-top: 8px; overflow: hidden; }
.mp__col { display: flex; flex-direction: column; align-items: center; min-width: 0; }
.mp__who { font-size: 13px; color: #444; height: 24px; max-width: 320px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp__note { font-size: 12px; color: #666; min-height: 34px; max-width: 300px; text-align: center; margin-top: 6px; line-height: 1.35; }
.mp__fit { position: relative; flex: none; }

/* The phone is drawn at its real size in points and scaled to fit. */
.mp__phone {
  width: 424px; height: 896px; transform-origin: top left; position: absolute; top: 0; left: 0;
  background: #1c1c1e; border-radius: 68px; padding: 11px;
  box-shadow: 0 0 0 2px #3a3a3c, 0 18px 40px rgba(0, 0, 0, 0.28);
}
.mp__screen {
  position: relative; width: 402px; height: 874px; border-radius: 57px; overflow: hidden; background: #eef2f7;
  display: flex; flex-direction: column; color: #1c1c1e; font-size: 16px; line-height: 1.38;
  font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Arial, sans-serif;
}
.mp__island { position: absolute; top: 11px; left: 50%; width: 124px; height: 36px; margin-left: -62px; border-radius: 20px; background: #000; z-index: 5; }
.mp__status { height: 54px; flex: none; display: flex; align-items: center; justify-content: space-between; padding: 6px 34px 0 46px; font-weight: 600; font-size: 16px; background: #f9f9fb; }
.mp__status-icons { display: flex; gap: 5px; font-size: 17px; }
.mp__appbar { flex: none; display: flex; align-items: center; gap: 8px; padding: 4px 8px 8px 20px; border-bottom: 1px solid #dcdce0; background: #f9f9fb; }
.mp__head { flex: 1; min-width: 0; }
.mp__apptitle { font-weight: 600; font-size: 17px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp__appsub { font-size: 12px; color: #6b6b72; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp__pager { flex: none; display: flex; align-items: center; gap: 2px; font-size: 13px; color: #55555c; white-space: nowrap; }
.mp__nav { border: 0; background: none; padding: 4px; color: #1565c0; cursor: pointer; display: flex; border-radius: 50%; }
.mp__nav:disabled { color: #c2c2c9; cursor: default; }
.mp__plus { margin-left: 4px; background: #e3ecf8; }
.mp__signout { border: 0; background: none; min-height: 36px; padding: 4px 6px; margin: 0 2px; font: inherit; font-size: 15px; font-weight: 600; color: #1565c0; text-decoration: underline; text-underline-offset: 3px; white-space: nowrap; cursor: pointer; }
.mp__signout:disabled { color: #8a8a92; cursor: default; }
.mp__plus:disabled { background: none; }
.mp__nav:focus-visible, .mp__send:focus-visible, .mp__link:focus-visible, .mp__fresh:focus-visible, .mp__down:focus-visible, .mp__signout:focus-visible { outline: 3px solid #90caf9; outline-offset: 2px; }

/* One conversation is one page; each phone scrolls its own pages sideways. */
.mp__viewport { position: relative; flex: 1; min-height: 0; overflow: hidden; }
.mp__track {
  display: flex; height: 100%; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory;
  overscroll-behavior-x: contain; scrollbar-width: none;
}
.mp__track::-webkit-scrollbar, .mp__page::-webkit-scrollbar { display: none; }
.mp__track--drag { scroll-snap-type: none; cursor: grabbing; user-select: none; }
.mp__page {
  flex: 0 0 100%; min-width: 0; height: 100%; overflow-y: auto; scroll-snap-align: start; scroll-snap-stop: always;
  scrollbar-width: none; position: relative;
}
/* What grows, inside what scrolls (followLatest.ts watches both). */
.mp__page-in { display: flex; flex-direction: column; min-height: 100%; box-sizing: border-box; padding: 2px 14px 22px; }
.mp__page-in > * { flex: none; }
.mp__home { position: absolute; bottom: 8px; left: 50%; width: 140px; height: 5px; margin-left: -70px; border-radius: 3px; background: #1c1c1e; opacity: 0.85; z-index: 5; }
.mp__empty, .mp__blank { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; text-align: center; padding: 0 40px; color: #555; }
.mp__empty { position: absolute; inset: 0; }
.mp__blank { flex: 1; }
.mp__fresh {
  position: absolute; right: 12px; bottom: 10px; z-index: 2; border: 0; cursor: pointer; display: flex; align-items: center; gap: 2px;
  background: #1565c0; color: #fff; font: inherit; font-size: 13px; font-weight: 600; border-radius: 16px; padding: 5px 8px 5px 12px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}
.mp__down {
  position: absolute; right: 12px; bottom: 10px; z-index: 2; min-width: 36px; height: 36px; padding: 0 9px; border: 1px solid #c4c8d0; border-radius: 18px; cursor: pointer;
  display: flex; align-items: center; justify-content: center; gap: 4px; background: #fff; color: #1565c0; font: inherit; font-size: 13px; font-weight: 600;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}
.mp__down--new { background: #1565c0; border-color: #1565c0; color: #fff; padding: 0 10px 0 14px; }
.mp__down--up { bottom: 50px; }

/* Messages: white when a person wrote it, light gray when the twin did. */
.mp__msg { display: flex; flex-direction: column; margin-top: 14px; max-width: 90%; }
.mp__msg--mine { align-self: flex-end; align-items: flex-end; }
.mp__msg--theirs { align-self: flex-start; align-items: flex-start; }
.mp__label { display: flex; align-items: center; gap: 4px; margin: 0 6px 3px; font-size: 12px; font-weight: 600; color: #3a3a40; max-width: 100%; }
.mp__label > span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mp__tag { font-weight: 400; color: #6b6b72; }
.mp__tag::before { content: '· '; }
.mp__label-time { flex: none; font-weight: 400; color: #8a8a92; margin-left: 4px; }
.mp__bubble { padding: 10px 14px; border-radius: 18px; border: 1px solid #cfd5de; font-size: 16px; overflow-wrap: anywhere; white-space: pre-wrap; max-width: 100%; }
.mp__bubble--human { background: #fff; }
.mp__bubble--model { background: #e3e4e9; border-color: #c9cbd3; }
.mp__msg--mine .mp__bubble { border-bottom-right-radius: 6px; }
.mp__msg--theirs .mp__bubble { border-bottom-left-radius: 6px; }
.mp__bubble :deep(.mp__pg) { color: #1565c0; text-decoration: underline; white-space: nowrap; }
.mp__cap { margin: 3px 6px 0; font-size: 12px; line-height: 1.3; color: #6b6b72; }
.mp__msg--mine .mp__cap { text-align: right; }
.mp__rec + .mp__rec { margin-top: 10px; padding-top: 10px; border-top: 1px solid #c9cbd3; }
.mp__rec-title { font-weight: 700; font-size: 15px; display: flex; justify-content: space-between; gap: 8px; }
.mp__rec-title span { font-weight: 400; color: #6b6b72; font-size: 13px; }
.mp__rec-text { margin-top: 4px; font-size: 14px; }

/* Status, alerts and prompts: small, no outline, no fill. */
.mp__notes { margin-top: 10px; padding: 0 6px; display: flex; flex-direction: column; gap: 5px; }
.mp__n { display: flex; align-items: flex-start; gap: 6px; font-size: 13px; line-height: 1.35; color: #5a5a62; }
.mp__n-icon { flex: none; margin-top: 1px; }
.mp__n--wait, .mp__n--warn { color: #8a5300; }
.mp__n--ok { color: #1b6e30; }
.mp__n--off { color: #6b6b72; }
.mp__n--error { color: #b3261e; margin-top: 8px; padding: 0 6px; }
.mp__n--plain { color: #5a5a62; }
.mp__bar { flex: none; align-items: center; padding: 6px 14px; border-bottom: 1px solid #e3e3e8; background: #fafafc; }
.mp__n.mp__bar { flex-wrap: nowrap; gap: 8px; }
.mp__bar .mp__link { margin-left: auto; white-space: nowrap; }
.mp__n--prompt { color: #1c4f8f; padding: 0 6px 6px; justify-content: space-between; }
.mp__n--after { margin-top: 10px; padding: 0 6px; }
.mp__link { flex: none; border: 0; background: none; padding: 0; font: inherit; font-size: 13px; color: #1565c0; text-decoration: underline; cursor: pointer; }

.mp__actions { margin-top: 12px; display: flex; flex-direction: column; gap: 8px; }
.mp__pair { display: flex; gap: 8px; }
.mp__pair .mp__btn { flex: 1; }
.mp__btn {
  min-height: 44px; border-radius: 14px; border: 0; font: inherit; font-size: 16px; font-weight: 600; padding: 9px 14px; cursor: pointer;
  line-height: 1.25; overflow-wrap: anywhere;
}
.mp__btn:disabled { opacity: 0.5; cursor: default; }
.mp__btn--primary { background: #1565c0; color: #fff; }
.mp__btn--outline { background: #fff; color: #1565c0; box-shadow: inset 0 0 0 1.5px #1565c0; }
.mp__btn--plain { background: #dfe2e8; color: #1c1c1e; }
.mp__btn--danger { color: #b3261e; }
.mp__btn:focus-visible { outline: 3px solid #90caf9; outline-offset: 2px; }

/* A rule MAIA suggests: a square box, unlike anything in the conversation. */
.mp__policy { margin-top: 14px; padding: 10px 12px 12px; border: 2px solid #1565c0; border-radius: 0; background: #fff; display: flex; flex-direction: column; gap: 8px; }
.mp__policy-head { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #1565c0; }
.mp__policy-rule { font-size: 15px; line-height: 1.35; }
.mp__policy-warn { font-size: 12.5px; line-height: 1.35; color: #8a5300; }
/* Listening in a visit */
.mp__listen { flex: none; display: flex; align-items: center; gap: 8px; padding: 6px 14px; font-size: 12.5px; color: #a3261c; background: #fff6f5; border-bottom: 1px solid #f3dcd9; }
.mp__listen .mp__link { margin-left: auto; }
.mp__listen--other { color: #5a5a62; background: #f7f7f9; border-bottom-color: #e3e3e8; }
.mp__dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: #d32f2f; animation: mp-pulse 1.4s ease-in-out infinite; }
.mp__listen--other .mp__dot { background: #9e9ea6; animation: none; }
@keyframes mp-pulse { 50% { opacity: 0.3; } }
@media (prefers-reduced-motion: reduce) { .mp__dot { animation: none; } }
.mp__partial { flex: none; padding: 4px 14px 6px; font-size: 12.5px; line-height: 1.35; color: #6b6b72; font-style: italic; max-height: 3.4em; overflow: hidden; border-bottom: 1px solid #ececf0; }
.mp__mic--on { color: #fff; background: #d32f2f; }
.mp__mic--paused { color: #fff; background: #b26a00; }
.mp__listen--paused { color: #7a4a00; background: #fff8ec; border-bottom-color: #f0dfc0; }
.mp__listen--paused .mp__dot { background: #b26a00; }
.mp__offer { flex: none; margin: 8px 12px 4px; }
.mp__pair--wrap { flex-wrap: wrap; }
.mp__policy .mp__btn { border-radius: 2px; min-height: 40px; font-size: 15px; }
.mp__policy .mp__n--error { margin-top: 0; padding: 0; }

/* The entry area, pinned to the bottom of the screen. */
.mp__composer { flex: none; padding: 8px 12px 24px; background: #f9f9fb; border-top: 1px solid #dcdce0; }
.mp__composer .mp__n { padding: 0 6px 6px; margin-top: 0; }
/* Who said this: above the entry box until a name is tapped; the quoted words are the speaker's, not a bubble */
.mp__voice { margin: 0 0 10px; padding: 10px 12px 12px; border-radius: 14px; background: #eaf2fd; display: flex; flex-direction: column; gap: 8px; }
.mp__voice-head { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; color: #1c4f8f; }
.mp__voice-text { font-size: 15px; line-height: 1.35; color: #1a1a1a; }
/* Someone else's name (Phone_First_Setup.md §6.10): an entry under what they said, or above the entry box */
.mp__othername { display: flex; flex-direction: column; gap: 6px; }
.mp__othername-input { width: 100%; box-sizing: border-box; border: 1px solid #c9ccd3; border-radius: 10px; padding: 8px 10px; font: inherit; font-size: 16px; color: #1a1a1a; background: #fff; }
.mp__othername-input:focus { outline: 2px solid #1565c0; outline-offset: 0; border-color: #1565c0; }
.mp__label-name { display: inline-flex; align-items: center; gap: 3px; border: 0; background: none; padding: 0; font: inherit; color: #1565c0; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 60%; }
.mp__composer .mp__voice .mp__n { padding: 0; }
.mp__voice .mp__btn { min-height: 40px; font-size: 15px; }
.mp__entry { display: flex; align-items: flex-end; gap: 8px; }
.mp__input {
  flex: 1; min-width: 0; resize: none; border: 1px solid #c4c8d0; border-radius: 20px; padding: 8px 14px; background: #fff; color: inherit;
  font: inherit; font-size: 16px; line-height: 1.3; outline: none;
}
.mp__input:focus { border-color: #1565c0; }
.mp__input:disabled { background: #eceef2; }
.mp__input::placeholder { color: #8a8a92; }
.mp__send { flex: none; width: 38px; height: 38px; border-radius: 50%; border: 0; background: #1565c0; color: #fff; display: flex; align-items: center; justify-content: center; cursor: pointer; }
.mp__send:disabled { background: #b8c4d6; cursor: default; }

/* Send: a sheet from the bottom of the screen, as iOS draws one. */
.mp__sheet-back--top { justify-content: flex-start !important; padding-top: 64px !important; overflow-y: auto; }
.mp__card { background: #fff; border-radius: 18px; padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 10px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18); }
.mp__card-head { display: flex; align-items: center; justify-content: space-between; font-weight: 600; font-size: 17px; }
.mp__field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #55555c; }
.mp__line { font: inherit; font-size: 16px; color: #1c1c1e; border: 1px solid #c9ccd3; border-radius: 10px; padding: 8px 10px; background: #fff; }
.mp__tick { display: flex; gap: 10px; align-items: flex-start; font-size: 15px; line-height: 1.35; }
.mp__tick input { margin-top: 3px; width: 18px; height: 18px; flex: none; }
.mp__primary { border: 0; border-radius: 12px; background: #1565c0; color: #fff; font: inherit; font-size: 16px; font-weight: 600; padding: 11px; cursor: pointer; }
.mp__primary:disabled { background: #9db8dc; cursor: default; }
.mp__qr { align-self: center; width: 210px; height: 210px; }
.mp__qr--big { width: min(300px, 100%); height: auto; aspect-ratio: 1; }
.mp__qr--wait { display: flex; align-items: center; justify-content: center; }
.mp__qr-label { align-self: center; text-align: center; margin-top: -4px; }
.mp__qr-name { font-weight: 700; font-size: 15px; color: #111; }
.mp__qr-id { font-size: 12px; color: #555; }
.mp__letin { margin-top: 10px; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.mp__letin-text { font-size: 13px; line-height: 1.4; color: #3c4043; }
.mp__inv-link { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; word-break: break-all; background: #f4f6f9; border-radius: 8px; padding: 8px; }
.mp__inv-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.mp__inv-other { align-self: flex-start; }
.mp__examples { display: flex; flex-direction: column; align-items: center; gap: 8px; margin-top: 6px; }
.mp__topic { display: flex; align-items: center; gap: 10px; margin: 14px 4px 6px; font-size: 12px; color: #6b6b70; }
.mp__topic::before, .mp__topic::after { content: ''; flex: 1; border-top: 1px solid #c9ccd3; }
.mp__n--tight { margin-top: 2px; }
.mp__notes--me { margin-top: 4px; }
.mp__me-acts { gap: 14px; }
.mp__chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid #c9ccd3; border-radius: 16px; background: #fff; padding: 6px 12px; font: inherit; font-size: 14px; color: #1565c0; cursor: pointer; }
.mp__inv-list { border-top: 1px solid #e3e5ea; padding-top: 8px; display: flex; flex-direction: column; gap: 6px; }
.mp__inv-title { font-size: 12px; font-weight: 600; color: #6b6b72; text-transform: uppercase; letter-spacing: 0.04em; }
.mp__inv-row { display: flex; align-items: center; gap: 10px; }
.mp__inv-who { flex: 1; min-width: 0; display: flex; flex-direction: column; font-size: 15px; }
.mp__inv-state { font-size: 12px; color: #6b6b72; }
.mp__link--danger { color: #b3261e !important; }
.mp__sheet-back { position: absolute; inset: 0; z-index: 4; background: rgba(0, 0, 0, 0.28); display: flex; flex-direction: column; justify-content: flex-end; padding: 0 10px 30px; }
.mp__sheet { display: flex; flex-direction: column; gap: 8px; }
.mp__sheet--scroll { max-height: 100%; overflow-y: auto; padding-top: 40px; }
/* The + sheet is a menu of its own: opaque, so its headings never sit on the page behind. */
.mp__sheet-back--dim { background: #f2f2f7; }
.mp__sheet-back--blank { background: #f2f2f7; padding-top: max(20px, env(safe-area-inset-top)) !important; }
.mp__sheet-back--blank .mp__card { box-shadow: none; }
.mp__sheet-back--dim .mp__sheet-title { color: #6b6b72; text-shadow: none; align-self: flex-start; padding: 6px 6px 0; text-transform: uppercase; font-size: 12px; letter-spacing: 0.04em; }
.mp__sheet-back--dim .mp__sheet-cancel { background: #e5e5ea; }
.mp__arrived { display: flex; align-items: flex-start; gap: 6px; margin: 6px 12px; }
.mp__sheet-title { align-self: center; font-size: 13px; color: #fff; font-weight: 600; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35); }
.mp__sheet-opt {
  display: flex; align-items: flex-start; gap: 12px; text-align: left; border: 0; border-radius: 16px; background: #fff; padding: 12px 14px;
  font: inherit; color: #1c1c1e; cursor: pointer;
}
.mp__sheet-opt:disabled { cursor: default; background: #f1f1f4; }
.mp__sheet-opt:disabled .mp__sheet-label, .mp__sheet-opt:disabled .mp__sheet-icon { color: #9aa0a6; }
.mp__sheet-opt:focus-visible, .mp__sheet-cancel:focus-visible { outline: 3px solid #90caf9; outline-offset: 2px; }
.mp__tovisit { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: #e8f0fe; color: #174ea6; padding: 10px 16px; font: inherit; font-size: 14px; text-align: left; cursor: pointer; }
.mp__tovisit strong { margin-left: auto; white-space: nowrap; }
.mp__qabout { display: flex; align-items: center; gap: 6px; color: #5f6368; font-size: 13px; margin: 2px 0 10px; }
.mp__gq { display: flex; align-items: center; gap: 4px; width: 100%; background: none; border: 0; padding: 0; text-align: left; font: inherit; cursor: pointer; }
.mp__gq-more { margin-left: auto; color: #1565c0; font-weight: 500; }
.mp__gq:focus-visible { outline: 2px solid #1565c0; outline-offset: 2px; border-radius: 4px; }
.mp__keep { display: block; width: 100%; border: 0; border-radius: 22px; background: #1565c0; color: #fff; font: inherit; font-size: 15px; font-weight: 600; padding: 11px 16px; cursor: pointer; }
.mp__keep:focus-visible { outline: 2px solid #174ea6; outline-offset: 2px; }
.mp__qhint { text-align: center; }
.mp__tovisit:focus-visible { outline: 3px solid #90caf9; outline-offset: -3px; }
a.mp__sheet-opt { text-decoration: none; color: inherit; }
.mp__guest-end { flex: none; white-space: nowrap; }
.mp__restart { flex-wrap: wrap; row-gap: 4px; }
.mp__guest-acts { flex: none; align-self: stretch; display: flex; flex-direction: column; justify-content: center; align-items: flex-end; gap: 12px; padding: 0 14px 0 6px; }
.mp__guest-acts .mp__link { font-size: 14px; }
.mp__sheet-opt--row { align-items: center; }
.mp__sheet-more { flex: none; margin-left: auto; color: #9aa0a6; }
.mp__sheet-back-btn { align-self: flex-start; display: inline-flex; align-items: center; border: 0; background: none; padding: 4px 6px 4px 0; font: inherit; font-size: 16px; color: #1565c0; cursor: pointer; }
.mp__guest { display: flex; align-items: center; border-radius: 16px; background: #fff; }
.mp__guest--badge { border: 1.5px solid #bcd4f0; }
.mp__guest-open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; border: 0; background: none; padding: 13px 0 13px 14px; font: inherit; text-align: left; cursor: pointer; }
.mp__guest-remove { flex: none; align-self: stretch; border: 0; background: none; padding: 0 14px; color: #b3261e; cursor: pointer; }
.mp__guest-remove:disabled { color: #c2c2c9; cursor: default; }
.mp__guest-open:focus-visible, .mp__guest-remove:focus-visible, .mp__sheet-back-btn:focus-visible { outline: 3px solid #90caf9; outline-offset: -3px; border-radius: 16px; }
.mp__face { position: relative; flex: none; width: 44px; height: 44px; border-radius: 50%; display: flex; align-items: center; justify-content: center; background: #e3ecf8; color: #1565c0; font-size: 16px; font-weight: 600; }
.mp__face--here::after { content: ''; position: absolute; right: 0; bottom: 0; width: 11px; height: 11px; border-radius: 50%; background: #2e7d32; border: 2px solid #fff; }
.mp__sheet-sub.mp__here { color: #1b6b25; font-weight: 600; }
.mp__pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.mp__pill { border-radius: 8px; background: #eef1f6; padding: 2px 8px; font-size: 12px; color: #4a4a52; }
.mp__sheet-icon { flex: none; color: #1565c0; margin-top: 1px; }
.mp__sheet-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.mp__sheet-label { font-size: 17px; font-weight: 600; color: #1565c0; }
.mp__sheet-sub { font-size: 13px; line-height: 1.35; color: #5a5a62; }
.mp__sheet-cancel { border: 0; border-radius: 16px; background: #fff; padding: 13px; font: inherit; font-size: 17px; font-weight: 600; color: #1c1c1e; cursor: pointer; }
</style>
