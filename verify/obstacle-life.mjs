#!/usr/bin/env node
// What happens to one obstacle on the rainbow slide, checked over every ride past it that the model can make.
// The transitions are the game's own `Obstacles.hit`, `pass`, `update` and `forget` (src/wonder/games/ride/obstacles.ts),
// called in the order `RainbowRide.step` calls them, on the game's own `Track`. The rules each step is held to are
// written below, in the `spec` block, and nowhere in that source.
//
//   pnpm exec tsx verify/obstacle-life.mjs [--json]
//   MAX_STATES=500000 pnpm exec tsx verify/obstacle-life.mjs
//
// The engine is the 100x property checker, copied unchanged below the line that says ENGINE.
const env = (name, fallback) => (process.env[name] === undefined ? fallback : Number(process.env[name]));
const MAX_STATES = env('MAX_STATES', 400000);
const MAX_DEPTH = env('MAX_DEPTH', Infinity);

import { Rng } from '../src/domain/rng.ts';
import { KINDS, Obstacles } from '../src/wonder/games/ride/obstacles.ts';
import { RIDE_HEIGHT } from '../src/wonder/games/ride/runner.ts';
import { Track } from '../src/wonder/games/ride/track.ts';

// ---- The implementation under test: the game's own functions, on a state that is plain data. ----
const AT = 900; // where the one obstacle stands
const KIND = process.env.KIND ?? 'cloud'; // cloud, gumdrop or crystal
const { half: HALF, height: HEIGHT } = KINDS[KIND];
const END = 1500; // where the ride stops
const track = new Track(new Rng(3), 1);
track.extend(END + 1500);
const FLOOR = track.heightAt(AT);

/** The game's `Obstacles` with the one obstacle in the state it is in. Nothing when it has been let go. */
const make = (s) => {
  const made = new Obstacles(track, { seed: 1, chance: 0, kinds: [] });
  if (!s.gone)
    made.list.push({ id: 1, kind: KIND, x: AT, half: HALF, height: HEIGHT, tint: 0, state: s.st, age: s.age });
  return made;
};
const round = (n) => Math.round(n * 100) / 100;
const read = (made, s, more) => {
  const o = made.list[0];
  return { ...s, ...more, st: o ? o.state : s.st, age: o ? Math.min(round(o.age), 1.4) : s.age, gone: !o };
};
const spec = {
  // Within her body and the obstacle's half width of its middle, and with her feet lower than 8 units under its top, it is a touch.
  touches: (x, lift) => Math.abs(x - AT) <= HALF + 16 && lift < HEIGHT - 8,
  // Past it by her body and its half width, and it is behind her.
  behind: (x) => x > AT + HALF + 16,
};
const SPEC_KEEP = 1.2;

/** One step of the ride, as `RainbowRide.step` makes it: look for a hit, then for what she has got past, then let time go by. */
function ride(s, [dx, lift]) {
  if (s.x + dx > END) throw new Error('the ride is over');
  const x = s.x + dx;
  const y = FLOOR - RIDE_HEIGHT - lift;
  const made = make(s);
  const hit = made.hit(x, y);
  const over = made.pass(x);
  made.update(0.2);
  return read(made, s, {
    x,
    touched: s.touched || spec.touches(x, lift),
    hitReports: Math.min(2, s.hitReports + (hit ? 1 : 0)),
    passReports: Math.min(2, s.passReports + (over ? 1 : 0)),
  });
}
function forget(s) {
  const made = make(s);
  made.forget(s.x);
  return read(made, s, {});
}

