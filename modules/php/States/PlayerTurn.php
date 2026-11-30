<?php

declare(strict_types=1);

namespace Bga\Games\San\States;

use Bga\GameFramework\Actions\Types\IntArrayParam;
use Bga\GameFramework\Actions\Types\IntParam;
use Bga\GameFramework\StateType;
use Bga\GameFramework\States\GameState;
use Bga\GameFramework\States\PossibleAction;
use Bga\GameFramework\UserException;
use Bga\Games\San\Game;
use Bga\Games\San\SanCard;
use Constants;

class PlayerTurn extends GameState {
    private const SELECTED_CARDS = 'selectedHandCards';
    private const PENDING_CARDS = 'pendingSelectedCards';
    private const RESTRICTED_CARD_TYPES = [
        Constants::CARD_TYPE_PROPAGANDA,
        Constants::CARD_TYPE_HACKING,
        Constants::CARD_TYPE_CORRUPTION,
    ];

    function __construct(protected Game $game) {
        parent::__construct(
            $game,
            id: Constants::STATE_ID_PLAYER_TURN,
            type: StateType::ACTIVE_PLAYER,
            description: clienttranslate(_('${actplayer} must play cards from his hand')),
            descriptionMyTurn: clienttranslate('${you} must play cards from your hand'),
        );
    }

    function onEnteringState(int $activePlayerId, array $args) {
        $pending = $this->game->globals->get(Constants::GLB_CARD_TO_AUTO_PLAY);
        if ($pending === null) {
            return $this->playPendingSelection($activePlayerId);
        }
        $this->game->globals->delete(Constants::GLB_CARD_TO_AUTO_PLAY);
        $nextState = $this->actPlayCard($pending['cardId'], $pending['choice'], $activePlayerId, [
            'selectableHandCards' => $this->game->cardManager->getPlayedCards($activePlayerId, true),
        ]);
        if ($nextState === ImmediateAction::class) {
            $this->game->globals->set(Constants::GLB_CURRENT_CARD, $this->game->cardManager->getCard($pending['cardId']));
        }
        return $nextState;
    }

    public function getArgs(int $activePlayerId): array {
        $hasPlayed = !empty($this->game->cardManager->getPlayedCards($activePlayerId));
        $selected = $this->getSelectedCards($activePlayerId);
        $bulkPlayableCards = array_filter(
            $this->getPossibleCards($activePlayerId),
            fn($card) => !$card->chooseOne && $card->type_arg !== Constants::CARD_TYPE_HARDWARE
        );
        return [
            'canPass' => $hasPlayed && !$selected,
            'propagandaCost' => $this->game->getPropagandaCost($activePlayerId),
            'canResetTurn' => $hasPlayed || !empty($selected),
            'selectableHandCards' => $this->getPossibleCards($activePlayerId, $selected),
            'selectedCards' => $selected,
            'selectionCounters' => $this->game->cardManager->getCounterTotals($activePlayerId, $selected),
            'canPlaySelected' => !empty($selected) && !array_filter($selected, fn($card) => $card->chooseOne && !$card->choice),
            'playAllTypes' => array_values(array_unique(array_column($bulkPlayableCards, 'type_arg'))),
            'forceRemainingType' => $this->getForceRemainingType($activePlayerId),
        ];
    }

    private function getForceRemainingType(int $playerId): ?int {
        $cards = $this->getPossibleCards($playerId);
        if (!$cards || array_filter($cards, fn($card) => $card->type_arg !== Constants::CARD_TYPE_HARDWARE || !$card->chooseOne)) {
            return null;
        }
        $choiceTypes = [1 => Constants::CARD_TYPE_PROPAGANDA, 2 => Constants::CARD_TYPE_HACKING, 3 => Constants::CARD_TYPE_CORRUPTION];
        $types = [];
        foreach ($this->game->cardManager->getPlayedCards($playerId, true) as $card) {
            $type = $card->type_arg === Constants::CARD_TYPE_HARDWARE
                ? ($choiceTypes[$card->choice ?? 0] ?? null)
                : $card->type_arg;
            if (in_array($type, self::RESTRICTED_CARD_TYPES, true)) {
                $types[$type] = true;
            }
        }
        return count($types) === 1 ? array_key_first($types) : null;
    }

    #[PossibleAction]
    public function actForceRemainingCards(int $activePlayerId) {
        $type = $this->getForceRemainingType($activePlayerId);
        if ($type === null) {
            throw new UserException(clienttranslate('You cannot force the remaining cards to one type'));
        }
        $choice = match ($type) {
            Constants::CARD_TYPE_PROPAGANDA => 1,
            Constants::CARD_TYPE_HACKING => 2,
            Constants::CARD_TYPE_CORRUPTION => 3,
        };
        $cards = $this->getPossibleCards($activePlayerId);
        $this->actSelectCards(array_column($cards, 'id'), array_fill(0, count($cards), $choice), $activePlayerId);
        return $this->actPlaySelected($activePlayerId);
    }

