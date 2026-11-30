import test from 'node:test';
import assert from 'node:assert/strict';
import type { JourneyEvent } from '../src/journey';
import {recordJourneyPress, type JourneyState, type JourneyStore} from '../src/server/services/journeyStore';

test('simultaneous presses share one story, network retries reuse it, a later press adds another', async () => {
  let state: JourneyState = {events: [], presses: []};
  let version = 0;
  const store: JourneyStore = {
    async read() {return {state: structuredClone(state), tag: String(version)};},
    async save(next, tag) {
      if (tag !== String(version)) return false;
      state = structuredClone(next); version++; return true;
    },
  };
  let calls = 0;
  let release = () => {};
  let started = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const generated = new Promise<void>(resolve => { started = resolve; });
  const press = (id: string) => ({id, pressedAt: '2026-11-30T04:00:00Z'});
  const generate = async (id: string): Promise<JourneyEvent> => {
    calls++; started(); await gate;
    return {id, pressedAt: press(id).pressedAt, localTime: '13:00', place: '錦市場',
      point: [35, 135], route: [], title: 'Event '+id, story: 'Story '+id};
  };
  const first = recordJourneyPress(store, press('pi'), generate);
  await generated;
  assert.equal((await recordJourneyPress(store, press('web'), generate)).pending, true);
  release();
  assert.equal((await first).event?.id, 'pi');
  assert.equal((await recordJourneyPress(store, press('web'), generate)).event?.id, 'pi');
  assert.equal(calls, 1);
  assert.equal(state.presses.length, 2);
  assert.equal((await recordJourneyPress(store, press('new'), generate)).event?.id, 'new');
  assert.equal(calls, 2);
  assert.equal(state.events.length, 2);
});
