// js/ui/surrender-decision.js - handles play/surrender decision UI

let currentDecision = 'play'

// This device's own declaration: once per round (key = tournament-round), whatever redraws the buttons
let localDeclaration = { roundKey: null, decision: null };

// This device's toggle choice before declaring: kept for the whole round, so a redraw (e.g. at decide_playing)
// cannot quietly reset SURRENDER back to PLAY
let pendingDecision = { roundKey: null, decision: null };

function currentDeclarationRoundKey() {
    return `${window.game?.tournamentNumber}-${window.game?.currentRound}`;
}

/**
 * Has this device's player already declared in the current round?
 * @returns {boolean}
 */
function isDecisionDeclaredThisRound() {
    return localDeclaration.roundKey === currentDeclarationRoundKey();
}

function initializeSurrenderDecision() {
    const toggleWrap = document.getElementById('decisionToggleWrap');
    const toggleBtn = document.getElementById('decisionToggle');
    const submitBtn = document.getElementById('submitDecision');

    function syncDecisionToggle() {
        if (!toggleBtn) return;

        toggleBtn.dataset.decision = currentDecision;
        toggleBtn.classList.toggle('is-surrender', currentDecision === 'surrender');
        toggleBtn.setAttribute('aria-pressed', currentDecision === 'surrender' ? 'true' : 'false');
        toggleBtn.setAttribute('aria-label', currentDecision === 'play'
            ? 'Decision set to play. Click to switch to surrender.'
            : 'Decision set to surrender. Click to switch to play.');
        toggleWrap?.classList.toggle('is-surrender', currentDecision === 'surrender');
        toggleBtn.title = currentDecision === 'play'
            ? 'Currently set to Play. Click to switch to Surrender.'
            : 'Currently set to Surrender. Click to switch to Play.';
    }

    toggleBtn?.addEventListener('click', () => {
        currentDecision = (toggleBtn.dataset.decision || currentDecision) === 'play' ? 'surrender' : 'play';
        pendingDecision = { roundKey: currentDeclarationRoundKey(), decision: currentDecision };
        remoteDebugLogger('decisionToggled', { decision: currentDecision, roundKey: pendingDecision.roundKey });
        syncDecisionToggle();
    });

    // Submit decision
    submitBtn.addEventListener('click', () => {
        declareDecision(toggleBtn?.dataset.decision || currentDecision);
    });

    // AI recommendation popup (js/ui/show-play-recommendation.js)
    document.getElementById('showRecommendation')?.addEventListener('click', () => showPlayRecommendation());

    syncDecisionToggle();
}

