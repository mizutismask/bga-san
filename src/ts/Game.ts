import { BgaCards, BgaAnimations, BgaAutofit } from './libs'
import { HelpManager, BgaHelpPopinButton, BgaHelpExpandableButton } from './libs/help-manager/help-manager'
import { BaseGame, log, isDebug, ACTION_TIMER_DURATION } from './base-game'
import { GameFeatureConfig } from './gamefeatureconfig'
import { PlayerTable } from './player-table'
import { VirusZone } from './virus-zone'
import { CardStock, Deck, LineStock, SlotStock } from '../../bga-cards'
import { SanCard, SanGamedatas, SanPlayer, ResourceCounters, NotifMaterialMove, NotifImportantMessageArgs } from './types'
import { CardsManager } from './cards/cards'
import { ChoicePanel } from './cards/choice-panel'
import { OpponentHand } from './cards/opponent-hand'
import { generateSlotsIds } from './stock-utils'
import { PlayerTurn } from './States/PlayerTurn'
import { PlayerDecisions } from './States/PlayerDecisions'
import { CardShopping } from './States/CardShopping'
import { ImmediateAction } from './States/ImmediateAction'
import { SPECIAL_EFFECT_PLAY_FROM_DISCARD, CARD_TYPE_PROPAGANDA, CARD_TYPE_HACKING, CARD_TYPE_CORRUPTION, getCardTypeName } from './constants'
export class Game extends BaseGame {
	public choicePanel = new ChoicePanel()
	private opponentHand?: OpponentHand
	private updateOpponentHandLayout?: () => void
	public cardsManager!: CardsManager
	public riverDeck!: Deck<SanCard>
	public river!: SlotStock<SanCard>
	public playedCards!: LineStock<SanCard>
	public virusZone!: VirusZone
	private corruptedCardPositions = new Map<number, HTMLElement>()
	private corruptionStocks = new Map<string, CardStock<SanCard>>()
	public propagandaCounters = new Map<number, Counter>()
	private discardCounters = new Map<number, Counter>()
	private mainCounters = new Map<keyof ResourceCounters, Counter>()
	private displayedTooltip: any //dijit.Tooltip

	constructor(bga: Bga<SanPlayer, Gamedatas<SanPlayer>>) {
		super()
		this.bga = bga
		this.bga.states.register('PlayerTurn', new PlayerTurn(this, this.bga))
		this.bga.states.register('PlayerDecisions', new PlayerDecisions(this, this.bga))
		this.bga.states.register('CardShopping', new CardShopping(this, this.bga))
		this.bga.states.register('ImmediateAction', new ImmediateAction(this, this.bga))
		this.bga.userPreferences.onChange = (pref_id, pref_value) => this.customPreferenceChanged(pref_id, pref_value)
	}

	public updateProgressionCost(cost: number | null) {
		this.updateRiverCrossingCosts()
		const marker = document.getElementById(`propaganda-marker-${this.getPlayerId()}`)
		if (!marker) return
		if (cost === null) {
			marker.removeAttribute('aria-label')
		} else {
			marker.setAttribute('aria-label', `${marker.title}: ${this.bga.gameui.format_string(_('Crossing cost: ${cost}'), {
				cost: String(cost)
			})}`)
		}
	}

	public isImmediateCardPlayEnabled(): boolean {
		return this.bga.userPreferences.get(101) == 2 && this.isDesktopCardInput()
	}

	private isDesktopCardInput(): boolean {
		return navigator.maxTouchPoints === 0 && window.matchMedia('(hover: hover) and (pointer: fine)').matches
	}

	public async playCardWithConfirmation(
		card: SanCard,
		action: string,
		data: { cardId: number; choice: number }
	): Promise<void> {
		if (this.isAnyTypeOfReplay()) return
		if (card.chooseOne && data.choice === 0) {
			const anchor = this.cardsManager.getCardElement(card)
			if (anchor) this.choicePanel.open(card, anchor, choice => {
				void this.playCardWithConfirmation(card, action, { ...data, choice })
			})
			return
		}
		this.choicePanel.close()
		if (
			card.specialEffect === SPECIAL_EFFECT_PLAY_FROM_DISCARD &&
			this.isDiscardEmpty()
		) {
			const confirmed = await this.bga.dialogs.confirmation(
				_('Your discard pile is empty, so this card cannot play a card from it. Play it anyway?')
			)
			if (!confirmed) {
				this.playerTables[this.getPlayerId()]?.handStock?.unselectAll()
				this.playedCards.unselectAll()
				this.river.unselectAll()
				return
			}
		}
		return this.takeAction(action, data)
	}

	public setup(gamedatas: SanGamedatas) {
		this.gamedatas = gamedatas
		log('Starting game setup')
		this.dontPreloadUselessAssets()

		this.includeHtmlBasicTemplate()
		this.gameFeatures = new GameFeatureConfig()
		log('gamedatas', gamedatas)

		this.animationManager = new BgaAnimations.Manager({
			animationsActive: () => this.gameui.bgaAnimationsActive()
		})
		this.cardsManager = new CardsManager(this)
		if (gamedatas.endCondition) {
			this.bga.gameArea.addWinConditionBanner(
				this.gameui.format_string_recursive(_(gamedatas.endCondition.message), gamedatas.endCondition.args)
			)
		}

		if (gamedatas.lastTurn) {
			this.notif_lastTurn()
		}
		if (Number(gamedatas.gamestate.id) >= 90) {
			// score or end
			this.onEnteringEndScore()
		}

		Object.values(this.gamedatas.playerOrderWorkingWithSpectators).forEach((p) => {
			this.setupPlayer(this.gamedatas.players[p])
		})

		$('overall-content').classList.add(`player-count-${this.getPlayersCount()}`)
		const hand = document.getElementById(`hand-${this.getPlayerId()}`)
		this.virusZone = new VirusZone(
			this,
			gamedatas,
			hand?.parentElement ?? document.getElementById('player-tables')!
		)

		this.setupPlaymat(this.gamedatas)
		const opponent = gamedatas.players[gamedatas.playerOrderWorkingWithSpectators[1]]
		if (opponent) this.opponentHand = new OpponentHand(this, Number(opponent.id), opponent.publicHandCount)
		this.setupResponsiveLayout()
		this.bga.userPreferences.toggleVisibility(101, this.isDesktopCardInput())
		document.documentElement.classList.toggle('san-immediate-card-play', this.isImmediateCardPlayEnabled())
		this.setupTooltips()
		document.addEventListener('pointerdown', (event) => {
			if (!(event.target instanceof Element) || !event.target.closest('.card-info, .card-info-small')) {
				this.closeCurrentTooltip()
			}
		})
		this.setupHelpPopin()

		if (!this.isCustomSoundsOn()) {
			this.bga.sounds.dontPreloadSounds(this.customSounds)
		}
		this.setupNotifications()
		BgaAutofit.init()
		this.updateOpponentHandLayout?.()

		log('Ending game setup')
	}

