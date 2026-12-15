import { Game } from '../Game'
import { SanCard, SanPlayer, PlayerTurnArgs } from '../types'
import {
	CARD_TYPE_CORRUPTION, CARD_TYPE_PROPAGANDA, CARD_TYPE_HACKING,
	CARD_TYPE_VIRUS, CARD_TYPE_HARDWARE, SPECIAL_EFFECT_PLAY_FROM_DISCARD, getCardTypeName
} from '../constants'

export class PlayerTurn {
	private active = false
	private clearCardClicks: (() => void)[] = []

	constructor(private game: Game, private bga: Bga<SanPlayer, Gamedatas<SanPlayer>>) {}

	onEnteringState(args: PlayerTurnArgs, isCurrentPlayerActive: boolean) {
		isCurrentPlayerActive = isCurrentPlayerActive && !this.game.isAnyTypeOfReplay()
		this.active = isCurrentPlayerActive
		this.game.updateProgressionCost(isCurrentPlayerActive ? args.propagandaCost : null)
		for (const [typeArg, button] of Object.entries(this.game.playerTables[this.game.getPlayerId()]?.playAllButtons ?? {})) {
			button.disabled = !isCurrentPlayerActive || !args.playAllTypes.includes(Number(typeArg))
		}
		if (!isCurrentPlayerActive) return
		if (args.selectableHandCards.length === 0) {
			this.bga.statusBar.setTitle(_('You have no more playable cards'))
		}

		const stock = this.game.playerTables[this.game.getPlayerId()]?.handStock
		if (!stock) return
		this.game.setMainCounterValues(args.selectionCounters)
		const selectedChoices = new Map(args.selectedCards.map(card => [card.id, card.choice ?? 0]))
		stock.onSelectionChange = undefined
		stock.setSelectionMode(args.selectableHandCards.length ? 'multiple' : 'none', args.selectableHandCards)
		stock.unselectAll(true)
		for (const card of stock.getCards()) {
			card.choice = selectedChoices.get(card.id) ?? 0
			this.showChoice(card, card.choice)
			if (selectedChoices.has(card.id)) stock.selectCard(card, true)
		}

		const sendSelection = (cards = stock.getSelection()) => {
			if (!this.active || !this.bga.actions.checkAction('actSelectCards', true)) return
			return this.game.takeAction('actSelectCards', {
				cardIds: cards.map(card => card.id).join(','),
				choices: cards.map(card => card.choice ?? 0).join(',')
			})
		}
		stock.onSelectionChange = () => sendSelection()

		// Desktop players can opt into single-click play instead of selection.
		for (const card of args.selectableHandCards) {
			const element = this.game.cardsManager.getCardElement(card)
			if (!element) continue
			let timer: ReturnType<typeof setTimeout> | undefined
			const click = (event: MouseEvent) => {
				event.stopImmediatePropagation()
				if (!this.active || !this.bga.actions.checkAction('actSelectCards', true)) return
				if (this.game.isImmediateCardPlayEnabled()) {
					if (event.detail >= 2) return
					void this.game.playCardWithConfirmation(card, 'actPlayCard', {
						cardId: card.id, choice: selectedChoices.get(card.id) ?? 0
					})
					return
				}
				if (card.chooseOne && !selectedChoices.get(card.id)) {
					const handCard = stock.getCards().find(other => other.id === card.id)
					if (handCard) stock.selectCard(handCard)
					return
				}
				if (timer !== undefined) clearTimeout(timer)
				if (event.detail >= 2) {
					timer = undefined
					void this.game.playCardWithConfirmation(card, 'actPlayCard', {
						cardId: card.id, choice: selectedChoices.get(card.id) ?? 0
					})
					return
				}
				timer = setTimeout(() => {
					timer = undefined
					if (!this.active || !this.bga.actions.checkAction('actSelectCards', true)) return
					const handCard = stock.getCards().find(other => other.id === card.id)
					if (!handCard) return
					if (stock.getSelection().some(other => other.id === card.id)) stock.unselectCard(handCard)
					else stock.selectCard(handCard)
				}, 500)
			}
			element.addEventListener('click', click, true)
			this.clearCardClicks.push(() => {
				if (timer !== undefined) clearTimeout(timer)
				element.removeEventListener('click', click, true)
			})
		}

		if (args.canPlaySelected) {
			this.bga.statusBar.addActionButton(_('Play selected cards'), async () => {
				if (args.selectedCards.some(card => card.specialEffect === SPECIAL_EFFECT_PLAY_FROM_DISCARD) && this.game.isDiscardEmpty()) {
					const confirmed = await this.bga.dialogs.confirmation(
						_('Your discard pile is empty, so this card cannot play a card from it. Play it anyway?')
					)
					if (!confirmed) return
				}
				return this.game.takeAction('actPlaySelected')
			}, { id: 'buttonPlaySelected', color: 'primary' })
		}

		const resourceIcons = { [CARD_TYPE_CORRUPTION]: 2, [CARD_TYPE_PROPAGANDA]: 4, [CARD_TYPE_HACKING]: 3 }
		for (const typeArg of args.playAllTypes) {
			const resourceIcon = resourceIcons[typeArg]
			const cardTypeIcon = resourceIcon
				? `<span class="game-symbol game-symbol-${resourceIcon}" aria-hidden="true"></span>`
				: '<span class="virus-card-chip" aria-hidden="true"></span>'
			const label = this.bga.gameui.format_string(_('Play all ${cardTypeIcon}'), { cardTypeIcon })
			this.bga.statusBar.addActionButton(
				`<span class="play-type-button-content">${label}</span>`,
				() => this.game.takeAction('actPlayAll', { typeArg }),
				{
					id: `buttonPlayType${typeArg}`,
					color: 'secondary',
					classes: 'play-type-button',
					title: this.bga.gameui.format_string(_('Play all ${type} cards'), { type: getCardTypeName(typeArg) })
				}
			)
		}

		if (args.forceRemainingType !== null) {
			const type = `<span class="game-symbol game-symbol-${resourceIcons[args.forceRemainingType]}" aria-hidden="true"></span>`
			this.bga.statusBar.addActionButton(
				this.bga.gameui.format_string(_('Force remaining cards to ${type}'), { type }),
				() => this.game.takeAction('actForceRemainingCards'),
				{ id: 'buttonForceRemaining', color: 'secondary' }
			)
		}
		if (args.selectableHandCards.length > 0 && args.selectableHandCards.every(card => Number(card.type_arg) === CARD_TYPE_HARDWARE && card.chooseOne)) {
			const remaining = args.selectableHandCards.length
			const propaganda = args.selectionCounters.propaganda - args.selectedCards.filter(card => card.choice === 1).length
			const corruption = args.selectionCounters.corruption - args.selectedCards.filter(card => card.choice === 3).length
			let propagandaAddsProgress = false
			if (args.forceRemainingType === CARD_TYPE_PROPAGANDA || args.forceRemainingType === null) {
				const playerId = this.game.getPlayerId()
				const player = this.game.gamedatas.players[playerId]
				const bySlot = new Map(this.game.river.getCards().map(card => [Number(card.location_arg), card]))
				let totalCost = 0
				for (let step = Number(player.propagandaProgress) + 1; step <= 6; step++) {
					const slot = Number(player.playerNo) === 1 ? step : 7 - step
					const card = bySlot.get(slot)
					if (!card) break
					totalCost += this.game.getRiverCrossingCost(card, playerId)
					if (totalCost > propaganda + remaining) break
					if (totalCost > propaganda) {
						propagandaAddsProgress = true
						break
					}
				}
			}
			const corruptionAddsAction = Math.floor((corruption + remaining) / 3) > Math.floor(corruption / 3)
			if ((args.forceRemainingType === CARD_TYPE_PROPAGANDA && !propagandaAddsProgress)
				|| (args.forceRemainingType === CARD_TYPE_CORRUPTION && !corruptionAddsAction)
				|| (args.forceRemainingType === null && !propagandaAddsProgress && !corruptionAddsAction)) {
				const virus = `<span class="game-symbol game-symbol-${resourceIcons[CARD_TYPE_HACKING]}" aria-hidden="true"></span>`
				this.bga.statusBar.addActionButton(
					this.bga.gameui.format_string(_('Force remaining cards to ${type}'), { type: virus }),
					async () => {
						await sendSelection(args.selectableHandCards.map(card => ({ ...card, choice: 2 })))
						return this.game.takeAction('actPlaySelected')
					},
					{ id: 'buttonForceRemainingVirus', color: 'secondary' }
				)
			}
		}

		if (args.canPass) {
			this.bga.statusBar.addActionButton(_('End my turn'), () => this.game.takeAction('actPass'), {
				id: 'buttonPass',
				color: 'primary',
				confirm: () => {
					const warnings: string[] = []
					const propaganda = args.selectionCounters.propaganda
					if (propaganda > 0 && propaganda < args.propagandaCost) {
						warnings.push(_('You do not have enough propaganda to advance on the track.'))
					}
					if (args.selectableHandCards.some(card => Number(card.type_arg) === CARD_TYPE_VIRUS)) {
						warnings.push(_('You still have Virus cards in your hand.'))
					}
					return warnings.length ? [...warnings, _('Validate your choices anyway?')].join(' ') : undefined
				}
			})
		}
		this.bga.statusBar.addActionButton(_('Cancel'), () => this.game.takeAction('actResetPlayerTurn'), {
			id: 'buttonReset', color: 'alert', disabled: !args.canResetTurn
		})
		$("buttonReset").title=_("Adding corruption, propaganda or hacking is cancellable, other actions are not")

		const pending = stock.getSelection().find(card => card.chooseOne && !card.choice)
		const anchor = pending && this.game.cardsManager.getCardElement(pending)
		if (pending && anchor) {
			this.game.choicePanel.open(pending, anchor, choice => {
				pending.choice = choice
				void sendSelection()
			}, () => { void sendSelection(stock.getSelection().filter(card => card.id !== pending.id)) })
		}
	}

	private showChoice(card: SanCard, choice: number) {
		const element = this.game.cardsManager.getCardElement(card)?.querySelector('.front > .card-choices')
		element?.classList.toggle('has-selected-choice', choice > 0)
		element?.querySelectorAll<HTMLElement>('.card-choice').forEach((zone, index) => {
			zone.classList.toggle('selected-choice', index + 1 === choice)
			zone.setAttribute('aria-pressed', String(index + 1 === choice))
		})
	}

	onLeavingState() {
		this.active = false
		for (const button of Object.values(this.game.playerTables[this.game.getPlayerId()]?.playAllButtons ?? {})) {
			button.disabled = true
		}
		this.clearCardClicks.forEach(clear => clear())
		this.clearCardClicks = []
		this.game.choicePanel.close()
		const stock = this.game.playerTables[this.game.getPlayerId()]?.handStock
		if (stock) {
			stock.onSelectionChange = undefined
			stock.setSelectionMode('none')
			stock.getCards().forEach(card => this.showChoice(card, 0))
		}
	}
}
