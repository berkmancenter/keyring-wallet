#!/bin/bash
# The classroom leg: the demo video's flow on two Android emulators, STUDENT (emulator-5576) and TEACHER
# (emulator-5578), each linked to a Farm runner VTA of its own (the student's serves HCP), both in the lab community C,
# then what vta-agent-memory v0.8.4-fork.14 adds beyond the video. e2e/classroom/README.md says what it proves, its
# setup, and why the student phone keeps its link between runs. Rows: link-student and link-teacher here; the rest in
# run-classroom.mjs (e2e/classroom/plan.mjs ROWS).
#
# Every write on the two classroom runners needs Alberto's yes until he lists them as lab agents (README).
. "$(dirname "$0")/../lib.sh"; gate_env
# The community admin's credential file (C_ADMIN_CRED_FILE, the shape vtc-admin.mjs holderFromCredential reads), as
# c_admin passes C_ADMIN_CRED.
C_ADMIN_CRED=${C_ADMIN_CRED_FILE:-${C_ADMIN_CRED:-}}
need STUDENT_SLUG STUDENT_DID STUDENT_URL STUDENT_PNM_HOME TEACHER_SLUG TEACHER_DID TEACHER_URL TEACHER_PNM_HOME \
  C_DID C_NAME C_REST C_ADMIN_CRED PNM_BIN TUTOR_BIN TUTOR_HOME CLASSROOM_SITE_MEDIATOR_DID
# The two runners are lab agents made for this leg. A person's own agent is never one of them, on CI or not (the same
# refused set as lib.sh's CI_REFUSED_SLUGS), by slug or by any label of its DID or URL.
for v in STUDENT_SLUG STUDENT_DID STUDENT_URL TEACHER_SLUG TEACHER_DID TEACHER_URL; do
  for s in $CI_REFUSED_SLUGS; do
    case ":${!v}:" in *[:./-]"$s"[:./-]*|":$s:") die "$v names $s, a person's own agent: the classroom leg runs only on its lab runners" ;; esac
  done
done
# The community admin's step-up approver: the PATH of a file holding its 32-byte hex seed (vtc-admin.mjs approver-redeem
# writes one). One name for it, the one vtc-admin.mjs reads: VTC_STEPUP_APPROVER_SEED. CLASSROOM_STEPUP_APPROVER_SEED is
# taken as the same, and two different files under the two names stop the leg. The room calls take the bound step-up.
if [ -n "${CLASSROOM_STEPUP_APPROVER_SEED:-}" ] && [ -n "${VTC_STEPUP_APPROVER_SEED:-}" ] && [ "$CLASSROOM_STEPUP_APPROVER_SEED" != "$VTC_STEPUP_APPROVER_SEED" ]; then
  die "VTC_STEPUP_APPROVER_SEED and CLASSROOM_STEPUP_APPROVER_SEED name two files: set only VTC_STEPUP_APPROVER_SEED"
fi
VTC_STEPUP_APPROVER_SEED=${VTC_STEPUP_APPROVER_SEED:-${CLASSROOM_STEPUP_APPROVER_SEED:-}}
if [ -n "$VTC_STEPUP_APPROVER_SEED" ]; then
  [ -f "$VTC_STEPUP_APPROVER_SEED" ] && [ -r "$VTC_STEPUP_APPROVER_SEED" ] \
    || die "VTC_STEPUP_APPROVER_SEED names no readable file: it is the path of the approver's seed file, not the seed"
fi
export VTC_STEPUP_APPROVER_SEED
APK=${APK_ON:-}; [ -f "$APK" ] || APK=$APK_OFF
leg_begin classroom "$(shasum -a 256 "$APK" | cut -c1-12)" "$APK"
T0=$(stamp)
STUDENT_AVD=${CLASSROOM_STUDENT_AVD:-Classroom_Student_API_33}
TEACHER_AVD=${CLASSROOM_TEACHER_AVD:-Classroom_Teacher_API_33}
CLASS_HOME=$GATE_HOME/classroom
# What the student phone's link is: its VTA and its own admin DID, kept between runs (README).
PHONE_STATE=$CLASS_HOME/student-phone.json
TUTOR_RUN_HOME=$TUTOR_HOME/run-$(date -u +%Y%m%dT%H%M%S)
SITE_PIDS=""
mkdir -p "$CLASS_HOME" "$TUTOR_RUN_HOME"
# pnm on each runner, with that runner's own home (its admin identity lives there).
spnm() { PNM_HOME=$STUDENT_PNM_HOME VTI_SECURE_STORE=file pnm "$STUDENT_SLUG" "$@"; }
tpnm() { PNM_HOME=$TEACHER_PNM_HOME VTI_SECURE_STORE=file pnm "$TEACHER_SLUG" "$@"; }
# The community's admin; vtc-admin.mjs reads the exported VTC_STEPUP_APPROVER_SEED for the room calls' step-up.
cadmin() { c_admin "$@"; }