function showDecisionButtons() {
    console.log('🎯 showDecisionButtons CALLED');

    // Already declared this round (buttons redrawn, e.g. by a hand reload): show the decision, keep it locked.
    // Not declared yet: keep this round's toggle choice; only a new round starts again at PLAY.
    const hasDeclaredThisRound = isDecisionDeclaredThisRound();
    const hasPendingThisRound = pendingDecision.roundKey === currentDeclarationRoundKey();
    currentDecision = hasDeclaredThisRound ? localDeclaration.decision
        : hasPendingThisRound ? pendingDecision.decision
        : 'play'; // Reset for new round

    const rankBtn = document.getElementById('sortByRank');
    const suitBtn = document.getElementById('sortBySuit');

    // Hide traditional rank/suit buttons
    if (rankBtn) {
        rankBtn.style.display = 'none';
    }
    if (suitBtn) {
        suitBtn.style.display = 'none';
    }

    const detectAutoBtn = document.getElementById('detectAutomatics');
    const playAutoBtn = document.getElementById('playAutomatic');

    const toggleWrap = document.getElementById('decisionToggleWrap');
    const toggleBtn = document.getElementById('decisionToggle');
    const submitBtn = document.getElementById('submitDecision');
    const reorderRankBtn = document.getElementById('reorderRank');
    const reorderSuitBtn = document.getElementById('reorderSuit');
    const submitHandBtn = document.getElementById('submitHand');
    const autoArrangeBtn = document.getElementById('autoArrange');

    // Hide traditional rank/suit buttons
    if (rankBtn) rankBtn.style.display = 'none';
    if (suitBtn) suitBtn.style.display = 'none';

    // Add to the HIDE section:
    if (detectAutoBtn) detectAutoBtn.style.display = 'none';
    if (playAutoBtn) playAutoBtn.style.display = 'none';

    // Show reorder and decision buttons
    if (reorderRankBtn) {
        reorderRankBtn.style.display = 'inline-block';
        reorderRankBtn.disabled = false;
    }
    if (reorderSuitBtn) {
        reorderSuitBtn.style.display = 'inline-block';
        reorderSuitBtn.disabled = false;
    }
    const isSurrenderShown = currentDecision === 'surrender';
    if (toggleWrap) {
        toggleWrap.style.display = 'inline-flex';
        toggleWrap.classList.toggle('is-surrender', isSurrenderShown);
    }
    if (toggleBtn) {
        toggleBtn.dataset.decision = currentDecision;
        toggleBtn.classList.toggle('is-surrender', isSurrenderShown);
        toggleBtn.disabled = hasDeclaredThisRound;
        toggleBtn.setAttribute('aria-pressed', isSurrenderShown ? 'true' : 'false');
        toggleBtn.title = isSurrenderShown
            ? 'Currently set to Surrender. Click to switch to Play.'
            : 'Currently set to Play. Click to switch to Surrender.';
    }
    if (submitBtn) {
        submitBtn.style.display = 'inline-block';
        submitBtn.disabled = hasDeclaredThisRound;
    }

    // Hide Auto and Submit Hand
    if (submitHandBtn) submitHandBtn.style.display = 'none';
    if (autoArrangeBtn) autoArrangeBtn.style.display = 'none';

    updateRecommendationButton();
    console.log('✅ Decision buttons set - PLAY/SURRENDER/DECLARE visible');

    // Mark buttons so we can detect if they're replaced
    const autoBtn = document.getElementById('autoArrange');
    if (autoBtn) {
        autoBtn.setAttribute('data-hidden-by', 'showDecisionButtons');
        autoBtn.style.display = 'none';
    }

    // Check if button still has our marker after 2 seconds
    setTimeout(() => {
        const autoBtn = document.getElementById('autoArrange');
        const marker = autoBtn?.getAttribute('data-hidden-by');
    }, 2000);
}

// AI recommendation: kitty decision phase on tables that allow it (aiRecommendation), until this player declares
function updateRecommendationButton() {
    const recommendationBtn = document.getElementById('showRecommendation');
    if (!recommendationBtn) return;

    const humanPlayer = findRecommendationPlayer();
    const isRecommendationAvailable = isAiRecommendationEnabled() &&
        gameConfig.config.gameVariant === 'kitty' &&
        window.game?.tableState === TABLE_STATES.DECIDE_PLAYING &&
        Boolean(humanPlayer) &&
        !window.game.surrenderDecisions?.has(humanPlayer.name);

    // While the decision buttons are up on a table that offers the AI button, keep its space reserved and only
    // change its visibility, so it appearing or disappearing never shifts PLAY/SURRENDER/DECLARE under the pointer
    const isRecommendationOfferedAtTable = isAiRecommendationEnabled() && gameConfig.config.gameVariant === 'kitty';
    const areDecisionButtonsShown = document.getElementById('submitDecision')?.style.display === 'inline-block';
    recommendationBtn.style.display = (isRecommendationOfferedAtTable && areDecisionButtonsShown) ? 'inline-block' : 'none';
    recommendationBtn.style.visibility = isRecommendationAvailable ? 'visible' : 'hidden';
    console.log(`🎯 AI recommendation button ${isRecommendationAvailable ? 'shown' : 'hidden'} (aiRecommendation=${gameConfig.config.aiRecommendation}, tableState=${window.game?.tableState}, player=${humanPlayer?.name})`);
}