	private setupResponsiveLayout() {
		const area = document.getElementById('custom-game-area')!
		const centralLine = document.getElementById('central-line')!
		const ownHand = document.querySelector<HTMLElement>(`#hand-${this.getPlayerId()} .hand-stock`)
		const side = document.createElement('div')
		side.id = 'portrait-side-zones'
		area.appendChild(side)
		const placements = ['river-deck-zone', 'virus-zone', `player-resources-${this.getPlayerId()}`, 'playing-zone', 'player-tables']
			.filter((id) => document.getElementById(id))
			.map((id) => {
			const element = document.getElementById(id)!
			const placeholder = document.createComment(id)
			element.before(placeholder)
			return { element, placeholder }
		})
		const applyLayout = (compact: boolean) => {
			document.documentElement.classList.toggle('san-compact-layout', compact)
			placements.forEach(({ element, placeholder }) => {
				if (compact) {
					const target = element.id === 'player-tables' ? area : side
					if (element.parentElement !== target) target.appendChild(element)
				} else {
					if (element.previousSibling !== placeholder) placeholder.after(element)
				}
			})
			if (!compact && window.matchMedia('(min-width: 1801px)').matches) {
				centralLine.appendChild(document.getElementById('virus-zone')!)
			}
		}
		const update = () => {
			const opponentHand = this.opponentHand?.element
			let canShowOpponentHand = false
			if (opponentHand) opponentHand.hidden = true
			// Measure the real wide layout before paint, even when currently compact.
			// scrollWidth includes overflowing cards, tracks, gaps, and padding.
			applyLayout(false)
			const requiredWidth = area.scrollWidth
			const availableWidth = area.clientWidth
			const compact = requiredWidth > availableWidth + 1
			applyLayout(compact)
			if (opponentHand && !compact) {
				// Use document coordinates so scrolling cannot change the result.
				opponentHand.hidden = false
				const main = document.getElementById('main-zones')!.getBoundingClientRect()
				canShowOpponentHand = main.bottom + window.scrollY <= window.innerHeight
				opponentHand.hidden = !canShowOpponentHand || this.bga.userPreferences.get(102) == 2
			}
			this.bga.userPreferences.toggleVisibility(102, canShowOpponentHand)
		}
		let scheduled = false
		const scheduleUpdate = () => {
			if (scheduled) return
			scheduled = true
			requestAnimationFrame(() => {
				scheduled = false
				update()
			})
		}
		const observer = new ResizeObserver(scheduleUpdate)
		this.updateOpponentHandLayout = scheduleUpdate
		observer.observe(area)
		observer.observe(centralLine)
		observer.observe(document.getElementById('main-zones')!)
		for (let container = area.parentElement; container; container = container.parentElement) {
			observer.observe(container)
		}
		if (ownHand) observer.observe(ownHand)
		placements.forEach(({ element }) => observer.observe(element))
		window.addEventListener('resize', scheduleUpdate)
		window.addEventListener('load', scheduleUpdate, { once: true })
		window.addEventListener('scroll', scheduleUpdate, { passive: true })
		document.fonts?.ready.then(scheduleUpdate)
		document.fonts?.addEventListener('loadingdone', scheduleUpdate)
		update()
	}

	private setupPlaymat(gamedatas: SanGamedatas) {
		//played cards zone
		this.playedCards = new BgaCards.LineStock<SanCard>(this.cardsManager, document.getElementById('played-cards')!, {
			direction: 'column',
			wrap: 'nowrap',
			center: false
		})
		this.playedCards.addCards(gamedatas.playedCards ?? [], { initialSide: 'front', finalSide: 'front' })

		const centralLine = document.getElementById('central-line')!
		centralLine.classList.toggle('reversed', Number(gamedatas.players[this.getPlayerId()]?.playerNo) === 2)
		//deck
		document.getElementById('playing-zone')!.insertAdjacentHTML('beforebegin', `
			<div id="river-deck-zone" class="cst-block">
				<div class="zone-title">${_('River deck')}</div>
				<div id="river-deck"></div>
			</div>
		`)
		this.riverDeck = new BgaCards.Deck<SanCard>(this.cardsManager, document.getElementById('river-deck')!, {
			topCard: gamedatas.riverDeckTopCard ?? undefined,
			cardNumber: gamedatas.riverDeckCount,
			counter: { show: true, position: 'bottom-right', size: 6, counterId: 'river-deck-counter', extraClasses: "round cstm-deck-counter" }
		})
		document.getElementById('river-deck-counter')!.classList.toggle('low-deck', gamedatas.riverDeckCount <= 5)

		// river
		centralLine.insertAdjacentHTML('beforeend', `<div id="river-title" class="zone-title">${_('River')}</div><div id="river"></div>`)
		const riverPrefix = 'river-slot-'
		this.river = new BgaCards.SlotStock<SanCard>(this.cardsManager, document.getElementById('river')!, {
			slotsIds: generateSlotsIds(riverPrefix, 6),
			mapCardToSlot: (card) => riverPrefix + card.location_arg
		})
		this.river.addCards(gamedatas.river)
		this.setupPropagandaTrack(gamedatas)
		const direction = document.createElement('span')
		direction.className = 'river-direction'
		direction.title = _('You have to cross the river in this direction')
		direction.setAttribute('role', 'img')
		direction.setAttribute('aria-label', direction.title)
		document.getElementById('river')!.appendChild(direction)
		const playerOrder = gamedatas.playerOrderWorkingWithSpectators
		playerOrder.forEach((playerId, index) => {
			const panel = document.createElement('div')
			panel.id = `corruption-panel-${playerId}`
			panel.className = `corruptionPanel ${index === 0 ? 'below-river' : 'above-river'}`
			panel.style.gridRow = index === 0 ? '3' : '1'
			const slots = document.createElement('div')
			slots.className = 'corruption-slots'
			panel.appendChild(slots)
			centralLine.insertAdjacentElement(index === 0 ? 'beforeend' : 'afterbegin', panel)
			for (let slot = 1; slot <= 6; slot++) {
				const pair = document.createElement('div')
				pair.className = 'corruption-pair'
				for (let position = 1; position <= 2; position++) {
					const marker = document.createElement('div')
					marker.id = `corruption-${playerId}-${slot * 10 + position}`
					marker.className = 'corruption-marker'
					marker.insertAdjacentHTML('beforeend', '<span class="portrait-corruption-icon game-symbol game-symbol-2" aria-hidden="true"></span>')
					const corruptButton = document.createElement('button')
					corruptButton.type = 'button'
					corruptButton.className = 'portrait-corrupt-button'
					corruptButton.title = _('Corrupt here')
					corruptButton.setAttribute('aria-label', corruptButton.title)
					corruptButton.innerHTML = '<span class="game-symbol game-symbol-2" aria-hidden="true"></span><span aria-hidden="true">+</span>'
					marker.appendChild(corruptButton)
					pair.appendChild(marker)
					this.corruptionStocks.set(marker.id, new BgaCards.CardStock<SanCard>(this.cardsManager, marker))
				}
				slots.appendChild(pair)
			}
			for (const card of gamedatas.corruptedCards?.[playerId] ?? []) {
				this.updateCorruptionMarker(card)
				const marker = this.corruptedCardPositions.get(card.id)
				if (marker) {
					void this.corruptionStocks.get(marker.id)!.addCard(card, { initialSide: 'back', finalSide: 'back' })
				}
			}
		})
	}

