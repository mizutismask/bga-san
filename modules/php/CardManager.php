<?php

namespace Bga\Games\San;

use Bga\Games\San\DeckManager;
use Constants;

const TABLE_CARD = "card";

class CardManager extends DeckManager {
    const RIVER_SIZE = 6;

    public function getTotalCardsForPlayer(int $playerId): int {
        $total = 0;
        foreach ([Constants::MATERIAL_LOCATION_PLAYER_DECK, Constants::MATERIAL_LOCATION_HAND, Constants::MATERIAL_LOCATION_PLAYER_DISCARD, Constants::MATERIAL_LOCATION_PLAYER_PLAY_AREA] as $location) {
            $total += $this->countCardsInLocation($this->game->getPlayerLocation($location, $playerId));
        }
        return $total;
    }

    public function getPlayerHand(int $playerId) {
        return $this->cast($this->deck->getCardsInLocation("hand_{$playerId}"));
    }

    public function dealHands($notify = false) {
        $players = $this->game->loadPlayersBasicInfos();
        foreach ($players as $playerId => $player) {
            $qty = $this->getPlayerHandSize($playerId);
            $this->addCardsToHand($qty, $playerId, $notify);
        }
    }

    public function moveActionCardToPlayerHand(int $cardId, int $playerId, bool $faceDown = false) {
        $this->moveCardToPlayerHand($cardId, $playerId, $faceDown, clienttranslate('${player_name} takes an action card'));
    }

    public function getPlayerHandSize(int $playerId) {
        return $this->game->handSizeCounter->get($playerId);
    }