# The student phone's admin DID, from the state file; empty when there is none.
phone_did() { [ -f "$PHONE_STATE" ] && python3 -c 'import json,sys; j=json.load(open(sys.argv[1])); print(j.get("phoneDid","") if j.get("vtaDid")==sys.argv[2] else "")' "$PHONE_STATE" "$STUDENT_DID" 2>/dev/null; }
# Whether the student phone is still linked to this VTA: the app installed, and its admin key still on the runner.
student_linked() {
  local did; did=$(phone_did)
  [ -n "$did" ] || return 1
  adb -s emulator-5576 shell pm list packages "$BID" 2>/dev/null | tr -d '\r' | grep -qx "package:$BID" || return 1
  spnm acl list --json | node "$E2E/classroom/acl.mjs" has "$did"
}
# Every entry made on the student runner since T0 but the phone's own admin key: the Tutor, the schools' readers, a
# temporary key. Never the phone's key: its link is kept (README). Not keys_since: that takes only phone-labelled keys,
# and would take the phone's own on a run that linked it.
student_made_since() {
  local keep k r i list
  keep=$(phone_did)
  [ -n "$keep" ] || { echo "  student keys: NOT cleaned: no phone key on record, so nothing can be told apart from it"; return 1; }
  list=$(spnm acl list --json | node "$E2E/classroom/acl.mjs" made-since "$T0" "$keep") || { echo "CLEANUP-FAILED $STUDENT_SLUG keys: the ACL list could not be read"; return 1; }
  for k in $list; do
    for i in 1 2 3; do r=$(spnm acl delete "$k" | tail -1); echo "$r" | grep -qiE 'deleted|not found' && break; sleep 10; done
    echo "  $STUDENT_SLUG key ${k:0:28}…: $(echo "$r" | cut -c1-40)"; sleep 2
  done
}

fin() {
  echo "== cleanup $(utc)"
  local p room did out
  # The Tutor's processes, if the driver was stopped before its own cleanup (it writes their pids).
  [ -f "$LEG_DIR/tutor.pids" ] && while read -r p; do [ -n "$p" ] && kill "$p" 2>/dev/null; done < "$LEG_DIR/tutor.pids"
  for p in $SITE_PIDS; do kill "$p" 2>/dev/null; done
  stop_answers
  # Curator grants (room members/add with curate) taken back, then the class room removed at once.
  while read -r room did; do
    echo "  curator …${did: -16} off room …${room: -12}: $(cadmin room-member-remove "$room" "$did" "classroom gate cleanup" | grep -oE -- '-> [0-9]+' | tail -1)"
  done < <(grep -hE '^CURATOR_GRANT ' "$LEG_DIR/classroom.out" 2>/dev/null | awk '{print $2, $3}' | sort -u)
  # An active room is refused removal (wrongState): archived first (noAccess: its credentials withdrawn), then removed.
  for room in $(grep -hE '^CLASSROOM_ROOM ' "$LEG_DIR/classroom.out" 2>/dev/null | awk '{print $2}' | sort -u); do
    echo "  room …${room: -12} archived: $(cadmin room-archive "$room" noAccess "classroom gate cleanup" | grep -oE -- '-> [0-9]+' | tail -1)"
    echo "  room …${room: -12} removed: $(cadmin room-remove "$room" 0 "classroom gate cleanup" | grep -oE -- '-> [0-9]+' | tail -1)"
  done
  # The teacher's persona off C (its phone is cleared every run). The student keeps its install, so its membership is
  # kept too (KEPT_MEMBER, recorded in $CLASS_HOME/student-member.json): removing it made every later run a "Join again".
  c_members_remove "classroom gate cleanup" "$LEG_DIR/classroom.out"
  # Keys: the teacher's phone keys as every leg's; on the student runner, all made since T0 but the phone's own.
  PNM_HOME=$TEACHER_PNM_HOME VTI_SECURE_STORE=file keys_since "$TEACHER_SLUG" "$T0"
  student_made_since
  # The teacher's install goes; the student's stays linked (README). Neither screen lock is cleared: each AVD keeps its
  # PIN and enrolled fingerprint, which clearing the lock would delete.
  adb -s emulator-5578 uninstall "$BID" >/dev/null 2>&1
  # The teacher's by its own serial (its own pid file: never the student's), then the student's, the first.
  if ! is_ci; then
    out=$("$EMU_SH" stop emulator-5578 2>&1 | tail -1); echo "  teacher emulator: $out"
  fi
  emu_stop
}
LEG_CLEANUP=fin

