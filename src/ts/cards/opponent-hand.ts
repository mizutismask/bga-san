import { SanGame } from '../types'
import { BgaCards } from '../libs'

type CardBack = { id: number }

class OpponentHandStock extends BgaCards.HandStock<CardBack> {
	// The opponent's hand stays in the board layout, never at the viewport bottom.
	protected watchFloatingState(): void {}
}

/** Anonymous backs: no opponent card identities are sent to this view. */
export class OpponentHand {
	public readonly element = document.createElement('div')
	private count = 0
	private readonly stock: OpponentHandStock
	private readonly manager: InstanceType<typeof BgaCards.Manager<CardBack>>

	constructor(private game: SanGame, public readonly playerId: number, count: number) {
		this.element.id = 'opponent-hand'
		this.element.hidden = true
		this.element.setAttribute('role', 'img')
		document.getElementById('custom-game-area')!.prepend(this.element)
		this.manager = new BgaCards.Manager<CardBack>({
			animationManager: game.animationManager,
			getId: card => `opponent-card-back-${card.id}`,
			cardWidth: game.cardsManager.getCardWidth()!,
			cardHeight: game.cardsManager.getCardHeight()!,
			isCardVisible: () => false,
			setupBackDiv: (_card, back) => game.cardsManager.setFrontBackground(back, 0)
		})
		const hand = document.createElement('div')
		hand.className = 'opponent-hand-cards'
		this.element.appendChild(hand)
		this.stock = new OpponentHandStock(this.manager, hand, { fanShaped: true, cardOverlap: 44 })
		this.stock.setSelectionMode('none')
		this.setCount(count)
	}

	setCount(count: number) {
		const nextCount = Math.max(0, count ?? 0)
		for (let id = this.count; id > nextCount; id--) void this.stock.removeCard({ id }, { fadeOut: false })
		for (let id = this.count + 1; id <= nextCount; id++) {
			void this.stock.addCard({ id }, {
				initialSide: 'back', finalSide: 'back', fadeIn: false,
				fromElement: this.game.bga.playerPanels.getElement(this.playerId)
			})
		}
		this.count = nextCount
		this.element.setAttribute('aria-label', this.game.bga.gameui.format_string(_('Opponent hand: ${count} cards'), { count: String(this.count) }))
	}

	takeCardSource(): HTMLElement {
		return this.element.hidden
			? this.game.bga.playerPanels.getElement(this.playerId)
			: (this.manager.getCardElement({ id: this.count }) ?? this.element)
	}

	removeCard() { this.setCount(this.count - 1) }
}
