// js/utilities/table-state-checks.js
// Invariant checks on the table state chain (detect only, via invariantChecker).
// Owner write side:  each state the owner writes must be an allowed next step from the owner's previous write
//                    (catches repeated or out-of-order writes, e.g. round_complete -> countdown -> round_complete).
// Receive side (every device, including the owner):
//   - stateStamp must describe the state just received (a mismatch means a write without a stamp, e.g. old cached code)
//   - stateStamp.seq goes up by 1 per write; a bigger jump means states were merged or repeated (logged as info).
//     Not checked on the owner: the owner sees its own writes before the server confirms them, so its seq is unreliable
//     there (the owner write-order check covers the owner). A lower seq means the table node was reset (logged as info).
//   - with no jump, the received state must be an allowed next step from this device's previous state
//   - at in-round states, this device's round must equal the owner's round; at hands_dealt, also the tournament

const STATE_ORDER_ALLOWED_NEXT = {
    lobby: ['new_tournament'],
    new_tournament: ['countdown'],
    countdown: ['hands_dealt'],
    hands_dealt: ['dealing'],
    dealing: ['decide_playing', 'playing'],
    decide_playing: ['playing', 'all_submitted'],   // all_submitted: everyone surrendered
    all_decided: ['playing'],
    playing: ['all_submitted'],
    all_submitted: ['scoring'],
    scoring: ['round_complete'],
    round_complete: ['countdown', 'tournament_complete'],
    tournament_complete: ['new_tournament'],
    session_resume: ['new_tournament'],
    session_ended: ['new_tournament']                  // a new session started at the same table
};
const STATE_ORDER_ALWAYS_ALLOWED = [null, 'lobby', 'session_resume', 'session_ended'];
const ROUND_CHECKED_STATES = ['countdown', 'hands_dealt', 'dealing', 'decide_playing', 'playing',
    'all_submitted', 'scoring', 'round_complete'];

const tableStateCheckRecord = {
    lastOwnerWrittenState: undefined,
    lastReceivedState: undefined,
    lastReceivedSeq: null,
    stampListenerTableId: null
};

function areTableStateChecksEnabled() {
    return typeof isInvariantCheckingEnabled === 'function' && isInvariantCheckingEnabled();
}

function isAllowedStateTransition(previousState, nextState) {
    if (previousState === undefined || previousState === null) return true;
    if (STATE_ORDER_ALWAYS_ALLOWED.includes(nextState)) return true;
    return (STATE_ORDER_ALLOWED_NEXT[previousState] || []).includes(nextState);
}

function allowedNextStatesText(previousState) {
    return (STATE_ORDER_ALLOWED_NEXT[previousState] || []).join('|') || '(none)';
}

/**
 * Owner side: call just before the owner writes a new tableState
 * @param {string} newState - State about to be written
 */
function checkOwnerStateWrite(newState) {
    try {
        if (!areTableStateChecksEnabled()) return;
        const previousState = tableStateCheckRecord.lastOwnerWrittenState;
        tableStateCheckRecord.lastOwnerWrittenState = newState;
        if (!isAllowedStateTransition(previousState, newState)) {
            invariantChecker('ownerStateOrder', `${previousState} -> ${allowedNextStatesText(previousState)}`,
                `${previousState} -> ${newState}`, { round: window.game?.currentRound });
        }
    } catch (checkError) {
        // checks must never affect gameplay
    }
}

/**
 * Receive side: call when this device receives a tableState, BEFORE handling it
 * @param {string|null} receivedState - The tableState just received
 * @param {Object} localBeforeHandling - { round, tournament } of this device before handling the state
 * @param {string|number} tableId - Table id
 */
function tableStateChecks(receivedState, localBeforeHandling, tableId) {
    try {
        if (!areTableStateChecksEnabled()) return;

        // A live listener keeps stateStamp cached, so the read below sees the stamp written with this state
        if (tableStateCheckRecord.stampListenerTableId !== tableId) {
            firebase.database().ref(`tables/${tableId}/stateStamp`).on('value', () => {});
            tableStateCheckRecord.stampListenerTableId = tableId;
        }

        firebase.database().ref(`tables/${tableId}/stateStamp`).once('value')
            .then(stampSnapshot => checkReceivedState(receivedState, localBeforeHandling, stampSnapshot.val()))
            .catch(() => {});
    } catch (checkError) {
        // checks must never affect gameplay
    }
}

function checkReceivedState(receivedState, localBeforeHandling, stateStamp) {
    try {
        const previousState = tableStateCheckRecord.lastReceivedState;
        const previousSeq = tableStateCheckRecord.lastReceivedSeq;
        tableStateCheckRecord.lastReceivedState = receivedState;

        if (receivedState === null || !stateStamp) return;   // table reset / left, or no stamp yet

        if (!invariantChecker('stampMatchesState', receivedState, stateStamp.state,
            { seq: stateStamp.seq, stampOwner: stateStamp.owner })) {
            return;   // the stamp is not for this state, so the other checks would be meaningless
        }

        tableStateCheckRecord.lastReceivedSeq = stateStamp.seq;
        const seqGap = (typeof previousSeq === 'number' && typeof stateStamp.seq === 'number')
            ? stateStamp.seq - previousSeq : null;

        if (window.isOwner) {
            // seq and receive order are not reliable on the owner (see top of file)
        } else if (seqGap !== null && seqGap < 0) {
            remoteDebugLogger('stateSeqReset', { previousState, receivedState, previousSeq, seq: stateStamp.seq }, true);
        } else if (seqGap === 0) {
            invariantChecker('stampSeqIncreases', `> ${previousSeq}`, stateStamp.seq, { state: receivedState });
        } else if (seqGap !== null && seqGap > 1) {
            // Not a violation by itself: fast writes merge, and a repeated identical state never fires the listener
            remoteDebugLogger('stateSeqGap', { previousState, receivedState, previousSeq, seq: stateStamp.seq }, true);
        } else if (seqGap === 1 && !isAllowedStateTransition(previousState, receivedState)) {
            invariantChecker('receivedStateOrder', `${previousState} -> ${allowedNextStatesText(previousState)}`,
                `${previousState} -> ${receivedState}`, { seq: stateStamp.seq });
        }

        if (ROUND_CHECKED_STATES.includes(receivedState)) {
            invariantChecker('roundMatchesOwner', stateStamp.round, localBeforeHandling.round,
                { state: receivedState, seq: stateStamp.seq });
        }
        if (receivedState === 'hands_dealt') {
            invariantChecker('tournamentMatchesOwner', stateStamp.tournament, localBeforeHandling.tournament,
                { state: receivedState, seq: stateStamp.seq });
        }
    } catch (checkError) {
        // checks must never affect gameplay
    }
}

window.tableStateChecks = tableStateChecks;
window.checkOwnerStateWrite = checkOwnerStateWrite;