	public getRiverCrossingCost(card: SanCard, playerId: number): number {
		const opponent = Object.values(this.gamedatas.players).find(player => Number(player.id) !== playerId)
		const own = document.querySelectorAll(`#corruption-panel-${playerId} .corruption-pair:nth-child(${card.location_arg}) [data-occupied]`).length
		const opposing = opponent ? document.querySelectorAll(`#corruption-panel-${opponent.id} .corruption-pair:nth-child(${card.location_arg}) [data-occupied]`).length : 0
		return Math.max(0, Number(card.moveCost) - own + opposing)
	}

	private updateCrossableRiverCards(propaganda?: number) {
		if (!this.river) return
		const cards = this.river.getCards()
		cards.forEach(card => this.cardsManager.getCardElement(card)?.classList.remove('river-crossable'))
		const playerId = this.getPlayerId()
		const player = this.gamedatas.players[playerId]
		if (!player) return
		let remaining = Math.max(0, Number(propaganda ?? this.propagandaCounters.get(playerId)?.getValue() ?? 0))
		const bySlot = new Map(cards.map(card => [Number(card.location_arg), card]))
		for (let step = Number(player.propagandaProgress) + 1; step <= 6; step++) {
			const slot = Number(player.playerNo) === 1 ? step : 7 - step
			const card = bySlot.get(slot)
			if (!card) break
			const cost = this.getRiverCrossingCost(card, playerId)
			if (cost > remaining) break
			remaining -= cost
			this.cardsManager.getCardElement(card)?.classList.add('river-crossable')
		}
	}

	private updateRiverCrossingCosts() {
		if (!this.river) return
		const players = Object.values(this.gamedatas.players)
		const belowRiverPlayerId = Number(this.gamedatas.playerOrderWorkingWithSpectators[0])
		const deckTop = this.riverDeck?.getTopCard()
		for (const card of [...this.river.getCards(), ...(deckTop ? [deckTop] : [])]) {
			const front = this.cardsManager.getCardElement(card)?.querySelector<HTMLElement>('.front')
			if (!front) continue
			front.querySelectorAll('.river-crossing-costs, .compact-river-crossing-costs').forEach(element => element.remove())
			const costs = players.map(player => {
				const cost = card.id === deckTop?.id ? Number(card.moveCost) : this.getRiverCrossingCost(card, Number(player.id))
				return { player, cost }
			})
			const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
			svg.classList.add('river-crossing-costs')
			svg.setAttribute('viewBox', '0 0 200 279')
			svg.setAttribute('aria-label', costs.map(({ player, cost }) => `${player.name}: ${cost}`).join(', '))
			const artwork = this.bga.images.getImgUrl('crossing-costs.png')
			svg.innerHTML = costs.map(({ player, cost }) => Number(player.id) === belowRiverPlayerId
				? `<svg class="${cost === Number(card.moveCost) ? 'unmodified-cost' : ''}" x="0" y="195" width="38" height="34" viewBox="${cost * 38} 0 38 34"><image href="${artwork}" width="342" height="34"/></svg>`
				: `<svg class="${cost === Number(card.moveCost) ? 'unmodified-cost' : ''}" x="162" y="50" width="38" height="34" viewBox="${cost * 38} 0 38 34" transform="rotate(180 181 67)"><image href="${artwork}" width="342" height="34"/></svg>`
			).join('')
			front.appendChild(svg)
			const compactCosts = document.createElement('div')
			compactCosts.className = 'compact-river-crossing-costs'
			const vectorArtwork = this.bga.images.getImgUrl('crossingCostsCompactMode.svg')
			for (const { player, cost } of costs) {
				const badge = document.createElement('span')
				badge.className = Number(player.id) === belowRiverPlayerId ? 'crossing-cost-below' : 'crossing-cost-above'
				badge.style.backgroundImage = `url('${vectorArtwork}')`
				badge.style.backgroundPosition = `${cost / 8 * 100}% center`
				badge.setAttribute('aria-label', `${player.name}: ${cost}`)
				compactCosts.appendChild(badge)
			}
			front.appendChild(compactCosts)
		}
		this.updateCrossableRiverCards()
	}

