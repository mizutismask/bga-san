<?php

/**
 *------
 * BGA framework: Gregory Isabelli & Emmanuel Colin & BoardGameArena
 * San implementation : © Séverine Kamycki <mizutismask@gmail.com>
 * 
 * This code has been produced on the BGA studio platform for use on http://boardgamearena.com.
 * See http://en.boardgamearena.com/#!doc/Studio for more information.
 * -----
 * 
 * Game.php
 *
 * This is the main file for your game logic.
 *
 * In this PHP file, you are going to defines the rules of the game.
 *
 */

declare(strict_types=1);

namespace Bga\Games\San;

use Bga\GameFramework\Components\Counters\CounterVisibility;
use Bga\GameFramework\Components\Counters\PlayerCounter;
use Bga\GameFramework\Components\Counters\TableCounter;
use Bga\GameFramework\Components\Deck;
use Bga\GameFramework\SystemException;
use Bga\GameFramework\Table;
use Bga\Games\San\ExpansionManager;
use Bga\Games\San\Material;
use Bga\Games\San\States\NextPlayer;
use Constants;

require_once("constants.inc.php");

class Game extends \Bga\GameFramework\Table {
    use UtilTrait;
    use PlayerUtilTrait;
    use DBUtilTrait;
    use GameUtilTrait;
    use DebugUtilTrait;

    private Deck $cards;
    public CardManager $cardManager;
    public PlayerCounter $propagandaCounter, $propagandaProgressCounter, $hackingCounter, $corruptionCounter, $incomeCounter, $handSizeCounter;
    public TableCounter $virusTokenPositionCounter;
    public PlayerCounter $remainingCardsInDeckCounter;
    public PlayerCounter $cardsInDiscardCounter;
    public PlayerCounter $totalCardsForPlayerCounter;
    public ContextManager $contextManager;
    public ExpansionManager $expansionManager;

    function __construct() {
        // Your global variables labels:
        //  Here, you can assign labels to global variables you are using for this game.
        //  You can use any number of global variables with IDs between 10 and 99.
        //  If your game has options (variants), you also have to associate here a label to
        //  the corresponding ID in gameoptions.inc.php.
        // Note: afterwards, you can get/set the global variables with getGameStateValue/setGameStateInitialValue/setGameStateValue
        parent::__construct();

        $this->initGameStateLabels(array(
            //    "my_first_game_variant" => 100,
            //    "my_second_game_variant" => 101,
            //      ...
        ));

        $this->expansionManager = new ExpansionManager($this);

        $this->propagandaCounter = $this->counterFactory->createPlayerCounter("propaganda", visibility: CounterVisibility::SELF);
        $this->propagandaProgressCounter = $this->counterFactory->createPlayerCounter("propagandaProgress");
        $this->hackingCounter = $this->counterFactory->createPlayerCounter("hacking", visibility: CounterVisibility::SELF);
        $this->corruptionCounter = $this->counterFactory->createPlayerCounter("corruption", visibility: CounterVisibility::SELF);
        $this->incomeCounter = $this->counterFactory->createPlayerCounter("income", visibility: CounterVisibility::SELF);
        $this->remainingCardsInDeckCounter = $this->counterFactory->createPlayerCounter("remainingCardsInDeck");
        $this->cardsInDiscardCounter = $this->counterFactory->createPlayerCounter("cardsInDiscard");
        $this->totalCardsForPlayerCounter = $this->counterFactory->createPlayerCounter("totalCardsForPlayer");
        $this->handSizeCounter = $this->counterFactory->createPlayerCounter("handSize", 6, 9);
        $this->virusTokenPositionCounter = $this->counterFactory->createTableCounter("virusTokenPosition", -7, 7);

        $this->cards = $this->deckFactory->createDeck("card");
        $this->cards->autoreshuffle = false;
        $this->cardManager = new CardManager($this, TABLE_CARD, $this->cards, "SanCard", Constants::MATERIAL_TYPE_CARD, ["material" => Material::getCards()[Constants::EXPANSION]]);
        $this->contextManager = new ContextManager($this);
    }
    public function getPropagandaCost(int $playerId, ?int $nextPosition = null): int {
        $propPosition = $this->propagandaProgressCounter->get($playerId);
        $nextPosition ??= $propPosition + 1;
        $slot = $this->mirrorSlot($nextPosition, $playerId);
        $slotCards = $this->cardManager->getCardsInLocation(Constants::MATERIAL_LOCATION_RIVER, $slot);
        /** @var SanCard|null $nextCard */
        $nextCard = $slotCards[0] ?? null;
        $opponentId = $this->getOpponentId($playerId);


        if ($nextCard === null) {
            throw new SystemException('Missing river card in getPropagandaCost: ' . json_encode([
                'playerId' => $playerId,
                'opponentId' => $opponentId,
                'propagandaPosition' => $propPosition,
                'slot' => $slot,
                'slotCards' => $slotCards,
                'riverCards' => $this->cardManager->getCardsInLocation(Constants::MATERIAL_LOCATION_RIVER),
            ]));
        }
        
        $playerCorruption = count($this->cardManager->getCorruptedCardsOnSlot($slot, $playerId));
        $opponentCorruption = count($this->cardManager->getCorruptedCardsOnSlot($slot, $opponentId));
        return max(0, $nextCard->moveCost - $playerCorruption + $opponentCorruption);
    }

