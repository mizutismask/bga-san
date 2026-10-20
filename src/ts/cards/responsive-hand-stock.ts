import { BgaCards } from '../libs'
import { SanCard } from '../types'
import { CardsManager } from './cards'

export class ResponsiveHandStock extends BgaCards.HandStock<SanCard> {
	constructor(manager: CardsManager, element: HTMLElement, settings: ConstructorParameters<typeof BgaCards.HandStock<SanCard>>[2]) {
		super(manager, element, settings)
		for (const width of [800, 1200, 1600]) {
			window.matchMedia(`(max-width: ${width}px)`).addEventListener('change', () => this.updateCardPositions())
		}
	}

	protected updateCardPositions(): void {
		const compact = window.matchMedia('(max-width: 800px)').matches
		const overlap = compact ? 40
			: window.matchMedia('(max-width: 1200px)').matches ? 35
			: window.matchMedia('(max-width: 1600px)').matches ? 65 : 25
		this.fanShaped = !compact
		this.minOverlap = overlap * this.manager.getCardWidth() / 100
		super.updateCardPositions()
		if (compact) {
			for (const card of this.getCards()) {
				const element = this.manager.getCardElement(card)
				element.style.setProperty('--bga-cards_hand-stock-card-y', '0px')
				element.style.setProperty('--bga-cards_hand-stock-card-a', '0deg')
			}
		}
	}
}