# ---- the two emulators: the student's by emu.sh as every leg's; the teacher's beside it (EMU_ALONGSIDE, its own pid
# file). Neither AVD is ever booted with -wipe-data: that erases the PIN and fingerprint the owner enrolled in each.
# emu_up <port> <avd>: lib.sh emu_start, with one more try when a cold boot outlasts emu.sh's 360 s (a first boot of an
# AVD can); any other refusal (memory, another emulator) breaks the leg at once, as emu_start does.
emu_up() {
  local port=$1 avd=$2 out rc why t0 try; t0=$(date +%s)
  if is_ci; then AVD=$avd emu_start "$port"; return; fi
  "$EMU_SH" status >/dev/null || die "emu.sh status not ok"
  for try in 1 2; do
    out=$("$EMU_SH" start "$avd" --port "$port" -- -no-audio -no-boot-anim 2>&1); rc=$?
    echo "$out" | tail -1
    [ "$rc" = 0 ] && break
    if [ "$try" = 1 ] && echo "$out" | grep -q 'not booted after'; then echo "emulator-$port: the cold boot outlasted emu.sh's wait; once more"; continue; fi
    break
  done
  step_rec "emu_start $port" "$t0" "$(( $(date +%s) - t0 ))"
  [ "$rc" = 0 ] && { leg_logcat "emulator-$port"; emu_net_ready "emulator-$port"; return 0; }
  why=$(echo "$out" | grep -E '^emu\.sh: |not booted' | tail -1 | sed 's/^emu\.sh: //')
  broken "no emulator on port $port: ${why:-emu.sh start exited $rc}"
}
# Both AVDs have a device PIN (the fingerprint needs one), so each boots to a locked keyguard, behind which Appium's
# settings helper never starts ("Appium Settings app is not running", the classroom's first live run 1206-0739, as
# signin.sh found on Signin_API_33 at 1019-1350). Unlock with the PIN and keep the screen on for the leg.
unlock_phone() {
  local e=$1 try
  adb -s "$e" shell svc power stayon true >/dev/null 2>&1; adb -s "$e" shell settings put system screen_off_timeout 1800000 >/dev/null 2>&1
  # A guest just past boot can drop the first PIN (run 1206-0745: the teacher stayed locked; 1206-0743 unlocked at once),
  # so up to three tries, each from a woken screen.
  for try in 1 2 3; do
    adb -s "$e" shell input keyevent 224 >/dev/null 2>&1; sleep 1; adb -s "$e" shell wm dismiss-keyguard >/dev/null 2>&1; sleep 2
    adb -s "$e" shell input text 1234 >/dev/null 2>&1; adb -s "$e" shell input keyevent 66 >/dev/null 2>&1; sleep 3
    adb -s "$e" shell dumpsys window 2>/dev/null | grep -qE 'mDreamingLockscreen=true|isKeyguardShowing=true|mShowingLockscreen=true' || return 0
    echo "$e: still locked after the PIN (try $try)"; sleep 5
  done
  broken "$e: the keyguard is still locked after the PIN, three tries"
}
# While a phone links, Keyring's keystore asks for the owner wherever it reads a secret ("Authenticate to retrieve
# secret"), as signin.sh found (1019-1354). This answers each system biometric prompt on that phone, as signin.sh does:
# the device PIN through "Use PIN" when the prompt offers it (the owner confirm), else fingerprint 1 (the UV key). It
# runs for the links only: the driver answers its own prompts (hcpAndroid answerBiometric), and two answerers on one
# screen would type the PIN into whatever has focus. Each touch is logged in prompts-<serial>.log.
ANSWER_PIDS=
answer_prompts() {
  local e=$1 seen=0
  ( while :; do
      if adb -s "$e" shell dumpsys window windows 2>/dev/null | grep -qE 'BiometricPrompt|AuthContainer|biometric_scrollview'; then
        sleep 2.5
        local all n h kind
        all=$(adb -s "$e" logcat -d -s BiometricService:D 2>/dev/null | grep 'handleAuthenticate'); n=$(printf '%s\n' "$all" | grep -c 'handleAuthenticate')
        if [ "$n" -gt "$seen" ]; then h=$(printf '%s\n' "$all" | tail -1); seen=$n; else h=; fi
        case "$h" in *"CredentialRequested: true"*) kind=pin;; *) kind=finger;; esac
        if [ "$kind" = pin ]; then
          adb -s "$e" shell input tap 147 2242 >/dev/null 2>&1; sleep 2   # "Use PIN" on a pixel_6 (1080x2400), as signin.sh
          adb -s "$e" shell input text 1234 >/dev/null 2>&1; adb -s "$e" shell input keyevent 66 >/dev/null 2>&1
        else
          adb -s "$e" emu finger touch 1 >/dev/null 2>&1; sleep 1; adb -s "$e" emu finger remove 1 >/dev/null 2>&1
        fi
        echo "PROMPT $(date -u +%H:%M:%SZ) $e answered with the $kind"; sleep 3
      fi
      sleep 1
    done ) >> "$LEG_DIR/prompts-$e.log" 2>&1 &
  ANSWER_PIDS="$ANSWER_PIDS $!"
}
stop_answers() { local p; for p in $ANSWER_PIDS; do kill "$p" 2>/dev/null; done; ANSWER_PIDS=; }
EMU_PAIR=1 emu_up 5576 "$STUDENT_AVD"   # room for both guests, counted once, before the pair starts
EMU_ALONGSIDE=emulator-5576 emu_up 5578 "$TEACHER_AVD"
# The teacher is reset each run by removing the app (never by wiping the AVD); the student keeps everything.
adb -s emulator-5578 uninstall "$BID" >/dev/null 2>&1
unlock_phone emulator-5576; unlock_phone emulator-5578
answer_prompts emulator-5576; answer_prompts emulator-5578
cd "$E2E"