    private function getSelectedCards(int $playerId): array {
        $choices = $this->game->globals->get(self::SELECTED_CARDS, []);
        if (!$choices) {
            return [];
        }
        $hand = array_column($this->game->cardManager->getPlayerHand($playerId), null, 'id');
        $selected = [];
        foreach ($choices as $id => $choice) {
            if (isset($hand[$id])) {
                $card = clone $hand[$id];
                $card->choice = $choice;
                $selected[] = $card;
            }
        }
        return $selected;
    }

    #[PossibleAction]
    public function actSelectCards(#[IntArrayParam] array $cardIds, #[IntArrayParam] array $choices, int $activePlayerId) {
        if (count($cardIds) !== count($choices) || count(array_unique($cardIds)) !== count($cardIds)) {
            throw new UserException(clienttranslate('Select cards to play'));
        }
        $hand = array_column($this->game->cardManager->getPlayerHand($activePlayerId), null, 'id');
        $selected = [];
        foreach ($cardIds as $index => $id) {
            $card = isset($hand[$id]) ? clone $hand[$id] : null;
            if ($card === null) {
                throw new UserException(clienttranslate('You cannot play this card'));
            }
            $maxChoice = $card->chooseOne ? ($card->type_arg === Constants::CARD_TYPE_HARDWARE ? 3 : 2) : 0;
            if ($choices[$index] < 0 || $choices[$index] > $maxChoice) {
                throw new UserException(clienttranslate('You must choose which option to play'));
            }
            $card->choice = $choices[$index];
            $selected[] = $card;
        }
        // If the all-types card is deselected, keep only a legal combination.
        $possibleIds = array_column($this->getPossibleCards($activePlayerId, $selected), 'id');
        $accepted = array_filter($selected, fn($card) => in_array($card->id, $possibleIds, true));
        if ($accepted) {
            $this->game->globals->set(self::SELECTED_CARDS, array_column($accepted, 'choice', 'id'));
        } else {
            $this->game->globals->delete(self::SELECTED_CARDS);
        }
        return PlayerTurn::class;
    }

    #[PossibleAction]
    public function actPlaySelected(int $activePlayerId) {
        $cards = $this->getSelectedCards($activePlayerId);
        if (!$cards || array_filter($cards, fn($card) => $card->chooseOne && !$card->choice)) {
            throw new UserException(clienttranslate('Select cards and choose their effects before playing'));
        }
        $pending = array_map(fn($card) => [
            'cardId' => $card->id,
            'choice' => $card->choice,
            'unlock' => $card->specialEffect === Constants::SPECIAL_EFFECT_PLAY_ALL_CARD_TYPES,
        ], $cards);
        // Play the all-types card before the cards that depend on its effect.
        usort($pending, fn($a, $b) => (int) $b['unlock'] <=> (int) $a['unlock']);
        $this->game->globals->delete(self::SELECTED_CARDS);
        $this->game->globals->set(self::PENDING_CARDS, $pending);
        return $this->playPendingSelection($activePlayerId);
    }

    private function playPendingSelection(int $activePlayerId) {
        $pending = $this->game->globals->get(self::PENDING_CARDS, []);
        if (!$pending) {
            return;
        }
        while ($pending) {
            $next = array_shift($pending);
            if ($pending) {
                $this->game->globals->set(self::PENDING_CARDS, $pending);
            } else {
                $this->game->globals->delete(self::PENDING_CARDS);
            }
            // An intervening immediate effect may have removed another selected card.
            $args = ['selectableHandCards' => $this->getPossibleCards($activePlayerId)];
            if (!in_array($next['cardId'], array_column($args['selectableHandCards'], 'id'), true)) {
                continue;
            }
            $nextState = $this->actPlayCard($next['cardId'], $next['choice'], $activePlayerId, $args);
            if ($nextState !== PlayerTurn::class) {
                return $nextState;
            }
        }
        return PlayerTurn::class;
    }

    #[PossibleAction]
    public function actPlayAll(#[IntParam(min: Constants::CARD_TYPE_CORRUPTION, max: Constants::CARD_TYPE_VIRUS)] int $typeArg, int $activePlayerId) {
        if ($typeArg === Constants::CARD_TYPE_HARDWARE) {
            throw new UserException(clienttranslate('You cannot play this type of card all at once'));
        }
        $cards = array_values(array_filter(
            $this->getPossibleCards($activePlayerId),
            fn($card) => $card->type_arg === $typeArg && !$card->chooseOne
        ));
        if (!$cards) {
            throw new UserException(clienttranslate('You cannot play this type of card'));
        }
        $this->actSelectCards(array_column($cards, 'id'), array_fill(0, count($cards), 0), $activePlayerId);
        return $this->actPlaySelected($activePlayerId);
    }

