//game-state-manager.js handles game transitions for multi-human, multi-device coordination

/**
 * 🧪 Debug overlay (only with ?debug in the URL): this client's round guards and popup now,
 * plus the last 8 states received
 */
function updateDebugOverlay() {
    let debugOverlay = document.getElementById('debugStateOverlay');
    if (!debugOverlay) {
        debugOverlay = document.createElement('div');
        debugOverlay.id = 'debugStateOverlay';
        debugOverlay.style.cssText = 'position:fixed;bottom:4px;left:4px;z-index:99999;' +
            'background:rgba(0,0,0,.75);color:#0f0;font:11px monospace;padding:4px;' +
            'pointer-events:none;white-space:pre';
        document.body.appendChild(debugOverlay);
    }
    const popupShown = document.getElementById('scoringPopup')?.style.display === 'block';
    debugOverlay.textContent =
        `me=${window.uniquePlayerName} owner=${window.isOwner}\n` +
        `round=${window.game?.currentRound} lastScoringRound=${window.multiDeviceIntegration?.lastScoringRound} popup=${popupShown}\n` +
        (window.debugStateTrail || []).join('\n');
}

// Refresh every second so the values stay current between states; one interval only
if (new URLSearchParams(location.search).has('debug') && !window.debugOverlayInterval) {
    window.debugOverlayInterval = setInterval(updateDebugOverlay, 1000);
}