// ---- The model: the promises, written from the design and not from the code. ----
const model = {
  name: `one ${KIND} on the rainbow slide, ridden past from 0 to 1500 units`,
  assumptions: [
    `one ${KIND}, ${HALF} units to either side and ${HEIGHT} tall, on the rainbow of seed 3; a ride of 10, 20, 50 or 60 units at a time, and her feet 0, 12, ${HEIGHT - 9}, ${HEIGHT - 7}, ${HEIGHT + 8} or 120 units over the rainbow`,
    `her feet are never exactly ${HEIGHT - 8} units up, where the touch turns into a graze, so the edge is not visited; its two sides, ${HEIGHT - 9} and ${HEIGHT - 7}, are`,
    'she only goes forward, one rider, no pauses and no restart (clear, cut and the finale are not in the model)',
    'every step that stays possible is eventually taken (strong fairness)',
  ],
  init: () => ({ x: 0, st: 'ahead', age: 0, touched: false, gone: false, hitReports: 0, passReports: 0 }),
  terminal: (s) => s.x >= END,
  actions: [
    {
      name: 'ride',
      params: () => {
        const all = [];
        // Her feet 0, 12, the two sides of the edge where a touch becomes a graze, a hand over the top, and far over it.
        for (const dx of [10, 20, 50, 60])
          for (const lift of [0, 12, HEIGHT - 9, HEIGHT - 7, HEIGHT + 8, 120]) all.push([dx, lift]);
        return all;
      },
      pre: (s, [dx]) => s.x + dx <= END,
      apply: ride,
      post: (before, after, [dx, lift]) => {
        const x = before.x + dx;
        if (before.gone) return after.gone || 'a let-go obstacle came back';
        if (before.st !== 'ahead') {
          return (
            (after.st === before.st &&
              after.hitReports === before.hitReports &&
              after.passReports === before.passReports) ||
            `a ${before.st} obstacle changed to ${after.st} or was counted again`
          );
        }
        const touched = spec.touches(x, lift);
        const want = touched ? 'hit' : spec.behind(x) ? 'cleared' : 'ahead';
        if (after.st !== want) return `from ahead at x=${x}, feet ${lift} up, it should be ${want} and is ${after.st}`;
        if (after.hitReports !== before.hitReports + (touched ? 1 : 0))
          return 'a touch was not reported once, or a miss was reported as a touch';
        if (after.passReports !== before.passReports + (want === 'cleared' ? 1 : 0))
          return 'getting past was not reported once, or was reported when it should not be';
        if (want === 'hit' && after.age !== 0.2) return 'a fresh bump does not start its burst at the start';
        return true;
      },
    },
    {
      name: 'forget',
      pre: () => true,
      refuses: false,
      apply: forget,
      post: (before, after) => {
        if (before.gone) return after.gone || 'a let-go obstacle came back';
        const goes = AT < before.x - 500 || (before.st === 'hit' && before.age > SPEC_KEEP);
        if (after.gone !== goes)
          return goes
            ? 'an obstacle well behind her, or long burst, was kept'
            : 'an obstacle near her or still fresh was let go';
        return after.st === before.st || 'letting go changed what it was';
      },
    },
  ],
  invariants: [
    {
      name: 'a-bump-was-a-touch',
      holds: (s) => s.gone || s.st !== 'hit' || s.touched || 'it burst and she had not touched it',
    },
    {
      name: 'a-cleared-one-was-never-touched',
      holds: (s) => s.gone || s.st !== 'cleared' || !s.touched || 'it is cleared and she had touched it',
    },
    {
      name: 'a-touch-is-a-bump',
      holds: (s) => s.gone || !s.touched || s.st === 'hit' || 'she touched it and it is not hit',
    },
    {
      name: 'once-behind-her-it-is-decided',
      holds: (s) => s.gone || !spec.behind(s.x) || s.st !== 'ahead' || 'it is behind her and still ahead',
    },
    {
      name: 'it-is-counted-once',
      holds: (s) =>
        (s.hitReports <= 1 && s.passReports <= 1 && s.hitReports + s.passReports <= 1) || 'it was reported twice',
    },
    {
      name: 'an-hit-is-reported-as-hit-and-a-cleared-as-cleared',
      holds: (s) =>
        ((s.st !== 'hit' || s.hitReports === 1 || s.gone) && (s.st !== 'cleared' || s.passReports === 1 || s.gone)) ||
        'its state and its report differ',
    },
    {
      name: 'nothing-near-or-fresh-is-let-go',
      holds: (s) =>
        !s.gone ||
        AT < s.x - 500 ||
        (s.st === 'hit' && s.age > SPEC_KEEP) ||
        'an obstacle near her or still fresh was let go',
    },
  ],
  liveness: [
    {
      name: 'every-obstacle-is-decided',
      from: (s) => !s.gone && s.st === 'ahead' && !spec.behind(s.x),
      to: (s) => s.st !== 'ahead',
    },
  ],
};

