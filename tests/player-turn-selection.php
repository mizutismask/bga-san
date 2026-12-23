<?php

// Standalone server-action tests: php tests/player-turn-selection.php
declare(strict_types=1);

namespace Bga\GameFramework {
    class UserException extends \Exception {}
    enum StateType { case ACTIVE_PLAYER; }
}
namespace Bga\GameFramework\States {
    class GameState {
        public function __construct($game, $id, $type, $description = '', $descriptionMyTurn = '') {}
    }
}
namespace Bga\Games\San {
    class Game {
        public object $globals;
        public object $cardManager;
        public object $contextManager;
        public object $propagandaCounter;
        public object $hackingCounter;
        public object $corruptionCounter;
        public function getPropagandaCost(int $playerId): int { return 3; }
    }
    class DeckManager {
        public function __construct(protected Game $game) {}
    }
}
namespace {
    if (!function_exists('_')) {
        function _(string $text): string { return $text; }
    }
    function clienttranslate(string $text): string { return $text; }
    require __DIR__ . '/../modules/php/constants.inc.php';
    require __DIR__ . '/../modules/php/SanCardInfo.php';
    require __DIR__ . '/../modules/php/SanCard.php';
    require __DIR__ . '/../modules/php/CardManager.php';
    require __DIR__ . '/../modules/php/States/PlayerTurn.php';

    use Bga\Games\San\Game;
    use Bga\Games\San\SanCard;
    use Bga\Games\San\States\PlayerTurn;
    use Bga\Games\San\States\ImmediateAction;
    use Bga\GameFramework\UserException;

    function check(bool $condition, string $message): void {
        if (!$condition) throw new \RuntimeException($message);
    }
    function makeCard(int $id, int $type, bool $chooseOne = false, int $specialEffect = 0, int $destroyCards = 0): SanCard {
        $card = (new ReflectionClass(SanCard::class))->newInstanceWithoutConstructor();
        $card->id = $id;
        $card->type = 37;
        $card->cardCategory = (string) $type;
        $card->propaganda = $card->hacking = $card->corruption = $card->income = $card->draw = 0;
        $card->type_arg = $type;
        $card->chooseOne = $chooseOne;
        $card->specialEffect = $specialEffect;
        $card->destroyCards = $destroyCards;
        return $card;
    }
    function setupSelection(array $hand): array {
        $game = new Game();
        $game->contextManager = new class {
            public array $logs = [];
            public function getAllContextLogs($action) { return $this->logs; }
        };
        $game->globals = new class {
            private array $values = [];
            public function get($key, $default = null) { return $this->values[$key] ?? $default; }
            public function set($key, $value) { $this->values[$key] = $value; }
            public function delete($key) { unset($this->values[$key]); }
        };
        $game->cardManager = new class($game, $hand) extends \Bga\Games\San\CardManager {
            public array $played = [];
            public array $calls = [];
            public function __construct(Game $game, public array $hand) { parent::__construct($game); }
            public function getPlayerHand(int $playerId) { return $this->hand; }
            public function getPlayedCards(int $playerId, bool $withCopies = false) { return $this->played; }
            public function playCard(SanCard $card, int $choice, int $playerId) {
                $this->calls[] = [$card->id, $choice];
                $this->hand = array_values(array_filter($this->hand, fn($other) => $other->id !== $card->id));
                $this->played[] = $card;
            }
            public function hasImmediateAction(SanCard $card) { return $card->destroyCards > 0; }
        };
        return [new PlayerTurn($game), $game];
    }
    function rejects(array $hand, array $ids, array $choices): void {
        [$state, $game] = setupSelection($hand);
        try {
            $state->actSelectCards($ids, $choices, 1);
            $state->actPlaySelected(1);
            throw new RuntimeException('Expected rejection');
        } catch (UserException) {
            check(!$game->cardManager->calls, 'Invalid batches must not play any cards');
        }
    }

