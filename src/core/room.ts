/**
 * Room measurements from a LiDAR scan.
 *
 * Input is the shape a small Swift module produces from Apple RoomPlan's
 * CapturedRoom: wall segments on the floor plane and the doors, windows and
 * open passages found in them, all in metres. Output is in US units.
 */
export type Point = [x: number, z: number];
export type Wall = { start: Point; end: Point; height: number };
export type Opening = { kind: 'door' | 'window' | 'opening'; width: number; height: number };
export type RoomScan = { name: string; walls: Wall[]; openings: Opening[] };

export type RoomMeasurements = {
  floorAreaSqFt: number;
  ceilingAreaSqFt: number;
  wallPaintAreaSqFt: number;
  baseboardLengthFt: number;
};

const FT_PER_M = 3.280839895;
const SQFT_PER_SQM = FT_PER_M * FT_PER_M;
const round1 = (n: number) => Math.round(n * 10) / 10;
const length = (w: Wall) => Math.hypot(w.end[0] - w.start[0], w.end[1] - w.start[1]);

/** Area of the floor outline (shoelace formula). Walls must run corner to corner in order. */
export function floorAreaSqM(walls: Wall[]): number {
  let twice = 0;
  for (const w of walls) twice += w.start[0] * w.end[1] - w.end[0] * w.start[1];
  return Math.abs(twice) / 2;
}

export function isClosed(walls: Wall[], tolerance = 0.05): boolean {
  if (walls.length < 3) return false;
  return walls.every((w, i) => {
    const next = walls[(i + 1) % walls.length];
    return Math.hypot(w.end[0] - next.start[0], w.end[1] - next.start[1]) <= tolerance;
  });
}

export function measureRoom(scan: RoomScan): RoomMeasurements {
  if (!isClosed(scan.walls)) throw new Error(`"${scan.name}": the walls do not form a closed outline. Rescan the room.`);
  const floor = floorAreaSqM(scan.walls);
  const gross = scan.walls.reduce((sum, w) => sum + length(w) * w.height, 0);
  const cutOut = scan.openings.reduce((sum, o) => sum + o.width * o.height, 0);
  const perimeter = scan.walls.reduce((sum, w) => sum + length(w), 0);
  // Baseboard runs along every wall except across doors and open passages. Windows sit above it.
  const gaps = scan.openings.filter((o) => o.kind !== 'window').reduce((sum, o) => sum + o.width, 0);
  return {
    floorAreaSqFt: round1(floor * SQFT_PER_SQM),
    ceilingAreaSqFt: round1(floor * SQFT_PER_SQM), // flat ceiling
    wallPaintAreaSqFt: round1(Math.max(0, gross - cutOut) * SQFT_PER_SQM),
    baseboardLengthFt: round1(Math.max(0, perimeter - gaps) * FT_PER_M),
  };
}

const ft = (n: number) => n / FT_PER_M;
/** A rectangular room given in feet, for samples and tests. */
export function rectangle(name: string, widthFt: number, depthFt: number, heightFt: number, openings: Opening[] = []): RoomScan {
  const [w, d, h] = [ft(widthFt), ft(depthFt), ft(heightFt)];
  const corners: Point[] = [[0, 0], [w, 0], [w, d], [0, d]];
  return { name, walls: corners.map((c, i) => ({ start: c, end: corners[(i + 1) % 4], height: h })), openings };
}
export const feet = ft;