	private setupPropagandaTrack(gamedatas: SanGamedatas) {
		const river = document.getElementById('river')!
		Array.from(river.children).forEach((slot: HTMLElement, index) => {
			slot.style.gridColumn = String(index * 2 + 2)
			slot.style.gridRow = '1'
		})
		for (let position = 0; position <= 6; position++) {
			const pair = document.createElement('div')
			pair.className = 'propaganda-slots'
			pair.style.gridColumn = String(position * 2 + 1)
			pair.style.gridRow = '1'
			gamedatas.playerOrderWorkingWithSpectators.forEach((playerId, index) => {
				const slot = document.createElement('div')
				slot.id = `propaganda-slot-${playerId}-${position}`
				slot.className = `propaganda-slot ${gamedatas.players[playerId].symbol}`
				slot.style.gridRow = index === 0 ? '2' : '1'
				pair.appendChild(slot)
			})
			river.appendChild(pair)
		}
		gamedatas.playerOrderWorkingWithSpectators.forEach((playerId) => {
			const player = gamedatas.players[playerId]
			const handSizeTokens = [2, 4].map((milestone) => {
				const position = Number(player.playerNo) === 1 ? milestone : 6 - milestone
				const token = document.createElement('div')
				token.className = `hand-size-token ${player.symbol}`
				token.style.color = `#${player.color}`
				token.title = _('Increase your hand size by 1')
				token.setAttribute('role', 'img')
				token.setAttribute('aria-label', token.title)
				document.getElementById(`propaganda-slot-${playerId}-${position}`)!.appendChild(token)
				return { milestone, token }
			})
			const marker = document.createElement('div')
			marker.id = `propaganda-marker-${playerId}`
			marker.className = `propaganda-marker ${player.symbol}`
			marker.dataset.playerNo = String(player.playerNo)
			marker.style.color = `#${player.color}`
			marker.title = `${player.name}: ${_('Propaganda')}`
			marker.innerHTML = '<span class="propaganda-progress" hidden></span>'
			let previousProgress = player.propagandaProgress
			const updatePosition = (value: number) => {
				const progress = Math.max(0, Math.min(6, Number(value)))
				const position = Number(player.playerNo) === 1 ? progress : 6 - progress
				const destination = document.getElementById(`propaganda-slot-${playerId}-${position}`)!
				handSizeTokens.forEach(({ milestone, token }) => {
					if (
						previousProgress < milestone &&
						progress >= milestone &&
						this.animationManager.animationsActive()
					) {
						const target = document.getElementById(`handSize-player-counter-${playerId}`)
						if (target) {
							const movingToken = token.cloneNode(true) as HTMLElement
							movingToken.hidden = false
							movingToken.setAttribute('aria-hidden', 'true')
							token.parentElement!.appendChild(movingToken)
							void this.animationManager.slideOutAndDestroy(movingToken, target, {
								fromPlaceholder: 'off',
								toPlaceholder: 'off',
								preserveScale: true,
								bump: 1
							})
						}
					}
					token.hidden = progress >= milestone
				})
				previousProgress = progress
				if (!marker.isConnected || !this.animationManager.animationsActive()) {
					destination.appendChild(marker)
				} else if (marker.parentElement !== destination) {
					return this.animationManager.slideAndAttach(marker, destination, {
						fromPlaceholder: 'off',
						toPlaceholder: 'off',
						preserveScale: true,
						bump: 1
					})
				}
			}
			updatePosition(Number(player.propagandaProgress))
			const counter = new ebg.counter()
			for (const method of ['setValue', 'toValue'] as const) {
				const updateCounter = counter[method].bind(counter)
				counter[method] = (value: number) => {
					updateCounter(value)
					updatePosition(value)
					player.propagandaProgress = value
					if (Number(playerId) === this.getPlayerId()) this.updateCrossableRiverCards()
					const progress = document.getElementById(`victory-propaganda-${playerId}`)
					if (progress) progress.textContent = String(value)
				}
			}
			counter.create(marker.querySelector('.propaganda-progress')!, {
				value: Number(player.propagandaProgress),
				playerCounter: 'propagandaProgress',
				playerId: Number(playerId)
			})
			updatePosition(counter.getValue())
		})
	}

	public highlightCorruptionSlots(onSelect: (slot: number) => void, allowedSlots?: number[]): HTMLElement[] {
		const markers: HTMLElement[] = []
		const highlightedSlots = new Set<number>()
		for (const marker of document.querySelectorAll<HTMLElement>(
			`#corruption-panel-${this.getPlayerId()} .corruption-marker`
		)) {
			const boardSlot = Math.floor(Number(marker.id.split('-').pop()) / 10)
			const slot = Number(this.getCurrentPlayer().playerNo) === 1 ? boardSlot : 7 - boardSlot
			if (marker.dataset.occupied || highlightedSlots.has(slot) || (allowedSlots && !allowedSlots.includes(slot))) continue
			highlightedSlots.add(slot)
			marker.classList.add('selectable')
			marker.onclick = () => {
				if (!marker.dataset.occupied && this.bga.players.isCurrentPlayerActive()) onSelect(slot)
			}
			markers.push(marker)
		}
		return markers
	}

	private updateCorruptionMarker(card: SanCard) {
		const previous = this.corruptedCardPositions.get(card.id)
		if (previous) {
			delete previous.dataset.occupied
			this.setTooltip(previous.id, _('Place a card here to corrupt it and modify the crossing cost'))
			this.corruptedCardPositions.delete(card.id)
		}
		if (card.location?.startsWith('corr_')) {
			const marker = document.getElementById(`corruption-${card.location.substring(5)}-${card.location_arg}`)
			if (marker) {
				marker.dataset.occupied = 'true'
				this.setTooltip(marker.id, _('the card crossing cost is modified by this amount'))
				this.corruptedCardPositions.set(card.id, marker)
			}
		}
	}

	private setupTooltips() {
		this.updateRiverCrossingCosts()
		this.setTooltipToClass('player-turn-order', _('First player'))
		document.querySelectorAll<HTMLElement>('.corruption-marker').forEach((marker) => {
			this.setTooltip(
				marker.id,
				marker.dataset.occupied
					? _('Card crossing cost is modified by this amount')
					: _('Place a card here to corrupt it and modify the crossing cost')
			)
		})
	}

