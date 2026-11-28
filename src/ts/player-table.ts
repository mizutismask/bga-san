import { AllVisibleDeck, Deck, HandStock } from '../../bga-cards'
import { BgaCards } from './libs'
import { ResponsiveHandStock } from './cards/responsive-hand-stock'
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
	public playerDiscard?: AllVisibleDeck<SanCard>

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
		handArea.insertAdjacentHTML('beforeend', `<div id="player-resources-${player.id}" class="player-resources cst-block"></div>`)
		this.handStock = new ResponsiveHandStock(this.game.cardsManager, handElement, {
			sort: (a, b) => colorOrder.indexOf(Number(a.type_arg)) - colorOrder.indexOf(Number(b.type_arg)) || Number(a.type) - Number(b.type) || a.id - b.id,
			cardOverlap: 44
		})
		this.handStock.setSelectionMode('none')
		const floatingHand = handElement.querySelector('.hand-stock')!
		colorOrder.forEach((typeArg, index) => {
			if (typeArg === CARD_TYPE_HARDWARE) return
			const button = document.createElement('button')
			button.type = 'button'
			button.className = 'hand-play-all'
			button.title = this.game.bga.gameui.format_string(_('Play all ${type} cards'), { type: getCardTypeName(typeArg) })
			button.setAttribute('aria-label', button.title)
			button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 11 7-7 7 7M5 20l7-7 7 7"/></svg>'
			button.style.gridColumn = String(index + 1)
			button.disabled = true
			button.addEventListener('click', () => this.game.takeAction('actPlayAll', { typeArg }))
			floatingHand.appendChild(button)
			this.playAllButtons[typeArg] = button
		})
		void this.handStock.addCards(cards)

		container.insertAdjacentHTML('beforeend', `
			<div class="hand-pile player-discard-pile">
				<div class="player-discard-zone cst-block">
					<div class="zone-title">${_('Discard')} <button type="button" id="player-discard-toggle-${player.id}" class="player-discard-toggle" aria-label="${_('Show discard cards')}" aria-controls="player-discard-${player.id}" aria-expanded="false"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="eye-slash" d="m3 3 18 18"/></svg></button></div>
					<div id="player-discard-${player.id}" class="player-discard"></div>
				</div>
			</div>
		`)
		this.playerDiscardElement = document.getElementById(`player-discard-${player.id}`) as HTMLDivElement
		const discardToggle = document.getElementById(`player-discard-toggle-${player.id}`) as HTMLButtonElement
		discardToggle.addEventListener('click', () => {
			const open = this.playerDiscardElement!.classList.toggle('open')
			this.playerDiscard!.setOpened(open)
			discardToggle.setAttribute('aria-expanded', String(open))
			discardToggle.setAttribute('aria-label', open ? _('Hide discard cards') : _('Show discard cards'))
		})
		const discardCounterId = `player-discard-counter-${player.id}`
		// AllVisibleDeck retains and counts real cards; it has no Deck.setCardNumber API or fake top card.
		this.playerDiscard = new BgaCards.AllVisibleDeck<SanCard>(this.game.cardsManager, this.playerDiscardElement, {
			counter: { show: true, position: 'bottom-right', size: 6, counterId: discardCounterId },
			direction: window.matchMedia('(orientation: landscape) and (min-width: 2300px)').matches ? 'horizontal' : 'vertical'
		})
		this.playerDiscard.addCards(player.discardCards ?? [], { initialSide: 'front', finalSide: 'front' })
		const discardCounter = new ebg.counter()
		discardCounter.create(discardCounterId, {
			value: Number(player.cardsInDiscard),
			playerCounter: 'cardsInDiscard',
			playerId: Number(player.id)
		})
		this.game.setTooltip(this.playerDiscardElement.id, _('Cards in discard pile'))
	}
}
