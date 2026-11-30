import { TooltipElement } from '../tooltipable'
import { SanCard, SanGame } from '../types'
import { CardsManagerBase } from './cardsManagerBase'

// <reference path="../card-manager.ts"/>
export const IMAGE_ITEMS_PER_ROW = 13
const modifierCardSize = .7
const CARD_WIDTH = 200 * modifierCardSize
const CARD_HEIGHT = 279 * modifierCardSize

// Square centers in cards.webp, in percentages, following the printed path.
const VIRUS_SLOT_POSITIONS: Record<number, [number, number][]> = {
	3: [[34, 61.5], [38, 18], [75, 46]],
	4: [[28, 83], [27, 40], [71, 23], [68.5, 68]],
	5: [[33, 61.5], [27, 40], [71, 23], [75, 46], [68.5, 68]],
	6: [[33, 61.5], [27, 40], [38, 18], [71, 23], [75, 46], [68.5, 68]],
	7: [[28, 83], [33, 61.5], [27, 40], [38, 18], [71, 23], [75, 46], [68.5, 68]]
}

const setupFrontDiv = (game: SanGame, idPrefix: string) => (card: SanCard, div: HTMLElement) => {
	game.cardsManager.setFrontBackground(div as HTMLDivElement, card.type)
	const cardId = `${idPrefix}${card.id}`
	const choicesId = `${cardId}-choices`
	const textId = `${cardId}-text`

	div.querySelectorAll('.virus-slot').forEach(slot => slot.remove())
	const virusPositions = VIRUS_SLOT_POSITIONS[card.virusSpaces] ?? []
	virusPositions.forEach(([left, top], index) => {
		const slot = document.createElement('div')
		slot.id = `${cardId}-virus-slot-${index + 1}`
		slot.className = 'virus-slot'
		slot.dataset.slot = `${index + 1}`
		slot.style.left = `${left}%`
		slot.style.top = `${top}%`
		div.appendChild(slot)
	})

	//add help
	const helpId = `${cardId}-front-info`
	div.querySelector('.card-info')?.remove()
	if (!$(helpId)) {
		const info: HTMLDivElement = document.createElement('div')
		info.id = helpId
		info.innerText = '?'
		info.classList.add('css-icon', 'card-info')
		div.appendChild(info)
		if (game.cardsManager.isCardVisible(card)) {
			const tooltipContent = game.cardsManager.getTooltip(card)
			// BGA's touch tooltips consume taps before the stock can select the card.
			// Touch devices use the explicit help button instead (including hybrids).
			if (navigator.maxTouchPoints === 0 && window.matchMedia('(hover: hover)').matches) {
				game.setTooltip(div.id, tooltipContent)
			}
			game.addTooltipOnClickHelpButton(info.id, tooltipContent)
		}
	}

	if (card.chooseOne && !$(choicesId)) {
		const container: HTMLDivElement = document.createElement('div')
		container.id = choicesId
		container.classList.add('card-choices')
		const choiceCount = Number(card.type_arg) === 4 ? 3 : 2
		container.classList.toggle('wide-choices', choiceCount === 2)
		for (let choice = 1; choice <= choiceCount; choice++) {
			const zone = document.createElement('div')
			zone.classList.add('card-choice')
			zone.setAttribute('aria-label', `${_('Choice')} ${choice}`)
			container.appendChild(zone)
		}
		div.appendChild(container)
	}

	div.querySelector('.copied-card-preview')?.remove()
	if (card.copiedCard && card.location?.startsWith('play_area_')) {
		const preview = document.createElement('div')
		preview.className = 'copied-card-preview'
		game.cardsManager.setFrontBackground(preview, card.copiedCard.type)
		if (card.copiedCard.chooseOne && card.copiedCard.choice) {
			const choices = document.createElement('div')
			choices.className = 'card-choices has-selected-choice'
			const choiceCount = Number(card.copiedCard.type_arg) === 4 ? 3 : 2
			choices.classList.toggle('wide-choices', choiceCount === 2)
			for (let choice = 1; choice <= choiceCount; choice++) {
				const zone = document.createElement('div')
				zone.className = 'card-choice'
				zone.classList.toggle('selected-choice', choice === Number(card.copiedCard.choice))
				choices.appendChild(zone)
			}
			preview.appendChild(choices)
		}
		div.appendChild(preview)
	}

	const choices = div.querySelector<HTMLElement>(':scope > .card-choices')
	if (choices) {
		const selectedChoice = card.location?.startsWith('play_area_') ? Number(card.choice ?? 0) : 0
		choices.classList.toggle('has-selected-choice', selectedChoice > 0)
		choices.querySelectorAll<HTMLElement>('.card-choice').forEach((zone, index) => {
			const selected = selectedChoice === index + 1
			zone.classList.toggle('selected-choice', selected)
			zone.setAttribute('aria-pressed', String(selected))
		})
	}

	if (!$(textId)) {
		const container: HTMLDivElement = document.createElement('div')
		container.id = textId
		container.classList.add('bga-autofit', 'card-text-wrapper')
		div.appendChild(container)
	}
}