    // Every source uses the same color restriction, including discard and copy candidates.
    [$state, $game] = setupSelection([]);
    $game->cardManager->played = [makeCard(10, Constants::CARD_TYPE_PROPAGANDA)];
    $candidates = [makeCard(11, Constants::CARD_TYPE_HACKING), makeCard(12, Constants::CARD_TYPE_PROPAGANDA), makeCard(13, Constants::CARD_TYPE_HARDWARE)];
    check(array_column($game->cardManager->filterPlayableCards($candidates, 1), 'id') === [12, 13], 'Other sources must exclude conflicting colors and allow neutral cards');
    $game->cardManager->played[] = makeCard(14, Constants::CARD_TYPE_HARDWARE, false, Constants::SPECIAL_EFFECT_PLAY_ALL_CARD_TYPES);
    check(count($game->cardManager->filterPlayableCards($candidates, 1)) === 3, 'The all-types effect must still unlock every source');
    $game->cardManager->played = [];
    check(count($game->cardManager->filterPlayableCards($candidates, 1)) === 3, 'Any source may establish the first color');

    rejects([makeCard(1, 2)], [1, 1], [0, 0]);
    rejects([makeCard(1, 2)], [1, 99], [0, 0]);
    rejects([makeCard(1, 2)], [1], []);
    rejects([makeCard(1, 2)], [], []);
    rejects([makeCard(1, 4, true)], [1], [0]);
    rejects([makeCard(1, 2, true)], [1], [3]);
    rejects([makeCard(1, 4)], [1], [1]);

    [$state, $game] = setupSelection([makeCard(1, 2), makeCard(2, 2, true), makeCard(3, 4, true)]);
    $state->actSelectCards([1, 2, 3], [0, 2, 3], 1);
    check($state->actPlaySelected(1) === PlayerTurn::class, 'Normal batch should finish');
    check($game->cardManager->calls === [[1, 0], [2, 2], [3, 3]], 'Choices must follow their cards');
    check($game->globals->get('pendingSelectedCards') === null, 'Completed queue must be cleared');

    [$state, $game] = setupSelection([makeCard(1, 2), makeCard(2, 3), makeCard(3, 4, false, Constants::SPECIAL_EFFECT_PLAY_ALL_CARD_TYPES)]);
    $state->actSelectCards([1, 2, 3], [0, 0, 0], 1);
    $state->actPlaySelected(1);
    check($game->cardManager->calls === [[3, 0], [1, 0], [2, 0]], 'Unlock must precede mixed types');

    [$state, $game] = setupSelection([makeCard(1, 4, false, 0, 2), makeCard(2, 2)]);
    $state->actSelectCards([1, 2], [0, 0], 1);
    check($state->actPlaySelected(1) === ImmediateAction::class, 'Batch must pause for an immediate effect');
    check($game->cardManager->calls === [[1, 0]], 'Remaining cards must wait for resolution');
    check($game->globals->get(Constants::GLBL_REMAINING_DESTROYS) === 2, 'Destroy count must belong to the triggering card');
    $state->onEnteringState(1, []);
    check($game->cardManager->calls === [[1, 0], [2, 0]], 'Batch must resume after resolution');

    [$state, $game] = setupSelection([makeCard(1, 4, false, 0, 1), makeCard(2, 2), makeCard(3, 5)]);
    $state->actSelectCards([1, 2, 3], [0, 0, 0], 1);
    $state->actPlaySelected(1);
    $game->cardManager->hand = array_values(array_filter($game->cardManager->hand, fn($card) => $card->id !== 2));
    $state->onEnteringState(1, []);
    check($game->cardManager->calls === [[1, 0], [3, 0]], 'Removed cards must not block the remaining batch');

    $plain = makeCard(1, 2);
    $plain->propaganda = 2;
    $bonus = makeCard(2, 2, false, Constants::SPECIAL_EFFECT_PROPAGANDA_PER_PROPAGANDA_CARD);
    $hardware = makeCard(3, 4, true);
    [$state, $game] = setupSelection([$plain, $bonus, $hardware, makeCard(4, 3)]);
    $state->actSelectCards([1, 2, 3], [0, 0, 2], 1);
    $args = $state->getArgs(1);
    check($args['selectionCounters'] === ['propaganda' => 4, 'hacking' => 1, 'corruption' => 0, 'income' => 0], 'Server must calculate selection and per-card bonuses');
    check(!$game->cardManager->calls && !$game->cardManager->played, 'Selection must not play cards');
    check($hardware->choice === 0, 'Preview choices must not mutate cards in hand');
    check(!in_array(4, array_column($args['selectableHandCards'], 'id'), true), 'Server must exclude conflicting types');
    $state->actSelectCards([], [], 1);
    check($state->getArgs(1)['selectionCounters']['propaganda'] === 0, 'Clearing selection must clear preview counters');