function hideDecisionButtons() {
    const detectAutoBtn = document.getElementById('detectAutomatics');
    const playAutoBtn = document.getElementById('playAutomatic');
    const rankBtn = document.getElementById('sortByRank');
    const suitBtn = document.getElementById('sortBySuit');
    const toggleWrap = document.getElementById('decisionToggleWrap');
    const toggleBtn = document.getElementById('decisionToggle');
    const submitBtn = document.getElementById('submitDecision');
    const reorderRankBtn = document.getElementById('reorderRank');
    const reorderSuitBtn = document.getElementById('reorderSuit');
    const submitHandBtn = document.getElementById('submitHand');
    const autoArrangeBtn = document.getElementById('autoArrange');
    const recommendationBtn = document.getElementById('showRecommendation');

    // Hide decision buttons (with null checks)
    if (toggleWrap) toggleWrap.style.display = 'none';
    if (submitBtn) submitBtn.style.display = 'none';
    if (recommendationBtn) recommendationBtn.style.display = 'none';
    if (reorderRankBtn) reorderRankBtn.style.display = 'none';
    if (reorderSuitBtn) reorderSuitBtn.style.display = 'none';

    // Show traditional rank/suit buttons
    if (rankBtn) rankBtn.style.display = 'inline-block';
    if (suitBtn) suitBtn.style.display = 'inline-block';

    // Show all game buttons
    if (submitHandBtn) submitHandBtn.style.display = 'inline-block';
    if (autoArrangeBtn) autoArrangeBtn.style.display =
        (gameConfig.config.autoArrangeAllowed === 'yes') ? 'inline-block' : 'none';

    // Add to the SHOW section:
    if (detectAutoBtn) detectAutoBtn.style.display =
        (gameConfig.config.findAutoEnabled === 'yes') ? 'inline-block' : 'none';
    if (playAutoBtn) playAutoBtn.style.display = 'inline-block';

}

function declareDecision(decision) {
    console.log('🔍 declareDecision called with:', decision);

    // Multi-device: Submit for THIS device's player, not current turn player
    const playerName = window.game.multiDeviceMode
        ? window.uniquePlayerName
        : window.game.playerManager.getCurrentPlayer().name;

    const currentPlayer = window.game.playerManager.players.find(p => p.name === playerName);

    // Once per round: a repeat (button re-enabled, double click) must not rewrite the decision or re-run all-decided
    if (isDecisionDeclaredThisRound()) {
        console.log(`🧪 declare ignored: ${playerName} already declared ${localDeclaration.decision} for ${localDeclaration.roundKey}`);
        remoteDebugLogger('declareRepeatIgnored', { playerName, roundKey: localDeclaration.roundKey,
            firstDecision: localDeclaration.decision, repeatDecision: decision }, true);
        invariantChecker('declareOncePerRound', `one declare in ${localDeclaration.roundKey}`,
            `repeat declare (${localDeclaration.decision} then ${decision})`, { playerName });
        return;
    }
    localDeclaration = { roundKey: currentDeclarationRoundKey(), decision };

    // Store the decision locally
    window.game.surrenderDecisions.set(currentPlayer.name, decision);
    remoteDebugLogger('decisionDeclared', { decision, playerName: window.uniquePlayerName });

    // Store in Firebase for multi-device sync
    if (window.game.multiDeviceMode) {

        // If surrendering, hide the game area immediately
        if (decision === 'surrender') {
            hideGameAreaForSurrenderedPlayer();
        }

        const tableId = window.game.currentTableId;
        console.log('🔍 About to write to Firebase - tableId:', tableId);

        const isAI = currentPlayer.name.endsWith('_AI') || currentPlayer.name.includes(' AI');
        const playerKey = isAI ? currentPlayer.name : currentPlayer.name.replace(/\./g, ',').replace(/@/g, '_at_');
        console.log('🔍 playerKey:', playerKey);

        const path = `tables/${tableId}/surrenderDecisions/${playerKey}`;
        console.log('🔍 Firebase path:', path);

        firebase.database()
            .ref(path)
            .set(decision)
            .then(() => {
                console.log(`📤 Wrote ${decision} decision to Firebase for ${currentPlayer.name}`);

                // 🔧 NEW: If surrendering, also write empty arrangement to Firestore
                if (decision === 'surrender') {
                    const surrenderedHand = {
                        back: [],
                        middle: [],
                        front: [],
                        surrendered: true,
                        timestamp: Date.now()
                    };

                    firebase.firestore()
                        .collection('tables')
                        .doc(tableId.toString())
                        .set({
                            currentGame: {
                                arrangements: {
                                    [currentPlayer.name]: surrenderedHand
                                }
                            }
                        }, { merge: true })
                        .then(() => console.log(`✅ Stored surrendered arrangement for ${currentPlayer.name}`))
                        .catch(err => console.error('❌ Error storing surrender arrangement:', err));
                }
            })
            .catch((error) => {
                console.error('❌ Failed to write decision to Firebase:', error);
            });
    }

    console.log(`✅ ${currentPlayer.name} chose: ${decision}`);

    // Disable buttons after submission
    document.getElementById('decisionToggle').disabled = true;
    document.getElementById('submitDecision').disabled = true;
    const recommendationBtn = document.getElementById('showRecommendation');
    if (recommendationBtn) recommendationBtn.style.visibility = 'hidden';   // keep its space: no layout shift

    // Process AI decisions
    processAIDecisions();

    // Check if all players have decided
    checkAllDecided();
}