    /**
     * Complete hand in deckbuilding style, pick in the deck all that’s available then shuffle and complete if necessary
     * @return void 
     */
    public function replenishHands(int $playerId): void {
        $goal = $this->getPlayerHandSize($playerId);
        $cardsCount = count($this->getCardsInLocation($this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_HAND, $playerId)));
        if ($cardsCount < $goal) {
            $deckLocation = $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DECK, $playerId);
            $cardsNeeded = $goal - $cardsCount;
            $availableCards = $this->countCardsInLocation($deckLocation);
            if ($availableCards < $cardsNeeded) {
                if ($availableCards > 0) {
                    $this->addCardsToHand($availableCards, $playerId, true);
                    $cardsNeeded -= $availableCards;
                }
                $discardLocation = $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DISCARD, $playerId);
                $this->deck->moveAllCardsInLocation($discardLocation, $deckLocation);
                $this->deck->shuffle($deckLocation);
                $this->game->notify->player($playerId, 'playerDeckShuffled', '', [
                    'playerId' => $playerId,
                    'count' => $this->countCardsInLocation($deckLocation),
                ]);
            }
            $this->addCardsToHand($cardsNeeded, $playerId, true);
        }
    }

    public function getPlayedCards(int $playerId, bool $withCopiedEffects = false) {
        $cards = $this->cast($this->deck->getCardsInLocation($this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_PLAY_AREA, $playerId)));
        $choices = [];
        foreach ($this->game->contextManager->getAllContextLogs('playCard') as $context) {
            if ((int) $context['player'] === $playerId && !$context['resolved']) {
                $choices[(int) $context['param1']] ??= (int) $context['param2'];
            }
        }
        foreach ($cards as $card) {
            if ($card->chooseOne) {
                $card->choice = $choices[$card->id] ?? 0;
            }
        }
        if (!$withCopiedEffects) {
            $copies = $this->game->globals->get(Constants::GLB_COPIED_PLAYED_CARDS, []);
            foreach ($cards as $card) {
                if (isset($copies[$card->id])) {
                    $card->copiedCard = (object) (array) $copies[$card->id];
                    $card->copiedCard->choice = $choices[$card->id] ?? 0;
                }
            }
            return $cards;
        }
        $copies = $this->game->globals->get(Constants::GLB_COPIED_PLAYED_CARDS, []);
        foreach ($cards as $key => $card) {
            if (isset($copies[$card->id])) {
                $cards[$key] = clone $card;
                foreach ((array) $copies[$card->id] as $property => $value) {
                    if (!in_array($property, ['id', 'location', 'location_arg'], true)) {
                        $cards[$key]->$property = $value;
                    }
                }
            }
        }
        return $cards;
    }

    public function filterPlayableCards(array $cards, int $playerId, array $selected = []): array {
        $restricted = [Constants::CARD_TYPE_PROPAGANDA, Constants::CARD_TYPE_HACKING, Constants::CARD_TYPE_CORRUPTION];
        $played = array_merge(array_values($this->getPlayedCards($playerId, true)), $selected);
        foreach ($played as $card) {
            if ($card->specialEffect === Constants::SPECIAL_EFFECT_PLAY_ALL_CARD_TYPES) {
                return $cards;
            }
        }
        $type = null;
        foreach ($played as $card) {
            if (in_array($card->type_arg, $restricted, true)) {
                $type = $card->type_arg;
                break;
            }
        }
        return array_values(array_filter($cards, fn($card) => $type === null
            || !in_array($card->type_arg, $restricted, true) || $card->type_arg === $type));
    }

    public function playCard(SanCard $card, int $choice, int $activePlayerId) {
        if (!$this->filterPlayableCards([$card], $activePlayerId)) {
            throw new \Bga\GameFramework\UserException(clienttranslate('Only one color can be played per turn'));
        }
        $isCopy = isset($this->game->globals->get(Constants::GLB_COPIED_PLAYED_CARDS, [])[$card->id]);
        if (!$isCopy) {
            $revealed = $this->game->globals->get('revealedPlayedCards', []);
            $this->game->globals->set('revealedPlayedCards', array_values(array_diff($revealed, [$card->id])));
            $location = $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_PLAY_AREA, $activePlayerId);
            $this->moveCardToLocation($card, $location, $activePlayerId, false);
            $this->game->notify->player($activePlayerId, 'materialMove', '', [
                'type' => $this->materialType,
                'from' => $card->location,
                'fromArg' => $card->location_arg,
                'to' => $location,
                'toArg' => $activePlayerId,
                'material' => [$this->castSingle($this->deck->getCard($card->id))],
            ]);
        }

        if (!$choice) {
            $actions = [
                [Constants::CARD_TYPE_PROPAGANDA, $card->propaganda],
                [Constants::CARD_TYPE_HACKING, $card->hacking],
                [Constants::CARD_TYPE_CORRUPTION, $card->corruption],
                [Constants::ACTION_DRAW, $card->draw],
            ];
        } else {
            $actions = array_map(fn($action) => [$action, 1], $this->getChoiceActions($card, $choice));
        }

        if ($isCopy || $choice || $this->getPerCardCounter($card) !== null) {
            $this->game->contextManager->insertContextLog('playCard', $card->id, $choice, json_encode($actions));
        }
        $cancelable = $this->getCancelablePlayedCards($activePlayerId);
        $revealed = $this->game->globals->get('revealedPlayedCards', []);
        $toReveal = array_values(array_filter(
            $this->getPlayedCards($activePlayerId),
            fn($played) => !isset($cancelable[$played->id]) && !in_array($played->id, $revealed, true)
        ));
        if ($toReveal) {
            $this->revealPlayedCards($activePlayerId, $toReveal);
        }

        foreach ($actions as [$action, $amount]) {
            if ($amount && $action === Constants::ACTION_DRAW) {
                $drawn = $this->addCardsToHand($amount, $activePlayerId, true);
                if ($drawn > 0) {
                    $this->game->playerStats->inc('game_drawn_cards', $drawn, $activePlayerId);
                }
                $this->game->notify->all('msg', clienttranslate('${player_name} draws ${qty} card(s)'), [
                    'player_name' => $this->game->getPlayerNameById($activePlayerId),
                    'qty' => $amount,
                ]);
            }
        }

        $this->recalculateCounters($activePlayerId);
        if (!$isCopy && $card->location === $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DISCARD, $activePlayerId)) {
            $this->game->notifyCounterChange();
        }
    }

    private function getPerCardCounter(SanCard $card): ?int {
        return match ($card->specialEffect) {
            Constants::SPECIAL_EFFECT_PROPAGANDA_PER_PROPAGANDA_CARD => Constants::CARD_TYPE_PROPAGANDA,
            Constants::SPECIAL_EFFECT_HACKING_PER_VIRUS_CARD => Constants::CARD_TYPE_HACKING,
            Constants::SPECIAL_EFFECT_CORRUPTION_PER_CORRUPTION_CARD => Constants::CARD_TYPE_CORRUPTION,
            default => null,
        };
    }

    public function recalculateCounters(int $playerId): void {
        foreach ($this->getCounterTotals($playerId) as $name => $value) {
            $this->game->{$name . 'Counter'}->set($playerId, $value);
        }
        $this->game->globals->set(Constants::GLBL_REMAINING_DESTROYS, 0);
    }

    /** Calculate totals without playing selected cards or modifying the committed counters. */
    public function getCounterTotals(int $playerId, array $selectedCards = []): array {
        $cards = array_merge(array_values($this->getPlayedCards($playerId, true)), $selectedCards);
        $typeCounts = array_count_values(array_column($cards, 'type_arg'));
        $recordedActions = [];
        foreach ($this->game->contextManager->getAllContextLogs('playCard') as $context) {
            if ((int) $context['player'] === $playerId && !$context['resolved']) {
                $recordedActions[(int) $context['param1']] ??= json_decode($context['param3'], true, 512, JSON_THROW_ON_ERROR);
            }
        }
        foreach ($selectedCards as $card) {
            if ($card->chooseOne) {
                $recordedActions[$card->id] = $card->choice
                    ? array_map(fn($action) => [$action, 1], $this->getChoiceActions($card, $card->choice))
                    : [];
            }
        }

        $totals = [
            Constants::CARD_TYPE_PROPAGANDA => 0,
            Constants::CARD_TYPE_HACKING => 0,
            Constants::CARD_TYPE_CORRUPTION => 0,
        ];
        $income = 0;
        foreach ($cards as $card) {
            $actions = $recordedActions[$card->id] ?? [
                [Constants::CARD_TYPE_PROPAGANDA, $card->propaganda],
                [Constants::CARD_TYPE_HACKING, $card->hacking],
                [Constants::CARD_TYPE_CORRUPTION, $card->corruption],
            ];
            $perCardCounter = $this->getPerCardCounter($card);
            foreach ($actions as [$action, $amount]) {
                if (isset($totals[$action]) && $action !== $perCardCounter) {
                    $totals[$action] += $amount;
                }
            }
            if ($perCardCounter !== null) {
                $totals[$perCardCounter] += $typeCounts[$card->type_arg];
            }
            $income += $card->income;
        }

        return [
            'propaganda' => $totals[Constants::CARD_TYPE_PROPAGANDA],
            'hacking' => $totals[Constants::CARD_TYPE_HACKING],
            'corruption' => $totals[Constants::CARD_TYPE_CORRUPTION],
            'income' => $income,
        ];
    }

    private function getChoiceActions(SanCard $card, int $choice) {
        if ((int) $card->cardCategory === Constants::CARD_TYPE_HARDWARE) {
            return match ($choice) {
                1 => [Constants::CARD_TYPE_PROPAGANDA],
                2 => [Constants::CARD_TYPE_HACKING],
                3 => [Constants::CARD_TYPE_CORRUPTION],
                default => [],
            };
        } else {
            return match ($card->type) {
                37 => $choice == 1 ? [Constants::CARD_TYPE_PROPAGANDA, Constants::CARD_TYPE_PROPAGANDA] : [Constants::ACTION_DRAW, Constants::ACTION_DRAW],
                38 => $choice == 1 ? [Constants::CARD_TYPE_PROPAGANDA, Constants::CARD_TYPE_PROPAGANDA] : [Constants::ACTION_DRAW, Constants::ACTION_DRAW],
                47 => $choice == 1 ? [Constants::CARD_TYPE_HACKING, Constants::CARD_TYPE_HACKING] : [Constants::ACTION_DRAW, Constants::ACTION_DRAW],
                48 => $choice == 1 ? [Constants::CARD_TYPE_HACKING, Constants::CARD_TYPE_HACKING] : [Constants::ACTION_DRAW, Constants::ACTION_DRAW],
                57 => $choice == 1 ? [Constants::CARD_TYPE_CORRUPTION, Constants::CARD_TYPE_CORRUPTION] : [Constants::ACTION_DRAW, Constants::ACTION_DRAW],
                58 => $choice == 1 ? [Constants::CARD_TYPE_CORRUPTION, Constants::CARD_TYPE_CORRUPTION] : [Constants::ACTION_DRAW, Constants::ACTION_DRAW],
                default => [],
            };
        }
    }

    public function getCancelablePlayedCards(int $playerId): array {
        $contexts = [];
        foreach ($this->game->contextManager->getAllContextLogs('playCard') as $context) {
            if ((int) $context['player'] === $playerId && !$context['resolved']) {
                $contexts[(int) $context['param1']] ??= $context;
            }
        }

        $counters = [
            Constants::CARD_TYPE_PROPAGANDA => $this->game->propagandaCounter,
            Constants::CARD_TYPE_HACKING => $this->game->hackingCounter,
            Constants::CARD_TYPE_CORRUPTION => $this->game->corruptionCounter,
        ];

        $copies = $this->game->globals->get(Constants::GLB_COPIED_PLAYED_CARDS, []);
        $sources = $this->game->globals->get(Constants::GLB_COPIED_PLAYED_CARD_SOURCES, []);
        $playedCards = $this->game->cardManager->getPlayedCards($playerId);
        $cancelable = [];
        foreach ($playedCards as $card) {
            $effectCard = isset($copies[$card->id]) ? (object) $copies[$card->id] : $card;
            $context = $contexts[$card->id] ?? null;
            $actions = $context !== null
                ? json_decode($context['param3'], true, 512, JSON_THROW_ON_ERROR)
                : [
                    [Constants::CARD_TYPE_PROPAGANDA, $card->propaganda],
                    [Constants::CARD_TYPE_HACKING, $card->hacking],
                    [Constants::CARD_TYPE_CORRUPTION, $card->corruption],
                    [Constants::ACTION_DRAW, $card->draw],
                ];

            // Keep irreversible plays in place so their effects cannot be repeated.
            foreach ($actions as [$action, $amount]) {
                if ($amount && !isset($counters[$action])) {
                    continue 2;
                }
            }
            // Recorded actions identify reversible choices and per-card effects.
            if (
                ($effectCard->draw && $context === null) || $effectCard->destroyCards
                || in_array($effectCard->specialEffect, [Constants::SPECIAL_EFFECT_CORRUPT_FROM_HAND, Constants::SPECIAL_EFFECT_PLAY_FROM_DISCARD], true)
                || ($effectCard->specialEffect && $context === null && !in_array($effectCard->specialEffect, [Constants::SPECIAL_EFFECT_COPY_PLAYED_CARD, Constants::SPECIAL_EFFECT_COPY_RIVER_CARD], true))
            ) {
                continue;
            }

            $cancelable[$card->id] = true;
        }

        // An irreversible copy also locks its source, including chains of copies.
        foreach ($playedCards as $card) {
            if (isset($cancelable[$card->id])) {
                continue;
            }
            $sourceId = $sources[$card->id] ?? null;
            $visited = [];
            while ($sourceId !== null && !isset($visited[$sourceId])) {
                $visited[$sourceId] = true;
                unset($cancelable[$sourceId]);
                $sourceId = $sources[$sourceId] ?? null;
            }
        }

        return $cancelable;
    }

    public function revealPlayedCards(int $playerId, ?array $cards = null): void {
        $cards ??= $this->getPlayedCards($playerId);
        $revealed = $this->game->globals->get('revealedPlayedCards', []);
        $this->game->globals->set('revealedPlayedCards', array_values(array_unique(array_merge($revealed, array_map(fn($card) => $card->id, $cards)))));
        $location = $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_PLAY_AREA, $playerId);
        $this->game->notify->all('materialMove', '', [
            'type' => $this->materialType,
            'from' => $location,
            'fromArg' => $playerId,
            'to' => $location,
            'toArg' => $playerId,
            'material' => $cards,
        ]);
    }

    public function getCardTypeName(SanCard $card): string {
        return match ((int) $card->cardCategory) {
            Constants::CARD_TYPE_PROPAGANDA => clienttranslate('Propaganda'),
            Constants::CARD_TYPE_HACKING => clienttranslate('Hacking'),
            Constants::CARD_TYPE_CORRUPTION => clienttranslate('Corruption'),
            Constants::CARD_TYPE_HARDWARE => clienttranslate('Hardware'),
            Constants::CARD_TYPE_VIRUS => clienttranslate('Virus'),
        };
    }

    function buyCard(SanCard $card, int $activePlayerId): bool {
        $this->insertCardOnExtremePosition($card, $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DISCARD, $activePlayerId), true, true, $activePlayerId);
        $this->game->incomeCounter->inc($activePlayerId, $card->cost * -1);
        $this->game->notify->all('msg', clienttranslate('${player_name} buys a ${card_type} card for ${income}${incomeIcon}'), [
            'player_name' => $this->game->getPlayerNameById($activePlayerId),
            'card_type' => $this->getCardTypeName($card),
            'i18n' => ['card_type'],
            'incomeIcon' => 'income',
            'income' => $card->cost,
        ]);
        return $this->refillRiver();
    }

    public function hasImmediateAction(SanCard $card) {
        return $card->destroyCards || !in_array($card->specialEffect, [
            Constants::SPECIAL_EFFECT_NONE,
            Constants::SPECIAL_EFFECT_PROPAGANDA_PER_PROPAGANDA_CARD,
            Constants::SPECIAL_EFFECT_HACKING_PER_VIRUS_CARD,
            Constants::SPECIAL_EFFECT_CORRUPTION_PER_CORRUPTION_CARD,
            Constants::SPECIAL_EFFECT_PLAY_ALL_CARD_TYPES,
        ], true);
    }

    public function refillRiver() {
        $count = $this->countCardsInLocation(Constants::MATERIAL_LOCATION_RIVER);
        if ($count < CardManager::RIVER_SIZE) {
            for ($i = $count; $i < CardManager::RIVER_SIZE; $i++) {
                $emptySlot = $this->getFirstEmptySlotInLocation(CardManager::RIVER_SIZE, Constants::MATERIAL_LOCATION_RIVER);
                $card = $this->castSingle($this->deck->pickCardForLocation(Constants::MATERIAL_LOCATION_DECK, Constants::MATERIAL_LOCATION_RIVER, $emptySlot), true);
                if ($card === null) {
                    // Deck exhaustion ends the game by comparing the three victory requirements.
                    $this->game->resolveRiverExhaustion();
                    return false;
                }
                $this->game->notify->all('materialMove', '', [
                    'type' => $this->materialType,
                    'from' => Constants::MATERIAL_LOCATION_DECK,
                    'to' => Constants::MATERIAL_LOCATION_RIVER,
                    'toArg' => $emptySlot,
                    'material' => [$card],
                ]);
            }
            $this->game->notify->all('riverDeckUpdated', '', [
                'topCard' => $this->getTopOfLocation(Constants::MATERIAL_LOCATION_DECK),
                'count' => $this->countCardsInLocation(Constants::MATERIAL_LOCATION_DECK),
            ]);
        }
        return true;
    }

    public function discardPlayedCards(int $activePlayerId): void {
        $cards = $this->getPlayedCards($activePlayerId);
        $copies = $this->game->globals->get(Constants::GLB_COPIED_PLAYED_CARDS, []);
        $discardedCardIds = [];
        foreach ($cards as $card) {
            $effectCard = $copies[$card->id] ?? $card;
            if ($effectCard->trashAfterUse) {
                $this->destroyCard($card, true, $activePlayerId, true);
            } else {
                $discardedCardIds[] = $card->id;
            }
        }
        if ($discardedCardIds) {
            $discardLocation = $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_DISCARD, $activePlayerId);
            $this->deck->moveCards($discardedCardIds, $discardLocation, $activePlayerId);
            $this->game->notify->all('materialMove', '', [
                'playerId' => $activePlayerId,
                'player_name' => $this->game->getPlayerNameById($activePlayerId),
                'type' => $this->materialType,
                'from' => $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_PLAY_AREA, $activePlayerId),
                'fromArg' => $activePlayerId,
                'to' => $discardLocation,
                'toArg' => $activePlayerId,
                'material' => $this->cast($this->deck->getCards($discardedCardIds)),
            ]);
        }
        $this->game->globals->delete(Constants::GLB_COPIED_PLAYED_CARDS);
        $this->game->globals->delete(Constants::GLB_COPIED_PLAYED_CARD_SOURCES);
        $this->game->notifyCounterChange();
    }

    public function destroyCard(SanCard $card, bool $notify, int $playerId, bool $trashAfterUse = false) {
        $this->moveCardToLocation(
            $card,
            Constants::MATERIAL_LOCATION_DESTROYED,
            0,
            $notify,
            $playerId,
            $trashAfterUse ? clienttranslate('A ${cardType} card is destroyed after use') : clienttranslate('A ${cardType} card is destroyed'),
            ['cardType' => $this->getCardTypeName($card)]
        );
        $this->game->playerStats->inc('game_destroyed_cards', 1, $playerId);
        $this->game->notifyCounterChange();
    }

    public function corruptCard(SanCard $card, int $slot, int $playerId, bool $fromHand = false): bool {
        $slot = $this->game->mirrorSlot($slot, $playerId);
        $position = count($this->getCorruptedCardsOnSlot($slot, $playerId)) + 1;
        if ($position > 2) {
            throw new \Bga\GameFramework\UserException(clienttranslate('You can only corrupt 2 cards per slot'));
        }
        $this->moveCardToLocation($card, $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_CORRUPTION, $playerId), $slot * 10 + $position, true, $playerId);
        if (!$fromHand) {
            $this->game->corruptionCounter->inc($playerId, -3);
        }
        $corruptedCount = $this->countCardsInLocation(
            $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_CORRUPTION, $playerId)
        );
        $message = $fromHand
            ? clienttranslate('${player_name} corrupts a card from his hand (${corruptedCount}/12)')
            : clienttranslate('${player_name} corrupts a card (${corruptedCount}/12)');
        $this->game->notify->all('msg', $message, [
            'player_name' => $this->game->getPlayerNameById($playerId),
            'corruptedCount' => $corruptedCount,
        ]);
        if ($corruptedCount >= 12) {
            $this->game->announceEndCondition(Constants::WINNING_TYPE_CORRUPTION, clienttranslate('${player_name} has corrupted twelve cards and wins the game'), [
                'player_name' => $this->game->getPlayerNameById($playerId),
            ], immediateWinnerId: $playerId);
            return true;
        }
        // Direct victory takes priority over exhausting the river during a refill.
        return !$fromHand && !$this->refillRiver();
    }

    public function getCorruptedCardsOnSlot(int $slot, int $playerId): array {
        return $this->cast(
            (new QueryBuilder($this->game, $this->tableName))
                ->select($this->game->getTypicalTableFields())
                ->where('card_location', $this->game->getPlayerLocation(Constants::MATERIAL_LOCATION_PLAYER_CORRUPTION, $playerId))
                ->where('card_location_arg', '>=', $slot * 10 + 1)
                ->where('card_location_arg', '<=', $slot * 10 + 2)
                ->get()
        );
    }
}
