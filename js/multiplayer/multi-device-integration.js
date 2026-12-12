// js/multiplayer/multi-device-integration.js
// Clean integration that enhances existing single-device system

// Enhanced MultiDeviceIntegration with Table Management
class MultiDeviceIntegration {
    constructor(tableId = null, tableManager = null) {

//        console.log('🔧 MultiDeviceIntegration constructor called');
//        console.log('  tableId:', tableId);
//        console.log('  tableManager:', tableManager);

        this.currentTableId = tableId;
        this.tableId = tableId
        this.tableManager = tableManager;

        this.tableState = null;  // Will be updated by Firebase listener
        this.currentTableStateRef = null;  // Firebase reference for cleanup

        this.isMultiDevice = window.gameConfig?.config?.gameDeviceMode === 'multi-device';

        this.playersData = new Map(); // Track all players
        this.submissionTracker = new Map(); // Track who submitted
        this.reconnectionTimers = new Map(); // 60-second timers
        this.tableStateListener = null; // Firebase listener

        // ADD OWNER DETECTION:
        this.isOwner = window.isOwner;

    }

    // state listener
    setupTableStateListener(tableId, callback) {

        // Reference to the table's state
        const tableStateRef = firebase.database().ref(`tables/${tableId}/tableState`);

        // Listen for changes
        this.tableStateListener = tableStateRef.on('value', (snapshot) => {
            const tableState = snapshot.val();
            console.log(`🧪 RECV tableState=${tableState} round=${window.game?.currentRound} @${Date.now()}`);
            remoteDebugLogger('recvTableState', { tableState, round: window.game?.currentRound }, tableState === 'scoring' || tableState === 'round_complete');
//            console.log('🔥 Table state updated:', tableState);

            // Invariant checks: capture this device's round and tournament before the state is handled
            if (typeof tableStateChecks === 'function') {
                tableStateChecks(tableState, { round: window.game?.currentRound, tournament: window.game?.tournamentNumber }, tableId);
            }

            // Store the current state value
            this.tableState = tableState;  // Add this line

            if (tableState) {
                callback(tableState);
            }

        });

        // Store reference to remove listener later
        this.currentTableStateRef = tableStateRef;

        // Setup player count listener
        const playerCountRef = firebase.database().ref(`tables/${tableId}/state/${TABLE_STATES.NUM_HUMAN_PLAYERS}`);
        this.playerCountListener = playerCountRef.on('value', (snapshot) => {
            const playerCount = snapshot.val() || 0;
            this.updateStartGameButton(playerCount);
        });

        // Store ref for cleanup
        this.playerCountRef = playerCountRef;


    }

    // list listener
    setupPlayerListListener(tableId, callback) {
//        console.log('🔥 Setting up player list listener for table:', tableId);

        // Reference to the table's players
        const playersRef = firebase.database().ref(`tables/${tableId}/players`);

        // Listen for changes
        this.playerListListener = playersRef.on('value', (snapshot) => {
            const playersData = snapshot.val() || {};
            const playersArray = Object.values(playersData);

//            console.log('🔥 Player list updated:', playersArray);
            callback(playersArray);
        });

        // Store reference to remove listener later
        this.playersRef = playersRef;
    }

    // Add this method to your MultiDeviceIntegration class
    async addPlayerToTable(tableId, playerInfo) {
        try {
//            console.log('🔥 Adding player to Firebase table:', tableId, playerInfo);

            // Reference to the table's players collection (v8 compatible syntax)
            const tableRef = firebase.database().ref(`tables/${tableId}/players`);

            // Add player to Firebase
            await tableRef.child(playerInfo.id).set({
                id: playerInfo.id,
                name: playerInfo.name,
                joinedAt: playerInfo.joinedAt,
                ready: playerInfo.ready,
                connected: true,
                isOwner: window.isOwner
            });

            // Track locally
            this.playersData.set(playerInfo.id, playerInfo);

//            console.log('✅ Player added successfully');
            return playerInfo.id;

        } catch (error) {
            console.error('❌ Error adding player to table:', error);
            throw error;
        }
    }

    // NEW: Real-time submission tracking
    async onPlayerSubmitted(userId) {
        // Update submission status
        await this.tableManager.tablesRef.doc(this.currentTableId).update({
            [`submissions.${userId}`]: true,
            'lastActivity': Date.now()
        });

        // Check if all players submitted
        if (await this.isTableOwner()) {
            await this.checkAllPlayersSubmitted();
        } else {
            console.log('Not owner - skipping submission check');
        }
    }

    // Initialize multi-device mode with table
    async initialize(tableManager) {
        this.tableManager = tableManager;
        this.currentTableId = tableManager.currentTable;
        this.currentUserId = tableManager.currentUser.id;
        this.isMultiDevice = true;

        console.log('🌐 Multi-device integration initialized');
        this.setupMultiDeviceEnhancements();
    }