# ---- link-student: once, then kept (README); link-teacher: every run, as the other legs
link() { # <role> <serial> <avd> <slug> <did> <url> <pnm home> <appium port> <system port> <enrol port>
  RUNNER_VTA=$4 RUNNER_VTA_DID=$5 RUNNER_VTA_URL=$6 PNM_HOME=$7 VTI_SECURE_STORE=file E2E_APP_ID=$BID PLATFORM=android \
    ANDROID_APK=$APK ANDROID_UDID=$2 ANDROID_SERIAL=$2 ANDROID_AVD=$3 UDID=$2 APPIUM_PORT=$8 ANDROID_SYSTEM_PORT=$9 \
    ENROL_PORT=${10} E2E_RELEASE=1 LINK_MODE=manual PNM_BIN=$PNM_BIN E2E_KEEP_APP=1 \
    galarm 1800 node run-vta-link.js > "$LEG_DIR/link-$1.out" 2>&1
}
t=$(date +%s)
if student_linked; then
  # Kept linked: the new build goes over it in place (adb install -r keeps the app's data, so its link).
  adb -s emulator-5576 install -r "$APK" >/dev/null 2>&1 && LS=PASS || LS=FAIL
  row link-student $LS "already linked to this VTA (its admin key …$(phone_did | tail -c 13) is on the runner); build $( [ $LS = PASS ] && echo "updated in place" || echo "NOT updated: adb install -r failed") · $(( $(date +%s) - t ))s"