function processAIDecisions() {
    const allPlayers = window.game.playerManager.players;

    allPlayers.forEach(player => {
        if (player.type === 'ai' && !window.game.surrenderDecisions.has(player.name)) {
            const decision = decideAISurrender(player);
            window.game.surrenderDecisions.set(player.name, decision);
        }
    });
}

// Computer play/surrender from its own first 13 dealt cards.
// gameConfig.config.computerSurrenderLogic: 'table-size-rule' (default, recommendPlayOrSurrender) or 'simple' (old logic)
function decideAISurrender(player) {
    const playerData = window.game.playerHands.get(player.name);
    if (!playerData) return 'play'; // Default to play if no data

    const thirteenCards = playerData.originalCards.slice(0, 13);
    if (window.gameConfig?.config?.computerSurrenderLogic === 'simple') {
        return decideAISurrenderSimple(thirteenCards);
    }

    const seatCount = window.game.playerManager.players.length;
    try {
        return recommendPlayOrSurrender(thirteenCards, seatCount).decision;
    } catch (ruleError) {
        console.warn(`AI surrender: table-size rule failed for ${player.name} (${ruleError.message}); using simple logic`);
        remoteDebugLogger('aiSurrenderFallback', { player: player.name, seatCount, message: ruleError.message });
        return decideAISurrenderSimple(thirteenCards);
    }
}

// Old computer logic: play with a wild, play with 7+ high cards, otherwise 70% play
function decideAISurrenderSimple(cards) {
    // Count wild cards
    const wildCount = cards.filter(card => card.isWild).length;

    // Decision logic
    if (wildCount >= 2) {
        return 'play'; // Always play with 2+ wilds
    } else if (wildCount === 1) {
        return Math.random() < 1 ? 'play' : 'surrender'; // 98% play
    } else {
        // 0 wilds - evaluate hand strength
        return evaluateHandForSurrender(cards);
    }
}

function evaluateHandForSurrender(cards) {
    // TODO: Implement hand strength evaluation
    // For now, simple heuristic: count high cards
    const highCards = cards.filter(card =>
        !card.isWild && ['A', 'K', 'Q', 'J', '10'].includes(card.rank)
    ).length;

    // Play if 7+ high cards, surrender otherwise
    if (highCards >= 7) {
        return 'play';
    } else {
        return Math.random() < 0.7 ? 'play' : 'surrender'; // 70% play even with weak hand
    }
}

function checkAllDecided() {
    const allPlayers = window.game.playerManager.players;
    const decidedCount = window.game.surrenderDecisions.size;

    if (decidedCount === allPlayers.length) {
        handleAllDecided();
    }
}

async function handleAllDecided() {
    await loadSurrenderDecisionsIntoMap();
    remoteDebugLogger('handleAllDecided', { decisions: Object.fromEntries(window.game.surrenderDecisions) }, true);
    await collectSurrenderPenalties();
    revealKittyCards();

    // Write final decision count BEFORE transitioning
    if (window.isOwner) {
        const allPlayers = window.game.playerManager.players;
        const message = `Round ${window.game.currentRound} of ${window.game.maxRounds}<br>All ${allPlayers.length} players decided - distributing kitty cards`;
        await firebase.database()
            .ref(`tables/${window.game.currentTableId}/statusMessage`)
            .set(message);
    }

    // ✅ NEW: If everyone surrendered, skip arrangement phase and go straight to scoring
    const allSurrendered = window.game.playerManager.players.every(p =>
        window.game.surrenderDecisions.get(p.name) === 'surrender'
    );

    if (allSurrendered) {
        console.log('🏳️ All players surrendered - skipping to scoring');
        if (window.game.multiDeviceMode) {
            setTableState(TABLE_STATES.ALL_SUBMITTED);
        } else {
            window.game.calculateScores();
        }
        return;
    }

    // Then transition
    if (window.game.multiDeviceMode) {
        setTableState(TABLE_STATES.PLAYING);

        // Check if LOCAL player surrendered
        const localDecision = window.game.surrenderDecisions.get(window.uniquePlayerName);
        if (localDecision === 'surrender') {
            console.log(`🏳️ ${window.uniquePlayerName} surrendered - hiding game area`);
            hideGameAreaForSurrenderedPlayer();
        }
    } else {
        // Single-player: Check current player
        const currentPlayer = window.game.playerManager.getCurrentPlayer();
        const decision = window.game.surrenderDecisions.get(currentPlayer.name);

        if (decision === 'surrender') {
            console.log(`🏳️ ${currentPlayer.name} surrendered - skipping`);
            window.game.skipSurrenderedPlayer();
        } else {
            window.game.tableState = TABLE_STATES.PLAYING;
            window.game.loadCurrentPlayerHand();
        }
    }

// At the very end of handleAllDecided()
updateDisplay(window.game);
}