	private setupPlayer(player: SanPlayer) {
		this.setupMiniPlayerBoard(player)
		this.playerTables[player.id] = new PlayerTable(
			this,
			player,
			Number(player.id) === this.getPlayerId() ? this.gamedatas.hand : []
		)
		if (Number(player.id) === this.getPlayerId()) this.setupPrivateCounters(player)
	}

	private setupPrivateCounters(player: SanPlayer) {
		const playerId = Number(player.id)
		const counters = [
			{ name: 'propaganda', icon: 4, label: getCardTypeName(CARD_TYPE_PROPAGANDA) },
			{ name: 'hacking', icon: 3, label: getCardTypeName(CARD_TYPE_HACKING) },
			{ name: 'corruption', icon: 2, label: getCardTypeName(CARD_TYPE_CORRUPTION) },
			{ name: 'income', icon: 14, label: _('Income') },
		] as const
		const zone = document.getElementById(`player-resources-${player.id}`)!
		zone.innerHTML = counters.map(({ name, icon }) => `
			<div id="${name}-counter-${player.id}-wrapper" class="counter ${name}-counter">
				<div class="game-symbol game-symbol-${icon}" aria-hidden="true"></div>
				<span id="${name}-player-counter-${player.id}"></span>
			</div>
		`).join('')
		counters.forEach(({ name, label }) => {
			const counter = new ebg.counter()
			counter.create(`${name}-player-counter-${player.id}`, {
				value: Number(player[name]),
				playerCounter: name,
				playerId
			})
			this.setTooltip(`${name}-counter-${player.id}-wrapper`, label)
			if (name === 'propaganda') {
				this.propagandaCounters.set(playerId, counter)
				for (const method of ['setValue', 'toValue'] as const) {
					const updateCounter = counter[method].bind(counter)
					counter[method] = (value: number) => {
						updateCounter(value)
						this.updateCrossableRiverCards(value)
					}
				}
			}
			this.mainCounters.set(name, counter)
		})
	}

	private updateVictoryProgress() {
		for (const player of Object.values(this.gamedatas.players)) {
			const opponent = Object.values(this.gamedatas.players).find(other => Number(other.id) !== Number(player.id))
			const values = {
				propaganda: Number(player.propagandaProgress),
				hacking: 5 - (this.gamedatas.virusCards[Number(opponent?.id)]?.length ?? 5),
				corruption: this.gamedatas.corruptedCards[Number(player.id)]?.length ?? 0
			}
			for (const [name, value] of Object.entries(values)) {
				const element = document.getElementById(`victory-${name}-${player.id}`)
				if (element) element.textContent = String(value)
			}
		}
	}

	private setupMiniPlayerBoard(player: SanPlayer) {
		const playerId = Number(player.id)
		const sideLabel = player.symbol === 'moon' ? _('Moon') : _('Star')
		const sideIcon = player.symbol === 'moon' ? 'moon' : 'star'
		const additionalCounters = [
			{ name: 'handSize', icon: 'fa-hand-paper-o', label: _('Hand size') },
			{
				name: 'remainingCardsInDeck',
				icon: 'fa-stack-overflow',
				label: _('Remaining cards in deck/owned cards')
			},
			{ name: 'cardsInDiscard', icon: 'fa6 fa-trash', label: _('Cards in discard pile') }
		]
		this.bga.playerPanels.getElement(playerId).insertAdjacentHTML(
			'afterbegin',
			`<div id="counters-${player.id}" class="counters">
				<span class="player-side propaganda-marker ${sideIcon}" role="img" aria-label="${sideLabel}"></span>
				${additionalCounters
					.map(
						({ name, icon }) => `
					<div id="${name}-counter-${player.id}-wrapper" class="counter ${name}-counter">
						<div class="${typeof icon === 'number' ? `game-symbol game-symbol-${icon}` : `fa ${icon}`}" aria-hidden="true"></div>
						<span><span id="${name}-player-counter-${player.id}"></span>${name === 'remainingCardsInDeck' ? `/<span id="totalCardsForPlayer-player-counter-${player.id}"></span>` : ''}</span>
					</div>
				`
					)
					.join('')}
			</div>
			<div class="counters victory-progress">
				${[
					{ name: 'propaganda', icon: 4, target: 6 },
					{ name: 'hacking', icon: 3, target: 5 },
					{ name: 'corruption', icon: 2, target: 12 }
				].map(({ name, icon, target }) => `
					<div id="victory-${name}-${player.id}-wrapper" class="counter">
						<div class="game-symbol game-symbol-${icon}" aria-hidden="true"></div>
						<span><span id="victory-${name}-${player.id}">0</span>/${target}</span>
					</div>
				`).join('')}
			</div>
			<div id="additional-info-${player.id}" class="counters additional-info">
				<div id="additional-icons-${player.id}" class="additional-icons"></div> 
			</div>
			`
		)

		this.updateVictoryProgress()
		this.setTooltip(`victory-propaganda-${player.id}-wrapper`, _('Win by crossing all 6 cards on the propaganda track'))
		this.setTooltip(`victory-hacking-${player.id}-wrapper`, _('Win by giving your opponent all 5 Virus cards'))
		this.setTooltip(`victory-corruption-${player.id}-wrapper`, _('Win by corrupting 12 cards'))

		/* const revealedTokensBackCounter = new ebg.counter();
            revealedTokensBackCounter.create(`revealed-tokens-back-counter-${player.id}`);
            revealedTokensBackCounter.setValue(player.revealedTokensBackCount);
            this.revealedTokensBackCounters[playerId] = revealedTokensBackCounter;
*/

		additionalCounters.forEach(({ name, label }) => {
			const counter = new ebg.counter()
			counter.create(`${name}-player-counter-${player.id}`, {
				value: Number(player[name]),
				playerCounter: name,
				playerId
			})
			this.setTooltipToClass(`${name}-counter`, label)
			if (name === 'cardsInDiscard') this.discardCounters.set(playerId, counter)
		})

		const totalCardsCounter = new ebg.counter()
		totalCardsCounter.create(`totalCardsForPlayer-player-counter-${player.id}`, {
			value: Number(player.totalCardsForPlayer),
			playerCounter: 'totalCardsForPlayer',
			playerId
		})

		if (this.gameFeatures.showPlayerHelp && this.getPlayerId() === playerId) {
			//help
			dojo.place(`<div id="player-help" class="css-icon cstm-help-icon">?</div>`, `additional-icons-${player.id}`)
		}

		if (this.gameFeatures.showFirstPlayer && player.playerNo === 1) {
			dojo.place(
				`<div id="firstPlayerIcon" class="css-icon player-turn-order">1<span class="exponent">st<span></div>`,
				`additional-icons-${player.id}`,
				`last`
			)
		}

		if (this.gameFeatures.spyOnOtherPlayerBoard && this.getPlayerId() !== playerId) {
			//spy on other player
			dojo.place(
				`
            <div class="show-player-tableau"><a href="#anchor-player-${player.id}" classes="inherit-color">
                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 85.333343 145.79321">
                    <path fill="currentColor" d="M 1.6,144.19321 C 0.72,143.31321 0,141.90343 0,141.06039 0,140.21734 5.019,125.35234 11.15333,108.02704 L 22.30665,76.526514 14.626511,68.826524 C 8.70498,62.889705 6.45637,59.468243 4.80652,53.884537 0.057,37.810464 3.28288,23.775161 14.266011,12.727735 23.2699,3.6711383 31.24961,0.09115725 42.633001,0.00129225 c 15.633879,-0.123414 29.7242,8.60107205 36.66277,22.70098475 8.00349,16.263927 4.02641,36.419057 -9.54327,48.363567 l -6.09937,5.36888 10.8401,30.526466 c 5.96206,16.78955 10.84011,32.03102 10.84011,33.86992 0,1.8389 -0.94908,3.70766 -2.10905,4.15278 -1.15998,0.44513 -19.63998,0.80932 -41.06667,0.80932 -28.52259,0 -39.386191,-0.42858 -40.557621,-1.6 z M 58.000011,54.483815 c 3.66666,-1.775301 9.06666,-5.706124 11.99999,-8.735161 l 5.33334,-5.507342 -6.66667,-6.09345 C 59.791321,26.035633 53.218971,23.191944 43.2618,23.15582 33.50202,23.12041 24.44122,27.164681 16.83985,34.94919 c -4.926849,5.045548 -5.023849,5.323672 -2.956989,8.478106 3.741259,5.709878 15.032709,12.667218 24.11715,14.860013 4.67992,1.129637 13.130429,-0.477436 20,-3.803494 z m -22.33337,-2.130758 c -2.8907,-1.683676 -6.3333,-8.148479 -6.3333,-11.893186 0,-11.58942 14.57544,-17.629692 22.76923,-9.435897 8.41012,8.410121 2.7035,22.821681 -9,22.728685 -2.80641,-0.0223 -6.15258,-0.652121 -7.43593,-1.399602 z m 14.6667,-6.075289 c 3.72801,-4.100734 3.78941,-7.121364 0.23656,-11.638085 -2.025061,-2.574448 -3.9845,-3.513145 -7.33333,-3.513145 -10.93129,0 -13.70837,13.126529 -3.90323,18.44946 3.50764,1.904196 7.30574,0.765377 11,-3.29823 z m -11.36999,0.106494 c -3.74071,-2.620092 -4.07008,-7.297494 -0.44716,-6.350078 3.2022,0.837394 4.87543,-1.760912 2.76868,-4.29939 -1.34051,-1.615208 -1.02878,-1.94159 1.85447,-1.94159 4.67573,0 8.31873,5.36324 6.2582,9.213366 -1.21644,2.27295 -5.30653,5.453301 -7.0132,5.453301 -0.25171,0 -1.79115,-0.934022 -3.42099,-2.075605 z"></path>
                </svg>
                </a>
            </div>
            `,
				`additional-icons-${player.id}`
			)
		}
	}