else
  LINK_T0=$(stamp)
  adb -s emulator-5576 uninstall "$BID" >/dev/null 2>&1
  if link student emulator-5576 "$STUDENT_AVD" "$STUDENT_SLUG" "$STUDENT_DID" "$STUDENT_URL" "$STUDENT_PNM_HOME" 4766 8276 8296; then
    did=$(spnm acl list --json | node "$E2E/classroom/acl.mjs" phone-key "$LINK_T0")
    if [ -n "$did" ]; then
      python3 -c 'import json,sys; json.dump({"vtaDid":sys.argv[1],"phoneDid":sys.argv[2],"linkedAt":sys.argv[3]}, open(sys.argv[4],"w"))' "$STUDENT_DID" "$did" "$LINK_T0" "$PHONE_STATE"
      LS=PASS; row link-student PASS "linked (its admin key …${did: -12}, kept from now on) · $(( $(date +%s) - t ))s"
    else
      LS=FAIL; row link-student FAIL "linked, but no phone key since $LINK_T0 on the runner's ACL · $(( $(date +%s) - t ))s"
    fi
  else
    LS=FAIL; row link-student FAIL "$(grep -E '✅|❌' "$LEG_DIR/link-student.out" | tail -1 | cut -c1-140) · $(( $(date +%s) - t ))s"
  fi
fi
t=$(date +%s)
if link teacher emulator-5578 "$TEACHER_AVD" "$TEACHER_SLUG" "$TEACHER_DID" "$TEACHER_URL" "$TEACHER_PNM_HOME" 4770 8278 8298; then
  LT=PASS; row link-teacher PASS "$(( $(date +%s) - t ))s"
else
  LT=FAIL; row link-teacher FAIL "$(grep -E '✅|❌' "$LEG_DIR/link-teacher.out" | tail -1 | cut -c1-140) · $(( $(date +%s) - t ))s"
fi
PHONE_DID=$(phone_did)

# ---- the two school sites (e2e/lab-agent-connect/hcp-site), each one scan, each its own name and time
# start_site <port> <name> <expires-in seconds> [SCHOOL_*=… …]: a school (hcp-site/school.mjs), with the site marker.
start_site() {
  local port=$1 name=$2 expires=$3; shift 3
  mkdir -p "$LEG_DIR/sites/$port"
  env "$@" HCP_SITE_PLUGIN=${HCP_SITE_PLUGIN:-$TUTOR_BIN} HCP_SITE_HOME=$LEG_DIR/sites/$port HCP_SITE_MEDIATOR_DID=$CLASSROOM_SITE_MEDIATOR_DID \
    HCP_SITE_PORT=$port HCP_SITE_NAME="$name" HCP_SITE_EXPIRES_IN=$expires HCP_SITE_FROM_SITE=1 \
    node "$E2E/lab-agent-connect/hcp-site/server.mjs" > "$LEG_DIR/site-$port.log" 2>&1 &
  SITE_PIDS="$SITE_PIDS $!"
  local i; for i in $(seq 1 20); do curl -fsS "http://127.0.0.1:$port/state.json" >/dev/null 2>&1 && return 0; sleep 1; done
  echo "site $name on :$port did not answer"; return 1
}
# Each run's names are its own (a run stamp after the school's), because the student phone keeps earlier runs' readers,
# revoked, on Your profile, and a reader is found there by its name (hcpAndroid.mjs openAgent).
RUN_TAG=$(date -u +%m%d-%H%M)
SCHOOL_A_NAME=${SCHOOL_A_NAME:-Lincoln High School $RUN_TAG}; SCHOOL_B_NAME=${SCHOOL_B_NAME:-Riverside STEM Academy $RUN_TAG}
# The demo video's settings (its schools-start.sh): Lincoln with the default form (name, grade, courses), Riverside with
# its own look, fields and purpose words; each asks to read for 7200 s.
SCHOOL_A_EXPIRES_IN=${SCHOOL_A_EXPIRES_IN:-7200}; SCHOOL_B_EXPIRES_IN=${SCHOOL_B_EXPIRES_IN:-7200}
SCHOOL_A_FIELDS=name,grade,courses; SCHOOL_B_FIELDS=name,grade,activities,awards
SCHOOL_A_PURPOSE="Transfer enrollment: your name, grade and courses"
SCHOOL_B_PURPOSE="Summer program application: your name, grade, activities and awards"
start_site 8788 "$SCHOOL_A_NAME" "$SCHOOL_A_EXPIRES_IN" SCHOOL_FIELDS=$SCHOOL_A_FIELDS SCHOOL_PURPOSE_TEXT="$SCHOOL_A_PURPOSE" \
  || broken "the Lincoln site did not start (site-8788.log)"