    #[PossibleAction]
    public function actPlayCard(int $cardId, #[IntParam(min: 0, max: 3)] ?int $choice, int $activePlayerId, array $args) {
        /** @var SanCard|null $sanCard */
        $sanCard = null;
        foreach ($args['selectableHandCards'] as $card) {
            if ($card->id === $cardId) {
                $sanCard = $card;
                break;
            }
        }
        if ($sanCard === null) {
            throw new UserException(clienttranslate('You cannot play this card'));
        }
        if ($sanCard->chooseOne && !$choice) {
            throw new UserException(clienttranslate('You must choose which option to play'));
        }
        $this->game->cardManager->playCard($sanCard, $choice, $activePlayerId);
        if ($this->game->cardManager->hasImmediateAction($sanCard)) {
            $this->game->globals->set(Constants::GLB_CURRENT_CARD, $sanCard);
            if ($sanCard->destroyCards > 0) {
                $this->game->globals->set(Constants::GLBL_REMAINING_DESTROYS, $sanCard->destroyCards);
            }
            return ImmediateAction::class;
        }
        return PlayerTurn::class;
    }

    #[PossibleAction]
    public function actPass(int $activePlayerId) {
        if ($this->getSelectedCards($activePlayerId)) {
            throw new UserException(clienttranslate('Play or deselect your selected cards first'));
        }
        $this->game->cardManager->revealPlayedCards($activePlayerId);
        $notificationArgs = [
            'player_name' => $this->game->getPlayerNameById($activePlayerId),
        ];
        foreach (['propaganda', 'hacking', 'corruption', 'income'] as $counter) {
            $value = $this->game->{$counter . 'Counter'}->get($activePlayerId);
            $notificationArgs[$counter . 'Icon'] = $value === 0 ? '' : $counter;
            $notificationArgs[$counter] = $value === 0 ? '' : $value;
        }
        $this->game->notify->all('msg', clienttranslate('Summary of the turn: ${propagandaIcon}${propaganda}${hackingIcon}${hacking}${corruptionIcon}${corruption}${incomeIcon}${income}'), $notificationArgs);
        return PlayerDecisions::class;

    }

    #[PossibleAction]
    function actResetPlayerTurn(int $activePlayerId) {
        $this->game->globals->delete(self::SELECTED_CARDS);
        $contexts = [];
        foreach ($this->game->contextManager->getAllContextLogs('playCard') as $context) {
            if ((int) $context['player'] === $activePlayerId && !$context['resolved']) {
                $contexts[(int) $context['param1']] ??= $context;
            }
        }

        $returnedIds = [];
        $hand = $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_HAND, $activePlayerId);
        $copies = $this->game->globals->get(Constants::GLB_COPIED_PLAYED_CARDS, []);
        $sources = $this->game->globals->get(Constants::GLB_COPIED_PLAYED_CARD_SOURCES, []);
        $playedCards = $this->game->cardManager->getPlayedCards($activePlayerId);
        $cancelable = $this->game->cardManager->getCancelablePlayedCards($activePlayerId);

        foreach ($playedCards as $card) {
            if (!isset($cancelable[$card->id])) {
                continue;
            }
            $context = $contexts[$card->id] ?? null;

            $this->game->cardManager->moveCardToLocation($card, $hand, $activePlayerId, false);
            $from = $card->location;
            $fromArg = $card->location_arg;
            $card->location = $hand;
            $card->location_arg = $activePlayerId;
            $this->game->notify->player($activePlayerId, 'materialMove', '', [
                'type' => Constants::MATERIAL_TYPE_CARD,
                'from' => $from,
                'fromArg' => $fromArg,
                'to' => $hand,
                'toArg' => $activePlayerId,
                'material' => [$card],
            ]);
            $returnedIds[] = $card->id;
            unset($copies[$card->id], $sources[$card->id]);
            if ($context !== null) {
                $this->game->contextManager->deleteContextLog((int) $context['id']);
            }
        }

