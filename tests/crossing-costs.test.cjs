const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const vm = require('node:vm');

// Run the renderer without loading BGA's browser-only game bootstrap.
const source = ts.createSourceFile('Game.ts', fs.readFileSync(path.join(__dirname, '../src/ts/Game.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
const game = source.statements.find(node => ts.isClassDeclaration(node) && node.name.text === 'Game');
const methods = ['getRiverCrossingCost', 'updateCrossableRiverCards', 'updateRiverCrossingCosts']
  .map(name => game.members.find(node => node.name?.getText(source) === name).getText(source)).join('\n');
const renderer = ts.transpileModule(`class Preview { getPlayerId() { return 0; } ${methods} }; globalThis.Preview = Preview;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2020 },
}).outputText;

function display(order, corruption, moveCost = 5) {
  let overlay = null;
  const document = {
    querySelectorAll(selector) {
      const match = selector.match(/corruption-panel-(\d+).*nth-child\((\d+)\)/);
      assert(match, 'Only corruption slots should be counted');
      assert.equal(Number(match[2]), 4, 'Use the physical river slot regardless of viewing direction');
      return { length: corruption[match[1]] ?? 0 };
    },
    createElementNS() { return { classList: { add() {} }, setAttribute() {} }; },
  };
  const front = {
    querySelector() { return overlay ? { remove() { overlay = null; } } : null; },
    appendChild(element) { overlay = element; },
  };
  const context = { document };
  vm.runInNewContext(renderer, context);
  const preview = new context.Preview();
  preview.gamedatas = {
    players: { 11: { id: 11, playerNo: 1, name: 'First' }, 22: { id: 22, playerNo: 2, name: 'Second' } },
    playerOrderWorkingWithSpectators: order,
  };
  preview.river = { getCards: () => [{ id: 8, location_arg: 4, moveCost }] };
  preview.cardsManager = { getCardElement: () => ({ classList: { remove() {} }, querySelector: () => front }) };
  preview.bga = { images: { getImgUrl: () => '/img/crossing-costs.png' } };
  preview.updateRiverCrossingCosts();
  return overlay?.innerHTML ?? '';
}

function costs(markup) {
  return Object.fromEntries([...markup.matchAll(/<svg x="(0|162)"[^>]*viewBox="(\d+) 0 38 34"/g)]
    .map(([, x, offset]) => [x === '0' ? 'below' : 'above', Number(offset) / 38]));
}

test('player 1 view assigns each modified cost to the correct triangle', () => {
  assert.deepEqual(costs(display([11, 22], { 11: 1 })), { below: 4, above: 6 });
});

test('player 2 view swaps the triangles with the board, not the modifiers', () => {
  assert.deepEqual(costs(display([22, 11], { 11: 1 })), { above: 4, below: 6 });
  assert.deepEqual(costs(display([22, 11], { 22: 1 })), { above: 6, below: 4 });
});

test('spectator ordering and string player IDs follow the displayed board sides', () => {
  assert.deepEqual(costs(display(['22', '11'], { 22: 2 })), { above: 7, below: 3 });
});

test('balanced corruption leaves printed costs intact; negative costs clamp to zero', () => {
  assert.equal(display([11, 22], { 11: 1, 22: 1 }), '');
  assert.deepEqual(costs(display([11, 22], { 11: 2 }, 1)), { below: 0, above: 3 });
});

function route(baseCosts, playerId = 11, progress = 0, corruption = {}) {
  const cards = baseCosts.flatMap((moveCost, i) => moveCost === null ? [] : [{ id: i + 1, location_arg: i + 1, moveCost }]);
  const marked = new Set();
  const context = {
    document: {
      querySelectorAll(selector) {
        const [, player, slot] = selector.match(/corruption-panel-(\d+).*nth-child\((\d+)\)/);
        return { length: corruption[player]?.[slot] ?? 0 };
      },
    },
  };
  vm.runInNewContext(renderer, context);
  const preview = new context.Preview();
  preview.getPlayerId = () => playerId;
  preview.gamedatas = { players: {
    11: { id: 11, playerNo: 1, propagandaProgress: progress },
    22: { id: 22, playerNo: 2, propagandaProgress: progress },
  } };
  preview.river = { getCards: () => cards };
  preview.cardsManager = { getCardElement: card => ({ classList: {
    add: () => marked.add(card.location_arg), remove: () => marked.delete(card.location_arg),
  } }) };
  return budget => {
    preview.updateCrossableRiverCards(budget);
    return [...marked].sort((a, b) => a - b);
  };
}

test('crossable highlights spend propaganda cumulatively and refresh with the counter', () => {
  const update = route([2, 3, 1, 0, 0, 0]);
  assert.deepEqual(update(5), [1, 2]);
  assert.deepEqual(update(6), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(update(1), []);
});

test('crossable highlights follow player 2 in reverse and skip previously crossed cards', () => {
  assert.deepEqual(route([0, 0, 1, 2, 3, 4], 22)(7), [5, 6]);
  assert.deepEqual(route([0, 0, 1, 2, 3, 4], 22, 2)(2), [4]);
});

test('free crossings use corruption adjustments and do not skip an unaffordable step', () => {
  assert.deepEqual(route([1, 0, 3, 0, 0, 0], 11, 0, { 11: { 1: 2 } })(0), [1, 2]);
  assert.deepEqual(route([1, 0, 3, 0, 0, 0], 11, 0, { 11: { 1: 2 }, 22: { 2: 1 } })(0), [1]);
});

test('missing steps, completed tracks, and spectators do not highlight later cards', () => {
  assert.deepEqual(route([1, null, 0, 0, 0, 0])(20), [1]);
  assert.deepEqual(route([1, 1, 1, 1, 1, 1], 11, 6)(20), []);
  assert.deepEqual(route([1, 1, 1, 1, 1, 1], 0)(20), []);
});