function hideGameAreaForSurrenderedPlayer() {
    console.log('🏳️ hideGameAreaForSurrenderedPlayer() CALLED');

    // Clear cards from all areas but KEEP the frames visible
    const handArea = document.getElementById('playerHand');
    const backHand = document.getElementById('backHand');
    const middleHand = document.getElementById('middleHand');
    const frontHand = document.getElementById('frontHand');

    if (handArea) handArea.innerHTML = '';
    if (backHand) backHand.innerHTML = '';
    if (middleHand) middleHand.innerHTML = '';
    if (frontHand) frontHand.innerHTML = '';

    // Disable AND HIDE all game buttons
    window.game.disableAllGameButtons();

    // Also hide the 13-card reorder buttons specifically
    const reorderRankBtn = document.getElementById('reorderRank');
    const reorderSuitBtn = document.getElementById('reorderSuit');
    const autoArrangeBtn = document.getElementById('autoArrange');

    if (reorderRankBtn) reorderRankBtn.style.display = 'none';
    if (reorderSuitBtn) reorderSuitBtn.style.display = 'none';
    if (autoArrangeBtn) autoArrangeBtn.style.display = 'none';

    // Show surrender notice in a dedicated element, not the status div
    const surrenderNotice = document.getElementById('surrenderNotice');
    if (surrenderNotice) {
        surrenderNotice.innerHTML = `
            <span style="color: #ff6b6b; font-size: 20px; font-weight: bold;">
                🏳️ You SURRENDERED (-${window.gameConfig?.config?.stakesSurrenderAmount ?? 10} chips penalty paid)
            </span>
        `;
        surrenderNotice.style.display = 'block';
    }

}

async function collectSurrenderPenalties() {
    const surrenderPenalty = window.gameConfig?.config?.stakesSurrenderAmount ?? 10;
    const tableId = window.game?.currentTableId;

    if (!tableId) {
        console.warn('No tableId for penalty collection');
        return;
    }

    // Only owner collects penalties
    if (window.game.multiDeviceMode && !window.isOwner) return;

    let totalPenalties = 0;
    const chargedPenalties = [];

    // Process each player's decision
    for (const [playerName, decision] of window.game.surrenderDecisions.entries()) {
        if (decision === 'surrender') {
            // Find player to get type
            const player = window.game.playerManager.players.find(p => p.name === playerName);
            if (!player) continue;

            // Get playerKey (same encoding as collectAntes)
            let playerKey;
            if (player.type === 'ai') {
                playerKey = player.name;
            } else {
                playerKey = player.name.replace(/\./g, ',').replace(/@/g, '_at_');
            }

            // Deduct penalty
            const result = await firebase.database().ref(`players/${playerKey}/chips`)
                .transaction(currentChips => (currentChips || 0) - surrenderPenalty);

            // Update lastKnownChips
            await firebase.database().ref(`players/${playerKey}/lastKnownChips`).set(result.snapshot.val());

            console.log(`💰 ${playerName} surrenders - paid ${surrenderPenalty} chips`);
            totalPenalties += surrenderPenalty;
            chargedPenalties.push({ player: playerName, amount: surrenderPenalty, chipsAfter: result.snapshot.val() });
        }
    }

    if (totalPenalties > 0) {
        // Add to existing pot
        const potTransaction = await firebase.database().ref(`tables/${tableId}/pot`)
            .transaction(currentPot => (currentPot || 0) + totalPenalties);

        console.log(`✅ Collected ${totalPenalties} in surrender penalties. Added to pot.`);
        chargedPenalties.forEach(({ player, amount, chipsAfter }) => {
            remoteDebugLogger('surrenderPenaltyCharged', { player, amount, chipsAfter, potAfter: potTransaction.snapshot.val() }, true);
        });
    }
}