    // Check if all players have submitted their arrangements
    async checkAllPlayersSubmitted() {
//            console.log('=== ENTERING checkAllPlayersSubmitted ===');

//        console.log('👑 Owner checking if all players have submitted...');
//
//        // Debug: Check what data we're working with
        const playersSnapshot = await firebase.database().ref(`tables/${this.tableId}/players`).once('value');
        const players = playersSnapshot.val() || {};
        const totalPlayers = Object.keys(players).length;

        // Alternative check - look at Firestore arrangements
        const arrangementsSnapshot = await firebase.firestore()
            .collection('tables')
            .doc(this.tableId.toString())
            .get({ source: 'server' });  // ← ADD THIS to force read from server

        const arrangementsData = arrangementsSnapshot.data()?.currentGame?.arrangements;

//        console.log('🔍 DEBUG - Full arrangements snapshot:', arrangementsSnapshot);
//        console.log('🔍 DEBUG - Firestore arrangements:', arrangementsData);
        this.isOwner = window.isOwner; // this is redundant but just to be sure

        // COUNT ARRANGEMENTS, NOT SUBMISSIONS:
        const arrangements = arrangementsData || {};
        const submittedCount = Object.keys(arrangements).length;

        // Broadcast submission progress
        if (this.isOwner && submittedCount < totalPlayers) {
            const allEmails = window.game.players.map(p => p.name);
            const submittedEmails = Object.keys(arrangements);
            const waitingNames = allEmails.filter(email => !submittedEmails.includes(email));

            const message = `Round ${window.game.currentRound} of ${window.game.maxRounds}<br>` +
                `Waiting for submissions: ${submittedCount}/${totalPlayers} players submitted<br>` +
                `Still waiting: ${waitingNames.map(getCompactName).join(', ')}`;

            firebase.database()
                .ref(`tables/${this.tableId}/statusMessage`)
                .set(message);
        }

        if (submittedCount >= totalPlayers && this.tableState !== 'all_submitted' && this.isOwner) {
//            console.log('🎉 All players have submitted! Transitioning...');
            await this.transitionToAllSubmitted();
        } else if (this.tableState === 'all_submitted' && this.isOwner) {
//            console.log(`⏳ Waiting for more submissions (${submittedCount}/${totalPlayers})`);
        } else {
//        console.log ("log from checkAllPlayerSubmitted - if there are enough players and I am owner, you should not see this")
        }
    }

    // Transition to ALL_SUBMITTED state
    async transitionToAllSubmitted() {

//        console.log('=== ENTERING transitionToAllSubmitted ===');

        try {
            // Update table state in Realtime Database
//            console.log('About to write to Firebase, tableId:', this.currentTableId);
            await writeTableStateWithStamp(this.currentTableId, 'all_submitted');
            remoteDebugLogger('wroteTableState', { newState: 'all_submitted' });
//            console.log('Firebase write completed successfully');

            // Show "All players submitted" message
            this.showAllSubmittedMessage();

            // Start scoring process (with slight delay for UI feedback)
            setTimeout(() => {
                this.proceedToScoring();
            }, 2000);

        } catch (error) {
            console.error('❌ Error transitioning to ALL_SUBMITTED:', error);
        }
    }