    public function mirrorSlot(int $slot, int $playerId): int {
        if ($this->getPlayerNoById($playerId) == 1) {
            return $slot;
        } else {
            return CardManager::RIVER_SIZE + 1 - $slot;
        }
    }

    /*
        setupNewGame:
        
        This method is called only once, when a new game is launched.
        In this method, you must setup the game according to the game rules, so that
        the game is ready to be played.
    */
    protected function setupNewGame($players, $options = array()): string {
        // Set the colors of the players with HTML color code. The default below is red/green/blue/orange/brown. The
        // number of colors defined here must correspond to the maximum number of players allowed for the gams.
        $gameinfos = $this->getGameinfos();
        $default_colors = $gameinfos['player_colors'];
        //won’t setup probably because of namespace case error or import or compile error
        foreach ($players as $player_id => $player) {
            // Now you can access both $player_id and $player array
            $query_values[] = vsprintf("(%s, '%s', '%s')", [
                $player_id,
                array_shift($default_colors),
                addslashes($player["player_name"]),
            ]);
        }

        // Create players based on generic information.
        //
        // NOTE: You can add extra field on player table in the database (see dbmodel.sql) and initialize
        // additional fields directly here.
        static::DbQuery(
            sprintf(
                "INSERT INTO `player` (`player_id`, `player_color`, `player_name`) VALUES %s",
                implode(",", $query_values)
            )
        );

        $this->reattributeColorsBasedOnPreferences($players, $gameinfos['player_colors']);
        $this->reloadPlayersBasicInfos();

        /************ Start the game initialization *****/

        // Init global values with their initial values
        //$this->setGameStateInitialValue( 'my_first_global_variable', 0 );
        //initialize everything to be compliant with undo framework
        //foreach ($this->GAMESTATELABELS as $value_label => $ID) if ($ID >= 10 && $ID < 90) $this->setGameStateInitialValue($value_label, 0);

        $this->initStats();
        $this->propagandaCounter->initDb(array_keys($players));
        $this->propagandaProgressCounter->initDb(array_keys($players), 0);
        $this->hackingCounter->initDb(array_keys($players));
        $this->corruptionCounter->initDb(array_keys($players));
        $this->incomeCounter->initDb(array_keys($players));
        $this->remainingCardsInDeckCounter->initDb(array_keys($players));
        $this->cardsInDiscardCounter->initDb(array_keys($players));
        $this->totalCardsForPlayerCounter->initDb(array_keys($players));
        $this->handSizeCounter->initDb(array_keys($players), $this->expansionManager->getBasicHandSize());
        $this->virusTokenPositionCounter->initDb(0);

        // TODO: setup the initial game situation here
        $this->globals->set(Constants::LAST_TURN, 0); // last turn is the id of the last player, 0 if it's not last turn
        $this->setupTable($players);
        $playerToActivate = $this->findFirstPlayer();
        // NextPlayer advances the turn, so activate the starting player's opponent first.
        $this->gamestate->changeActivePlayer((int) $this->getOpponentId($playerToActivate));
        return NextPlayer::class;

        /************ End of the game initialization *****/
    }

