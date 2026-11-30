import { BgaAnimations, BgaCards } from '../libs'
import { SanCard, SanGame } from '../types'
import { CardsManager } from './cards'

type PopoverDeckSettings = ConstructorParameters<typeof BgaCards.AllVisibleDeck<SanCard>>[2] & {
	showHeader?: boolean
}

/** Real cards stay in the pile; a separate manager displays their copies. */
export class PopoverDeck extends BgaCards.AllVisibleDeck<SanCard> {
	public onOpenChange?: (open: boolean) => void
	private readonly panel: HTMLDivElement
	private readonly preview: InstanceType<typeof BgaCards.LineStock<SanCard>>
	private readonly hoverRegion: HTMLElement
	private readonly events = new AbortController()

	constructor(game: SanGame, element: HTMLElement, settings: PopoverDeckSettings) {
		super(game.cardsManager, element, settings)
		element.classList.remove('all-visible-deck')
		element.classList.add('popover-deck')
		element.tabIndex = 0
		element.setAttribute('role', 'button')
		element.setAttribute('aria-haspopup', 'dialog')
		element.setAttribute('aria-expanded', 'false')
		element.setAttribute('aria-label', _('Show discard cards'))
		this.hoverRegion = element.closest<HTMLElement>('.player-discard-zone') ?? element
		this.panel = document.createElement('div')
		this.panel.id = `${element.id}-popover`
		this.panel.className = 'discard-popover'
		this.panel.setAttribute('role', 'dialog')
		this.panel.setAttribute('aria-label', _('Discard'))
		this.panel.hidden = true
		this.panel.innerHTML = `
			${settings.showHeader !== false ? `<div class="discard-popover-header"><strong>${_('Discard')}</strong><button type="button">&times;</button></div>` : ''}
			<div class="discard-popover-cards"></div>
			<div class="discard-popover-empty">${_('No cards')}</div>`
		const close = this.panel.querySelector('button')
		if (close) {
			close.setAttribute('aria-label', _('Close'))
			close.onclick = () => this.setOpened(false)
		}
		document.body.appendChild(this.panel)
		element.setAttribute('aria-controls', this.panel.id)

		const manager = new CardsManager(game, `${element.id}-preview-`, new BgaAnimations.Manager({ animationsActive: () => false }))
		this.preview = new BgaCards.LineStock<SanCard>(manager, this.panel.querySelector('.discard-popover-cards')!, { wrap: 'wrap', center: true })
		this.preview.setSelectionMode('none')
		const { signal } = this.events
		this.hoverRegion.addEventListener('pointerenter', event => {
			if (event.pointerType !== 'touch') this.setOpened(true)
		}, { signal })
		this.hoverRegion.addEventListener('pointerleave', this.leave, { signal })
		this.panel.addEventListener('pointerleave', this.leave, { signal })
		element.addEventListener('click', () => this.setOpened(!!this.panel.hidden), { signal })
		document.addEventListener('pointerdown', event => {
			if (!this.isInside(event.target)) this.setOpened(false)
		}, { signal })
		document.addEventListener('keydown', event => {
			if (event.key === 'Escape' && !this.panel.hidden) {
				const restoreFocus = this.panel.contains(document.activeElement)
				this.setOpened(false)
				if (restoreFocus) element.focus({ preventScroll: true })
			} else if (event.target === element && (event.key === 'Enter' || event.key === ' ')) {
				event.preventDefault()
				this.setOpened(!!this.panel.hidden)
			}
		}, { signal })
		window.addEventListener('resize', this.position, { signal })
		window.addEventListener('scroll', this.position, { capture: true, signal })
	}

	public setOpened(open: boolean): void {
		if (open === !this.panel.hidden) return
		this.panel.hidden = !open
		this.element.setAttribute('aria-expanded', String(open))
		this.element.setAttribute('aria-label', open ? _('Hide discard cards') : _('Show discard cards'))
		if (open) this.refreshPreview()
		this.onOpenChange?.(open)
	}

	private isInside(target: EventTarget | null) {
		return target instanceof Node && (this.hoverRegion.contains(target) || this.panel.contains(target))
	}

	private leave = (event: PointerEvent) => {
		if (event.pointerType !== 'touch' && !this.isInside(event.relatedTarget)) this.setOpened(false)
	}

	protected cardNumberUpdated(): void {
		super.cardNumberUpdated()
		if (this.panel && !this.panel.hidden) this.refreshPreview()
	}

	private refreshPreview() {
		const cards = this.getCards()
		const ids = new Set(cards.map(card => card.id))
		for (const card of this.preview.getCards()) {
			if (!ids.has(card.id)) void this.preview.removeCard(card, { fadeOut: false })
		}
		const added = cards.filter(card => !this.preview.contains(card)).map(card => ({ ...card }))
		void this.preview.addCards(added, { initialSide: 'front', finalSide: 'front', fadeIn: false }, false)
		this.panel.querySelector<HTMLElement>('.discard-popover-empty')!.hidden = cards.length > 0
		this.position()
	}

	private position = () => {
		if (this.panel.hidden) return
		const anchor = this.element.getBoundingClientRect()
		const panel = this.panel.getBoundingClientRect()
		const margin = 12
		const top = anchor.top >= panel.height + margin ? anchor.top - panel.height : anchor.bottom
		this.panel.style.left = `${Math.max(margin, Math.min(anchor.right - panel.width, window.innerWidth - panel.width - margin))}px`
		this.panel.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - panel.height - margin))}px`
	}

	public remove(): void {
		this.setOpened(false)
		this.events.abort()
		this.preview.remove()
		this.panel.remove()
		super.remove()
	}
}
