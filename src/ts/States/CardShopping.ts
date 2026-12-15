import { Game } from '../Game'
import { CardShoppingArgs, SanGamedatas, SanPlayer } from '../types'

export class CardShopping {
	private clearCardDoubleClicks: (() => void)[] = []

	constructor(
		private game: Game,
		private bga: Bga<SanPlayer, Gamedatas<SanPlayer>>
	) {}

	onEnteringState(args: CardShoppingArgs, isCurrentPlayerActive: boolean) {
		if (!isCurrentPlayerActive || this.game.isAnyTypeOfReplay()) return
		this.game.river.setSelectionMode('single', args.possibleCards)
		for (const card of args.possibleCards) {
			const element = this.game.cardsManager.getCardElement(card)
			if (!element) continue
			const doubleClick = (event: MouseEvent) => {
				event.preventDefault()
				event.stopPropagation()
				if (!this.bga.actions.checkAction('actBuyCard', true)) return
				void this.game.takeAction('actBuyCard', { cardId: card.id })
			}
			element.addEventListener('dblclick', doubleClick)
			this.clearCardDoubleClicks.push(() => element.removeEventListener('dblclick', doubleClick))
		}
		this.bga.statusBar.addActionButton(_('Buy selected card'), () => {
			const card = this.game.river.getSelection()[0]
			if (card) {
				this.game.takeAction('actBuyCard', { cardId: card.id })
			}
		}, {
			id: 'buttonBuyCard',
			color: 'primary'
		})
		const updateBuyButton = () => {
			document.getElementById('buttonBuyCard')?.classList.toggle('disabled', this.game.river.getSelection().length === 0)
		}
		this.game.river.onSelectionChange = updateBuyButton
		updateBuyButton()

		if (args.canPass) {
			this.bga.statusBar.addActionButton(_('Pass'), () => this.game.takeAction('actPass'), {
				id: 'buttonPass',
				color: 'secondary'
			})
		}
	}

	onLeavingState(args: CardShoppingArgs, isCurrentPlayerActive: boolean) {
		this.clearCardDoubleClicks.forEach(clear => clear())
		this.clearCardDoubleClicks = []
		this.game.river.onSelectionChange = undefined
		this.game.river.setSelectionMode('none')
	}
}
