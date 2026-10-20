import { Deck, HandStock } from '../../bga-cards'
import { BgaCards } from './libs'
// import { ResponsiveHandStock } from './cards/responsive-hand-stock'
import { SanCard, SanGame, SanPlayer } from './types'
import { CARD_TYPE_CORRUPTION, CARD_TYPE_PROPAGANDA, CARD_TYPE_HACKING, CARD_TYPE_HARDWARE, CARD_TYPE_VIRUS, getCardTypeName } from './constants'

/**
 * Player table.
 */
export class PlayerTable {
	public handStock?: HandStock<SanCard>
	public readonly playAllButtons: Record<number, HTMLButtonElement> = {}
	public playerDeckElement?: HTMLDivElement
	public playerDeck?: Deck<SanCard>
	public playerDiscardElement?: HTMLDivElement
	public playerDiscard?: Deck<SanCard>

	constructor(
		private game: SanGame,
		player: SanPlayer,
		cards: SanCard[] = []
	) {
		const isMyTable = Number(player.id) === game.getPlayerId()
		const ownClass = isMyTable ? 'own' : ''
		let html = `
			<a id="anchor-player-${player.id}"></a>
            <div id="player-table-${player.id}" class="player-order${player.playerNo} player-table ${player.symbol} ${ownClass}">
            </div>
        `
		dojo.place(html, 'player-tables')
		if (isMyTable) {
			this.initHand(player, cards)
		}
	}

	private initHand(player: SanPlayer, cards: SanCard[]) {
		const container = document.createElement('div')
		container.id = `hand-${player.id}`
		container.classList.add('cstm-player-hand')
		document.getElementById(`player-table-${player.id}`)!.prepend(container)

		container.insertAdjacentHTML('beforeend', `
			<div class="hand-pile player-draw-pile">
				<div class="player-deck-zone cst-block">
					<div class="zone-title">${_('Deck')}</div>
					<div id="player-draw-deck-${player.id}" class="player-draw-deck"></div>
				</div>
				<div id="player-resources-${player.id}" class="player-resources cst-block"></div>
			</div>
		`)
		this.playerDeckElement = document.getElementById(`player-draw-deck-${player.id}`) as HTMLDivElement
		const counterId = `player-draw-deck-counter-${player.id}`
		this.playerDeck = new BgaCards.Deck<SanCard>(this.game.cardsManager, this.playerDeckElement, {
			cardNumber: Number(player.remainingCardsInDeck),
			autoUpdateCardNumber: false,
			counter: { show: true, position: 'bottom-right', size: 6, counterId }
		})
		const counter = new ebg.counter()
		// Update the fake top card and thickness alongside the server-linked counter.
		for (const method of ['setValue', 'toValue'] as const) {
			const updateCounter = counter[method].bind(counter)
			counter[method] = (value: number) => {
				if (this.playerDeck!.getCardNumber() !== value) {
					void this.playerDeck!.setCardNumber(value)
				}
				updateCounter(value)
			}
		}
		counter.create(counterId, {
			value: Number(player.remainingCardsInDeck),
			playerCounter: 'remainingCardsInDeck',
			playerId: Number(player.id)
		})
		this.game.setTooltip(this.playerDeckElement.id, _('Remaining cards in deck'))

		const colorOrder = [CARD_TYPE_VIRUS, CARD_TYPE_CORRUPTION, CARD_TYPE_PROPAGANDA, CARD_TYPE_HACKING, CARD_TYPE_HARDWARE]
		const handArea = document.createElement('div')
		handArea.className = 'hand-area'
		container.appendChild(handArea)
		const handElement = document.createElement('div')
		handElement.id = `${container.id}-cards`
		handArea.appendChild(handElement)
		// Use ResponsiveHandStock instead of BgaCards.HandStock to restore the breakpoint settings.
		this.handStock = new BgaCards.HandStock<SanCard>(this.game.cardsManager, handElement, {
			sort: (a, b) => colorOrder.indexOf(Number(a.type_arg)) - colorOrder.indexOf(Number(b.type_arg)) || Number(a.type) - Number(b.type) || a.id - b.id,
			cardOverlap: 44
		})
		this.handStock.setSelectionMode('none')
		void this.handStock.addCards(cards)

		const playAllRow = document.createElement('div')
		playAllRow.className = 'hand-play-all'
		handArea.appendChild(playAllRow)
		for (const typeArg of colorOrder) {
			if (typeArg !== CARD_TYPE_HARDWARE) {
				const button = document.createElement('button')
				button.type = 'button'
				button.className = 'play-all'
				button.dataset.cardType = String(typeArg)
				button.title = typeArg === CARD_TYPE_VIRUS
					? _('Play all virus cards')
					: this.game.bga.gameui.format_string(_('Play all simple ${type} cards, others will be ignored'), { type: getCardTypeName(typeArg) })
				button.disabled = true
				button.addEventListener('click', () => this.game.takeAction('actPlayAll', { typeArg }))
				playAllRow.appendChild(button)
				this.playAllButtons[typeArg] = button
			}
		}

		container.insertAdjacentHTML('beforeend', `
			<div class="hand-pile player-discard-pile">
				<div class="player-discard-zone cst-block">
					<div class="zone-title">${_('Discard')}</div>
					<div id="player-discard-${player.id}" class="player-discard"></div>
				</div>
			</div>
		`)
		this.playerDiscardElement = document.getElementById(`player-discard-${player.id}`) as HTMLDivElement
		const discardCounterId = `player-discard-counter-${player.id}`
		this.playerDiscard = new BgaCards.Deck<SanCard>(this.game.cardsManager, this.playerDiscardElement, {
			// Start empty so the constructor never generates a fake top card.
			cardNumber: 0,
			autoUpdateCardNumber: false,
			counter: { show: true, position: 'bottom-right', size: 6, counterId: discardCounterId }
		})
		void this.playerDiscard.setCardNumber(Number(player.cardsInDiscard), null)
		this.playerDiscard.addCards(player.discardCards ?? [], { initialSide: 'front', finalSide: 'front' })
		const discardCounter = new ebg.counter()
		for (const method of ['setValue', 'toValue'] as const) {
			const updateCounter = discardCounter[method].bind(discardCounter)
			discardCounter[method] = (value: number) => {
				if (this.playerDiscard!.getCardNumber() !== value) {
					// Material moves supply the visible card; counter updates must not create a fake top card.
					void this.playerDiscard!.setCardNumber(value, null)
				}
				updateCounter(value)
			}
		}
		discardCounter.create(discardCounterId, {
			value: Number(player.cardsInDiscard),
			playerCounter: 'cardsInDiscard',
			playerId: Number(player.id)
		})
		this.game.setTooltip(this.playerDiscardElement.id, _('Cards in discard pile'))
	}
}