    function findFirstPlayer() {
        $firstPlayerId = (int) $this->getPlayerIdFromPosition(1);
        $opponentId = (int) $this->getOpponentId($firstPlayerId);

        for ($position = 1; $position <= CardManager::RIVER_SIZE / 2; $position++) {
            $firstPlayerCost = $this->getPropagandaCost($firstPlayerId, $position);
            $opponentCost = $this->getPropagandaCost($opponentId, $position);
            if ($firstPlayerCost !== $opponentCost) {
                return $firstPlayerCost > $opponentCost ? $firstPlayerId : $opponentId;
            }
        }

        return $firstPlayerId;
    }

    function setupTable(array $players) {
        $this->setupSharedItems();
        //$this->cardManager->dealHands();
        foreach ($players as $playerId => $player) {
        }
    }

    function setupSharedItems() {
        $this->cardManager->createCards($this->expansionManager->getCardsToGenerate(), false, "destroyed");
        $locationPlayer1Deck = $this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DECK, $this->getPlayerIdFromPosition(1));
        $query = "UPDATE card SET card_location = '" . $locationPlayer1Deck . "', card_location_arg = card_type-1 WHERE card_type BETWEEN 1 AND 12";
        Table::DbQuery($query);

        $locationPlayer2Deck = $this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DECK, $this->getPlayerIdFromPosition(2));
        $query = "UPDATE card SET card_location = '" . $locationPlayer2Deck . "', card_location_arg = card_type-1 WHERE card_type BETWEEN 18 AND 29";
        Table::DbQuery($query);

        $query = "UPDATE card SET card_location = '" . Constants::MATERIAL_LOCATION_DECK . "', card_location_arg = card_type-1 WHERE card_type BETWEEN 35 AND 82";
        Table::DbQuery($query);

        $locationPlayer1Virus = $this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_VIRUS, $this->getPlayerIdFromPosition(1));
        $locationPlayer2Virus = $this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_VIRUS, $this->getPlayerIdFromPosition(2));

        // Virus cards should be sorted from 1 to 5 for each player
        $query = "UPDATE card SET card_location = '" . $locationPlayer1Virus . "', card_location_arg = 5 - (card_type - 13) WHERE card_type BETWEEN 13 AND 17;";
        Table::DbQuery($query);
        $query = "UPDATE card SET card_location = '" . $locationPlayer2Virus . "', card_location_arg = 5 - (card_type - 30) WHERE card_type BETWEEN 30 AND 34;";
        Table::DbQuery($query);

        $this->cards->shuffle($locationPlayer1Deck);
        $this->cards->shuffle($locationPlayer2Deck);
        $this->cards->shuffle(Constants::MATERIAL_LOCATION_DECK);

        $this->cardManager->initRiver(6);
        $this->cardManager->dealHands();
    }

    function getPlayerLocation(string $location, int $playerId) {
        return $location . "_" . $playerId;
    }

    function hasReachedEndOfGameRequirements(): bool {
        //TODO
        return $this->globals->get("round") == 4;
    }

    /**
     * Activates next player, also giving him extra time.
     */
    function activateNextPlayerCustom() {
        $player_id = $this->activeNextPlayer();
        $this->giveExtraTime($player_id);
        $this->playerStats->inc('turns_number', 1, $player_id);
        $this->notify->all('msg', clienttranslate('&#10148; Start of ${player_name}\'s turn'), ['player_name' => $this->getPlayerNameById($player_id)]);
        return $player_id;
    }


    /*
        getAllDatas: 
        
        Gather all informations about current game situation (visible by the current player).
        
        The method is called each time the game interface is displayed to a player, ie:
        _ when the game starts
        _ when a player refreshes the game page (F5)
    */
    protected function getAllDatas(int $currentPlayerId): array {
        $stateName = $this->getStateName();
        $isEnd = $stateName === 'EndScore' || $stateName === 'gameEnd' || $stateName === 'DebugGameEnd';

        $result = [];
        $result['endCondition'] = $this->globals->get('endCondition', null);
        $result['expansion'] = $this->expansionManager->getExpansion();
        $result['version'] = $this->getGameVersion();

        // Get information about players
        // Note: you can retrieve some extra field you added for "player" table in "dbmodel.sql" if you need it.
        $sql = "SELECT player_id id, player_score score, player_no playerNo FROM player ";
        $result['players'] = $this->getCollectionFromDb($sql);
        $result['playerOrderWorkingWithSpectators'] = $this->getPlayerIdsInOrder($currentPlayerId);
        $result['turnOrderClockwise'] = true;
        $result['river'] = $this->cardManager->getRiverCards();
        $result['riverDeckTopCard'] = $this->cardManager->getTopOfLocation(Constants::MATERIAL_LOCATION_DECK);
        $result['riverDeckCount'] = $this->cardManager->countCardsInLocation(Constants::MATERIAL_LOCATION_DECK);
        $result['corruptedCards'] = [];
        $result['virusCards'] = [];
        $result['playedCards'] = [];
        $revealedPlayedCards = $this->globals->get('revealedPlayedCards', []);
        foreach (array_keys($result['players']) as $playerId) {
            if ((int) $playerId === (int) $currentPlayerId) {
                $result['players'][$playerId]['discardCards'] = $this->cardManager->getCardsInLocation(
                    $this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DISCARD, $playerId), null, 'location_arg'
                );
            }
            foreach ($this->cardManager->getPlayedCards($playerId) as $card) {
                if ((int) $playerId === (int) $currentPlayerId || in_array($card->id, $revealedPlayedCards, true)) {
                    $result['playedCards'][] = $card;
                }
            }
            $result['virusCards'][$playerId] = $this->cardManager->getCardsInLocation($this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_VIRUS, $playerId));
            $result['corruptedCards'][$playerId] = $this->cardManager->getCardsInLocation($this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_CORRUPTION, $playerId));
        }

        //counters
        $this->propagandaCounter->fillResult($result, currentPlayerId: (int) $currentPlayerId);
        $this->propagandaProgressCounter->fillResult($result);
        $this->hackingCounter->fillResult($result, currentPlayerId: (int) $currentPlayerId);
        $this->corruptionCounter->fillResult($result, currentPlayerId: (int) $currentPlayerId);
        $this->incomeCounter->fillResult($result, currentPlayerId: (int) $currentPlayerId);
        $this->remainingCardsInDeckCounter->fillResult($result);
        $this->cardsInDiscardCounter->fillResult($result);
        $this->handSizeCounter->fillResult($result);
        $this->virusTokenPositionCounter->fillResult($result);

        $result['hand'] = $this->cardManager->getPlayerHand($currentPlayerId);

        foreach ($result['players'] as $playerId => &$player) {
            $currentPlayerOrder = intval($player['playerNo']);
            $player['playerNo'] = $currentPlayerOrder;
            $player['symbol'] = $currentPlayerOrder == 1 ? "moon" : "star";
            $player['totalCardsForPlayer'] = $this->cardManager->getTotalCardsForPlayer((int) $playerId);
            $player['publicHandCount'] = $this->getPublicHandCount((int) $playerId);
            //$player['discard'] = $this->cardManager->getCardsOfTypeArgFromLocation(TABLE_CARD, $currentPlayerOrder, MATERIAL_LOCATION_DISCARD);

            // $player['cardsCount'] = intval($this->actionCards->countCardInLocation("hand", $playerId));
        }

        // TODO: Gather all information about current game situation (visible by player $current_player_id).
        if (!$isEnd) {
            $result['lastTurn'] = $this->globals->get(Constants::LAST_TURN) > 0;
        }
        return $result;
    }

    public function getVictoryTrackScores(): array {
        $players = array_map('intval', array_keys($this->getPlayers()));
        $progress = [];
        // Each strictly led victory track is worth one point.
        foreach ($players as $playerId) {
            $opponentId = (int) $this->getOpponentId($playerId);
            $progress[$playerId] = [
                $this->propagandaProgressCounter->get($playerId),
                $this->cardManager->countCardsInLocation($this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_CORRUPTION, $playerId)),
                5 - $this->cardManager->countCardsInLocation($this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_VIRUS, $opponentId)),
            ];
        }

        $scores = [];
        foreach ($players as $playerId) {
            $opponentId = (int) $this->getOpponentId($playerId);
            $leads = 0;
            foreach ($progress[$playerId] as $requirement => $value) {
                $comparison = $value <=> $progress[$opponentId][$requirement];
                if ($comparison > 0) {
                    // A tied requirement does not count as a lead for either player.
                    $leads++;
                }
            }
            $scores[$playerId] = $leads;
        }
        return $scores;
    }

    public function resolveRiverExhaustion(): void {
        $scores = $this->getVictoryTrackScores();
        $winnerId = null;
        foreach ($scores as $playerId => $score) {
            if ($score > $scores[(int) $this->getOpponentId($playerId)]) {
                $winnerId = $playerId;
            }
        }
        if ($winnerId === null) {
            $this->announceEndCondition(Constants::WINNING_TYPE_RIVER_EXHAUSTION, clienttranslate('The river can no longer be refilled. Both players lead on the same number of victory tracks, so the game is a draw.'));
        } else {
            $this->announceEndCondition(Constants::WINNING_TYPE_RIVER_EXHAUSTION, clienttranslate('The river can no longer be refilled. ${player_name} leads on more victory tracks and wins the game.'), [
                'player_name' => $this->getPlayerNameById($winnerId),
            ]);
        }
    }

    public function announceEndCondition(int $winningType, string $message, array $args = [], ?int $immediateWinnerId = null): void {
        $existingType = $this->globals->get('winningType');
        if ($winningType === Constants::WINNING_TYPE_RIVER_EXHAUSTION && $existingType !== null && $existingType !== Constants::WINNING_TYPE_RIVER_EXHAUSTION) {
            return;
        }
        $this->globals->set('winningType', $winningType);
        $this->globals->set('immediateWinnerId', $immediateWinnerId);
        $endCondition = ['type' => 'WIN', 'message' => $message, 'args' => $args];
        $this->globals->set('endCondition', $endCondition);
        $this->notify->all('importantMessage', '', $endCondition);
    }

    public function getPublicHandCount(int $playerId): int {
        $revealed = $this->globals->get('revealedPlayedCards', []);
        return count($this->cardManager->getPlayerHand($playerId)) + count(array_filter(
            $this->cardManager->getPlayedCards($playerId),
            fn($card) => !in_array($card->id, $revealed, true)
        ));
    }

    function notifyCounterChange() {
        $handCounts = [];
        foreach ($this->loadPlayersBasicInfos() as $playerId => $player) {
            $handCounts[$playerId] = $this->getPublicHandCount((int) $playerId);
            $deckCount = $this->cardManager->countCardsInLocation($this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DECK, (int) $playerId));
            if ($this->remainingCardsInDeckCounter->get((int) $playerId) !== $deckCount) {
                $this->remainingCardsInDeckCounter->set((int) $playerId, $deckCount);
            }
            $discardCount = $this->cardManager->countCardsInLocation($this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DISCARD, (int) $playerId));
            if ($this->cardsInDiscardCounter->get((int) $playerId) !== $discardCount) {
                $this->cardsInDiscardCounter->set((int) $playerId, $discardCount);
            }
            $totalCards = $this->cardManager->getTotalCardsForPlayer((int) $playerId);
            if ($this->totalCardsForPlayerCounter->get((int) $playerId) !== $totalCards) {
                $this->totalCardsForPlayerCounter->set((int) $playerId, $totalCards);
            }
        }
        $this->notify->all('handCounts', '', ['counts' => $handCounts]);
        /*$deckCount = $this->tileManager->countCardsInLocation('deck');
        if ($this->tileCounter->get() !== $deckCount) {
            $this->tileCounter->set($deckCount);
        }

        foreach ($this->getPlayers() as $playerId => $player) {
            $handCount = $this->tileManager->getPlayerHandCount($playerId);
            if ($this->tilesCounter->get($playerId) !== $handCount) {
                $this->tilesCounter->set($playerId, $handCount);
            }
        }*/
    }


    /*
        getGameProgression:
        
        Compute and return the current game progression.
        The number returned must be an integer beween 0 (=the game just started) and
        100 (= the game is finished or almost finished).
    
        This method is called each time we are in a game state with the "updateGameProgression" property set to true 
        (see states.inc.php)
    */
    function getGameProgression() {
        $stateName = $this->getStateName();
        if ($stateName === 'EndScore' || $stateName === 'gameEnd' || $stateName === 'DebugGameEnd') {
            // game is over
            return 100;
        }
        $progression = (int) $this->globals->get('gameProgression', 0);
        foreach (array_keys($this->getPlayers()) as $playerId) {
            $playerId = (int) $playerId;
            $corruptedCards = $this->cardManager->countCardsInLocation($this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_CORRUPTION, $playerId));
            $remainingVirusCards = $this->cardManager->countCardsInLocation($this->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_VIRUS, $playerId));
            $progression = max(
                $progression,
                (int) (100 * $this->propagandaProgressCounter->get($playerId) / CardManager::RIVER_SIZE),
                (int) (100 * $corruptedCards / 12),
                (int) (100 * (5 - $remainingVirusCards) / 5)
            );
        }
        $progression = min(100, $progression);
        return $progression;
    }

    function getGameVersion(): int {
        return $this->bga->tableOptions->getGameVersion();
    }

    //////////////////////////////////////////////////////////////////////////////
    //////////// Utility functions
    ////////////   
    function getCardToResolve($originalOnly = false) {
        $card = $this->globals->get(Constants::GLB_CURRENT_CARD);
        if ($originalOnly || $card === null) {
            return $card;
        }
        $copies = $this->globals->get(Constants::GLB_COPIED_PLAYED_CARDS, []);
        return $copies[$card->id] ?? $card;
    }
    
    function makeSavepoint($player_id = null) {
        $this->undoSavepoint();
    }

    function toggleResetTurn(bool $value) {
        $this->globals->set(Constants::CAN_RESET_TURN, $value);
    }
    /*
        In this space, you can put any utility methods useful for your game logic
    */

    ///////////////////////////////////////////////////////////////////////////////////:
    ////////// DB upgrade
    //////////

    /*
        upgradeTableDb:
        
        You don't have to care about this until your game has been published on BGA.
        Once your game is on BGA, this method is called everytime the system detects a game running with your old
        Database scheme.
        In this case, if you change your Database scheme, you just have to apply the needed changes in order to
        update the game database and allow the game to continue to run with your new version.
    
    */

    function upgradeTableDb($from_version) {
        $changes = [
            // [2307071828, "INSERT INTO DBPREFIX_global (`global_id`, `global_value`) VALUES (24, 0)"], 
        ];

        foreach ($changes as [$version, $sql]) {
            if ($from_version <= $version) {
                try {
                    $this->warn("upgradeTableDb apply 1: from_version=$from_version, change=[ $version, $sql ]");
                    $this->applyDbUpgradeToAllDB($sql);
                } catch (\Exception $e) {
                    // See https://studio.boardgamearena.com/bug?id=64
                    // BGA framework can produce invalid SQL with non-existant tables when using DBPREFIX_.
                    // The workaround is to retry the query on the base table only.
                    $this->error("upgradeTableDb apply 1 failed: from_version=$from_version, change=[ $version, $sql ]");
                    $sql = str_replace("DBPREFIX_", "", $sql);
                    $this->warn("upgradeTableDb apply 2: from_version=$from_version, change=[ $version, $sql ]");
                    $this->applyDbUpgradeToAllDB($sql);
                }
            }
        }
        $this->warn("upgradeTableDb complete: from_version=$from_version");
    }
}
