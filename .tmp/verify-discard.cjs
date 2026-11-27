const assert = require('node:assert/strict');
const { AllVisibleDeck, CardStock } = require(process.argv[2]);
const nodes = new Map();
function element() {
  const properties = new Map();
  return { children: [], dataset: {}, style: { setProperty: (key, value) => properties.set(key, value), getPropertyValue: key => properties.get(key) },
    classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {},
    appendChild(child) { child.parentElement = this; this.children.push(child); },
    contains(child) { return child?.parentElement === this; } };
}
global.document = { createElement: element };
const stocks = [];
const manager = {
  animationManager: { animationsActive: () => false },
  addStock: stock => stocks.push(stock), getId: card => card.id,
  getCardWidth: () => 140, getCardHeight: () => 195.3,
  getCardElement: card => nodes.get(card.id), getCardStock: card => stocks.find(stock => stock.contains(card)),
  getSelectableCardStyle: () => ({}), getUnselectableCardStyle: () => ({}),
  getSelectedCardStyle: () => ({}), getLastPlayedCardStyle: () => ({}),
  getCardSideElementsFromCardElement: () => [], updateCardInformations() {},
  removeCard(card) { nodes.delete(card.id); return Promise.resolve(true); }
};
// Stub rendering/animation only; run the library's actual stock and counter logic.
CardStock.prototype.addUnexistingCardElement = function(card) {
  const node = element(); nodes.set(card.id, node); this.element.appendChild(node);
  return Promise.resolve(false);
};
CardStock.prototype.addExistingCardElement = function(card, node) {
  this.element.appendChild(node); return Promise.resolve(false);
};
(async () => {
  const root = element();
  const discard = new AllVisibleDeck(manager, root, { counter: { show: true, counterId: 'discard-counter' } });
  const counter = root.children[0];
  const cards = [{ id: 1 }, { id: 2 }, { id: 3 }];
  await discard.addCards(cards, { initialSide: 'front', finalSide: 'front' });
  assert.equal(discard.getCardCount(), 3);
  assert.equal(counter.innerHTML, '3');
  assert.equal(root.style.getPropertyValue('--tile-count'), '3');
  assert.equal(typeof discard.setCardNumber, 'undefined');
  // More cards arriving must retain the previously discarded cards.
  await discard.addCards([{ id: 4 }, { id: 5 }], {}, false);
  assert.deepEqual(discard.getCards().map(card => card.id), [1, 2, 3, 4, 5]);
  // Cards temporarily move to the immediate action chooser, then return.
  const chooser = new CardStock(manager, element(), {});
  await chooser.addCards(discard.getCards());
  assert.equal(discard.getCardCount(), 0);
  await chooser.removeCard(cards[1]);
  await discard.addCards(chooser.getCards());
  assert.deepEqual(discard.getCards().map(card => card.id), [1, 3, 4, 5]);
  assert.equal(counter.innerHTML, '4');
  // Repeated updates cannot duplicate cards.
  await discard.addCard(cards[0]);
  assert.equal(discard.getCardCount(), 4);
  // Shuffling clears both the pile and its own counter.
  await discard.removeAll();
  assert.equal(discard.getCardCount(), 0);
  assert.equal(counter.innerHTML, '0');
  assert.equal(root.dataset.empty, 'true');
  await discard.addCard({ id: 6 });
  assert.equal(counter.innerHTML, '1');
  console.log('PASS: initial load, batched discards, chooser transfer/return, duplicate update, shuffle clearing, refill');
})().catch(error => { console.error(error); process.exitCode = 1; });
