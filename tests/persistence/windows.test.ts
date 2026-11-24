import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadWorld } from '../../src/persistence/load';
import { SaveService } from '../../src/persistence/save-service';
import { LocalStore, StoreError } from '../../src/persistence/store';
import type { UnicornId } from '../../src/shared/ids';
import { makeWorld } from '../domain/fixtures';
import { ManualClock, snap } from './helpers';

const MAPS = ['forest', 'palace-garden', 'treasure-house', 'palace-hall', 'stable', 'playground'] as const;

let name = '';
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  name = `windows-${Math.random().toString(16).slice(2)}`;
});

/** One window of the game: a connection of its own to the same device. */
const openWindow = (): Promise<LocalStore> => LocalStore.open(name);

/** A window that has loaded the world on the device, as the game does when it starts. */
async function begun(): Promise<LocalStore> {
  const store = await openWindow();
  await loadWorld(store, MAPS, 1);
  return store;
}

const friends = (...who: Exclude<UnicornId, 'wildstar'>[]) => snap({ recruited: ['wildstar', ...who] });

async function failure(write: Promise<void>): Promise<unknown> {
  try {
    await write;
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('two windows of the game open on one device', () => {
  it('lets a window save over what it began from, and over what it saved itself, as often as it likes', async () => {
    const first = await openWindow();
    await first.commit(friends(), 'recruit', 1);
    const mine = await begun();
    for (let i = 0; i < 40; i++) await mine.commit(friends('leaf'), 'position', 10 + i);
    expect((await mine.current())?.save.recruited).toEqual(['wildstar', 'leaf']);
  });

  it('writes nothing from a window that began before the other one saved, and what the other kept stays', async () => {
    await (await openWindow()).commit(friends(), 'recruit', 1);
    const quiet = await begun();
    const busy = await begun();

    await busy.commit(friends('leaf'), 'recruit', 2);
    const answer = await failure(quiet.commit(friends(), 'position', 3));

    expect(answer).toBeInstanceOf(StoreError);
    expect((answer as StoreError).kind).toBe('elsewhere');
    expect((await quiet.current())?.save.recruited, 'the friend she made in the other window is still there').toEqual([
      'wildstar',
      'leaf',
    ]);
    expect(await busy.history(), 'the stale save is not kept as a snapshot either').toHaveLength(2);
  });

  it('lets the window that opens after take the world on, and has the older one rest', async () => {
    await (await openWindow()).commit(friends(), 'recruit', 1);
    const older = await begun();
    const newer = await begun();
    await newer.commit(friends('leaf'), 'recruit', 2);
    expect(((await failure(older.commit(friends(), 'position', 3))) as StoreError).kind).toBe('elsewhere');

    // The older one begins again from what the other kept, and then it is the other that is behind.
    const again = await begun();
    await again.commit(friends('leaf', 'river'), 'recruit', 4);
    expect(((await failure(newer.commit(friends('leaf'), 'position', 5))) as StoreError).kind).toBe('elsewhere');
    expect((await again.current())?.save.recruited).toEqual(['wildstar', 'leaf', 'river']);
  });

  it('does not let a window that never saved write over a world another window made', async () => {
    const waiting = await begun();
    const other = await begun();
    await other.commit(friends('leaf'), 'recruit', 2);
    expect(((await failure(waiting.commit(friends(), 'position', 3))) as StoreError).kind).toBe('elsewhere');
    expect((await waiting.current())?.save.recruited).toEqual(['wildstar', 'leaf']);
  });

  it('lets only the first of two windows on a new device keep the world', async () => {
    const one = await begun();
    const two = await begun();
    await one.commit(friends(), 'position', 1);
    expect(((await failure(two.commit(friends('leaf'), 'recruit', 2))) as StoreError).kind).toBe('elsewhere');
    expect((await one.current())?.save.recruited).toEqual(['wildstar']);
  });

  it('keeps a world a parent put in on purpose from a window that saves afterwards', async () => {
    const original = friends('leaf', 'river');
    await (await openWindow()).commit(original, 'recruit', 1);
    const parent = await begun();
    const stale = await begun();

    const chosen = friends();
    await parent.replace(chosen, 'replace', 2, { save: original, reason: 'Before starting over' });
    expect(((await failure(stale.commit(original, 'position', 3))) as StoreError).kind).toBe('elsewhere');
    expect((await stale.current())?.snapshotId).toBe(chosen.snapshotId);

    // The window that made the swap goes on from it.
    await parent.commit(friends('storm'), 'recruit', 4);
    expect((await parent.current())?.save.recruited).toEqual(['wildstar', 'storm']);
  });

  it('counts a save that is sent again after a slow answer as its own', async () => {
    const mine = await begun();
    const save = friends('leaf');
    await mine.commit(save, 'recruit', 1);
    await mine.commit(save, 'recruit', 2);
    await mine.commit(friends('leaf', 'river'), 'recruit', 3);
    expect((await mine.current())?.save.recruited).toEqual(['wildstar', 'leaf', 'river']);
  });

  it('counts the older snapshot a window fell back to as the one it began from', async () => {
    const seed = await openWindow();
    await seed.commit(friends(), 'recruit', 1);
    await seed.commit(friends('leaf'), 'recruit', 2);
    // The newest snapshot cannot be read, so the world is loaded from the one before it.
    const db = await openDB(name);
    const current = await db.get('currentWorld', 'current');
    await db.put('currentWorld', { ...current, save: { not: 'a world' } }, 'current');
    db.close();

    const falling = await openWindow();
    const outcome = await loadWorld(falling, MAPS, 3);
    expect(outcome).toMatchObject({ kind: 'resume', skipped: 1 });
    await falling.commit(friends('leaf', 'river'), 'recruit', 4);
    expect((await falling.current())?.save.recruited).toEqual(['wildstar', 'leaf', 'river']);
  });
});

describe('the save service in a window that has to rest', () => {
  it('stops for good, says another window has the game, and tries nothing again', async () => {
    await (await openWindow()).commit(snap(), 'recruit', 1);
    const store = await begun();
    const other = await begun();
    const clock = new ManualClock(100);
    const commit = vi.spyOn(store, 'commit');
    const service = new SaveService(store, clock);
    const world = makeWorld();

    await other.commit(friends('leaf'), 'recruit', 2);
    await service.flush(world);
    expect(service.status).toMatchObject({ state: 'failed', kind: 'elsewhere' });
    expect(clock.pending, 'no timer is set to try again').toBe(0);

    service.request('position', world);
    await service.flush(world);
    clock.advance(10 * 60_000);
    await service.idle();
    expect(commit, 'nothing more is asked of the device').toHaveBeenCalledTimes(1);
    expect((await other.current())?.save.recruited).toEqual(['wildstar', 'leaf']);
  });

  it('says so to everyone who is listening, once, and not that it saved', async () => {
    await (await openWindow()).commit(snap(), 'recruit', 1);
    const store = await begun();
    const other = await begun();
    const service = new SaveService(store, new ManualClock(100));
    const heard: string[] = [];
    service.subscribe((status) => heard.push(status.state === 'failed' ? `failed:${status.kind}` : status.state));

    await other.commit(friends('leaf'), 'recruit', 2);
    await service.flush(makeWorld());
    expect(heard).toEqual(['idle', 'saving', 'failed:elsewhere']);
  });
});