	private setupHelpPopin() {
		new HelpManager(this, {
			buttons: [
				new BgaHelpPopinButton({
					title: _('Symbols guide'),
					html: this.getHelpHtml(),
					buttonBackground: 'white',
					buttonColor: '#266059'
				})
			]
		})
	}

	private getHelpHtml() {
		const symbols = [
			{ icon: 2, description: _('Fill the Corruption area.') },
			{ icon: 3, description: _('Move forward or backward one space on the Virus track.') },
			{ icon: 4, description: _('Advance on the Propaganda track.') },
			{
				icon: 0,
				value: '3',
				description: _('Crossing cost: number of Propaganda points required to cross a card.')
			},
			{ icon: 14, description: _('Card cost: number of coins you must spend to buy the card.') },
			{
				icon: 14,
				value: '+X',
				small: true,
				description: _('Income: number of coins gained when you play the card.')
			},
			{ icon: 5, description: _('Increase your hand size by one card.') },
			{
				icon: 6,
				description: _(
					'Gain Corruption, Propaganda, or Hacking for each played card of the corresponding type.'
				)
			},
			{ icon: 1, description: _('Single use: trash this card after use.') },
			{ icon: 7, description: _('Copy a played card.') },
			{ icon: 8, description: _('Copy a card from the river.') },
			{ icon: 9, description: _('Trash a card from your hand.') },
			{ icon: 10, description: _('Draw a card from your deck.') },
			{ icon: 11, description: _('Play card types of your choice.') },
			{ icon: 12, description: _('Play a card from your discard pile.') },
			{ icon: 13, description: _('Corrupt a card from your hand.') }
		]
		return `<ul id="help-popin" class="symbol-help">${symbols
			.map(
				({ icon, value, small, description }) => `
			<li>
				<span class="symbol-help-icon symbol-help-icon-${icon}${small ? ' symbol-help-icon-small' : ''}" aria-hidden="true">${value ?? ''}</span>
				<span>${description}</span>
			</li>`
			)
			.join('')}</ul>`
	}

