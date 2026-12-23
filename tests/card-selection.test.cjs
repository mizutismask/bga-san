const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
global._ = text => text;
global.$ = id => document.getElementById(id);
const { PlayerTurn } = require('../src/ts/States/PlayerTurn.ts');
const card = (id, type, extra = {}) => ({ id, type_arg: type, chooseOne: false, choice: 0, specialEffect: 0, ...extra });
const element = () => {
  const classes = new Set();
  return { classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name), contains: name => classes.has(name) }, setAttribute() {} };
};
function hand(cards, stateArgs = {}) {
  const nodes = new Map(), buttons = new Map(), visuals = new Map(), actions = [], counters = [], titles = [], clicks = new Map();
  global.document = { getElementById: id => nodes.get(id) };
  let selection = [], selectable = [], chooser, locked = false;
  const stock = {
    getCards: () => cards, getSelection: () => [...selection],
    unselectAll() { selection = []; },
    setSelectionMode(mode, cards) { if (cards) selectable = cards; if (mode === 'none') selection = []; },
    selectCard(card, silent) {
      if (!selectable.some(other => other.id === card.id) || selection.includes(card)) return;
      selection.push(card); if (!silent) this.onSelectionChange?.([...selection], card);
    },
    unselectCard(card) { selection = selection.filter(other => other !== card); this.onSelectionChange?.([...selection], card); },
  };
  const game = {
    playerTables: { 1: { handStock: stock } }, getPlayerId: () => 1, updateProgressionCost() {},
    isImmediateCardPlayEnabled: () => false,
    setMainCounterValues: values => counters.push(values), isDiscardEmpty: () => false, isAnyTypeOfReplay: () => false,
    takeAction: async (action, data) => { actions.push({ action, data }); },
    playCardWithConfirmation: async (card, action, data) => { actions.push({ action, data }); },
    cardsManager: { getCardElement(card) {
      if (!visuals.has(card.id)) {
        const choices = [element(), element(), element()];
        visuals.set(card.id, { wrapper: { ...element(), querySelectorAll: () => choices }, choices });
      }
      return { querySelector: () => visuals.get(card.id).wrapper,
        addEventListener: (event, callback) => clicks.set(card.id, callback),
        removeEventListener: () => clicks.delete(card.id) };
    } },
    choicePanel: {
      close() { const current = chooser; chooser = undefined; current?.cancel?.(); },
      open(card, anchor, choose, cancel) { this.close(); chooser = { choose, cancel }; },
    },
  };
  const bga = {
    actions: { checkAction(action, silent) {
      assert.equal(action, 'actSelectCards');
      assert.equal(silent, true);
      return !locked;
    } },
    statusBar: { setTitle: title => titles.push(title), addActionButton(label, callback, options) {
      const node = element(); node.classList.toggle('disabled', !!options.disabled);
      nodes.set(options.id, node); buttons.set(options.id, { callback, node, ...options }); return node;
    } },
    gameui: { format_string: (text, values) => text.replace(/\$\{(\w+)\}/g, (_, key) => values[key]) },
    dialogs: { confirmation: async () => true },
  };
  const state = new PlayerTurn(game, bga);
  state.onEnteringState({ selectedCards: [], selectionCounters: { propaganda: 0, hacking: 0, corruption: 0, income: 0 },
    canPlaySelected: false, playAllTypes: [],
    selectableHandCards: cards, propagandaCost: 3, canResetTurn: false, canPass: false, ...stateArgs }, true);
  return { state, stock, actions, counters, buttons, visuals, titles, game,
    click(card, detail) { clicks.get(card.id)?.({ detail, stopImmediatePropagation() {} }); },
    setLocked(value) { locked = value; },
    choose(choice) { const current = chooser; chooser = undefined; current.choose(choice); } };
}

test('forcing remaining cards to red selects and plays through one server action', async () => {
  const h = hand([card(1, 4, { chooseOne: true })], {
    forceRemainingType: 1,
    selectionCounters: { propaganda: 0, hacking: 0, corruption: 3, income: 0 },
  });
  await h.buttons.get('buttonForceRemainingVirus').callback();
  assert.deepEqual(h.actions, [{ action: 'actForceRemainingCardsToVirus', data: undefined }]);
});

test('desktop immediate play sends one play action and ignores the second double-click event', () => {
  const cards = [card(1, 2), card(2, 4, { chooseOne: true })];
  const h = hand(cards);
  h.game.isImmediateCardPlayEnabled = () => true;
  h.click(cards[0], 1);
  h.click(cards[0], 2);
  h.click(cards[1], 1);
  assert.deepEqual(h.actions, [
    { action: 'actPlayCard', data: { cardId: 1, choice: 0 } },
    { action: 'actPlayCard', data: { cardId: 2, choice: 0 } },
  ]);
  assert.deepEqual(h.stock.getSelection(), []);
  h.state.onLeavingState();
});

