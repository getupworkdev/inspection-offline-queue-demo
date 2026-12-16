import { describe, expect, test } from 'vitest';

import { feet, measureRoom, rectangle, type RoomScan } from '../src/core/room';

describe('room measurements in US units', () => {
  test('12 ft x 10 ft room, 8 ft ceiling, one door and one window', () => {
    const room = rectangle('Bedroom', 12, 10, 8, [
      { kind: 'door', width: feet(3), height: feet(6.75) },
      { kind: 'window', width: feet(4), height: feet(3) },
    ]);
    expect(measureRoom(room)).toEqual({
      floorAreaSqFt: 120,
      ceilingAreaSqFt: 120,
      wallPaintAreaSqFt: 319.8, // 352 gross - 20.25 door - 12 window
      baseboardLengthFt: 41, // 44 perimeter - 3 ft door
    });
  });

  test('L-shaped room', () => {
    const f = feet;
    const pts: [number, number][] = [[0, 0], [f(20), 0], [f(20), f(10)], [f(12), f(10)], [f(12), f(16)], [0, f(16)]];
    const room: RoomScan = { name: 'Living', walls: pts.map((p, i) => ({ start: p, end: pts[(i + 1) % pts.length], height: f(9) })), openings: [{ kind: 'opening', width: f(6), height: f(7) }] };
    const m = measureRoom(room);
    expect(m.floorAreaSqFt).toBe(272); // 20x10 + 12x6
    expect(m.baseboardLengthFt).toBe(66); // 72 perimeter - 6 ft passage
    expect(m.wallPaintAreaSqFt).toBe(606); // 72 x 9 - 42
  });

  test('a wall within 2% of a tape measure stays within 2% in the result', () => {
    const exact = measureRoom(rectangle('A', 12, 10, 8)).floorAreaSqFt;
    const scanned = measureRoom(rectangle('A', 12 * 1.015, 10, 8)).floorAreaSqFt;
    expect(Math.abs(scanned - exact) / exact).toBeLessThan(0.02);
  });

  test('an outline that does not close is refused rather than measured wrongly', () => {
    const room = rectangle('Open', 12, 10, 8);
    room.walls.pop();
    expect(() => measureRoom(room)).toThrow(/closed outline/);
  });
});