start_site 8789 "$SCHOOL_B_NAME" "$SCHOOL_B_EXPIRES_IN" SCHOOL_FIELDS=$SCHOOL_B_FIELDS SCHOOL_PURPOSE_TEXT="$SCHOOL_B_PURPOSE" \
  SCHOOL_PROGRAM="Summer Robotics Program · June 2027" SCHOOL_INITIALS=RS SCHOOL_COLOR="#1d3c78" SCHOOL_ACCENT="#7fd3f7" \
  SCHOOL_TOWN="Riverside, Oregon" || broken "the Riverside site did not start (site-8789.log)"

stop_answers   # the driver answers its own prompts from here
# ---- the driver: every other row
# VTI_SECURE_STORE=file: Tutor's plugin (pair, daemon, serve) keeps its session in a file in its own home; a gate's
# ssh session has no default keychain ("A default keychain could not be found", run 10).
CLASSROOM_LEG_ROWS="link-student=$LS,link-teacher=$LT" STUDENT_SERIAL=emulator-5576 TEACHER_SERIAL=emulator-5578 \
  STUDENT_SYSTEM_PORT=8276 TEACHER_SYSTEM_PORT=8278 APPIUM_PORT=4766 PAIR_APPIUM_PORT=4774 PAIR_SYSTEM_PORT=8286 FINGER=1 \
  PROMPT_MODE=${CLASSROOM_PROMPT_MODE:-pin} DEVICE_PIN=1234 USE_PIN_AT=${CLASSROOM_USE_PIN_AT:-146,2242} \
  E2E_APP_ID=$BID E2E_RELEASE=1 E2E_KEEP_APP=1 E2E_RUN_DIR=$LEG_DIR STUDENT_DID=$STUDENT_DID STUDENT_AVD=$STUDENT_AVD ANDROID_APK=$APK \
  VTI_SECURE_STORE=file STUDENT_MEMBER_FILE=$CLASS_HOME/student-member.json C_DID=$C_DID C_NAME=$C_NAME C_ADMIN="$C_REST $C_DID $C_ADMIN_CRED" VTC_STEPUP_APPROVER_SEED=$VTC_STEPUP_APPROVER_SEED \
  TUTOR_BIN=$TUTOR_BIN TUTOR_HOME=$TUTOR_RUN_HOME GRANTER_DID=$PHONE_DID PHONE_ADMIN_DID=$PHONE_DID \
  CLASSROOM_MC_CARD=${CLASSROOM_MC_CARD:-0} CLASSROOM_PHONE_STATE=$PHONE_STATE \
  CLASSROOM_PAIR_FORCE=${CLASSROOM_PAIR_FORCE:-0} CLASSROOM_ROOM_SESSION=${CLASSROOM_ROOM_SESSION:-0} \
  SCHOOL_A_URL=http://127.0.0.1:8788/ SCHOOL_A_NAME="$SCHOOL_A_NAME" SCHOOL_A_EXPIRES_IN=$SCHOOL_A_EXPIRES_IN \
  SCHOOL_A_FIELDS=$SCHOOL_A_FIELDS SCHOOL_A_PURPOSE="$SCHOOL_A_PURPOSE" \
  SCHOOL_B_URL=http://127.0.0.1:8789/ SCHOOL_B_NAME="$SCHOOL_B_NAME" SCHOOL_B_EXPIRES_IN=$SCHOOL_B_EXPIRES_IN \
  SCHOOL_B_FIELDS=$SCHOOL_B_FIELDS SCHOOL_B_PURPOSE="$SCHOOL_B_PURPOSE" \
  galarm 7200 node run-classroom.mjs > "$LEG_DIR/classroom.out" 2>&1; drc=$?
grep -E '^\[e2e\] [0-9:.]+Z == |^FINDING|^MANAGEMENT_CLIENT_NEEDED |^WARN |^CLEANUP ' "$LEG_DIR/classroom.out" | cut -c1-200
grep -E '^METRIC ' "$LEG_DIR/classroom.out"
take_rows "$LEG_DIR/classroom.out"
driver_rc classroom-driver "$drc" "$LEG_DIR/classroom.out"