test('double-click plays only the clicked card without sending a selection', async () => {
  const cards = [card(1, 2), card(2, 2)];
  const h = hand(cards, { selectedCards: [cards[1]], canPlaySelected: true });
  h.click(cards[0], 1);
  h.click(cards[0], 2);
  await new Promise(resolve => setTimeout(resolve, 550));
  assert.deepEqual(h.actions, [{ action: 'actPlayCard', data: { cardId: 1, choice: 0 } }]);
  h.state.onLeavingState();
});

test('cards needing a choice select immediately without double-click play', () => {
  const cards = [card(1, 4, { chooseOne: true })];
  const h = hand(cards);
  h.click(cards[0], 1);
  assert.deepEqual(h.actions, [{ action: 'actSelectCards', data: { cardIds: '1', choices: '0' } }]);
  h.click(cards[0], 2);
  assert.equal(h.actions.length, 1);
  h.state.onLeavingState();
});

test('single-click still selects a card and leaving cancels pending clicks', async () => {
  const cards = [card(1, 2)];
  const h = hand(cards);
  h.click(cards[0], 1);
  await new Promise(resolve => setTimeout(resolve, 550));
  assert.deepEqual(h.actions, [{ action: 'actSelectCards', data: { cardIds: '1', choices: '0' } }]);
  h.click(cards[0], 1);
  h.state.onLeavingState();
  await new Promise(resolve => setTimeout(resolve, 550));
  assert.equal(h.actions.length, 1);
});

test('selection changes send card IDs and choices without calculating counters', () => {
  const cards = [card(1, 2), card(2, 5)];
  const h = hand(cards);
  assert.equal(h.buttons.has('buttonPlaySelected'), false);
  assert.equal(h.buttons.has('buttonPlayType2'), false);
  cards.forEach(card => h.stock.selectCard(card));
  assert.deepEqual(h.actions.at(-1), { action: 'actSelectCards', data: { cardIds: '1,2', choices: '0,0' } });
  assert.equal(h.counters.length, 1);
  h.stock.unselectCard(cards[0]);
  assert.deepEqual(h.actions.at(-1).data, { cardIds: '2', choices: '0' });
});

test('an empty hand shows the no-playable-cards message and hides play buttons', () => {
  const h = hand([]);
  assert.deepEqual(h.titles, ['You have no more playable cards']);
  assert.equal(h.buttons.has('buttonPlaySelected'), false);
  assert.equal([...h.buttons.keys()].some(id => id.startsWith('buttonPlayType')), false);
});

test('server state restores the accepted selection, choices, counters and button availability', () => {
  const cards = [card(1, 4, { chooseOne: true }), card(2, 3)];
  const totals = { propaganda: 0, hacking: 7, corruption: 0, income: 2 };
  const h = hand(cards, { selectedCards: [{ ...cards[0], choice: 2 }], selectionCounters: totals, canPlaySelected: true, playAllTypes: [3] });
  assert.deepEqual(h.stock.getSelection().map(card => card.id), [1]);
  assert.deepEqual(h.counters, [totals]);
  assert.equal(h.visuals.get(1).choices[1].classList.contains('selected-choice'), true);
  assert.equal(h.buttons.get('buttonPlaySelected').node.classList.contains('disabled'), false);
  assert.equal(h.buttons.has('buttonPlayType4'), false);
  assert.equal(h.buttons.get('buttonPlayType3').node.classList.contains('disabled'), false);
  assert.deepEqual(h.actions, []);
});

test('the primary button asks the server to play its saved selection', async () => {
  const cards = [card(1, 2)];
  const h = hand(cards, { selectedCards: cards, canPlaySelected: true });
  await h.buttons.get('buttonPlaySelected').callback();
  assert.deepEqual(h.actions, [{ action: 'actPlaySelected', data: undefined }]);
});

test('type buttons immediately play that type through the server', async () => {
  const h = hand([card(1, 2)], { playAllTypes: [2] });
  await h.buttons.get('buttonPlayType2').callback();
  assert.deepEqual(h.actions, [{ action: 'actPlayAll', data: { typeArg: 2 } }]);
});