        $this->game->globals->set(Constants::GLB_COPIED_PLAYED_CARDS, $copies);
        $this->game->globals->set(Constants::GLB_COPIED_PLAYED_CARD_SOURCES, $sources);
        $this->game->cardManager->recalculateCounters($activePlayerId);
        $revealed = $this->game->globals->get('revealedPlayedCards', []);
        $this->game->globals->set('revealedPlayedCards', array_values(array_diff($revealed, $returnedIds)));
        return PlayerTurn::class;
    }

    /**
     * This method is called each time it is the turn of a player who has quit the game (= "zombie" player).
     * You can do whatever you want in order to make sure the turn of this player ends appropriately
     * (ex: play a random card).
     * 
     * See more about Zombie Mode: https://en.doc.boardgamearena.com/Zombie_Mode
     *
     * Important: your zombie code will be called when the player leaves the game. This action is triggered
     * from the main site and propagated to the gameserver from a server, not from a browser.
     * As a consequence, there is no current player associated to this action. In your zombieTurn function,
     * you must _never_ use `getCurrentPlayerId()` or `getCurrentPlayerName()`, 
     * but use the $playerId passed in parameter and $this->game->getPlayerNameById($playerId) instead.
     */
    function zombie(int $playerId) {
        $this->game->globals->delete(self::SELECTED_CARDS);
        //plays the cards type that will give the most symbols
        $args = $this->getArgs($playerId);
        $symbols = [
            Constants::CARD_TYPE_PROPAGANDA => ['propaganda', 1],
            Constants::CARD_TYPE_HACKING => ['hacking', 2],
            Constants::CARD_TYPE_CORRUPTION => ['corruption', 3],
        ];
        $playedCards = $this->game->cardManager->getPlayedCards($playerId, true);
        $bestType = null;
        foreach ($playedCards as $card) {
            if (isset($symbols[$card->type_arg])) {
                $bestType = $card->type_arg;
                break;
            }
        }
        if ($bestType === null) {
            $scores = [
                Constants::CARD_TYPE_PROPAGANDA => $this->game->propagandaCounter->get($playerId),
                Constants::CARD_TYPE_HACKING => $this->game->hackingCounter->get($playerId),
                Constants::CARD_TYPE_CORRUPTION => $this->game->corruptionCounter->get($playerId),
            ];
            $typeCounts = array_count_values(array_column($args['selectableHandCards'], 'type_arg'));
            foreach ($args['selectableHandCards'] as $card) {
                $perCardType = match ($card->specialEffect) {
                    Constants::SPECIAL_EFFECT_PROPAGANDA_PER_PROPAGANDA_CARD => Constants::CARD_TYPE_PROPAGANDA,
                    Constants::SPECIAL_EFFECT_HACKING_PER_VIRUS_CARD => Constants::CARD_TYPE_HACKING,
                    Constants::SPECIAL_EFFECT_CORRUPTION_PER_CORRUPTION_CARD => Constants::CARD_TYPE_CORRUPTION,
                    default => null,
                };
                foreach ($symbols as $type => [$property]) {
                    if (!isset($symbols[$card->type_arg]) || $card->type_arg === $type) {
                        $scores[$type] += $perCardType === $type ? $typeCounts[$card->type_arg] : $card->$property;
                    }
                }
            }
            $bestType = array_search(max($scores), $scores, true);
        }

        while (!empty($args['selectableHandCards'])) {
            $cardToPlay = null;
            foreach ($args['selectableHandCards'] as $card) {
                if (isset($symbols[$card->type_arg]) && $card->type_arg !== $bestType) {
                    continue;
                }
                if ($card->type_arg === Constants::CARD_TYPE_HARDWARE) {
                    $cardToPlay = $card;
                    break;
                }
                if ($cardToPlay === null) {
                    $cardToPlay = $card;
                }
            }
            if ($cardToPlay === null) {
                return $this->actPass($playerId);
            }
            $choice = 0;
            if ($cardToPlay->chooseOne) {
                $choice = $cardToPlay->type_arg === Constants::CARD_TYPE_HARDWARE ? $symbols[$bestType][1] : 1;
            }
            $nextState = $this->actPlayCard($cardToPlay->id, $choice, $playerId, $args);
            if ($nextState !== PlayerTurn::class) {
                return $nextState;
            }
            $args = $this->getArgs($playerId);
        }
        return $this->actPass($playerId);
    }

    function getPossibleCards(int $activePlayerId, array $selected = []) {
        $hand = $this->game->cardManager->getPlayerHand($activePlayerId);
        $playedCards = array_merge(array_values($this->game->cardManager->getPlayedCards($activePlayerId, true)), $selected);
        foreach ($playedCards as $card) {
            if ($card->specialEffect === Constants::SPECIAL_EFFECT_PLAY_ALL_CARD_TYPES) {
                return $hand;
            }
        }
        $playedTypes = array_column($playedCards, 'type_arg');
        // Only one of Hacking, Corruption and Propaganda may be played in a turn.
        $playedRestrictedType = null;
        foreach ($playedTypes as $typeArg) {
            if (in_array($typeArg, self::RESTRICTED_CARD_TYPES, true)) {
                $playedRestrictedType = $typeArg;
                break;
            }
        }

        if ($playedRestrictedType === null) {
            return $hand;
        }

        return array_values(array_filter(
            $hand,
            fn($card) => !in_array($card->type_arg, self::RESTRICTED_CARD_TYPES, true) || $card->type_arg === $playedRestrictedType
        ));
    }
}
