const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, filename);
const libsPath = require.resolve('../src/ts/libs.ts');
require.cache[libsPath] = { exports: { BgaCards: {
  Manager: class {
    constructor(settings) { this.settings = settings; this.nodes = new Map(); }
    getCardElement(card) { return this.nodes.get(card.id); }
  },
  HandStock: class {
    constructor(manager, element, settings) {
      assert.equal(settings.fanShaped, true);
      this.manager = manager; this.element = element;
      this.watchFloatingState();
    }
    setSelectionMode(mode) { assert.equal(mode, 'none'); }
    async addCard(card, settings) {
      assert.equal(this.manager.settings.isCardVisible(card), false);
      assert.equal(settings.finalSide, 'back');
      const back = document.createElement('div');
      this.manager.settings.setupBackDiv(card, back);
      this.manager.nodes.set(card.id, back); this.element.appendChild(back);
    }
    async removeCard(card) { this.manager.nodes.get(card.id).remove(); this.manager.nodes.delete(card.id); }
  },
} } };
const { OpponentHand } = require('../src/ts/cards/opponent-hand.ts');
delete require.cache[libsPath];

test('opponent hand contains only backs and switches animation source when hidden', () => {
  const previous = { document: global.document, _: global._ };
  function element() {
    return {
      children: [], attributes: {}, style: {},
      get lastElementChild() { return this.children.at(-1); },
      appendChild(child) { this.children.push(child); child.remove = () => this.children.splice(this.children.indexOf(child), 1); },
      prepend(child) { this.children.unshift(child); },
      setAttribute(name, value) { this.attributes[name] = value; },
    };
  }
  const main = element(), panel = element(), backgrounds = [];
  global.document = { createElement: element, getElementById: id => {
    assert.equal(id, 'custom-game-area');
    return main;
  } };
  global._ = text => text;
  try {
    const game = {
      cardsManager: { setFrontBackground: (node, type) => backgrounds.push(type), getCardWidth: () => 140, getCardHeight: () => 195.3 },
      bga: { playerPanels: { getElement: () => panel }, gameui: { format_string: (text, args) => text.replace('${count}', args.count) } },
    };
    const hand = new OpponentHand(game, 2, 6);
    assert.equal(main.children[0], hand.element);
    const cards = hand.element.children[0];
    assert.deepEqual(backgrounds, [0, 0, 0, 0, 0, 0]);
    assert.equal(hand.takeCardSource(), panel);
    hand.element.hidden = false;
    assert.equal(hand.takeCardSource(), cards.lastElementChild);
    hand.removeCard();
    assert.equal(cards.children.length, 5);
    hand.setCount(8);
    assert.equal(cards.children.length, 8);
    assert.equal(backgrounds.every(type => type === 0), true);
    hand.element.hidden = true;
    assert.equal(hand.takeCardSource(), panel);
    hand.setCount(0);
    hand.element.hidden = false;
    assert.equal(hand.takeCardSource(), hand.element);
    hand.removeCard();
    assert.equal(cards.children.length, 0);
  } finally { Object.assign(global, previous); }
});