	/* This enable to inject translatable styled things to logs or action bar */
	/* @Override */
	public bgaFormatText(log: string, args: any): { log: string; args: any } {
		try {
			if (log && args && !args.processed) {
				args.processed = true
				const isCounterSummary = ['propaganda', 'hacking', 'corruption', 'income'].every(
					name => log.includes('${' + name + 'Icon}') && log.includes('${' + name + '}')
				)

				const resourceIcons = [
					{ name: 'propaganda', icon: 4, label: getCardTypeName(CARD_TYPE_PROPAGANDA) },
					{ name: 'hacking', icon: 3, label: getCardTypeName(CARD_TYPE_HACKING) },
					{ name: 'corruption', icon: 2, label: getCardTypeName(CARD_TYPE_CORRUPTION) },
					{ name: 'income', icon: 14, label: _('Income') },
					{ name: 'virus', icon: 3, label: _('Virus track') }
				]
				for (const { name, icon, label } of resourceIcons) {
					const key = `${name}Icon`
					if (args[key] === name) {
						const element = document.createElement('span')
						element.className = `game-symbol game-symbol-${icon} log-resource-icon`
						element.setAttribute('role', 'img')
						element.setAttribute('aria-label', label)
						element.title = label
						args[key] = element.outerHTML
						if (typeof args[name] === 'number') {
							const value = document.createElement('span')
							value.className = `log-resource-value${isCounterSummary ? ' log-counter-summary-value' : ''}`
							value.textContent = String(args[name])
							args[name] = value.outerHTML
						}
					}
				}

				//displays gems
				;['gemType'].forEach((field) => {
					if (typeof args[field] === 'number') {
						args[field] = `<span class="log-icon gem gem-${args[field]}"></span>`
					}
				})
			}
		} catch (e) {
			console.error(log, args, 'Exception thrown', e.stack)
		}
		return { log, args }
	}

	public customPreferenceChanged(prefId: number, prefValue: any): void {
		switch (prefId) {
			case 102:
				this.updateOpponentHandLayout?.()
				break
			case 101:
				document.documentElement.classList.toggle('san-immediate-card-play', prefValue == 2 && this.isDesktopCardInput())
				break
		}
	}

	///////////////////////////////////////////////////
	//// Game & client states
	//

	public onEnteringState(stateName: string, args: any) {
		log('Entering state: ' + stateName, args)

		if (this.gameFeatures.spyOnActivePlayerInGeneralActions) {
			this.addArrowsToActivePlayer(args)
		}
	}

	/**
	 * Clear the last-turn banner when scoring begins.
	 */
	public onEnteringEndScore() {
		this.bga.gameArea.removeLastTurnBanner()
	}
	///////////////////////////////////////////////////
	//// Utility methods
	///////////////////////////////////////////////////

	private getSelectedIdsAsParam(stock: CardStock<SanCard>) {
		return stock
			.getSelection()
			.map((c) => c.id)
			.join(',')
	}

	public isRealTime() {
		return this.gameui.bRealtime
	}

	public isDiscardEmpty() {
		return this.discardCounters.get(this.getPlayerId())?.getValue() === 0
	}

	public setMainCounterValues(values: ResourceCounters) {
		this.mainCounters.forEach((counter, name) => counter.setValue(values[name]))
	}

	public closeCurrentTooltip() {
		if (this.displayedTooltip == null) return
		else {
			this.displayedTooltip.close()
			this.displayedTooltip = null
		}
	}

	public addTooltipOnClickHelpButton(id, html, delay) {
		let tooltip = new dijit.Tooltip({
			label: html,
			showDelay: delay
		})

		dojo.connect($(id), 'click', (evt) => {
			evt.stopPropagation()

			if (tooltip.state == 'SHOWING') {
				this.closeCurrentTooltip()
			} else {
				this.closeCurrentTooltip()
				tooltip.open($(id))
				this.displayedTooltip = tooltip
			}
		})

		dojo.connect($(id), 'mouseleave', () => {
			tooltip.close()
		})
	}

	public dontPreloadUselessAssets() {
		if (this.getPlayersCount() == 1) {
			//this.bga.images.dontPreloadImage('centralBoard.png')//TODO
		} else {
			//this.bga.images.dontPreloadImage('centralBoardSolo.png')
		}
	}

	public toggleActionButtonAbility(buttonId: string, enable: boolean, autoClickIfEnabled: boolean | null = null) {
		if (autoClickIfEnabled == null) {
			//autoClickIfEnabled= this.isConfirmOnlyOnPlacingTokensOn()
		}
		dojo.toggleClass(buttonId, 'disabled', !enable)
		if (autoClickIfEnabled && !dojo.hasClass(buttonId, 'disabled')) {
			$(buttonId).click()
		}
	}

	public resetClientActionData() {
		this.clientActionData = {
			placedCardId: null,
			destinationSquare: null,
			previousCardParentInHand: null
		}
	}

	public handSelectionChange(selection: SanCard[], lastChange: SanCard): void {
		if (this.bga.players.isCurrentPlayerActive()) {
			this.toggleActionButtonVisibility('btn-validate', selection.length > 0)
		}
	}

	///////////////////////////////////////////////////
	//// Player's action

	/*
    
        Here, you are defining methods to handle player's action (ex: results of mouse click on 
        game objects).
        
        Most of the time, these methods:
        _ check the action is possible at this game state.
        _ make a call to the game server
    
    */
	private ensureStockSelection(stocks: CardStock<SanCard>[], errorMsg: string, callback: Function) {
		if (stocks.every((s) => s.getSelection().length > 0)) {
			callback()
		} else {
			this.bga.dialogs.showMessage(errorMsg, 'error')
		}
	}

	///////////////////////////////////////////////////
	//// Reaction to cometD notifications

	/*
        setupNotifications:
        
        In this method, you associate each of your game notifications with your local method to handle it.
        
        Note: game notification names correspond to "notifyAllPlayers" and "notifyPlayer" calls in
                your san.game.php file.
    
    */
	setupNotifications() {
		this.bga.notifications.setupPromiseNotifications({
			minDuration: 1,
			minDurationNoText: 1,
			logger: log
		})
	}
	notif_importantMessage(args: NotifImportantMessageArgs) {
		if (args.type === 'WIN') {
			this.bga.statusBar.removeActionButtons()
			this.bga.statusBar.setTitle(args.message)
		}
		return super.notif_importantMessage(args)
	}

	notif_lastTurn() {
		super.notif_lastTurn()
	}

	notif_virusTokenMoved(args: { position: number }) {
		return this.virusZone.refreshToken(args.position)
	}

	async notif_riverDeckUpdated(args: { topCard: SanCard | null; count: number }) {
		document.getElementById('river-deck-counter')!.classList.toggle('low-deck', args.count <= 5)
		await this.riverDeck.setCardNumber(args.count, args.topCard ?? undefined)
		this.updateRiverCrossingCosts()
	}