    // Update UI to show submission status
    updateSubmissionStatus(submittedCount, totalPlayers) {
        const statusElement = document.getElementById('status');
        if (statusElement) {
            statusElement.innerHTML = `⏳ Waiting for players to submit (${submittedCount}/${totalPlayers} submitted)`;
            statusElement.style.color = '#ffd700';
        }

        // Disable submit button after submission
        const submitBtn = document.getElementById('submitHand');
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'PLAY HAND ✓';
            submitBtn.style.backgroundColor = '#28a745';
        }
    }

    // Show "All players submitted" message
    showAllSubmittedMessage() {
        const statusElement = document.getElementById('status');
        if (statusElement) {
            statusElement.innerHTML = '🎉 All players submitted! Starting scoring...';
            statusElement.style.color = '#4ecdc4';
        }
    }

    // Proceed to scoring phase
    async proceedToScoring() {
        const scoringRound = window.game.currentRound;

        if (this.lastScoringRound === scoringRound) {
            console.log(`Already processed scoring for round ${scoringRound}`);
            return;
        }

        const previousScoringRound = this.lastScoringRound;
        this.lastScoringRound = scoringRound;
        console.log(`🧪 proceedToScoring start round=${scoringRound} @${Date.now()}`);
        remoteDebugLogger('proceedToScoringStart', { scoringRound });

        // On failure, give the round back so a later SCORING event or retry can score it
        const releaseScoringGuard = (error, failedStep) => {
            console.error(`🧪 proceedToScoring FAILED at ${failedStep} round=${scoringRound} @${Date.now()}`, error);
            remoteDebugLogger('proceedToScoringFailed', { failedStep, scoringRound, error: String(error?.stack || error).slice(0, 300) }, true);
            // Not on the owner: it calls proceedToScoring twice (SCORING handler + 2s timer) and distributeChips is not idempotent, so a reset could pay chips twice
            if (!window.isOwner && this.lastScoringRound === scoringRound) {
                this.lastScoringRound = previousScoringRound;
            }
        };

        let missingKeys = [];
        try {
            // Owner: up to 3 server reads, 1 s apart, until every player still in the round has an arrangement.
            // Non-owners: one read, as before (logged for comparison only)
            const maxAttempts = window.isOwner ? 3 : 1;
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                if (attempt > 1) {
                    await new Promise(resolve => setTimeout(resolve, 1000));
                }
                await this.RetrieveAllArrangementsFromFirebase();
                const expectedKeys = await this.getExpectedArrangementKeys();
                const loadedKeys = [...window.game.submittedHands.keys()];
                missingKeys = expectedKeys.filter(playerName => !window.game.submittedHands.has(playerName));
                console.log(`🧪 proceedToScoring attempt ${attempt} loaded=${loadedKeys.length} missing=${JSON.stringify(missingKeys)} @${Date.now()}`);
                remoteDebugLogger('proceedToScoringArrangementsLoaded',
                    { scoringRound, attempt, arrangementCount: loadedKeys.length, expectedKeys, loadedKeys, missingKeys },
                    missingKeys.length > 0);
                if (missingKeys.length === 0) break;
            }
        } catch (error) {
            releaseScoringGuard(error, 'RetrieveAllArrangementsFromFirebase');
            return;
        }

        if (window.isOwner && missingKeys.length > 0) {
            // Nothing scored or paid yet, so giving the round back is safe
            this.lastScoringRound = previousScoringRound;
            this.scoringBlockedRound = scoringRound;
            remoteDebugLogger('ownerScoringBlocked', { scoringRound, missingKeys }, true);
            firebase.database().ref(`tables/${this.tableId}/statusMessage`).set(
                `Round ${scoringRound}: scoring paused, waiting for the arrangement from ` +
                `${missingKeys.map(getCompactName).join(', ')}. Retrying...`);

            clearTimeout(this.scoringRetryTimer);
            this.scoringRetryTimer = setTimeout(() => {
                if (this.tableState === TABLE_STATES.SCORING) {
                    this.proceedToScoring();
                }
            }, 5000);
            return;
        }

        // Owner was blocked earlier this round and is now scoring: clear the "scoring paused" message
        if (window.isOwner && this.scoringBlockedRound === scoringRound) {
            this.scoringBlockedRound = null;
            remoteDebugLogger('ownerScoringUnblocked', { scoringRound });
            firebase.database().ref(`tables/${this.tableId}/statusMessage`).remove();
        }

        if (window.game && window.game.calculateScores) {
            // Not awaited: calculateScores stays pending while the popup waits for Continue, which is normal;
            // only a rejection (thrown before the popup shows) is a failure
            window.game.calculateScores()
                .catch((error) => releaseScoringGuard(error, 'calculateScores'));
        }
    }

    // Players who must have an arrangement this round: everyone not surrendered in THIS round's
    // RTDB decisions (the local surrenderDecisions map is never cleared, so it can hold stale entries)
    async getExpectedArrangementKeys() {
        const decisionsSnapshot = await firebase.database()
            .ref(`tables/${this.tableId}/surrenderDecisions`)
            .once('value');
        const roundDecisions = decisionsSnapshot.val() || {};
        const surrenderedNames = Object.entries(roundDecisions)
            .filter(([, decision]) => decision === 'surrender')
            .map(([playerKey]) => playerKey.replace(/_at_/g, '@').replace(/,/g, '.'));

        return window.game.playerManager.getPlayerNames()
            .filter(playerName => !surrenderedNames.includes(playerName));
    }

    // Enhanced submit button with submission coordination
    enhanceSubmitButton() {
        const submitBtn = document.getElementById('submitHand');
        if (!submitBtn) return;

        // Store handler as property so we can remove it later
        this.enhancedSubmitHandler = async (e) => {
            e.stopImmediatePropagation();

            const playerName = window.uniquePlayerName;

            const playerData = window.game.playerHands.get(window.game.players[0].name);
            if (playerData) {
                window.game.playerHands.set(playerName, {
                    back: [...playerData.back],
                    middle: [...playerData.middle],
                    front: [...playerData.front],
                    cards: [...playerData.cards],
                    originalCards: [...playerData.originalCards]
                });
            }

            try {
                await this.storePlayerArrangementToFirebase(playerName);

                // 🆕 ADD THIS LINE
                window.game.disableAllGameButtons();

                const submitBtn = document.getElementById('submitHand');
                if (submitBtn) {
                    submitBtn.disabled = true;
                    submitBtn.textContent = 'Submitted ✓';
                }

                if (await this.isTableOwner()) {
                    await this.checkAllPlayersSubmitted();
                } else {
                    console.log('Not owner - skipping submission check');
                }
            } catch (error) {
                console.error('❌ Error in enhanced submit:', error);
            }
        };

        // Add the stored handler
        submitBtn.addEventListener('click', this.enhancedSubmitHandler, true);
    }

    // enhanceContinueButton changes tableState to round_complete, then only owner can click continue to progress
    enhanceContinueButton() {

        console.log('🔍 enhanceContinueButton - isOwner:', window.isOwner);

        const continueButton = document.querySelector('#scoringPopup .btn.btn-primary');
        const closeButton = document.querySelector('#scoringPopup .close-popup');
        const ownerOverrideBtn = document.getElementById('ownerOverrideBtn');

        // Show override button for owner
        if (ownerOverrideBtn && window.isOwner) {
            ownerOverrideBtn.style.display = 'inline-block';
        }


        if (!continueButton && !closeButton) {
            console.warn('No continue/close buttons found in scoring popup');
            return;
        }

        const buttons = [continueButton, closeButton].filter(Boolean);

        if (window.isOwner) {
            // Owner: Add Firebase update before existing logic
            buttons.forEach(button => {

                // Reset any previous non-owner styling
                button.disabled = false;
                button.textContent = 'Continue';
                button.style.opacity = '';
                button.style.cursor = '';
                button.style.pointerEvents = '';
                button.title = '';

                const originalOnClick = button.onclick;

                const requestSource = button === closeButton ? 'closeX' : 'continue';

                button.onclick = async () => {
                    // Update Firebase state first (once per round, however many clicks)
                    await requestRoundComplete(requestSource);

                    // Then proceed with original logic
                    if (originalOnClick) {
                        originalOnClick.call(button);
                    } else {
                        closeScoringPopup();
                    }
                };
            });
        } else {
            console.log('🔍 Non-owner path - disabling button')
            // Non-owner: Show waiting state
            buttons.forEach(button => {
                button.disabled = true;
                button.textContent = 'Waiting for Owner';
                button.title = "Waiting for table owner...";
                button.style.opacity = '0.5';
                button.style.cursor = 'not-allowed';
                button.style.pointerEvents = 'none';  // Prevent all click events
                button.onclick = null;  // Remove the click handler
            });

            // Add waiting message
            const waitingMsg = document.createElement('div');
            waitingMsg.id = 'waiting-for-table-owner';
            waitingMsg.innerHTML = '<p style="text-align: center; color: #666; font-style: italic;">Waiting for table owner to continue...</p>';
            document.getElementById('scoringPopup').appendChild(waitingMsg);

            // State change handling is done in handleTableStateChange()
        }
    }

    // Set up listener for submission state changes (call this during initialization)
    async setupSubmissionListener() {
        if (!this.isMultiDevice) return;
        const tableRef = this.tableManager.tablesRef.doc(this.currentTableId.toString());

        this.submissionListener = tableRef.onSnapshot(async (doc) => {

            // 🔧 SYNC isOwner from window (source of truth)
            this.isOwner = window.isOwner;

            if (this.isOwner) {
                const stateSnapshot = await firebase.database().ref(`tables/${this.tableId}/tableState`).once('value');
                const currentState = stateSnapshot.val(); // Should return "dealing" or "playing"

//                console.log('📡 Current TABLE_STATE:', currentState);

                if (this.tableState === TABLE_STATES.PLAYING) {
//                    console.log('📡 Owner checking submissions (PLAYING state)');
                    this.checkAllPlayersSubmitted();
                } else {
                }

            }
        });
    }

    // Clean up listeners (call this when leaving the game)
    cleanupSubmissionListener() {
        if (this.submissionListener) {
            this.submissionListener();
            this.submissionListener = null;
//            console.log('🧹 Cleaned up submission listener');
        }
    }

    // Add multi-device enhancements to existing UI
    async setupMultiDeviceEnhancements() {
//        console.log('🌐 Setting up multi-device enhancements');

        // this.enhanceNewGameButton();
        this.enhanceSubmitButton();

        this.addMultiDeviceStatus();

        // Submission coordination
        this.setupSubmissionListener();

//        console.log('✅ Multi-device enhancements setup complete');
        return Promise.resolve();
    }

    // Enhance new game button to sync to Firebase
    enhanceNewGameButton() {
        const newGameBtn = document.getElementById('newGame');
        if (!newGameBtn) return;

        // Store original handler
        const originalNewGame = newGameBtn.onclick;

        console.log('🎮 Configured for multi-device game');

        // Replace with enhanced version
        newGameBtn.onclick = async () => {
            try {
                // ✅ NEW: Owner-only check
                if (!await this.isTableOwner()) {
                    console.log('❌ Only table owner can start the game');
                    alert('Only the table owner can start the game');
                    return;
                }

                console.log('🎮 Owner starting multi-device game');

                // ✅ NEW: Owner sets state for ALL players
                await firebase.database().ref(`tables/${this.tableId}/state/tableState`).set(TABLE_STATES.DEALING);

                // Use existing startNewGame() - works perfectly as-is
                if (originalNewGame) {
                    originalNewGame();
                } else {
                    window.game.startNewGame();
                }

                // Add: sync dealt hands to Firebase for cloud storage
                await this.storeAllHandsToFirebase();
                console.log('✅ Owner: Game started and all hands synced to Firebase');

                // All players retrieve hands from Firebase
                await this.retrieveAllHandsFromFirebase();
                console.log('🔍 After Firebase retrieval - playerHands size:', window.game.playerHands.size);

            } catch (error) {
                console.error('❌ Error starting multi-device game:', error);
                alert('Error starting cloud game. Please try again.');
            }
        };
    }

    // Add this helper method to check ownership
    async isTableOwner() {
//        console.log('🔍 isTableOwner START');
        try {
            const ownerSnapshot = await firebase.database().ref(`tables/${this.currentTableId}/state/TABLE_OWNER`).once('value');
            const tableOwner = ownerSnapshot.val();

            const myUniquePlayerName = window.uniquePlayerName;

            return tableOwner === myUniquePlayerName;
        } catch (error) {
            console.error('❌ Error in isTableOwner:', error);
            return false;
        }
    }

    // Sync all dealt hands to Firebase for cloud storage
    async storeAllHandsToFirebase() {

        if (!this.isMultiDevice || !window.game.playerHands) return;

        console.log('☁️ Syncing dealt hands to Firebase...');

        const handsData = {};

        // Convert all player hands to Firebase format
        window.game.playerHands.forEach((hand, playerName) => {
            handsData[playerName] = {
                cards: hand.originalCards, // Use original dealt cards
                timestamp: Date.now()
            };
        });

        // Unique id for this deal; owner also publishes it to RTDB so non-owners can reject stale docs
        const dealId = `${window.game.tournamentNumber}-${window.game.currentRound}-${Date.now()}`;

        // ✅ Correct - actual object
        await this.tableManager.tablesRef.doc(this.currentTableId.toString()).set({
            'currentGame': {
                'dealtHands': handsData,
                'round': window.game.currentRound,
                'status': 'cardsDealt',
                'dealId': dealId
            }
        }, { merge: true }); // merge: true will update existing or create new

        // Backup copy in RTDB for non-owners whose Firestore read fails (player names contain '.', so stored as JSON)
        try {
            await firebase.database().ref(`tables/${this.tableId}/dealtHands`).set({
                dealId,
                round: window.game.currentRound,
                handsJson: JSON.stringify(handsData)
            });
        } catch (error) {
            console.error('❌ Error writing RTDB copy of dealt hands:', error);
            remoteDebugLogger('handsRtdbCopyFailed', { dealId, message: String(error?.message ?? error).slice(0, 200) }, true);
        }
        this.lastDealId = dealId;

        console.log(`✅ Synced ${Object.keys(handsData).length} hands to Firebase`);
    }

    async retrieveAllHandsFromFirebase() {
        if (!this.isMultiDevice || !this.currentTableId) return;

        console.log('☁️ Retrieving all dealt hands from Firebase...');

        // Owner publishes the current dealId to RTDB before hands_dealt; the Firestore doc must match it
        // (the owner uses its own lastDealId, since it may call this before publishing)
        let expectedDealId = null;
        if (window.isOwner) {
            expectedDealId = this.lastDealId ?? null;
        } else {
            try {
                const dealIdSnapshot = await firebase.database().ref(`tables/${this.tableId}/dealId`).once('value');
                expectedDealId = dealIdSnapshot.val();
            } catch (error) {
                console.error('❌ Error reading expected dealId from RTDB:', error);
            }
        }
        if (!expectedDealId) {
            remoteDebugLogger('dealIdMissing', { round: window.game.currentRound }, true);
        }

        // Server reads 1 s apart until this deal's doc (with this device's own hand) is there:
        // up to 10 with a dealId; without one (old owner code) up to 3, rejecting any doc behind the local round
        const myPlayerName = window.uniquePlayerName;
        const maxFetchAttempts = expectedDealId ? 10 : 3;
        const rtdbFallbackAfterAttempts = 3;
        let fetchedCurrentGame = null;
        let lastFetchErrorCode = null;
        for (let attempt = 1; attempt <= maxFetchAttempts; attempt++) {
            let fetchedDealId = null;
            let fetchErrorCode = null;
            let fetchErrorMessage = null;
            try {
                // ✅ Correct - string "6"
                const fetchedTableDoc = await this.tableManager.tablesRef.doc(this.currentTableId.toString()).get({ source: 'server' });
                const fetchedGame = fetchedTableDoc.data()?.currentGame;
                fetchedDealId = fetchedGame?.dealId ?? null;
                const hasMyHand = !!fetchedGame?.dealtHands?.[myPlayerName];
                const isCurrentDeal = expectedDealId
                    ? fetchedDealId === expectedDealId
                    : !(!window.isOwner && typeof fetchedGame?.round === 'number' && fetchedGame.round < window.game.currentRound);
                if (hasMyHand && isCurrentDeal) {
                    fetchedCurrentGame = fetchedGame;
                    break;
                }
                console.error(`❌ No current dealt hand for ${myPlayerName} in Firebase (attempt ${attempt}, expected ${expectedDealId}, got ${fetchedDealId})`);
            } catch (error) {
                fetchErrorCode = error?.code ?? null;
                fetchErrorMessage = String(error?.message ?? error).slice(0, 200);
                lastFetchErrorCode = fetchErrorCode;
                console.error(`❌ Error retrieving hands from Firebase (attempt ${attempt}):`, error);
            }
            // Fallback: after 3 failed Firestore reads, use the owner's RTDB copy of this deal
            if (expectedDealId && attempt >= rtdbFallbackAfterAttempts) {
                fetchedCurrentGame = await this.readDealtHandsFromRtdb(expectedDealId, myPlayerName);
                remoteDebugLogger('handsFromRtdbFallback', {
                    attempt, expectedDealId, found: !!fetchedCurrentGame, lastFetchErrorCode
                }, true);
                if (fetchedCurrentGame) break;
            }
            if (attempt < maxFetchAttempts) {
                remoteDebugLogger('handsFetchRetry', {
                    attempt, expectedDealId, fetchedDealId,
                    fetchErrorCode, fetchErrorMessage,
                    navigatorOnLine: navigator.onLine,
                    visibilityState: document.visibilityState,
                    secondsSincePageLoad: Math.round(performance.now() / 1000)
                }, true);
                await new Promise(resolve => setTimeout(resolve, 1000));
            }
        }

        if (!fetchedCurrentGame) {
            console.error('❌ No dealt hands found in Firebase');
            remoteDebugLogger('handsFetchFailed', { round: window.game.currentRound }, true);

            // Never leave a previous round's hand on screen or playable
            window.game.playerHands.clear();
            clearAllHandAreas();
            const statusDiv = document.getElementById('status');
            if (statusDiv) {
                statusDiv.innerHTML = "Couldn't load your hand for this round — please leave and resume the table.";
            }
        } else {
            // Non-owners: the owner's round (stored with the dealt hands) can only move the local round forward
            const tableRound = fetchedCurrentGame.round;
            if (!window.isOwner && typeof tableRound === 'number' && tableRound > window.game.currentRound) {
                console.log(`🧪 roundResync at hands_dealt: local=${window.game.currentRound} table=${tableRound}`);
                remoteDebugLogger('roundResync', { source: 'handsDealt', localRound: window.game.currentRound, ownerRound: tableRound }, true);
                window.game.currentRound = tableRound;
            } else if (!window.isOwner && typeof tableRound === 'number' && tableRound < window.game.currentRound) {
                console.log(`🧪 roundBehindLocal at hands_dealt: local=${window.game.currentRound} table=${tableRound}`);
                remoteDebugLogger('roundBehindLocal', { localRound: window.game.currentRound, ownerRound: tableRound, dealId: expectedDealId }, true);
            }

            try {
                const dealtHands = fetchedCurrentGame.dealtHands;

                // Clear current hands and repopulate from Firebase
                window.game.playerHands.clear();

                Object.entries(dealtHands).forEach(([playerName, handData]) => {
                    window.game.playerHands.set(playerName, {
                        cards: handData.cards,
                        originalCards: handData.cards.map(card => ({...card})),
                        back: [],
                        middle: [],
                        front: []
                    });
                });

                console.log(`✅ Retrieved ${Object.keys(dealtHands).length} hands from Firebase`);
            } catch (error) {
                console.error('❌ Error retrieving hands from Firebase:', error);
            }
        }

    console.log('🔍 After Firebase retrieval - playerHands size:', window.game.playerHands.size);
    window.game.playerHands.forEach((hand, playerName) => {
        console.log(`🔍 ${playerName} has ${hand.cards.length} cards from Firebase`);
    });

    }

    // Owner's RTDB copy of the dealt hands; null unless it is this deal and includes my hand
    async readDealtHandsFromRtdb(expectedDealId, myPlayerName) {
        try {
            const dealtHandsSnapshot = await firebase.database().ref(`tables/${this.tableId}/dealtHands`).once('value');
            const rtdbDealtHands = dealtHandsSnapshot.val();
            if (!rtdbDealtHands || rtdbDealtHands.dealId !== expectedDealId) return null;
            const dealtHands = JSON.parse(rtdbDealtHands.handsJson);
            if (!dealtHands?.[myPlayerName]) return null;
            return { dealtHands, round: rtdbDealtHands.round, dealId: rtdbDealtHands.dealId };
        } catch (error) {
            console.error('❌ Error reading dealt hands from RTDB:', error);
            return null;
        }
    }

    async RetrieveAllArrangementsFromFirebase() {
        const doc = await this.tableManager.tablesRef
            .doc(this.currentTableId.toString())
            .get({ source: 'server' });  // ← ADD THIS to force server read

        const data = doc.data();

        const firebaseArrangements = data?.currentGame?.arrangements || {};
        window.game.submittedHands.clear();
        Object.entries(firebaseArrangements).forEach(([playerEmail, arrangement]) => {
            window.game.submittedHands.set(playerEmail, arrangement);

            if (arrangement.playedAutomatic === 'yes') {
                window.game.automaticHands.set(playerEmail, {
                    type: arrangement.automaticType,  // Already stored in Firebase
                    arrangement: {
                        back: arrangement.back,
                        middle: arrangement.middle,
                        front: arrangement.front
                    }       // Already stored in Firebase
                });
            }

        });


        // Load surrender decisions into Map
        const surrenderSnapshot = await firebase.database()
            .ref(`tables/${this.currentTableId}/surrenderDecisions`)
            .once('value');
        const surrenderDecisions = surrenderSnapshot.val() || {};

        window.game.surrenderDecisions = window.game.surrenderDecisions || new Map();
        Object.entries(surrenderDecisions).forEach(([playerKey, decision]) => {
            const playerName = playerKey.replace(/_at_/g, '@').replace(/,/g, '.');
            window.game.surrenderDecisions.set(playerName, decision);
            console.log(`📥 Loaded surrender decision: ${playerName} = ${decision}`);
        });

        console.log('✅ Loaded arrangements with correct keys');
    }

    async storePlayerArrangementToFirebase(playerName, isAutomatic = false) {

        // For automatics, read from submittedHands instead of playerHands
        const playerHand = isAutomatic

        ? window.game.submittedHands.get(playerName)
        : window.game.playerHands.get(playerName);

        if (!playerHand) {
            console.error('❌ No hand found for', playerName);
            return;
        }

        const arrangementData = {
            [playerName]: {
                back: playerHand.back,
                middle: playerHand.middle,
                front: playerHand.front,
                discards: playerHand.discards || playerHand.cards || [],
                playedAutomatic: isAutomatic ? 'yes' : 'no',
                automaticType: isAutomatic ? window.game.automaticHands.get(playerName)?.type : null,
                timestamp: Date.now()
            }
        };

        await this.tableManager.tablesRef.doc(this.currentTableId.toString()).set({
            'currentGame': {
                'arrangements': arrangementData
            }
        }, { merge: true });
    }

    // Sync tournament results to Firebase for cloud storage
    async syncResultsToFirebase() {
        if (!this.isMultiDevice) return;

//        console.log('☁️ Syncing results to Firebase...');

        // Get results from existing game system
        const results = this.extractGameResults();

        // Store in Firebase
        await this.tableManager.tablesRef.doc(this.currentTableId.toString()).update({
            'currentGame.results': results,
            'currentGame.completedAt': Date.now(),
//            'currentGame.status': 'completed'
        });

        // Update player stats in Firebase
        await this.updatePlayerStats(results);

//        console.log('✅ Results synced to Firebase');
    }

    // Extract results from existing game system
    extractGameResults() {
        const results = {
            round: window.game.currentRound,
            scores: {},
            arrangements: {},
            detailedResults: window.game.detailedResults || [], // Include detailed results
            timestamp: Date.now()
        };

        // Extract scores
        if (window.game.tournamentScores) {
            window.game.tournamentScores.forEach((score, playerName) => {
                results.scores[playerName] = score;
            });
        }

        // Extract final arrangements
        if (window.game.playerHands) {
            window.game.playerHands.forEach((hand, playerName) => {
                results.arrangements[playerName] = {
                    back: hand.back,
                    middle: hand.middle,
                    front: hand.front
                };
            });
        }

        return results;
    }

    // Update player stats in Firebase
    async updatePlayerStats(results) {
        const userScore = results.scores[this.getUserPlayerName()];
        if (userScore === undefined) return;

        const statsUpdate = {
            gamesPlayed: firebase.firestore.FieldValue.increment(1),
            totalScore: firebase.firestore.FieldValue.increment(userScore),
            lastPlayed: firebase.firestore.FieldValue.serverTimestamp()
        };

        // Add win/loss stats
        if (userScore > 0) {
            statsUpdate.wins = firebase.firestore.FieldValue.increment(1);
        }

        // Update user stats
        await firebase.firestore()
            .collection('userStats')
            .doc(this.currentUserId)
            .set(statsUpdate, { merge: true });

        console.log(`📊 Updated stats for user: ${userScore > 0 ? 'win' : 'loss'}`);
    }

    // Get the player name that represents the current user
    getUserPlayerName() {
        // In single player mode, user is typically the first human player
        const humanPlayer = window.game.playerManager.players.find(p => p.type === 'human');
        return humanPlayer ? humanPlayer.name : 'Player 1';
    }

    // Add visual indicator for multi-device mode
    addMultiDeviceStatus() {
        const statusElement = document.getElementById('status');
        if (!statusElement) return;

        // Add cloud indicator
        const cloudIndicator = document.createElement('div');
        cloudIndicator.id = 'multi-device-status';
        cloudIndicator.innerHTML = '☁️ Cloud Game ';
        cloudIndicator.style.cssText = `
            background: linear-gradient(45deg, #4CAF50, #45a049);
            color: white;
            padding: 8px 16px;
            border-radius: 20px;
            font-size: 14px;
            margin: 10px 0;
            text-align: center;
            box-shadow: 0 2px 4px rgba(0,0,0,0.2);
        `;

        statusElement.parentNode.insertBefore(cloudIndicator, statusElement.nextSibling);
    }

    // Load existing game from Firebase (for rejoining)
    async loadGameFromFirebase() {
        console.log('📥 Loading game from Firebase...');

        const tableDoc = await this.tableManager.tablesRef.doc(this.currentTableId).get();
        const tableData = tableDoc.data();

        if (tableData.currentGame && tableData.currentGame.dealtHands) {
            // Restore game state
            this.restoreGameState(tableData.currentGame);
            console.log('✅ Game state restored from Firebase');
        }
    }

    // Restore game state from Firebase data
    restoreGameState(gameData) {
        // Clear current game
        window.game.playerHands.clear();

        // Restore player hands
        Object.entries(gameData.dealtHands).forEach(([playerName, handData]) => {
            window.game.playerHands.set(playerName, {
                cards: handData.cards,
                originalCards: [...handData.cards],
                back: [],
                middle: [],
                front: []
            });
        });

        // Set game state
        window.game.gameState = 'playing';
        window.game.currentRound = gameData.round || 1;

        // Load current player hand
        window.game.loadCurrentPlayerHand();

        // Update display
        if (typeof updateDisplay === 'function') {
            updateDisplay(window.game);
        }
    }

    // NEW: Owner transfer
    async transferOwnership() {
        const players = Object.entries(this.playersData);

        // Find next player (earliest joined)
        const newOwner = players
            .filter(([id, data]) => id !== this.currentUserId)
            .sort((a, b) => a[1].joinedAt - b[1].joinedAt)[0];

        if (newOwner) {
            await this.tableManager.tablesRef.doc(this.currentTableId).update({
                [`players.${newOwner[0]}.isOwner`]: true,
                [`players.${this.currentUserId}.isOwner`]: false
            });

            console.log(`👑 Ownership transferred to ${newOwner[1].name}`);
        }
    }

    // Show lobby screen
    showLobbyScreen(tableId) {
        // Hide game screen, show lobby
        document.getElementById('gameScreen').style.display = 'none';
        document.getElementById('lobbyScreen').style.display = 'block';

        // Set table ID
        document.getElementById('currentTableId').textContent = tableId;

        // Setup lobby controls
        this.setupLobbyControls();
    }

    // Setup lobby button handlers
    setupLobbyControls() {
        const startBtn = document.getElementById('startGameBtn');
        const leaveBtn = document.getElementById('leaveTableBtn');

        startBtn.onclick = () => this.startCountdown();
        leaveBtn.onclick = () => this.leaveTable();
    }

    // Update lobby display with current players
    updateLobbyDisplay(playersData) {
        const playerElements = document.querySelectorAll('.lobby-player');
        const playerCount = Object.keys(playersData).length;

        // Update player count
        document.getElementById('playerCount').textContent = playerCount;

        // Update player slots
        let index = 0;
        Object.entries(playersData).forEach(([userId, player]) => {
            const element = playerElements[index];
            element.classList.remove('empty');
            element.textContent = player.isOwner ? `👑 ${player.name} (Owner)` : `🎯 ${player.name}`;

            if (userId === this.currentUserId) {
                element.textContent += ' (You)';
            }
            index++;
        });

        // Update start button
        const startBtn = document.getElementById('startGameBtn');
        if (playerCount >= 2) {
            startBtn.disabled = false;
            startBtn.textContent = 'Start Game';
        } else {
            startBtn.disabled = true;
            startBtn.textContent = 'Need 2+ Players';
        }

        // Update status
        const status = document.getElementById('lobbyStatus');
        if (playerCount < 2) {
            status.textContent = 'Waiting for more players to join...';
        } else {
            status.textContent = 'Ready to start! Waiting for game owner...';
        }
    }

    // 3-2-1 countdown
    async startCountdown() {
        // Update Firebase: start countdown
        await this.tableManager.tablesRef.doc(this.currentTableId).update({
            'state': 'countdown',
            'countdownStarted': Date.now()
        });

        this.showCountdown();
    }

    // Show countdown overlay
    showCountdown() {
        const overlay = document.getElementById('countdownOverlay');
        const number = overlay.querySelector('.countdown-number');

        overlay.style.display = 'flex';

        let count = 3;
        const interval = setInterval(() => {
            number.textContent = count;

            if (count <= 0) {
                clearInterval(interval);
                overlay.style.display = 'none';
                this.startActualGame();
            }
            count--;
        }, 1000);
    }

    // Start the actual game
    async startActualGame() {
        // Switch to game screen
        document.getElementById('lobbyScreen').style.display = 'none';
        document.getElementById('gameScreen').style.display = 'block';

        // Deal cards and start multiplayer game
        // Use existing startNewGame() but with multiplayer sync
        window.game.startNewGame();
        await this.storeAllHandsToFirebase();

        // NEW: Load current player's hand from Firebase
        await window.game.loadCurrentPlayerHandFromFirebase();
        window.game.loadCurrentPlayerHand();
    }

    // Add these methods to your existing MultiDeviceIntegration class

    // Show the lobby screen
    showLobbyScreen(tableId) {
        console.log('🎮 Showing lobby for table:', tableId);

        // Hide game screen, show lobby
        const gameContainer = document.getElementById('gameContainer');
        const lobbyScreen = document.getElementById('lobbyScreen');

        if (gameContainer) gameContainer.style.display = 'none';
        if (lobbyScreen) {
            lobbyScreen.style.display = 'block';

            // Set table ID
            const tableIdElement = document.getElementById('currentTableId');
            if (tableIdElement) {
                tableIdElement.textContent = tableId.slice(-6); // Show last 6 chars
            }
        }

        // Setup controls
        this.setupLobbyControls();
    }

    // Setup lobby button handlers
    setupLobbyControls() {
        const startBtn = document.getElementById('startGameBtn');
        const leaveBtn = document.getElementById('leaveTableBtn');

        if (startBtn) {
            startBtn.onclick = () => {
                console.log('🚀 Start game clicked');
                this.startCountdown();
            };
        }

        if (leaveBtn) {
            leaveBtn.onclick = () => {
                console.log('👋 Leave table clicked');
                this.leaveTable();
            };
        }
    }

    // Update lobby with current players
    updateLobbyDisplay(playersData) {
        console.log('👥 Updating lobby display:', playersData);

        const playerElements = document.querySelectorAll('.lobby-player');
        const playerCount = Object.keys(playersData).length;

        // Update player count
        const countElement = document.getElementById('playerCount');
        if (countElement) {
            countElement.textContent = playerCount;
        }

        // Clear all player slots first
        playerElements.forEach(element => {
            element.className = 'lobby-player empty';
            element.textContent = '⏳ Waiting...';
        });

        // Fill in actual players
        let index = 0;
        Object.entries(playersData).forEach(([userId, player]) => {
            if (index < playerElements.length) {
                const element = playerElements[index];
                element.classList.remove('empty');

                if (player.isOwner) {
                    element.classList.add('owner');
                    element.textContent = `👑 ${player.name}`;
                } else {
                    element.textContent = `🎯 ${player.name}`;
                }

                if (userId === this.currentUserId) {
                    element.textContent += ' (You)';
                }
            }
            index++;
        });

        // Update start button
        this.updateStartGameButton(playerCount);

        // Update status message
        this.updateLobbyStatus(playerCount);
    }

    // Update start button based on player count
    updateStartGameButton(playerCount) {
        const startBtn = document.getElementById('startGameBtn');
        if (!startBtn) {
            console.log('❌ startGameBtn not found!');
            return;
        }

        // ✅ ADD OWNER CHECK
        if (window.isOwner && playerCount >= 2) {
            startBtn.disabled = false;
            startBtn.textContent = `Start Game (${playerCount} Players)`;
        } else if (!window.isOwner) {
            startBtn.disabled = true;
            startBtn.textContent = 'Waiting for owner...';
        } else {
            // Owner but not enough players
            startBtn.disabled = true;
            startBtn.textContent = 'Need 2+ Players';
        }
    }

    // Update status message
    updateLobbyStatus(playerCount) {
        const status = document.getElementById('lobbyStatus');
        if (!status) return;

        if (playerCount < 2) {
            const maxPlayers = document.getElementById('maxPlayerCount')?.textContent || window.gameConfig?.config?.maxPlayers || 6;
            status.textContent = `Waiting for more players... (${playerCount}/${maxPlayers})`;
        } else {
            status.textContent = `Ready to start! ${playerCount} players joined.`;
        }
    }

    // Start countdown (placeholder for now)
    startCountdown() {
        console.log('⏰ Starting countdown...');
        alert('Countdown feature coming next! For now, this just shows the alert.');

        // TODO: Implement actual countdown
        // this.showCountdown();
    }

    // Leave table (placeholder)
    leaveTable() {
        console.log('👋 Leaving table...');

        // Hide lobby, show game screen
        document.getElementById('lobbyScreen').style.display = 'none';
        document.getElementById('gameContainer').style.display = 'block';

        alert('Left table! (In real version, this would clean up Firebase)');
    }

    // Add Firebase listener for score updates
    setupScoreListener() {
        firebase.database().ref(`tables/${currentTable.id}/scores`).on('value', (snapshot) => {
            const scoresData = snapshot.val() || {};
            this.updateLocalScoreDisplay(scoresData);
        });
    }

    updateLocalScoreDisplay(scoresData) {
        // Update the local game UI with scores from Firebase
        Object.entries(scoresData).forEach(([playerName, score]) => {
            // Update score in your existing game UI
            if (window.game && window.game.playerManager) {
                window.game.playerManager.updatePlayerScore(playerName, score);
            }
        });
    }

    updateLocalPlayerHand(handData) {
        // Update the local game with the player's hand from Firebase
        if (window.game && window.game.playerManager) {
            // Need to integrate with your existing hand management system
            // This depends on how your game currently handles player hands
            console.log('Retrieved hand from Firebase:', handData);
        }
    }

    // Cleanup - restore original handlers
    cleanup() {
        console.log('🧹 Cleaning up Firebase listeners...');

        // Remove Firestore submission listener
        if (this.submissionListener) {
            this.submissionListener();  // Firestore unsubscribe
            console.log('🔕 Submission listener removed');
        }

        // Remove table state listener
        if (this.currentTableStateRef && this.tableStateListener) {
            this.currentTableStateRef.off('value', this.tableStateListener);
            console.log('🔕 Table state listener removed');
        }

        // Remove player count listener
        if (this.playerCountRef && this.playerCountListener) {
            this.playerCountRef.off('value', this.playerCountListener);
            console.log('🔕 Player count listener removed');
        }

        // Remove players list listener
        if (this.playersRef && this.playerListListener) {
            this.playersRef.off('value', this.playerListListener);
            console.log('🔕 Players list listener removed');
        }

        // Remove submit button handler
        const submitBtn = document.getElementById('submitHand');
        if (submitBtn && this.enhancedSubmitHandler) {
            submitBtn.removeEventListener('click', this.enhancedSubmitHandler, true);
            this.enhancedSubmitHandler = null;
            console.log('🔕 Enhanced submit handler removed');
        }

        // Restore button handlers
        if (this.originalButtonHandlers) {
            this.originalButtonHandlers.forEach(({button, onclick}) => {
                if (button) {
                    button.onclick = onclick;
                    button.disabled = false;
                    button.style.opacity = '';
                }
            });
            this.originalButtonHandlers = null;
            console.log('🔕 Button handlers restored');
        }

        // Remove waiting message
        const waitingMsg = document.getElementById('waiting-for-table-owner');
        if (waitingMsg) {
            waitingMsg.remove();
        }

        // Clear references
        this.tableStateListener = null;
        this.currentTableStateRef = null;
        this.playerCountListener = null;
        this.playerCountRef = null;
        this.playerListListener = null;
        this.playersRef = null;
        // Clear global reference - THIS IS CRITICAL!
        window.multiDeviceIntegration = null;  // ADD THIS LINE
        window.isOwner = false;  // ADD THIS - reset ownership flag!

        // firestore listener
        this.submissionListener = null;

        // Remove status indicator
        const statusIndicator = document.getElementById('multi-device-status');
        if (statusIndicator) {
            statusIndicator.remove();
        }

        console.log('✅ Cleanup complete');
    }
}

// Make updateStartGameButton globally accessible for lobby.js
window.updateStartGameButton = function(playerCount) {
    if (window.multiDeviceIntegration) {
        window.multiDeviceIntegration.updateStartGameButton(playerCount);
    }
};

// Export for use in other modules
window.MultiDeviceIntegration = MultiDeviceIntegration;
