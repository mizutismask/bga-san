import { BgaCards } from '../libs'
import { SanCard } from '../types'
import { CardsManager } from './cards'
import { CARD_TYPE_VIRUS, CARD_TYPE_CORRUPTION, CARD_TYPE_PROPAGANDA, CARD_TYPE_HACKING, CARD_TYPE_HARDWARE } from '../constants'

export class ResponsiveHandStock extends BgaCards.HandStock<SanCard> {
	constructor(manager: CardsManager, element: HTMLElement, settings: ConstructorParameters<typeof BgaCards.HandStock<SanCard>>[2]) {
		super(manager, element, settings)
		window.matchMedia('(any-pointer: coarse), (hover: none)').addEventListener('change', () => this.updateCardPositions())
	}

	protected updateCardPositions(): void {
		super.updateCardPositions()
		const types = [CARD_TYPE_VIRUS, CARD_TYPE_CORRUPTION, CARD_TYPE_PROPAGANDA, CARD_TYPE_HACKING, CARD_TYPE_HARDWARE]
		const counts = new Map<number, number>()
		for (const card of this.getCards()) {
			const type = Number(card.type_arg)
			const row = (counts.get(type) ?? 0) + 1
			counts.set(type, row)
			const element = this.manager.getCardElement(card)
			element.style.setProperty('--hand-type-column', String(types.indexOf(type) + 1))
			element.style.setProperty('--hand-type-row', String(row))
		}
	}
}
