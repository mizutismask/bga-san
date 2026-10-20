export const CARD_TYPE_CORRUPTION = 1
export const CARD_TYPE_PROPAGANDA = 2
export const CARD_TYPE_HACKING = 3
export const CARD_TYPE_HARDWARE = 4
export const CARD_TYPE_VIRUS = 5

export const SPECIAL_EFFECT_NONE = 0
export const SPECIAL_EFFECT_PLAY_FROM_DISCARD = 8
export const SPECIAL_EFFECT_PROPAGANDA_PER_PROPAGANDA_CARD = 3
export const SPECIAL_EFFECT_HACKING_PER_VIRUS_CARD = 5
export const SPECIAL_EFFECT_CORRUPTION_PER_CORRUPTION_CARD = 7

export function getCardTypeName(type: number): string {
	switch (type) {
		case CARD_TYPE_CORRUPTION: return _('Corruption')
		case CARD_TYPE_PROPAGANDA: return _('Propaganda')
		case CARD_TYPE_HACKING: return _('Hacking')
		case CARD_TYPE_HARDWARE: return _('Hardware')
		case CARD_TYPE_VIRUS: return _('Virus')
		default: return ''
	}
}