export class CardsManager extends CardsManagerBase<SanCard> {
	constructor(public game: SanGame, idPrefix = 'san-card-', animationManager = game.animationManager) {
		super({
			animationManager,
			type: 'card',
			getId: (card) => `${idPrefix}${card.id}`,
			isCardVisible: (card) => card.type !== undefined && !card.location?.startsWith('corr_'),
			setupFrontDiv: setupFrontDiv(game, idPrefix),
			setupDiv: (card: SanCard, div: HTMLElement) => {
				div.classList.add('san-card')
				div.classList.toggle('has-choices', card.chooseOne)
				div.dataset.cardId = '' + card.id
				div.dataset.cardType = '' + card.type
			},
			setupBackDiv: (card: SanCard, div: HTMLElement) => {
				this.setFrontBackground(div as HTMLDivElement, 0)
				if (card.location?.startsWith('corr_')) {
					div.style.backgroundImage = `url('${game.bga.images.getImgUrl('corrupted-card-back-blank.svg')}')`
					div.style.backgroundPosition = '0 0'
					div.style.backgroundSize = '100% 100%'
				}
			},
			cardHeight: CARD_HEIGHT,
			cardWidth: CARD_WIDTH,
			cardBorderRadius: '3px'
		})
	}

	public getCardName(card: SanCard) {
		return `<div class="cstm-card-name">${card.name}</div>`
	}

	public getTooltipContent(): TooltipElement<SanCard>[] {
		return [
			{ title: '', contentProvider: (card: SanCard) => this.getDesc(card) },
			{
				title: _('Copied card'),
				contentProvider: (card: SanCard) => card.copiedCard ? this.getDesc(card.copiedCard) : ''
			},
			{
				title: "",
				contentProvider: (card: SanCard) => card.cost !== 0
					? '<br>' + this.game.bga.gameui.format_string(_('Cost: ${amount}'), { amount: String(card.cost) })
					: ''
			},
			{
				title: '',
				contentProvider: (card: SanCard) => card.income > 0
					? '<br>' + this.game.bga.gameui.format_string(_('Income: +${amount}'), { amount: String(card.income) })
					: ''
			},
			{
				title: '',
				contentProvider: (card: SanCard) => card.moveCost !== 0 ? '<br>' + this.game.bga.gameui.format_string(
					_('Original crossing cost: ${amount}'), { amount: String(card.moveCost) }
				) : ''
			}
		]
	}

	public getDesc(card: SanCard) {
		if (card.virusSpaces > 0) {
			return _("When the Virus token leaves the last space of this card, this card goes on top of its owner's deck")
		}

		const effects: string[] = []
		const amount = (text: string, value: number) => this.game.bga.gameui.format_string(text, { amount: String(value) })
		switch (Number(card.specialEffect)) {
			case 3:
				effects.push(_('Gain 1 Propaganda for each Propaganda card you played this turn (including this one)'))
				break
			case 5:
				effects.push(_('Move 1 space on the Virus track for each Virus card you played this turn (including this one)'))
				break
			case 7:
				effects.push(_('Gain 1 Corruption for each Corruption card you played this turn (including this one)'))
				break
			default:
				if (card.propaganda > 0) effects.push(amount(_('Gain ${amount} Propaganda'), card.propaganda))
				if (card.hacking > 0) effects.push(amount(_('Move ${amount} space(s) on the Virus track'), card.hacking))
				if (card.corruption > 0) effects.push(amount(_('Gain ${amount} Corruption'), card.corruption))
		}
		if (card.draw > 0) effects.push(amount(_('Draw ${amount} card(s) from your deck'), card.draw))

		const parts: string[] = []
		if (effects.length) {
			parts.push(card.chooseOne
				? `<div>${_('Choose one:')}</div><ul>${effects.map(effect => `<li>${effect}</li>`).join('')}</ul>`
				: effects.map(effect => `<div>${effect}</div>`).join(''))
		}
		switch (Number(card.specialEffect)) {
			case 8:
				parts.push(_('Play a card from your discard'))
				break
			case 9:
				parts.push(_('Copy the type and effect of a card you played this turn (including the trash after use effect if any)'))
				break
			case 10:
				parts.push(_('Put 1 card from your hand into a corruption slot'))
				break
			case 11:
				parts.push(_('You can play all types of cards this turn'))
				break
			case 12:
				parts.push(_('Copy the type and effect of a card in the river (including the trash after use effect if any)'))
				break
		}
		if (card.destroyCards > 0) parts.push(amount(_('Destroy up to ${amount} card(s) from your hand'), card.destroyCards))
		if (card.trashAfterUse) parts.push(_('Trash after use'))
		return parts.map(part => `<div>${part}</div>`).join('')
	}
	public setFrontBackground(cardDiv: HTMLDivElement, cardType: number) {
		const imageUrl = this.game.bga.images.getImgUrl('cards.webp')
		cardDiv.style.backgroundImage = `url('${imageUrl}')`
		const imagePosition = cardType
		const row = Math.floor(imagePosition / IMAGE_ITEMS_PER_ROW)
		const xBackgroundPercent = (imagePosition - row * IMAGE_ITEMS_PER_ROW) * 100
		const yBackgroundPercent = row * 100
		cardDiv.style.backgroundPositionX = `-${xBackgroundPercent}%`
		cardDiv.style.backgroundPositionY = `-${yBackgroundPercent}%`
		cardDiv.style.backgroundSize = `${IMAGE_ITEMS_PER_ROW * 100}%`
	}
}