    $choice = makeCard(1, 2, true);
    [$state, $game] = setupSelection([$choice]);
    $state->actSelectCards([1], [0], 1);
    check(!$state->getArgs(1)['canPlaySelected'], 'An unresolved choice must disable validation');
    check($state->getArgs(1)['selectionCounters']['propaganda'] === 0, 'Unresolved choices must contribute no resource');
    $state->actSelectCards([1], [1], 1);
    check($state->getArgs(1)['selectionCounters']['propaganda'] === 2, 'Choice 1 must preview its resource');
    $state->actSelectCards([1], [2], 1);
    check($state->getArgs(1)['selectionCounters']['propaganda'] === 0, 'The draw choice must not preview a resource');

    [$state, $game] = setupSelection([makeCard(1, 2), makeCard(2, 3), makeCard(3, 4, false, Constants::SPECIAL_EFFECT_PLAY_ALL_CARD_TYPES)]);
    $state->actSelectCards([1, 2, 3], [0, 0, 0], 1);
    check(count($state->getArgs(1)['selectedCards']) === 3, 'Unlocking hardware must permit mixed selection');
    $state->actSelectCards([1, 2], [0, 0], 1);
    check(array_column($state->getArgs(1)['selectedCards'], 'id') === [1], 'Removing the unlock must normalize selection on the server');
    $state->actPlayAll(3, 1);
    check($game->cardManager->calls === [[2, 0]], 'Type buttons must immediately play only that type');

    [$state, $game] = setupSelection([makeCard(1, 2), makeCard(2, 2, true)]);
    $state->actPlayAll(2, 1);
    check($game->cardManager->calls === [[1, 0]], 'Bulk play must exclude choice cards');
    check(count($game->cardManager->hand) === 1 && $game->cardManager->hand[0]->id === 2, 'Choice cards must stay in hand');

    [$state, $game] = setupSelection([makeCard(1, 4)]);
    check(!in_array(Constants::CARD_TYPE_HARDWARE, $state->getArgs(1)['playAllTypes'], true), 'Hardware must not be bulk playable');
    try {
        $state->actPlayAll(Constants::CARD_TYPE_HARDWARE, 1);
        throw new RuntimeException('Hardware bulk play should be rejected');
    } catch (UserException) {
        check(!$game->cardManager->calls, 'Hardware bulk play must not play any cards');
    }
    $state->actSelectCards([1], [0], 1);
    $state->actPlaySelected(1);
    check($game->cardManager->calls === [[1, 0]], 'Hardware must remain playable through individual selection');

    [$state, $game] = setupSelection([makeCard(1, 4, true)]);
    $game->cardManager->played = [makeCard(10, 2, true)];
    $game->contextManager->logs = [[
        'player' => 1, 'resolved' => false, 'param1' => 10,
        'param3' => json_encode([[Constants::CARD_TYPE_PROPAGANDA, 2]]),
    ]];
    $game->globals->set(Constants::GLBL_REMAINING_DESTROYS, 2);
    $state->actSelectCards([1], [2], 1);
    check($state->getArgs(1)['selectionCounters'] === ['propaganda' => 2, 'hacking' => 1, 'corruption' => 0, 'income' => 0], 'Preview must retain recorded effects of played cards');
    check($game->globals->get(Constants::GLBL_REMAINING_DESTROYS) === 2, 'Preview calculation must not change pending effects');