async function loadSurrenderDecisionsIntoMap() {
    const tableId = window.game?.currentTableId;
    if (!tableId) return;

    const snapshot = await firebase.database()
        .ref(`tables/${tableId}/surrenderDecisions`)
        .once('value');
    const decisions = snapshot.val() || {};

    window.game.surrenderDecisions = window.game.surrenderDecisions || new Map();
    Object.entries(decisions).forEach(([playerKey, decision]) => {
        const playerName = playerKey.replace(/_at_/g, '@').replace(/,/g, '.');
        window.game.surrenderDecisions.set(playerName, decision);
        console.log(`📥 Loaded: ${playerName} = ${decision}`);
    });
}

function revealKittyCards() {
    // Cards are already dealt (all 17), just log for now
    window.game.surrenderDecisions.forEach((decision, playerName) => {
        if (decision === 'play') {
            console.log(`🃏 ${playerName} receives 4 kitty cards (cards 14-17)`);
        }
    });
}

// NEW: Owner monitors Firebase for all decisions
// At top of file, add:
let decisionListenerRef = null;

// Modify setupOwnerDecisionListener (line 306):
function setupOwnerDecisionListener() {
    if (!window.game.multiDeviceMode || !window.isOwner) {
        console.log('⭐️ Not owner or not multi-device, skipping listener setup');
        return;
    }

    // Clean up any existing listener first
    cleanupDecisionListener();

    const tableId = window.game.currentTableId;
    const playerCount = window.game.playerManager.players.length;

    console.log(`👑 Owner setting up decision listener for ${playerCount} players`);
    remoteDebugLogger('ownerDecisionListenerAttached', { round: window.game?.currentRound });

    let lastLoggedDecidedCount = null;
    decisionListenerRef = firebase.database().ref(`tables/${tableId}/surrenderDecisions`);
    decisionListenerRef.on('value', (snapshot) => {
        const decisions = snapshot.val() || {};
        const decidedCount = Object.keys(decisions).length;

        console.log(`📊 Decisions: ${decidedCount}/${playerCount}`);
        if (decidedCount !== lastLoggedDecidedCount) {
            lastLoggedDecidedCount = decidedCount;
            remoteDebugLogger('decisionCount', { decided: decidedCount, total: playerCount });
        }

        // ✅ Show which players are waiting
        if (decidedCount > 0 && decidedCount < playerCount) {
            const currentRound = window.game.currentRound || 1;
            const maxRounds = window.game.maxRounds || 3;

            // Get list of players who haven't decided yet
            const allPlayers = window.game.playerManager.getPlayerNames();
            const decidedPlayers = Object.keys(decisions);

            // ✅ FIX: Convert Firebase keys back to email format
            const decidedEmails = decidedPlayers.map(key =>
                key.replace(/_at_/g, '@').replace(/,/g, '.')
            );

            const waitingPlayers = allPlayers.filter(p => !decidedEmails.includes(p));

            const statusMessage = `Round ${currentRound} of ${maxRounds}<br>${decidedCount}/${playerCount} decided. Waiting for ${waitingPlayers.map(getCompactName).join(', ')}`;

            firebase.database().ref(`tables/${tableId}/statusMessage`).set(statusMessage);
            console.log(`📨 Status updated: Waiting for ${waitingPlayers.join(', ')}`);
        }

        if (decidedCount === playerCount) {
            console.log('✅ All players decided! Transitioning...');
            handleAllDecided();
        }
    });
}

// Add new cleanup function:
function cleanupDecisionListener() {
    if (decisionListenerRef) {
        decisionListenerRef.off('value');
        decisionListenerRef = null;
        console.log('🔕 Removed surrender decision listener');
    }
}

// Export for use in game.js
window.cleanupDecisionListener = cleanupDecisionListener;

// Initialize on load
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeSurrenderDecision);
} else {
    initializeSurrenderDecision();
}