	async notif_playerDeckShuffled(args: { playerId: number; count: number }) {
		const deck = this.playerTables[args.playerId]?.playerDeck
		if (!deck || !args.count) return
		await this.playerTables[args.playerId]?.playerDiscard?.removeAll()
		await deck.setCardNumber(args.count)
		await deck.shuffle()
	}

	notif_handCounts(args: { counts: Record<number, number> }) {
		if (this.opponentHand) this.opponentHand.setCount(args.counts[this.opponentHand.playerId] ?? 0)
	}

	async notif_materialMove(args: NotifMaterialMove) {
		log('notif_materialMove', args)
		const discardCards = new Map<string, SanCard[]>()
		for (const card of args.material as SanCard[]) {
			if (card.location !== 'river') {
				this.cardsManager.getCardElement(card)?.querySelectorAll('.river-crossing-costs, .compact-river-crossing-costs').forEach(element => element.remove())
			}
			for (const [locations, prefix] of [
				[this.gamedatas.corruptedCards, 'corr_'],
				[this.gamedatas.virusCards, 'virus_']
			] as const) {
				for (const playerId of Object.keys(locations)) {
					locations[Number(playerId)] = locations[Number(playerId)].filter(existing => existing.id !== card.id)
				}
				if (card.location?.startsWith(prefix)) {
					const playerId = Number(card.location.substring(prefix.length))
					;(locations[playerId] ??= []).push(card)
				}
			}
			this.updateCorruptionMarker(card)
			if (card.location?.startsWith('plyr_discrd')) {
				const cards = discardCards.get(card.location) ?? []
				cards.push(card)
				discardCards.set(card.location, cards)
			}
		}
		this.updateVictoryProgress()
		for (const card of args.material as SanCard[]) {
			const sourceLocation = String(args.from)
			const opponent = this.opponentHand
			const fromOpponentHand = opponent && !this.cardsManager.getCardElement(card) && (
				sourceLocation === `hand_${opponent.playerId}` ||
				(card.location === `play_area_${opponent.playerId}` && sourceLocation === card.location)
			)
			const source = fromOpponentHand ? { fromElement: opponent.takeCardSource(), initialSide: 'back' as const } : {}
			if (fromOpponentHand && card.location === 'destroyed') {
				// Removal animations need an actual element, even for an anonymous card.
				const rect = source.fromElement.getBoundingClientRect()
				const element = this.cardsManager.createCardElement(card, 'back')
				Object.assign(element.style, {
					position: 'absolute', left: `${rect.left + window.scrollX}px`, top: `${rect.top + window.scrollY}px`
				})
				document.body.appendChild(element)
			}
			if (card.location?.startsWith('play_area_')) {
				await this.playedCards.addCard(card, { initialSide: 'front', ...source, finalSide: 'front' })
				this.cardsManager.updateCardInformations(card)
			} else if (card.location?.startsWith('corr_')) {
				const slot = this.corruptedCardPositions.get(card.id)
				if (slot) {
					if (this.cardsManager.getCardElement(card)) {
						this.cardsManager.setCardVisible(card, false, { updateBack: true })
					}
					await this.corruptionStocks.get(slot.id)!.addCard(card, {
						...source,
						initialSide: 'back',
						finalSide: 'back',
						bump: 1
					})
				}
			} else if (card.location?.startsWith('virus_')) {
				await this.virusZone.decks[Number(card.location.substring(6))]
					?.addCard(card)
					.then(() => this.virusZone.refreshToken())
			} else if (card.location === 'river') {
				await this.river.addCard(card)
			} else if (card.location === 'destroyed') {
				await this.cardsManager.removeCard(card, { fadeOut: true })
			} else if (card.location?.startsWith('hand_')) {
				const playerId = Number(card.location.substring(5))
				const fromPlayerDeck = args.from === 'DECK' || String(args.from) === 'deck' ||
					String(args.from).startsWith('player_deck_')
				const fromDiscard = String(args.from).startsWith('plyr_discrd')
				await this.playerTables[playerId]?.handStock?.addCard(card, {
					fromElement: fromPlayerDeck
						? this.playerTables[playerId]?.playerDeckElement ?? this.bga.playerPanels.getElement(playerId)
						: fromDiscard
							? this.playerTables[playerId]?.playerDiscardElement ?? this.bga.playerPanels.getElement(playerId)
							: this.bga.playerPanels.getElement(playerId),
					...(fromPlayerDeck ? { initialSide: 'back' as const, finalSide: 'front' as const } : {})
				})
			} else if (card.location?.startsWith('plyr_discrd')) {
				const cards = discardCards.get(card.location)
				if (!cards) continue
				discardCards.delete(card.location)
				const playerId = Number(card.location.substring('plyr_discrd_'.length))
				const discard = this.playerTables[playerId]?.playerDiscard
				if (discard) {
					await discard.addCards(cards, { initialSide: 'front', finalSide: 'front' }, false)
				} else {
					await Promise.all(cards.map((discardCard) =>
						this.cardsManager.removeCard(discardCard, { slideTo: this.bga.playerPanels.getElement(playerId) })
					))
				}
			} else if (Object.values(this.virusZone.decks).some((deck) => deck.contains(card))) {
				const playerId = Number(args.to.substring('player_deck_'.length))
				await this.cardsManager.removeCard(card, {
					slideTo: this.playerTables[playerId]?.playerDeckElement ?? this.bga.playerPanels.getElement(playerId)
				})
			} else if (this.playedCards.contains(card)) {
				await this.playedCards.removeCard(card)
			}
			if (fromOpponentHand) opponent.removeCard()
		}
		this.updateRiverCrossingCosts()
	}
	/* notif_missionMove(cards: MissionCard[], notif: Notif<NotifMaterialMove>) {
		const card = cards.at(0)
		switch (notif.args.to) {
			case "DISCARD":
				if (notif.args.fromArg == notif.args.toArg) {
					this.festivalStocks[notif.args.toArg].flipCard(card)
					if (notif.args?.soldOut) this.playCustomSound('clap', false)
				} else {
					this.festivalStocks[notif.args.toArg].addCard(card)
				}
				break

			default:
				console.error('Festival move destination not handled', notif)
				break
		}
	}*/
}