async function handleTableStateChange(tableState) {

    if (new URLSearchParams(location.search).has('debug')) {
        window.debugStateTrail = [...(window.debugStateTrail || []),
            `${tableState} @${new Date().toLocaleTimeString()}`].slice(-8);
        updateDebugOverlay();
    }

    console.log('═══════════════════════════════════════');
    console.log('📡 TABLE STATE CHANGE DETECTED');
    console.log('  - isOwner:', this.isOwner);
    console.log('  - old state:', this.tableState);
    console.log('  - new state:', tableState);
    console.log('  - current round:', window.game?.currentRound);
    console.log('═══════════════════════════════════════');

    window.game.tableState = tableState;

    console.log('🎮 Handling table state change:', tableState);

    switch(tableState) {

        case TABLE_STATES.LOBBY:
            console.log('🎮 Tournament complete - staying at table...');
            // Close tournament summary
            const modals = document.querySelectorAll('div[style*="position: fixed"]');
            modals.forEach(modal => {
                if (modal.textContent.includes('TOURNAMENT COMPLETE')) {
                    modal.remove();
                }
            });
            // Show table screen (NOT lobby screen)
            showTableScreen();
            break;

        case TABLE_STATES.NEW_TOURNAMENT:
            console.log('🎮 Handling NEW_TOURNAMENT state...');
            document.getElementById('sessionModal')?.remove();
            document.getElementById('tournamentSummaryModal')?.remove();
            document.querySelectorAll('div[style*="position: fixed"]').forEach(modal => {
                if (modal.textContent.includes('TOURNAMENT COMPLETE')) modal.remove();
            });

            // For kitty variant, hide arrangement buttons immediately
            if (gameConfig.config.gameVariant === 'kitty') {
                const autoBtn = document.getElementById('autoArrange');
                const detectAutoBtn = document.getElementById('detectAutomatics');
                const playAutoBtn = document.getElementById('playAutomatic');
                if (autoBtn) autoBtn.style.display = 'none';
                if (detectAutoBtn) detectAutoBtn.style.display = 'none';
                if (playAutoBtn) playAutoBtn.style.display = 'none';
            }

            window.game.initializeTournament();

            if (window.isOwner && !window.sessionDocCreated) {
                window.sessionDocCreated = true;
                const playerEmails = window.game.playerManager.players.map(p => p.name);
                const sessionDoc = {
                    tableId: window.multiDeviceIntegration.tableId,
                    tableName: gameConfig.config.tableName || '',
                    ownerUid: firebase.auth().currentUser?.uid || '',
                    players: playerEmails,
                    startedAt: new Date().toISOString(),
                    ended: false,
                    endedAt: null,
                    tournaments: {}
                };
                console.log('💾 Creating session doc — sessionId:', window.currentSessionId, 'players:', playerEmails, 'tournamentNumber:', window.game.tournamentNumber);
                firebase.firestore().collection('sessions').doc(window.currentSessionId)
                    .set(sessionDoc)
                    .then(() => console.log('✅ Session doc created:', window.currentSessionId))
                    .catch(err => console.error('❌ Failed to create session doc:', err));
            }

            // since it's a new tournament, call transition from lobby to dealing
            transitionFromLobbyToDealing();

            // Then transition to COUNTDOWN
            setTableState(TABLE_STATES.COUNTDOWN);
            break;

        case TABLE_STATES.COUNTDOWN:
            console.log('⏱️ Starting countdown phase...');

            // For kitty variant, set up decision buttons early
            if (gameConfig.config.gameVariant === 'kitty' && typeof showDecisionButtons === 'function') {
                console.log('🎯 Calling showDecisionButtons from COUNTDOWN');
                showDecisionButtons();
            }

            if (window.isOwner) {
                transitionToCountdownPhase(handleTableStateChange);
            } else {
                displayCountdownOnly();
            }
            break;

        case TABLE_STATES.DEALING:
            // ✅ NEW: Show decision buttons immediately for kitty variant
            if (gameConfig.config.gameVariant === 'kitty' && typeof showDecisionButtons === 'function') {
                showDecisionButtons();
            }

            transitionToDealingPhase();

            setTimeout(() => {
                if (gameConfig.config.gameVariant === 'kitty') {
                    setTableState(TABLE_STATES.DECIDE_PLAYING);
                } else {
                    transitionToPlayingPhase();
                }
            }, 1000);
            break;

        case TABLE_STATES.HANDS_DEALT:
            console.log('✅ Cards dealt and synced - ready for retrieval');
            if (!window.isOwner) {
                await game.handleNonOwnerCardRetrieval();
            } else {
                // Owner shows its 13 cards now too, at the same moment as non-owners
                game.loadCurrentPlayerHand();
                updateDisplay(game);
            }
            // Owner continues to countdown automatically
            break;

        case TABLE_STATES.DECIDE_PLAYING:
            console.log('🎮 Decision phase - players can see 13 cards and decide');

            // Owner sets up listener to monitor decisions
            if (window.isOwner && typeof setupOwnerDecisionListener === 'function') {
                setupOwnerDecisionListener();
            }

            // Reload current player's hand to trigger 13-card slice
            if (window.game) {
                // Non-owners: the current player must be this device's own player
                if (!window.isOwner) {
                    const localPlayerIndex = window.game.playerManager.getPlayerNames().indexOf(window.uniquePlayerName);
                    if (localPlayerIndex >= 0) window.game.playerManager.currentPlayerIndex = localPlayerIndex;
                }
                window.game.loadCurrentPlayerHand();

                // AI recommendation button is only available in DECIDE_PLAYING
                if (typeof updateRecommendationButton === 'function') updateRecommendationButton();

                // Prompt for the decision unless the local player has already declared
                const statusDiv = document.getElementById('status');
                if (statusDiv && !window.game.surrenderDecisions?.has(window.uniquePlayerName)) {
                    const roundNum = window.game.currentRound;
                    const maxRounds = window.game.maxRounds;
                    statusDiv.innerHTML = `Round ${roundNum} of ${maxRounds}: choose PLAY or SURRENDER, then click DECLARE`;
                }
            }
            break;

        case TABLE_STATES.PLAYING:
            console.log('🎬 Moving to playing phase - showing all cards');

            window.topArrangements = [];
            window.topArrangementIndex = 0;
            document.getElementById('prevArrangement').style.display = 'none';
            document.getElementById('nextArrangement').style.display = 'none';
            document.getElementById('arrangementCounter').style.display = 'none';

            // Hide decision buttons, show arrangement buttons
            const decisionToggleWrap = document.getElementById('decisionToggleWrap');
            const submitDecisionBtn = document.getElementById('submitDecision');
            const autoBtn = document.getElementById('autoArrange');
            const rankBtn = document.getElementById('sortByRank');
            const suitBtn = document.getElementById('sortBySuit');
            const submitHandBtn = document.getElementById('submitHand');
            const detectAutoBtn = document.getElementById('detectAutomatics');
            const playAutoBtn = document.getElementById('playAutomatic');

            if (decisionToggleWrap) decisionToggleWrap.style.display = 'none';
            if (submitDecisionBtn) submitDecisionBtn.style.display = 'none';

            if (autoBtn) autoBtn.style.display = 'inline-block';
            if (rankBtn) rankBtn.style.display = 'inline-block';
            if (suitBtn) suitBtn.style.display = 'inline-block';
            if (submitHandBtn) submitHandBtn.style.display = 'inline-block';
            if (detectAutoBtn) detectAutoBtn.style.display = 'inline-block';
            if (playAutoBtn) playAutoBtn.style.display = 'inline-block';

            if (window.game?.multiDeviceMode && window.game.currentTableId) {
                // Load surrender decisions from Firebase
                const surrenderSnapshot = await firebase.database()
                    .ref(`tables/${window.game.currentTableId}/surrenderDecisions`)
                    .once('value');
                const surrenderDecisions = surrenderSnapshot.val() || {};

                window.game.surrenderDecisions = window.game.surrenderDecisions || new Map();
                Object.entries(surrenderDecisions).forEach(([playerKey, decision]) => {
                    const playerName = playerKey.replace(/_at_/g, '@').replace(/,/g, '.');
                    window.game.surrenderDecisions.set(playerName, decision);
                    console.log(`🔑 Loaded surrender decision: ${playerName} = ${decision}`);
                });

                // Check if LOCAL player surrendered
                const localDecision = window.game.surrenderDecisions.get(window.uniquePlayerName);

                if (localDecision === 'surrender') {
                    console.log(`🏳️ ${window.uniquePlayerName} surrendered - hiding cards`);
                    remoteDebugLogger('localPlayerSurrendered', { player: window.uniquePlayerName });
                    hideGameAreaForSurrenderedPlayer(); 
                } else {
                    console.log(`🎴 ${window.uniquePlayerName} playing - loading their hand`);
                    // Find local player's index and set as current player
                    const playerNames = window.game.playerManager.getPlayerNames();
                    const localIndex = playerNames.indexOf(window.uniquePlayerName);
                    console.log(`🧪 PLAYING localIndex=${localIndex} me=${window.uniquePlayerName} names=${JSON.stringify(playerNames)}`);
                    remoteDebugLogger('playingLocalIndex', { localIndex, me: window.uniquePlayerName, playerNames });

                    if (localIndex >= 0) {
                        window.game.playerManager.currentPlayerIndex = localIndex;
                        window.game.loadCurrentPlayerHand();
                    }
                }
                updateDisplay(window.game);

            } else {
                // Single-device mode
                if (window.game) {
                    window.game.loadCurrentPlayerHand();
                    updateDisplay(window.game);
                }
            }
            break;

        case TABLE_STATES.ALL_SUBMITTED:
//            console.log('🎮 All players submitted! Moving to scoring...');
            transitionToScoringPhase();
            break;

        case TABLE_STATES.SCORING:
            if (window.isOwner) {
                console.log('Proceeding to scoring...');
                await window.multiDeviceIntegration.proceedToScoring();
            } else {
                // Non-owners don't score: they show the owner's roundResults record
                showRoundResults();
            }
            break;

        case TABLE_STATES.ROUND_COMPLETE:

            if (!window.isOwner) {
                // The round is over either way: stop waiting for its results record
                stopWaitingForRoundResults();
                if (isScoringPopupOpen()) {
                    closeScoringPopup();
                } else {
                    // No popup this round (results never arrived, failed, or a duplicate round_complete): log it, but do not advance.
                    // A device that really is behind is moved forward at the next hands_dealt (roundResync).
                    console.log(`🧪 round_complete without popup at round=${window.game?.currentRound}`);
                    remoteDebugLogger('roundCompleteWithoutPopup', { round: window.game?.currentRound }, true);
                }
                const waitingEl = document.getElementById('waiting-for-table-owner');
                if (waitingEl) waitingEl.remove();
            } else {

                if (window.game?.currentRound >= window.game?.maxRounds) {
                    console.log('🏆 Tournament complete! Transitioning to TOURNAMENT_COMPLETE');
                    setTableState(TABLE_STATES.TOURNAMENT_COMPLETE);
                } else {
                    setTableState(TABLE_STATES.COUNTDOWN);
                }
            }
            break;

        case TABLE_STATES.TOURNAMENT_COMPLETE:
            game.showTournamentSummary();
            break;

        case TABLE_STATES.SESSION_RESUME:
            if (!window.isOwner) {
                // Take the owner's tournament number so every device counts tournaments the same way
                const resumeTournamentSnapshot = await firebase.database()
                    .ref(`tables/${window.multiDeviceIntegration.tableId}/sessionResumeTournamentNumber`).once('value');
                const sessionResumeTournamentNumber = resumeTournamentSnapshot.val();
                if (typeof sessionResumeTournamentNumber === 'number') {
                    remoteDebugLogger('sessionResumeTournamentSet',
                        { previous: window.game?.tournamentNumber ?? null, sessionResumeTournamentNumber }, true);
                    window.game.tournamentNumber = sessionResumeTournamentNumber;
                } else if (typeof invariantChecker === 'function') {
                    invariantChecker('sessionResumeTournamentNumber', 'a number', sessionResumeTournamentNumber,
                        { tournament: window.game?.tournamentNumber ?? null });
                }
            }
            game.showTournamentSummary(true);
            break;

        case TABLE_STATES.SESSION_ENDED:
            console.log('🔚 Session ended - returning all players to lobby');
            document.querySelectorAll('div[style*="position: fixed"]').forEach(modal => modal.remove());
            await leaveTable();
            break;

                default:
                    console.log('🎮 Unknown table state:', tableState);
            }
        }