// ---- ENGINE. No need to edit below this line. ----
const canon = (value) =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((name) => [name, item[name]]),
        )
      : item,
  );
const say = (value) => {
  const text = JSON.stringify(value);
  return text.length > 150 ? `${text.slice(0, 147)}...` : text;
};
const labelOf = (action, param) => (param === undefined ? action.name : `${action.name}(${JSON.stringify(param)})`);
const verdict = (value) =>
  value === true || value === undefined ? null : typeof value === 'string' ? value : 'it is false';

const keys = [];
const states = [];
const depths = [];
const out = [];
const parent = [];
const open = [];
const seen = new Map();
let truncated = false;
let transitions = 0;

const results = new Map(); // check name -> { ok, detail, trace, count }
const register = (name) => {
  if (!results.has(name)) results.set(name, { ok: true, more: 0, count: 0 });
  return results.get(name);
};
// The steps to a failure are built only for the first one, because a long run of failures must not cost a path each.
function fail(name, message, at, extra) {
  const entry = register(name);
  if (!entry.ok) {
    entry.more += 1;
    return;
  }
  entry.ok = false;
  entry.message = message;
  entry.labels = at === null ? [] : [...pathTo(at), ...(extra ? [extra] : [])];
  entry.at = at;
}
const pathTo = (index) => {
  const labels = [];
  for (let at = index; parent[at]; at = parent[at][0]) labels.unshift(parent[at][1]);
  return labels;
};

function discover(state, from, label) {
  const key = canon(state);
  const known = seen.get(key);
  if (known !== undefined) return known;
  if (states.length >= MAX_STATES) {
    truncated = true;
    return -1;
  }
  const index = states.length;
  seen.set(key, index);
  keys.push(key);
  states.push(state);
  depths.push(from === null ? 0 : depths[from] + 1);
  out.push([]);
  open.push(false);
  parent.push(from === null ? null : [from, label]);
  return index;
}

const initial = model.init();
for (const state of Array.isArray(initial) ? initial : [initial]) discover(state, null, null);
for (const invariant of model.invariants ?? []) register(`inv:${invariant.name}`);
for (const action of model.actions) {
  register(`guard:${action.name}`);
  register(`post:${action.name}`);
}
register('pure');
register('deadlock');
register('coverage');
const fired = new Set();
const terminal = model.terminal ?? (() => false);

for (let i = 0; i < states.length; i += 1) {
  const state = states[i];
  for (const invariant of model.invariants ?? []) {
    const entry = register(`inv:${invariant.name}`);
    entry.count += 1;
    const bad = verdict(invariant.holds(state));
    if (bad) fail(`inv:${invariant.name}`, bad, i);
  }
  if (depths[i] >= MAX_DEPTH) {
    open[i] = true;
    truncated = true;
    continue;
  }
  let enabledCount = 0;
  for (const action of model.actions) {
    const guard = register(`guard:${action.name}`);
    for (const param of action.params ? action.params(state) : [undefined]) {
      const label = labelOf(action, param);
      if (action.pre(state, param)) {
        enabledCount += 1;
        let next;
        try {
          next = action.apply(state, param);
        } catch (error) {
          fail(
            `guard:${action.name}`,
            `the model allows ${label} but the implementation refused it: ${error.message}`,
            i,
            label,
          );
          continue;
        }
        guard.count += 1;
        if (canon(state) !== keys[i]) {
          fail(
            'pure',
            `${label} changed the state it was given. Return a new state and leave the old one alone`,
            i,
            label,
          );
          states[i] = JSON.parse(keys[i]);
        }
        fired.add(action.name);
        const post = register(`post:${action.name}`);
        post.count += 1;
        const bad = action.post ? verdict(action.post(state, next, param)) : null;
        if (bad) fail(`post:${action.name}`, bad, i, label);
        const target = discover(next, i, label);
        transitions += 1;
        if (target === -1) open[i] = true;
        else out[i].push([label, target]);
      } else if (action.refuses !== false) {
        let applied = null;
        try {
          applied = action.apply(state, param);
        } catch {
          guard.count += 1;
          continue;
        }
        if (canon(applied) === keys[i]) guard.count += 1;
        else {
          fail(
            `guard:${action.name}`,
            `the model forbids ${label} but the implementation accepted it and changed the state to ${say(applied)}`,
            i,
            label,
          );
          // What the code really does is reachable too, so the invariants judge it. A step the code accepts and the model forbids is marked with a !.
          const target = discover(applied, i, `!${label}`);
          transitions += 1;
          if (target === -1) open[i] = true;
          else out[i].push([`!${label}`, target]);
        }
      }
    }
  }
  if (enabledCount === 0 && !terminal(state))
    fail('deadlock', 'no step is possible and the model does not call this a stopping point', i);
}