test('bulk play does not send selection changes caused by card movement', async () => {
  const cards = [card(1, 2)];
  const h = hand(cards, { selectedCards: cards, playAllTypes: [2] });
  h.game.takeAction = async (action, data) => {
    h.actions.push({ action, data });
    h.setLocked(true);
    h.stock.unselectCard(cards[0]);
  };
  await h.buttons.get('buttonPlayType2').callback();
  assert.deepEqual(h.actions, [{ action: 'actPlayAll', data: { typeArg: 2 } }]);
});

test('a failed bulk play leaves selection updates enabled', async () => {
  const cards = [card(1, 2)];
  const h = hand(cards, { playAllTypes: [2] });
  h.game.takeAction = async () => { throw new Error('Rejected'); };
  await assert.rejects(h.buttons.get('buttonPlayType2').callback(), /Rejected/);
  h.game.takeAction = async (action, data) => { h.actions.push({ action, data }); };
  h.stock.selectCard(cards[0]);
  assert.equal(h.actions[0].action, 'actSelectCards');
});

test('a pending choice sends the chosen option without playing the card', () => {
  const cards = [card(1, 4, { chooseOne: true })];
  const h = hand(cards, { selectedCards: cards });
  h.choose(2);
  assert.deepEqual(h.actions, [{ action: 'actSelectCards', data: { cardIds: '1', choices: '2' } }]);
});

test('cancelling a choice sends an empty selection; state exit sends no request', () => {
  const cards = [card(1, 4, { chooseOne: true })];
  const h = hand(cards, { selectedCards: cards });
  h.game.choicePanel.close();
  assert.deepEqual(h.actions, [{ action: 'actSelectCards', data: { cardIds: '', choices: '' } }]);
  const leaving = hand([card(2, 4, { chooseOne: true })], { selectedCards: [card(2, 4, { chooseOne: true })] });
  leaving.state.onLeavingState();
  assert.deepEqual(leaving.actions, []);
});

test('the choice panel leaves card and action clicks to their own handlers', () => {
  const previous = { document: global.document, window: global.window, Element: global.Element };
  const listeners = new Map();
  class DomElement {
    constructor(className = '') {
      this.className = className;
      this.children = [];
      this.style = {};
      this.classList = { add() {}, remove() {} };
    }
    appendChild(child) { this.children.push(child); }
    setAttribute() {}
    remove() {}
    focus() {}
    querySelector() { return this.children.find(child => child.tagName === 'button'); }
    getBoundingClientRect() { return { left: 20, top: 20, bottom: 120, width: 100, height: 100 }; }
    contains(node) { return node === this || this.children.some(child => child.contains(node)); }
    closest(selectors) { return selectors.split(', ').some(selector => selector === `.${this.className}`) ? this : null; }
  }
  global.Element = DomElement;
  global.document = {
    body: new DomElement(),
    createElement(tagName) { return Object.assign(new DomElement(), { tagName }); },
    addEventListener: (event, callback) => listeners.set(event, callback),
    removeEventListener: event => listeners.delete(event),
  };
  global.window = { innerWidth: 800, innerHeight: 600, addEventListener() {}, removeEventListener() {} };
  const { ChoicePanel } = require('../src/ts/cards/choice-panel.ts');
  const panel = new ChoicePanel();
  let cancellations = 0;
  try {
    panel.open(card(1, 4, { chooseOne: true }), new DomElement(), () => {}, () => cancellations++);
    const outside = listeners.get('pointerdown');
    outside({ target: new DomElement('bga-cards_card') });
    outside({ target: new DomElement('bgabutton') });
    assert.equal(cancellations, 0);
    outside({ target: new DomElement() });
    assert.equal(cancellations, 1);
    panel.close();
    assert.equal(cancellations, 1);
    let chosen;
    panel.open(card(1, 4, { chooseOne: true }), new DomElement(), choice => { chosen = choice; }, () => cancellations++);
    document.body.children.at(-1).querySelector('button').onclick();
    assert.equal(chosen, 1);
    assert.equal(cancellations, 1);
  } finally {
    panel.close();
    Object.assign(global, previous);
  }
});

test('replay state entry does not open choices or attach action handlers', () => {
  const cards = [card(1, 2, { chooseOne: true })];
  const h = hand(cards);
  h.state.onLeavingState();
  h.game.isAnyTypeOfReplay = () => true;
  h.game.choicePanel.open = () => assert.fail('Replay must not open a choice panel');
  h.state.onEnteringState({ selectedCards: cards, selectableHandCards: cards, playAllTypes: [] }, true);
  h.click(cards[0], 1);
  assert.deepEqual(h.actions, []);
  assert.deepEqual(h.stock.getSelection(), []);
});
