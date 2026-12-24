// game.js - the course of a match: rolling, turns, scoring. One pure reducer,
// used by the server for online games and by the browser for everything else.
import { startSide, legalTurns, findTurn, winValue, count } from './rules.js';

export function newMatch({ target = 5, rules = {}, die }) {
  const s = {
    rules: { noHitAndRun: rules.noHitAndRun !== false, noWaste: rules.noWaste !== false },
    target: [1, 3, 5, 7, 9, 11].includes(target) ? target : 5,
    score: [0, 0], game: 0, turn: 0,
  };
  return dealOpening(s, die);
}
function setBoard(s) { return { ...s, game: s.game + 1, board: [startSide(), startSide()], dice: null, phase: 'roll', result: null, opening: null }; }
function dealOpening(s, die) {                 // first game: one die each, higher starts and rolls afresh
  let a, b; do { a = die(); b = die(); } while (a === b);
  return { ...setBoard(s), opening: [a, b], turn: a > b ? 0 : 1 };
}
export const position = s => [s.board[s.turn], s.board[1 - s.turn]];

function finish(s, winner, value, how) {
  const score = s.score.slice(); score[winner] += value;
  return { ...s, score, dice: null, phase: score[winner] >= s.target ? 'matchover' : 'over', result: { winner, value, how } };
}

/** Apply an action by `seat`. `die` returns a fair 1-6. Throws Error if not allowed. */
export function reduce(s, a, seat, die) {
  const mine = seat === s.turn;
  switch (a.type) {
    case 'roll': {
      if (s.phase !== 'roll' || !mine) throw new Error('It is not your turn to roll.');
      const dice = [die(), die()];
      return { state: { ...s, dice, phase: 'move' }, event: { type: 'roll', by: seat, dice } };
    }
    case 'turn': {
      if (s.phase !== 'move' || !mine) throw new Error('It is not your turn to move.');
      const pos = position(s), turns = legalTurns(pos, s.dice[0], s.dice[1], s.rules);
      const steps = Array.isArray(a.steps) ? a.steps.slice(0, 4).map(x => ({ from: x?.from | 0, to: x?.to | 0, die: x?.die | 0 })) : [];
      let end = pos, played = [];
      if (turns.length) {
        const t = findTurn(turns, steps); if (!t) throw new Error('That move is not legal.');
        end = t.end; played = t.steps;
      } else if (steps.length) throw new Error('There is no legal move for this roll.');
      const board = []; board[s.turn] = end[0]; board[1 - s.turn] = end[1];
      const event = { type: 'turn', by: seat, steps: played, dice: s.dice };
      const v = winValue(end);
      const n = { ...s, board, last: { by: seat, steps: played, dice: s.dice } };
      if (v) return { state: finish(n, seat, v, v === 2 ? 'mars' : 'win'), event };
      return { state: { ...n, turn: 1 - s.turn, dice: null, phase: 'roll', opening: null }, event };
    }
    case 'resign': {
      if (s.phase !== 'roll' && s.phase !== 'move') throw new Error('The game is already over.');
      return { state: finish(s, 1 - seat, count(s.board[seat]) === 15 ? 2 : 1, 'resign'), event: { type: 'resign', by: seat } };
    }
    case 'next':
      if (s.phase !== 'over') throw new Error('The game is still going.');
      return { state: { ...setBoard(s), last: null, turn: s.result.winner }, event: { type: 'new' } };   // winner starts
    case 'rematch':
      if (s.phase !== 'matchover') throw new Error('The match is still going.');
      return { state: { ...setBoard({ ...s, score: [0, 0], game: 0 }), last: null, turn: s.result.winner }, event: { type: 'new' } };
    default: throw new Error('Unknown action.');
  }
}