const exhaustive = !truncated;
const never = model.actions
  .filter((action) => !fired.has(action.name) && action.optional !== true)
  .map((action) => action.name);
if (never.length && exhaustive)
  fail(
    'coverage',
    `these steps were never possible in any reachable state: ${never.join(', ')}. Check the model, or mark one optional`,
    null,
  );

// Liveness. Strong fairness: a run that avoids to forever must end in a closed set of states that all avoid to.
function components(allowed) {
  const index = new Array(states.length).fill(-1);
  const low = new Array(states.length).fill(0);
  const onStack = new Array(states.length).fill(false);
  const comp = new Array(states.length).fill(-1);
  const stack = [];
  const comps = [];
  let counter = 0;
  for (let root = 0; root < states.length; root += 1) {
    if (!allowed(root) || index[root] !== -1) continue;
    index[root] = low[root] = counter;
    counter += 1;
    stack.push(root);
    onStack[root] = true;
    const work = [[root, 0]];
    while (work.length) {
      const frame = work[work.length - 1];
      const v = frame[0];
      if (frame[1] < out[v].length) {
        const w = out[v][frame[1]][1];
        frame[1] += 1;
        if (!allowed(w)) continue;
        if (index[w] === -1) {
          index[w] = low[w] = counter;
          counter += 1;
          stack.push(w);
          onStack[w] = true;
          work.push([w, 0]);
        } else if (onStack[w]) low[v] = Math.min(low[v], index[w]);
      } else {
        work.pop();
        if (work.length) {
          const u = work[work.length - 1][0];
          low[u] = Math.min(low[u], low[v]);
        }
        if (low[v] === index[v]) {
          const members = [];
          let w;
          do {
            w = stack.pop();
            onStack[w] = false;
            comp[w] = comps.length;
            members.push(w);
          } while (w !== v);
          comps.push(members);
        }
      }
    }
  }
  return { comp, comps };
}

const reverse = states.map(() => []);
states.forEach((_, i) => {
  for (const [, j] of out[i]) if (j >= 0) reverse[j].push(i);
});
let fullGraph = null;

