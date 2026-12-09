// js/utilities/invariant-checker.js
// Invariant checks: compare a value that must be right (expected) with what this device has (actual).
// On a mismatch: log 'invariantViolation' to the remote debug log, warn in the console, and show a red badge.
// Detect only - never corrects anything and never throws into gameplay.
// Config switch: on unless gameConfig.config.invariantChecks is 'no'.

const INVARIANT_MAX_STACK_FRAMES = 5;
const INVARIANT_MAX_VALUE_CHARS = 80;

const invariantViolations = [];

/**
 * Config switch: on unless gameConfig.config.invariantChecks is 'no'
 * @returns {boolean}
 */
function isInvariantCheckingEnabled() {
    try {
        return window.gameConfig?.config?.invariantChecks !== 'no';
    } catch (configError) {
        return false;
    }
}

/**
 * Check one invariant; logs and shows a badge on mismatch
 * @param {string} checkName - Short name, e.g. 'roundMatchesOwner'
 * @param {*} expectedValue - The value that must be right (e.g. the owner's round)
 * @param {*} actualValue - What this device has
 * @param {Object} checkContext - Small plain object of extra values worth keeping
 * @returns {boolean} true if the check passed (or checks are off)
 */
function invariantChecker(checkName, expectedValue, actualValue, checkContext = {}) {
    try {
        if (!isInvariantCheckingEnabled()) return true;
        if (invariantValuesMatch(expectedValue, actualValue)) return true;

        const violationRecord = {
            timeText: new Date().toLocaleTimeString(),
            checkName: String(checkName).slice(0, 60),
            expectedText: invariantValueText(expectedValue),
            actualText: invariantValueText(actualValue),
            round: window.game?.currentRound ?? null,
            tournament: window.game?.tournamentNumber ?? null,
            tableState: window.multiDeviceIntegration?.tableState ?? null,
            isOwner: !!window.isOwner,
            callerStack: invariantCallerStack()
        };
        invariantViolations.push(violationRecord);

        console.warn(`⚠️ INVARIANT VIOLATION ${violationRecord.checkName}: expected ${violationRecord.expectedText}, actual ${violationRecord.actualText}`, checkContext, violationRecord.callerStack);

        if (typeof remoteDebugLogger === 'function') {
            remoteDebugLogger('invariantViolation', {
                check: violationRecord.checkName,
                expected: violationRecord.expectedText,
                actual: violationRecord.actualText,
                context: checkContext,
                stack: violationRecord.callerStack
            }, true);
        }

        updateInvariantBadge();
        return false;
    } catch (checkerError) {
        return true;  // the checker itself must never affect gameplay
    }
}

function invariantValuesMatch(expectedValue, actualValue) {
    if (expectedValue === actualValue) return true;
    try {
        return JSON.stringify(expectedValue) === JSON.stringify(actualValue);
    } catch (compareError) {
        return false;
    }
}

function invariantValueText(checkedValue) {
    let valueText;
    try {
        valueText = typeof checkedValue === 'string' ? checkedValue : JSON.stringify(checkedValue);
    } catch (serializeError) {
        valueText = String(checkedValue);
    }
    if (valueText === undefined) valueText = 'undefined';
    return valueText.length > INVARIANT_MAX_VALUE_CHARS ? valueText.slice(0, INVARIANT_MAX_VALUE_CHARS) + '…' : valueText;
}

/**
 * Who called the check: a few stack frames, shortened to function@file:line (works for Chrome and Safari stacks)
 * @returns {string}
 */
function invariantCallerStack() {
    try {
        const stackLines = (new Error().stack || '').split('\n')
            .map(stackLine => stackLine.trim())
            .filter(stackLine => stackLine && !stackLine.startsWith('Error') && !stackLine.includes('invariant-checker.js'));
        return stackLines.slice(0, INVARIANT_MAX_STACK_FRAMES)
            .map(stackLine => stackLine.replace(/^at /, '').replace(/https?:\/\/[^\s)]*\/(js\/)?/g, ''))
            .join(' | ');
    } catch (stackError) {
        return '';
    }
}

/**
 * Small red badge (top-left) with the violation count; tap to show or hide the list
 */
function updateInvariantBadge() {
    let invariantBadge = document.getElementById('invariantBadge');
    if (!invariantBadge) {
        invariantBadge = document.createElement('div');
        invariantBadge.id = 'invariantBadge';
        invariantBadge.style.cssText = 'position:fixed; top:8px; left:8px; z-index:20000; background:#c0392b; color:white; ' +
            'font:bold 13px Arial,sans-serif; padding:6px 10px; border-radius:14px; cursor:pointer; ' +
            'box-shadow:0 2px 8px rgba(0,0,0,0.5); max-width:90vw;';
        invariantBadge.onclick = () => {
            const violationPanel = document.getElementById('invariantViolationPanel');
            if (violationPanel) violationPanel.style.display = violationPanel.style.display === 'none' ? 'block' : 'none';
        };
        const badgeLabel = document.createElement('div');
        badgeLabel.id = 'invariantBadgeLabel';
        const violationPanel = document.createElement('div');
        violationPanel.id = 'invariantViolationPanel';
        violationPanel.style.cssText = 'display:none; margin-top:6px; font:12px monospace; font-weight:normal; ' +
            'max-height:50vh; overflow-y:auto; white-space:normal;';
        invariantBadge.appendChild(badgeLabel);
        invariantBadge.appendChild(violationPanel);
        document.body.appendChild(invariantBadge);
    }

    const violationCount = invariantViolations.length;
    document.getElementById('invariantBadgeLabel').textContent =
        `⚠ ${violationCount} check${violationCount === 1 ? '' : 's'} failed (tap)`;
    document.getElementById('invariantViolationPanel').innerHTML = invariantViolations.map(violationRecord =>
        `<div style="border-top:1px solid rgba(255,255,255,0.4); padding:4px 0;">` +
        `${escapeInvariantText(violationRecord.timeText)} T${violationRecord.tournament ?? '?'} R${violationRecord.round ?? '?'} ` +
        `${escapeInvariantText(violationRecord.tableState ?? '')}<br>` +
        `<b>${escapeInvariantText(violationRecord.checkName)}</b>: expected ${escapeInvariantText(violationRecord.expectedText)}, ` +
        `actual ${escapeInvariantText(violationRecord.actualText)}</div>`
    ).join('');
}

function escapeInvariantText(rawText) {
    return String(rawText).replace(/[&<>"]/g, specialChar =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[specialChar]));
}

window.invariantChecker = invariantChecker;