async function transitionToCountdownPhase() {

    const config = window.gameConfig?.config;

    // Only transition UI on first round (coming from NEW_TOURNAMENT)
    // For subsequent rounds, we're already in the game interface
    if (window.game?.currentRound === 0 || !window.game?.currentRound) {
        transitionFromLobbyToDealing();
    }

    const countdownTime = config.countdownTime || 0;
    if (countdownTime > 0) {
        showCountdownModal(countdownTime);

        for (let i = countdownTime; i > 0; i--) {
            updateCountdownNumber(i);
            await new Promise(resolve => setTimeout(resolve, 1000));
        }

        hideCountdownModal();
    }

    await waitForHandsDealt();
    setTableState(TABLE_STATES.DEALING);
}

/**
 * Owner: wait until this round's hands are dealt (hands_dealt written) before moving on to DEALING.
 * Detect-only: logs how long it waited, flags a long wait, but never skips the wait.
 */
async function waitForHandsDealt() {
    const expectedRoundKey = `${window.game?.tournamentNumber}-${window.game?.currentRound}`;
    const waitStartMs = Date.now();
    let longWaitFlagged = false;

    while (window.game?.handsDealtRoundKey !== expectedRoundKey) {
        if (!longWaitFlagged && Date.now() - waitStartMs > 15000) {
            longWaitFlagged = true;
            if (typeof invariantChecker === 'function') {
                invariantChecker('handsDealtBeforeDealing', expectedRoundKey, window.game?.handsDealtRoundKey ?? null,
                    { waitedMs: Date.now() - waitStartMs });
            }
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }

    const waitedMs = Date.now() - waitStartMs;
    if (waitedMs > 0) {
        remoteDebugLogger('dealingWaitedForHands', { roundKey: expectedRoundKey, waitedMs }, waitedMs > 1000);
    }
}

async function displayCountdownOnly() {
    console.log('🔍 displayCountdownOnly CALLED (non-owner)');  // ADD THIS
    const config = window.gameConfig?.config;
    const countdownTime = config.countdownTime || 0;
    console.log('🔍 countDownTime:', countdownTime);  // ADD THIS

    if (countdownTime > 0) {
        showCountdownModal(countdownTime);

        for (let i = countdownTime; i > 0; i--) {
            updateCountdownNumber(i);
            await new Promise(resolve => setTimeout(resolve, 1000));
        }

        hideCountdownModal();
    }
}

function transitionFromLobbyToDealing() {
//    console.log('🎮 Transitioning from lobby to dealing phase...');

    // Hide lobby UI
    const lobbyView = document.getElementById('lobbyView') ||
                     document.querySelector('.lobby-container') ||
                     document.querySelector('.table-selection');

    if (lobbyView) {
        lobbyView.style.display = 'none';
        console.log('✅ Lobby view hidden');
    }

    // Show game UI
    const gameView = document.getElementById('gameView') ||
                     document.querySelector('.game-area') ||
                     document.getElementById('gameArea');

    if (gameView) {
        gameView.style.display = 'block';
//        console.log('✅ Game view shown');
    }

    // Update status
    const statusElement = document.getElementById('status');
    if (statusElement) {
        statusElement.textContent = 'Game started! Cards are being dealt...';
    }

    // Trigger the game start for this device
    if (typeof launchGameInterface === 'function') {
//        console.log('🚀 Launching game interface...');
        launchGameInterface();
    }

//    console.log('✅ Transition complete - Player should see game interface');
}

function transitionToDealingPhase() {
//    console.log('🎮 Transitioning to dealing phase...');
}

function transitionToPlayingPhase() {
//    console.log('=== ENTERING transitionToPlayingPhase ===');
//    console.log('🎮 Transitioning to playing phase...');
//
//    console.log('🎮 Transitioning to playing phase...');
//    console.log('🎮 About to call setTableState(PLAYING)');
//
//    console.log('Owner check:', window.isOwner);
    if (window.multiDeviceIntegration && window.isOwner) {
//       console.log('Owner confirmed - setting state to PLAYING');
       setTableState(TABLE_STATES.PLAYING);
    } else {
       console.log('In transitionToPlayingPhase this instance is Not the owner');
    }
    // Enable game controls, show "arrange your cards" message
}

function transitionToScoringPhase() {
//    console.log('🎮 Transitioning to scoring phase...');

    // ADD THIS - Set state to SCORING:
    if (window.multiDeviceIntegration && window.multiDeviceIntegration.isOwner) {
        setTableState(TABLE_STATES.SCORING);
    }
}

/**
 * Owner's single write path for tableState: writes the state and a stateStamp in one atomic update,
 * so every device can check its round, tournament and state order against the owner's.
 * seq is a server-side counter, so it keeps counting up across owner changes.
 * @param {string|number} tableId - Table id
 * @param {string} newState - New table state
 * @param {Object} extraTableFields - Other fields of tables/{id} to write in the same atomic update
 */
async function writeTableStateWithStamp(tableId, newState, extraTableFields = {}) {
    if (typeof checkOwnerStateWrite === 'function') checkOwnerStateWrite(newState);
    const stampedUpdate = {
        ...extraTableFields,
        tableState: newState,
        'stateStamp/state': newState,
        'stateStamp/round': window.game?.currentRound ?? null,
        'stateStamp/tournament': window.game?.tournamentNumber ?? null,
        'stateStamp/owner': window.uniquePlayerName ?? null,
        'stateStamp/writtenAt': firebase.database.ServerValue.TIMESTAMP,
        'stateStamp/seq': firebase.database.ServerValue.increment(1)
    };
    await firebase.database().ref(`tables/${tableId}`).update(stampedUpdate);
}

// Owner: the one round_complete request allowed for the current round (key = tournament-round)
let roundCompleteRequest = { roundKey: null, writePromise: null };

/**
 * Owner: complete the current round exactly once, however many times or from however many paths it is requested
 * (Continue, the popup's X, Force Next Round). A repeat request for the same round writes nothing: it waits for
 * the first request's write instead, so the caller's next steps still run after the state is written.
 * The round key is taken at request time, before any await, so a double click cannot see the next round.
 * @param {string} requestSource - Which button or path asked, for the debug log
 * @returns {Promise<boolean>} true if this call wrote round_complete, false if it joined an earlier request
 */
async function requestRoundComplete(requestSource) {
    const roundKey = `${window.game?.tournamentNumber}-${window.game?.currentRound}`;

    if (roundCompleteRequest.roundKey === roundKey) {
        console.log(`🧪 round_complete already requested for ${roundKey}; ignoring repeat from ${requestSource}`);
        remoteDebugLogger('roundCompleteRepeatIgnored', { requestSource, roundKey }, true);
        await roundCompleteRequest.writePromise;
        return false;
    }

    remoteDebugLogger('roundCompleteRequested', { requestSource, roundKey }, true);
    roundCompleteRequest = { roundKey, writePromise: setTableState(TABLE_STATES.ROUND_COMPLETE) };
    await roundCompleteRequest.writePromise;
    return true;
}

/**
 * Owner: has round_complete already been requested for the current round?
 * @returns {boolean}
 */
function isRoundCompleteRequested() {
    return roundCompleteRequest.roundKey === `${window.game?.tournamentNumber}-${window.game?.currentRound}`;
}

// v2 of setTableState which adds a delay
async function setTableState(newState, delayMs = 1000, extraTableFields = {}) {
    if (!window.multiDeviceIntegration || !window.isOwner) {
        console.log('❌ Only owner can change table state');
        return;
    }

    const tableId = window.multiDeviceIntegration.tableId;

    console.log('👑 Setting table state (1 second delay)to:', newState, 'for table:', tableId);

    // Delay before writing to Realtime DB
    await new Promise(resolve => setTimeout(resolve, delayMs));

    try {
        await writeTableStateWithStamp(tableId, newState, extraTableFields);
        console.log('✅ State set successfully after delay');
        console.log(`🧪 WROTE tableState=${newState} @${Date.now()}`);
        remoteDebugLogger('wroteTableState', { newState });
    } catch (error) {
        console.log('❌ Error setting state:', error);
    }
}
``

// Add this function to lobby.js
async function setupLobbyStateListener(tableId) {
    firebase.database().ref(`tables/${tableId}/state/LOBBY_STATE`).on('value', (snapshot) => {
        const lobbyState = snapshot.val();
//        console.log('🏛️ Lobby state changed:', lobbyState);

        if (lobbyState === 'ready') {
            // Trigger button update for all players
            const playersSnapshot = firebase.database().ref(`tables/${tableId}/players`).once('value');
            playersSnapshot.then(snapshot => {
                const players = snapshot.val() || {};
                const playersArray = Object.values(players);
                updateStartGameButton(playersArray.length, playersArray);
            });
        }
    });
}

// Listen for status message updates from owner
function listenForStatusUpdates(tableId) {
    console.log(`🎧 Setting up status message listener for table ${tableId}`);

    firebase.database()
        .ref(`tables/${tableId}/statusMessage`)
        .on('value', (snapshot) => {
            const message = snapshot.val();
            if (message) {
                console.log('📨 Status message received:', message);

                // Save only the submissions waiting list so validateHands() can append validity text below it
                if (window.game) {
                    window.game.lastOwnerStatusMessage =
                        message.includes('Waiting for submissions:') ? message : '';
                }

                const statusDiv = document.getElementById('status');
                if (statusDiv) {
                    statusDiv.innerHTML = message;
                    console.log('✅ Updated status div');
                }
            }
        });
}