function checkLiveness(property) {
  const name = `live:${property.name}`;
  const entry = register(name);
  if (!exhaustive) {
    entry.ok = false;
    entry.message =
      'not decided. The exploration stopped at a bound, so a state that looks stuck may only be unexplored. Raise MAX_STATES and MAX_DEPTH, or shrink the model';
    entry.labels = [];
    entry.at = null;
    return;
  }
  const goal = states.map((state) => Boolean(property.to(state)));
  const starts = states.map((state, i) => !goal[i] && Boolean(property.from(state)));
  const count = states.filter((state) => property.from(state)).length;
  entry.count = count;
  if (count === 0) {
    entry.ok = false;
    entry.message = 'vacuous. No reachable state satisfies from, so nothing was checked';
    entry.labels = [];
    entry.at = null;
    return;
  }
  const seeds = new Set();
  if ((property.fairness ?? 'strong') === 'strong') {
    fullGraph ??= components(() => true);
    fullGraph.comps.forEach((members, id) => {
      const closed = members.every((v) => out[v].every(([, w]) => fullGraph.comp[w] === id));
      if (closed && members.every((v) => !goal[v])) for (const v of members) seeds.add(v);
    });
  } else {
    const { comps } = components((v) => !goal[v]);
    comps.forEach((members) => {
      const loops = members.length > 1 || out[members[0]].some(([, w]) => w === members[0]);
      if (loops) for (const v of members) seeds.add(v);
    });
    states.forEach((_, v) => {
      if (!goal[v] && out[v].length === 0) seeds.add(v);
    });
  }
  // Every state that can reach a seed without passing through to.
  const doomed = new Set(seeds);
  const queue = [...seeds];
  while (queue.length) {
    const v = queue.shift();
    for (const u of reverse[v])
      if (!goal[u] && !doomed.has(u)) {
        doomed.add(u);
        queue.push(u);
      }
  }
  const bad = starts.findIndex((isStart, i) => isStart && doomed.has(i));
  if (bad === -1) return;
  // The way from the bad state into the trap, staying away from to.
  const via = new Map([[bad, null]]);
  const walk = [bad];
  let trapped = seeds.has(bad) ? bad : -1;
  for (let at = 0; at < walk.length && trapped === -1; at += 1) {
    for (const [label, w] of out[walk[at]]) {
      if (goal[w] || via.has(w)) continue;
      via.set(w, [walk[at], label]);
      walk.push(w);
      if (seeds.has(w)) {
        trapped = w;
        break;
      }
    }
  }
  const tail = [];
  for (let at = trapped; via.get(at); at = via.get(at)[0]) tail.unshift(via.get(at)[1]);
  entry.ok = false;
  entry.message = `from ${say(states[bad])} the run can stay away from to forever. It gets stuck at ${say(states[trapped])}`;
  entry.labels = [...pathTo(bad), ...tail];
  entry.at = trapped;
}
for (const property of model.liveness ?? []) checkLiveness(property);

const level = exhaustive ? 'exhaustive' : 'bounded';
const deepest = depths.reduce((most, depth) => Math.max(most, depth), 0);
const explain = (name, entry) => {
  if (!entry.ok) {
    const trace = entry.labels?.length ? ` Steps: ${entry.labels.join(', ')}.` : '';
    const more = entry.more ? ` (and ${entry.more} more)` : '';
    return `${entry.message + more}.${trace}`;
  }
  if (name.startsWith('inv:')) return `${entry.count} states checked, ${level}`;
  if (name.startsWith('guard:'))
    return `${entry.count} enabled and refused cases agree with the implementation, ${level}`;
  if (name.startsWith('post:')) return `${entry.count} transitions checked, ${level}`;
  if (name === 'pure') return 'no apply changed its input';
  if (name === 'deadlock') return `every state has a step or is a stopping point, ${level}`;
  if (name === 'coverage')
    return exhaustive
      ? `every step was possible somewhere, ${fired.size} of ${model.actions.length}`
      : `${fired.size} of ${model.actions.length} steps reached so far. Not decided on a bounded search`;
  if (name.startsWith('live:'))
    return `holds from ${entry.count} states under ${model.liveness.find((p) => `live:${p.name}` === name).fairness ?? 'strong'} fairness, exhaustive`;
  return 'ok';
};
const checks = [...results].map(([name, entry]) => ({
  name,
  ok: entry.ok,
  level: name.startsWith('live:') || exhaustive ? level : 'bounded',
  detail: explain(name, entry),
}));

if (process.argv.includes('--json')) {
  console.log(
    JSON.stringify(
      {
        model: model.name,
        exhaustive,
        states: states.length,
        transitions,
        depth: deepest,
        assumptions: model.assumptions ?? [],
        checks,
      },
      null,
      2,
    ),
  );
} else {
  console.log(`Model ${model.name}. ${states.length} states, ${transitions} transitions, deepest path ${deepest}.`);
  console.log(
    exhaustive
      ? 'Exhaustive. Every reachable state was visited, so a pass is a proof for this model and these bounds.'
      : `BOUNDED. The exploration stopped at ${MAX_STATES} states or depth ${MAX_DEPTH}. A pass means nothing was found in what was visited, not a proof.`,
  );
  for (const line of model.assumptions ?? []) console.log(`  assumes ${line}`);
  for (const check of checks) console.log(`${check.ok ? 'pass' : 'FAIL'}  ${check.name}. ${check.detail}`);
}
process.exitCode = checks.every((check) => check.ok) ? 0 : 1;