    [$state, $game] = setupSelection([makeCard(1, 4, false, 0, 1)]);
    $state->actSelectCards([1], [0], 1);
    check($state->actPlaySelected(1) === ImmediateAction::class, 'The last queued card must still resolve its immediate effect');
    check($game->globals->get('pendingSelectedCards') === null, 'The queue must be cleared before the last immediate effect');

    foreach ([2 => 1, 3 => 2, 1 => 3] as $type => $choice) {
        [$state, $game] = setupSelection([makeCard(1, 4, true), makeCard(2, 4, true)]);
        $game->cardManager->played = [makeCard(10, $type), makeCard(11, 5)];
        check($state->getArgs(1)['forceRemainingType'] === $type, 'A single played resource color must enable forcing material cards');
        $state->actForceRemainingCards(1);
        check($game->cardManager->calls === [[1, $choice], [2, $choice]], 'Every material card must be played with the matching choice');
        check(!$game->cardManager->hand, 'Forcing must play the entire remaining hand');
    }
    [$state, $game] = setupSelection([makeCard(1, 4, true), makeCard(2, 4, true)]);
    $game->cardManager->played = [makeCard(10, 1), makeCard(11, 1), makeCard(12, 1)];
    $state->actSelectCards([1], [3], 1);
    check($state->actForceRemainingCardsToVirus(1) === PlayerTurn::class, 'Forcing red must complete in one action');
    check($game->cardManager->calls === [[1, 2], [2, 2]], 'Forcing red must replace existing choices and play every remaining material card');
    check(!$game->cardManager->hand && !$game->globals->get('selectedHandCards'), 'Forcing red must leave no cards waiting for Play selected');

    foreach ([[], [makeCard(1, 2)], [makeCard(1, 4)]] as $hand) {
        [$state, $game] = setupSelection($hand);
        try {
            $state->actForceRemainingCardsToVirus(1);
            throw new RuntimeException('Invalid red forcing should be rejected');
        } catch (UserException) {
            check(!$game->cardManager->calls, 'Invalid red forcing must not play cards');
        }
    }

    foreach ([[], [makeCard(10, 2), makeCard(11, 3)]] as $played) {
        [$state, $game] = setupSelection([makeCard(1, 4, true)]);
        $game->cardManager->played = $played;
        check($state->getArgs(1)['forceRemainingType'] === null, 'No resource color or mixed colors must hide forcing');
        try {
            $state->actForceRemainingCards(1);
            throw new RuntimeException('Invalid forcing should be rejected');
        } catch (UserException) {
            check(!$game->cardManager->calls, 'Invalid forcing must not play cards');
        }
    }
    [$state, $game] = setupSelection([makeCard(1, 4, true), makeCard(2, 2)]);
    $game->cardManager->played = [makeCard(10, 2)];
    check($state->getArgs(1)['forceRemainingType'] === null, 'Playable non-material cards must hide forcing');

    [$state, $game] = setupSelection([makeCard(1, 4, true), makeCard(2, 3)]);
    $game->cardManager->played = [makeCard(10, 2)];
    check($state->getArgs(1)['forceRemainingType'] === 2, 'Unplayable non-material cards must not hide forcing');
    $state->actForceRemainingCards(1);
    check($game->cardManager->calls === [[1, 1]], 'Forcing must play only playable material cards');
    check(array_column($game->cardManager->hand, 'id') === [2], 'Unplayable cards must stay in hand');

    foreach ([Constants::CARD_TYPE_PROPAGANDA => true, Constants::ACTION_DRAW => false] as $action => $expected) {
        [$state, $game] = setupSelection([]);
        $card = makeCard(10, 2, true);
        $card->draw = 2;
        $game->cardManager->played = [$card];
        $game->propagandaCounter = $game->hackingCounter = $game->corruptionCounter = new stdClass();
        $game->contextManager->logs = [[
            'player' => 1, 'resolved' => false, 'param1' => 10,
            'param3' => json_encode([[$action, 2]]),
        ]];
        check(isset($game->cardManager->getCancelablePlayedCards(1)[10]) === $expected, 'Cancellation must follow the chosen effect, not the printed draw alternative');
    }

    echo "Server selection tests passed: previews, selectable cards, bulk selection, choices, validation and immediate effects.\n";
}
