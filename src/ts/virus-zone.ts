import { Deck } from '../../bga-cards'
import { BgaCards } from './libs'
import { ANIMATION_MS } from './base-game'
import { SanCard, SanGame, SanGamedatas } from './types'

export class VirusZone {
	public readonly decks: Record<number, Deck<SanCard>> = {}
	private readonly token = document.createElement('div')
	private readonly centralMarker = document.createElement('div')
	private position = 0
	private ready = false

	constructor(private game: SanGame, private gamedatas: SanGamedatas, container: HTMLElement) {
		const zone = document.createElement('div')
		zone.id = 'virus-zone'
		zone.className = 'virus-zone'
		const track = document.createElement('div')
		track.className = 'virus-track'
		zone.appendChild(track)
		container.prepend(zone)
		this.token.id = 'virus-token'
		this.token.className = 'virus-token'
		this.token.title = _('Virus')
		this.token.setAttribute('role', 'img')
		this.token.setAttribute('aria-label', this.token.title)

		const players = [...gamedatas.playerOrderWorkingWithSpectators].reverse()
		const decksReady = players.map((playerId, index) => {
			if (index === 1) {
				const marker = this.centralMarker
				marker.className = 'virus-central-marker'
				marker.title = _('Virus')
				track.appendChild(marker)
			}
			const section = document.createElement('div')
			section.className = `virus-player-deck ${gamedatas.players[playerId].symbol}`
			section.classList.toggle('own', Number(playerId) === game.getPlayerId())
			const identity = document.createElement('span')
			identity.className = `virus-player-icon propaganda-marker ${gamedatas.players[playerId].symbol}`
			identity.title = gamedatas.players[playerId].name
			identity.setAttribute('role', 'img')
			identity.setAttribute('aria-label', gamedatas.players[playerId].name)
			section.appendChild(identity)
			const deckElement = document.createElement('div')
			deckElement.id = `virus-deck-${playerId}`
			section.appendChild(deckElement)
			track.appendChild(section)
			const deck = new BgaCards.Deck<SanCard>(game.cardsManager, deckElement, {
				cardNumber: 0,
				autoUpdateCardNumber: false,
				autoRemovePreviousCards: false,
				counter: { show: false }
			})
			this.decks[playerId] = deck
			const updateDeck = () => {
				deck.setCardNumber(deck.getCards().length, null)
				this.refreshToken()
			}
			deck.onCardAdded = updateDeck
			deck.onCardRemoved = updateDeck
			return deck.addCards([...(gamedatas.virusCards[playerId] ?? [])].sort((a, b) => a.location_arg - b.location_arg))
		})

		this.position = Number(gamedatas.virusTokenPosition)
		Promise.all(decksReady).then(() => {
			this.ready = true
			this.refreshToken()
		})
	}

	public refreshToken(position = this.position) {
		this.position = position
		if (!this.ready) return
		let destination: HTMLElement
		if (this.position === 0) {
			destination = this.centralMarker
		} else {
			const playerNo = this.position < 0 ? 1 : 2
			const playerId = this.gamedatas.playerOrderWorkingWithSpectators.find(
				id => Number(this.gamedatas.players[id].playerNo) === playerNo
			)!
			const card = this.decks[playerId].getTopCard()!
			destination = document.getElementById(
				`${this.game.cardsManager.getId(card)}-virus-slot-${Math.abs(this.position)}`
			)!
		}
		if (!this.token.isConnected || !this.game.animationManager.animationsActive()) {
			destination.appendChild(this.token)
		} else if (this.token.parentElement !== destination) {
			if (window.matchMedia('(hover: none), (pointer: coarse)').matches) {
				// Keep the token in the slot's coordinate system on mobile.
				const from = this.token.getBoundingClientRect()
				destination.appendChild(this.token)
				const to = this.token.getBoundingClientRect()
				const scaleX = to.width / this.token.offsetWidth
				const scaleY = to.height / this.token.offsetHeight
				if (!scaleX || !scaleY) return
				const deltaX = (from.left + from.width / 2 - to.left - to.width / 2) / scaleX
				const deltaY = (from.top + from.height / 2 - to.top - to.height / 2) / scaleY
				return this.token.animate([
					{ transform: `translate(${deltaX}px, ${deltaY}px)` },
					{ transform: 'translate(0, 0)' }
				], {
					duration: ANIMATION_MS,
					easing: 'ease-in-out'
				}).finished
			}
			return this.game.animationManager.slideAndAttach(this.token, destination, {
				fromPlaceholder: 'off',
				toPlaceholder: 'off',
				preserveScale: true,
				bump: 1
			})
		}
	}
}
